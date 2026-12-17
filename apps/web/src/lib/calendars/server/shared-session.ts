// The shared group session: one OAuth session on a venue's group account, approved once at its
// group host by an administrator of its calendars, held by the server alone, and used only by
// `act` (./act.ts) for the writes the calendar rules allow a member to make as the venue.
//
// It is not one of the sign-in library's delegated sessions, which are kept under the person who
// approved them and restored only for that person: this one acts for every member the rules allow,
// whoever approved it (packages/calendars/README.md, "How it is enforced"). So it is an OAuth
// client of its own, beside the library's two, with its own client_id, callback and sign-in state,
// so its scope never meets a member's link to post as the group and its state never reaches the
// library's callbacks, which would finish it and sign the browser in as the group. It shares the
// library's key, origin and network, and acts at the group's host through @atmo-dev/groups, as a
// link does.
//
// Kept in shared calendars' own database, keyed by the group, one per group: approving again
// replaces it and revokes the one it replaced. It lasts while it is used: a group host keeps a
// grant 90 days from its last refresh, and the row lapses 90 days after its last store, as a
// member's link does.
import { env } from 'cloudflare:workers';
import {
	MemoryStore,
	OAuthClient,
	type ClientAssertionPrivateJwk,
	type OAuthSession,
	type Store,
	type StoredSession,
	type StoredState
} from '@atcute/oauth-node-client';
import type { Did } from '@atcute/lexicons';
import type { GroupClient } from '@atmo-dev/groups';
import { createActorResolver } from '@svelte-atproto/oauth/network';
import { cloudflareKV } from '@svelte-atproto/oauth/server/stores/cloudflare';
import { decideAuthoriseApp, type AuthoriseDecision } from 'calendars/authorise';
import { NSID, type Ref } from 'calendars/records';
import { oauthOrigin } from '#lib/atproto/server/origin.js';
import { grantsRepoWrites } from '#lib/groups/scopes.js';
import { linkHost, resolveGroup, shownMeta, storeCachedProfile } from '#lib/groups/server/group.js';
import { groups } from '#lib/groups/server/groups.js';
import { groupSignInAvailable } from '#lib/groups/server/sign-in.js';
import { errorKind, xrpc, XrpcError, type XrpcHandle } from '#lib/groups/server/xrpc.js';
import { guardedSession, oauthNetwork } from '#lib/spaces/server/other-servers.js';
import { spaceRecordUri } from '#lib/spaces/uri.js';
import {
	calendarInbox,
	grantsInboxRead,
	grantsInboxWrites,
	grantsMembershipWrites,
	grantsOwnInbox,
	SHARED_CALLBACK_PATH,
	SHARED_CLIENT_METADATA_PATH,
	SHARED_SESSION_SCOPE,
	VENUE_COLLECTIONS
} from '../ids';
import type { GroupDirectory, OwnInbox, VenueInbox, VenueSession, VenueWriter } from './deps';
import { calendarsEnabled } from './enabled';
import { inboxRecordsFrom, isInboxPolicy } from './inbox-space';
import { publicRepos } from './repos';
import { calendarsDb } from './calendars-db';
import { TABLES } from './schema';
import { d1Locks, type OpenDb } from './state';
import { accessOf, groupOf } from './venue';
import webManifest from '../../../../static/site.webmanifest?raw';

/** The library's, which serves the same key. */
const JWKS_PATH = '/oauth/jwks.json';
/** Kept apart from the library's own states in the same namespace, so its callback never finds
 *  one of these. */
const STATE_PREFIX = 'calendars:state:';
const STATE_TTL_SECONDS = 600;

/** As the group host shows the group link: the web manifest's name and 192 px PNG icon. */
const manifest = JSON.parse(webManifest) as {
	name: string;
	icons: { src: string; sizes: string; type: string }[];
};
const LOGO_PATH = manifest.icons.find(
	(icon) => icon.sizes === '192x192' && icon.type === 'image/png' && icon.src.startsWith('/')
)?.src;

/** As long as a group host keeps a grant unused. */
export const SHARED_SESSION_DAYS = 90;
const DAY_MS = 86_400_000;

/** Where a member can link a group at all: a deployed site with its key and state store. */
export function sharedSessionAvailable(): boolean {
	return groupSignInAvailable() && calendarsEnabled();
}

const expiry = (from: number) => new Date(from + SHARED_SESSION_DAYS * DAY_MS).toISOString();

/** The OAuth client's store, on the session column of each group's row. A refresh stores the
 *  session again, which extends the row; a row past its expiry reads as none. The row itself is
 *  made only by `finishAuthorise`, which records who approved it. */
function d1SessionStore(open: OpenDb): Store<Did, StoredSession> {
	return {
		async get(did) {
			const db = await open();
			const row = await db
				.prepare(`SELECT session FROM ${TABLES.sessions} WHERE group_did = ? AND expires_at > ?`)
				.bind(did, new Date().toISOString())
				.first<{ session: string }>();
			return row ? (JSON.parse(row.session) as StoredSession) : undefined;
		},
		async set(did, session) {
			const db = await open();
			await db
				.prepare(`UPDATE ${TABLES.sessions} SET session = ?, expires_at = ? WHERE group_did = ?`)
				.bind(JSON.stringify(session), expiry(Date.now()), did)
				.run();
		},
		async delete(did) {
			const db = await open();
			await db.prepare(`DELETE FROM ${TABLES.sessions} WHERE group_did = ?`).bind(did).run();
		},
		async clear() {
			const db = await open();
			await db.prepare(`DELETE FROM ${TABLES.sessions}`).run();
		}
	};
}

/** Sign-in state in the library's KV namespace, under keys of its own. */
function stateStore(): Store<string, StoredState> {
	const kv = cloudflareKV<string, StoredState>(env.OAUTH_STATES, { ttl: STATE_TTL_SECONDS });
	return {
		get: (id) => kv.get(STATE_PREFIX + id),
		set: (id, state) => kv.set(STATE_PREFIX + id, state),
		delete: (id) => kv.delete(STATE_PREFIX + id),
		async clear() {
			for (const key of await kv.keys(STATE_PREFIX)) await kv.delete(key);
		}
	};
}

/** `watch`, given the client's own fetch, returns the one the client uses instead. */
function buildClient(
	sessions: Store<Did, StoredSession>,
	watch?: (send: typeof fetch) => typeof fetch
): OAuthClient {
	// The library's origin, so a trailing slash in the setting is the same client.
	const origin = oauthOrigin(env.OAUTH_PUBLIC_URL);
	// The library's own network: every request within its time limit, and nothing but a read
	// follows a redirect. Taken out first, as a built Worker needs.
	const network = oauthNetwork();
	const send = network.fetch as typeof fetch;
	const locks = d1Locks(calendarsDb);
	return new OAuthClient({
		metadata: {
			client_id: origin + SHARED_CLIENT_METADATA_PATH,
			redirect_uris: [origin + SHARED_CALLBACK_PATH],
			scope: SHARED_SESSION_SCOPE,
			jwks_uri: origin + JWKS_PATH,
			client_name: manifest.name,
			...(LOGO_PATH ? { logo_uri: origin + LOGO_PATH } : {})
		},
		keyset: [JSON.parse(env.CLIENT_ASSERTION_KEY) as ClientAssertionPrivateJwk],
		actorResolver: createActorResolver({ network }),
		fetch: watch ? watch(send) : send,
		stores: { sessions, states: stateStore() },
		// A refresh rotates the refresh token, so only one isolate may make it at a time: the lease
		// every calendar write is serialised by, in D1, which every isolate sees.
		requestLock: (name, operation) => locks.run(`calendars:oauth:${name}`, operation)
	});
}

// Per database, so a test's fresh env gets a fresh client; kept per isolate for the metadata and
// DPoP nonce caches.
const clients = new WeakMap<D1Database, OAuthClient>();

function sharedClient(): OAuthClient {
	const db = env.CALENDARS_DB;
	let client = db && clients.get(db);
	if (!client) {
		client = buildClient(d1SessionStore(calendarsDb));
		if (db) clients.set(db, client);
	}
	return client;
}

export function sharedClientMetadata() {
	return sharedClient().metadata;
}

/** The member the group host names as the one who approved, read from its answer to the
 *  approval's code. bluesky-social/group-host adds `member`, that member's DID, to its token
 *  answer, its own field, not OAuth's; the OAuth client keeps only OAuth's fields, so it is read
 *  off the answer as it passes. Undefined when the host names no one. The library reads the same
 *  field for a group link (`tokenResponse.member`, lib/groups/server/link-client.ts). */
function approvingMember() {
	const seen: { member?: string } = {};
	const watch =
		(send: typeof fetch): typeof fetch =>
		async (input, init) => {
			const request = new Request(input, init);
			const code =
				request.method === 'POST' &&
				new URLSearchParams(await request.clone().text()).get('grant_type') ===
					'authorization_code';
			const response = await send(request);
			if (code && response.ok) {
				const answer: unknown = await response
					.clone()
					.json()
					.catch(() => null);
				const member = (answer as { member?: unknown } | null)?.member;
				if (typeof member === 'string') seen.member = member;
			}
			return response;
		};
	return { seen, watch };
}

/** Revokes a session through a client that holds it alone, so a session stored under the same
 *  key is left as it is. Logged, not thrown. */
async function revokeHeld(did: string, session: StoredSession): Promise<void> {
	const held = new MemoryStore<Did, StoredSession>();
	held.set(did as Did, session);
	try {
		await buildClient(held).revoke(did as Did);
	} catch (e) {
		console.warn(`[calendars] revoking a session for ${did} failed: ${errorKind(e)}`);
	}
}

// ---- reading and writing as the group, through a session ----

/** Sends as the group, with one log line per write, never the token: the group link's handle
 *  (lib/groups/server/sign-in.ts `groupHandle`), logged as the calendars'. */
function sessionHandle(session: OAuthSession): XrpcHandle {
	const send = guardedSession(session);
	return async (pathname, init) => {
		const res = await send(pathname, init);
		if ((init.method ?? 'GET').toUpperCase() !== 'GET') {
			const nsid = pathname.replace(/^\/xrpc\//, '').split('?')[0];
			console.info(`[calendars] a write as the group: ${nsid} ${res.status}`);
		}
		return res;
	};
}

/** The group's memberships read at most: past this, the rest are not seen. */
const MEMBERSHIPS_READ = 5_000;

/** The group's roles and memberships, and how it takes members, read as the group. */
export async function readDirectory(client: GroupClient): Promise<GroupDirectory> {
	const [roles, { members, cutOff }, meta] = await Promise.all([
		client.listRoles(),
		client.listMemberships({ max: MEMBERSHIPS_READ }),
		client.readMeta()
	]);
	if (cutOff) console.warn(`[calendars] ${client.did} has more members than were read`);
	// A read as the group, so the group's public name is kept for its visitors as a member's visit
	// to its page keeps it (lib/groups/server/group.ts): a venue's pages name it by that copy.
	// Never fails the read.
	await resolveGroup(client.did)
		.then((resolved) =>
			storeCachedProfile({ did: client.did, handle: resolved?.handle ?? null }, shownMeta(meta))
		)
		.catch((e) => console.warn(`[calendars] a profile could not be kept: ${errorKind(e)}`));
	return {
		roles: Object.fromEntries(
			roles.map((role) => [
				role.id,
				{
					...(role.displayName ? { displayName: role.displayName } : {}),
					permissions: role.permissions,
					canAssign: role.canAssign
				}
			])
		),
		members: Object.fromEntries(members.map((member) => [member.did, member.roles])),
		joinPolicy: meta.joinPolicy ?? 'approval'
	};
}

/** Writes as the group, in its public repo and its members space, through the group host's own
 *  methods for each, each logged with the collection, never the record. */
export function sessionWriter(client: GroupClient): VenueWriter {
	const logged = async <T>(what: string, write: () => Promise<T>): Promise<T> => {
		try {
			const done = await write();
			console.info(`[calendars] ${client.did} ${what}: ok`);
			return done;
		} catch (e) {
			console.warn(`[calendars] ${client.did} ${what} failed: ${errorKind(e)}`);
			throw e;
		}
	};
	return {
		// Only where no record is there yet: a record that is there is refused, never replaced.
		create: async (collection, rkey, record) =>
			(
				await logged(`create ${collection}`, () =>
					client.putPublicRecord(collection, rkey, record, { swapRecord: null })
				)
			).uri,
		put: async (collection, rkey, record) =>
			(await logged(`put ${collection}`, () => client.putPublicRecord(collection, rkey, record)))
				.uri,
		remove: (collection, rkey) =>
			logged(`delete ${collection}`, () => client.deletePublicRecord(collection, rkey)),
		async membership(member, roles, mode) {
			await logged(`${mode} membership`, () =>
				mode === 'create'
					? client.admit(member, { roles: [...roles] })
					: client.setMemberRoles(member, [...roles])
			);
		}
	};
}

const LIST_RECORDS = 'com.atproto.space.listRecords';
const LIST_PAGE = 100;
const MAX_PAGES = 20;

/** Declines and notes written as the group into other accounts' calendar inboxes, in its own repo
 *  there, and read back from the group's host, which answers a session reading its own repo in a
 *  space with no credential, as a PDS answers an account's own reads. Not yet tried against a
 *  group host (the inbox space is the package's own type), so each write is logged. */
export function sessionInbox(handle: XrpcHandle, group: string): VenueInbox {
	return {
		async create(account, collection, record) {
			const answer = await xrpc(handle, 'com.atproto.space.createRecord', {
				body: { space: calendarInbox(account), repo: group, collection, record }
			});
			if (typeof answer.uri !== 'string') throw new Error('createRecord returned no URI');
			return answer.uri;
		},
		async list(account, collection) {
			const space = calendarInbox(account);
			const found: Ref<unknown>[] = [];
			let cursor: string | undefined;
			for (let page = 0; page < MAX_PAGES; page++) {
				let answer: Record<string, unknown>;
				try {
					answer = await xrpc(handle, LIST_RECORDS, {
						query: {
							space,
							repo: group,
							collection,
							limit: String(LIST_PAGE),
							...(cursor ? { cursor } : {})
						}
					});
				} catch (e) {
					// The host's answer where the group never wrote there, as a PDS answers it.
					if (e instanceof XrpcError && e.status === 400 && e.error === 'RepoNotFound') return [];
					throw e;
				}
				const records = Array.isArray(answer.records) ? answer.records : [];
				for (const entry of records) {
					const { rkey, value } = (entry ?? {}) as Record<string, unknown>;
					if (typeof rkey === 'string' && value && typeof value === 'object') {
						found.push({ uri: spaceRecordUri(space, group, collection, rkey), value });
					}
				}
				const next = typeof answer.cursor === 'string' && answer.cursor ? answer.cursor : undefined;
				if (!next || records.length === 0) return found;
				cursor = next;
			}
			throw new Error(`${collection} in a calendar inbox went past ${MAX_PAGES} pages`);
		}
	};
}

/** The group's own calendar inbox, as the group: made under the policy the inbox lexicon asks for,
 *  and read with a credential its host gives the group on a delegation the group signs. Both hosts
 *  give that delegation only while the member who approved the session reads the space themselves,
 *  which their roles' group-wide space permissions decide, so the host's `admin` role reads it and
 *  a role without space permissions doesn't. */
export function sessionOwnInbox(handle: XrpcHandle, group: string): OwnInbox {
	const space = calendarInbox(group);
	const takes = async () => {
		let found: Record<string, unknown>;
		try {
			found = await xrpc(handle, 'com.atproto.space.getSpace', { query: { space } });
		} catch (e) {
			if (e instanceof XrpcError && e.error === 'SpaceNotFound') return null;
			throw e;
		}
		return isInboxPolicy(found.policy) ? [NSID.decline, NSID.note] : null;
	};
	return {
		async open() {
			try {
				await xrpc(handle, 'com.atproto.space.createSpace', {
					body: {
						spaceType: NSID.inbox,
						skey: 'self',
						policy: { $type: 'com.atproto.memberspace.policy', publicWrite: true }
					}
				});
				console.info(`[calendars] ${group} made its calendar inbox`);
			} catch (e) {
				if (!(e instanceof XrpcError && e.error === 'SpaceAlreadyExists')) throw e;
			}
			return (await takes()) !== null;
		},
		takes,
		records: (writers) => inboxRecordsFrom({ handle, context: 'group-session' }, space, writers)
	};
}

/** The group as @atmo-dev/groups acts as it, at the host the session was approved at, which is
 *  still the group's host: null when it is not, or not one this site asks, as a link is used only
 *  then (lib/groups/server/group.ts `linkStillAtHost`). */
async function groupClient(
	session: OAuthSession,
	handle: XrpcHandle,
	scope: string
): Promise<GroupClient | null> {
	const [origin, resolved] = await Promise.all([linkHost(session), resolveGroup(session.did)]);
	if (!origin || !resolved || groups().allowedOrigin(resolved.pds) !== origin) return null;
	return groups().group({ did: session.did, handle, scope }, { origin });
}

interface SessionRow {
	authorised_by: string;
	authorised_at: string;
	scope: string;
}

async function sessionRow(group: string): Promise<SessionRow | null> {
	const db = await calendarsDb();
	return db
		.prepare(
			`SELECT authorised_by, authorised_at, scope FROM ${TABLES.sessions}
		WHERE group_did = ? AND expires_at > ?`
		)
		.bind(group, new Date().toISOString())
		.first<SessionRow>();
}

/** The group's shared session, or `null` when none was approved, it lapsed, it no longer
 *  restores, or its group has moved to another host. Server-side only: nothing it holds is ever
 *  handed to a page. */
export async function sharedSession(group: string): Promise<VenueSession | null> {
	if (!sharedSessionAvailable()) return null;
	const row = await sessionRow(group);
	if (!row) return null;
	let client: GroupClient | null;
	let handle: XrpcHandle;
	try {
		const session = await sharedClient().restore(group as Did, { refresh: false });
		handle = sessionHandle(session);
		client = await groupClient(session, handle, row.scope);
	} catch (e) {
		console.warn(`[calendars] a shared session did not restore: ${errorKind(e)}`);
		return null;
	}
	if (!client) {
		console.warn(`[calendars] a shared session is for a host that is no longer its group's`);
		return null;
	}
	const acting = client;
	return {
		authorisedBy: row.authorised_by,
		authorisedAt: row.authorised_at,
		manageMembers: grantsMembershipWrites(row.scope, group),
		directory: () => readDirectory(acting),
		writer: sessionWriter(acting),
		inbox: grantsInboxWrites(row.scope, [NSID.decline, NSID.note], true)
			? sessionInbox(handle, group)
			: null,
		ownInbox:
			grantsOwnInbox(row.scope, group, ['create']) && grantsInboxRead(row.scope, group, group)
				? sessionOwnInbox(handle, group)
				: null,
		end: () => endSharedSession(group)
	};
}

/** Who approved the group's shared session and when, without restoring it; `null` when there is
 *  none. */
export async function sharedSessionInfo(
	group: string
): Promise<{ authorisedBy: string; authorisedAt: string; manageMembers: boolean } | null> {
	if (!sharedSessionAvailable()) return null;
	const row = await sessionRow(group);
	return row
		? {
				authorisedBy: row.authorised_by,
				authorisedAt: row.authorised_at,
				manageMembers: grantsMembershipWrites(row.scope, group)
			}
		: null;
}

/** Revoked at the group's host when it answers; forgotten here either way. */
export async function endSharedSession(group: string): Promise<void> {
	try {
		await sharedClient().revoke(group as Did);
	} catch (e) {
		console.warn(`[calendars] revoking a shared session failed: ${errorKind(e)}`);
	} finally {
		const db = await calendarsDb();
		await db.prepare(`DELETE FROM ${TABLES.sessions} WHERE group_did = ?`).bind(group).run();
	}
}

// ---- approving it ----

interface AuthoriseState {
	purpose: 'calendars';
	groupDid: string;
	by: string;
}

function authoriseState(value: unknown): AuthoriseState | null {
	if (!value || typeof value !== 'object') return null;
	const { purpose, groupDid, by } = value as Record<string, unknown>;
	if (purpose !== 'calendars') return null;
	if (typeof groupDid !== 'string' || !groupDid.startsWith('did:')) return null;
	if (typeof by !== 'string' || !by.startsWith('did:')) return null;
	return { purpose, groupDid, by };
}

/** Where to send the administrator: the group host's approval page, for the group. Nothing names
 *  the person to the host; the host signs in whoever approves. */
export async function startAuthorise(group: string, person: string): Promise<URL> {
	const { url } = await sharedClient().authorize({
		target: { type: 'account', identifier: group as Did },
		scope: SHARED_SESSION_SCOPE,
		state: { purpose: 'calendars', groupDid: group, by: person } satisfies AuthoriseState
	});
	return url;
}

export type AuthoriseResult =
	| { ok: true; group: string; manageMembers: boolean; bootstrapped: boolean }
	| {
			ok: false;
			group: string | null;
			/** `expired`: no such sign-in state. `other-account`: finished, or approved at the host,
			 *  by someone other than who started it, or for another account. `scope`: the host
			 *  granted too little to run calendars. `refused`: the calendar rules don't let this
			 *  person approve it. `host`: the host turned it down, failed, or the group could not be
			 *  read through it. */
			cause: 'expired' | 'other-account' | 'scope' | 'refused' | 'host';
			reason: string;
	  };

/** Only the person who started it finishes it, and only if the host names them as approving. The
 *  new session is held in memory until the calendar rules allow the approver
 *  (`decideAuthoriseApp`), judged on the group read through that same session; only then is it
 *  stored. When the group has no group-wide access record yet, the rule's starting record is
 *  written first, through the new session. */
export async function finishAuthorise(
	params: URLSearchParams,
	signedIn: string | null
): Promise<AuthoriseResult> {
	const stateId = params.get('state');
	const states = stateStore();
	const stored = stateId ? await states.get(stateId) : undefined;
	const link = authoriseState(stored?.userState);
	if (!stateId || !link) {
		return { ok: false, group: null, cause: 'expired', reason: 'unknown or expired state' };
	}
	const group = link.groupDid;
	if (signedIn !== link.by) {
		await states.delete(stateId);
		return {
			ok: false,
			group,
			cause: 'other-account',
			reason: 'finished by someone else than who started it'
		};
	}

	const held = new MemoryStore<Did, StoredSession>();
	const approver = approvingMember();
	const client = buildClient(held, approver.watch);
	let session: OAuthSession;
	try {
		({ session } = await client.callback(params));
	} catch (e) {
		return { ok: false, group, cause: 'host', reason: errorKind(e) };
	}
	const refuse = async (
		cause: 'other-account' | 'scope' | 'refused' | 'host',
		reason: string
	): Promise<AuthoriseResult> => {
		try {
			await client.revoke(session.did);
		} catch (e) {
			console.error(`[calendars] revoking an approval not kept failed: ${errorKind(e)}`);
		}
		return { ok: false, group, cause, reason };
	};
	if (session.did !== group) {
		return refuse('other-account', `${session.did} was authorized, not ${group}`);
	}
	// A host that names no member can't be held to this, so its approvals are not kept, as a
	// group link's are not (lib/groups/server/link-client.ts `keepsApproval`).
	const member = approver.seen.member;
	if (member !== link.by) {
		return refuse(
			'other-account',
			member ? 'approved at the host by another member' : 'no approver'
		);
	}
	const scope = await session.getTokenInfo(false).then(
		(token) => token.scope,
		() => null
	);
	if (scope === null || !VENUE_COLLECTIONS.every((c) => grantsRepoWrites(scope, c))) {
		return refuse(
			'scope',
			"The group host didn't let atmo write this group's calendars for your role. Your role there needs to allow writing calendar records as the group."
		);
	}

	let decision: AuthoriseDecision;
	try {
		const acting = await groupClient(session, sessionHandle(session), scope);
		if (!acting) return refuse('host', 'The group is not at the host it was approved at.');
		const [directory, access] = await Promise.all([
			readDirectory(acting),
			accessOf(publicRepos(), group)
		]);
		decision = decideAuthoriseApp(groupOf(group, directory, access), link.by);
		if (decision.ok && decision.bootstrap) {
			await sessionWriter(acting).put(NSID.access, 'self', { ...decision.bootstrap });
		}
	} catch (e) {
		console.error(
			`[calendars] the group could not be read to approve its session: ${errorKind(e)}`
		);
		return refuse('host', 'The group could not be read through the new approval.');
	}
	if (!decision.ok) return refuse('refused', decision.reason);

	const approved = held.get(group as Did);
	if (!approved) return refuse('host', 'the approved session was not held');
	const replaced = await d1SessionStore(calendarsDb).get(group as Did);
	const now = Date.now();
	const db = await calendarsDb();
	await db
		.prepare(
			`INSERT INTO ${TABLES.sessions} (group_did, session, authorised_by, authorised_at, scope, expires_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(group_did) DO UPDATE SET session = excluded.session,
			authorised_by = excluded.authorised_by, authorised_at = excluded.authorised_at,
			scope = excluded.scope, expires_at = excluded.expires_at`
		)
		.bind(group, JSON.stringify(approved), link.by, new Date(now).toISOString(), scope, expiry(now))
		.run();
	// The session it replaced is revoked only once the new one is stored, through a client that
	// holds it alone, so the new one under the same key is left as it is.
	if (replaced) await revokeHeld(group, replaced);
	return {
		ok: true,
		group,
		manageMembers: grantsMembershipWrites(scope, group),
		bootstrapped: decision.ok && Boolean(decision.bootstrap)
	};
}
