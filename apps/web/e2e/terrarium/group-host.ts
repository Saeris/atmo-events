// What the group tests read and do at a group host without a browser: the sandbox's groups, as
// its control API gives them, an admin letting someone in, and what the host and each person's own
// PDS hold. Each is asked as an app would ask it, at the network's addresses (intercept.ts).
import { createHash, createPrivateKey, randomBytes, sign, type JsonWebKey } from 'node:crypto';
import { P256Keypair } from '@atproto/crypto';
import { createSpaceSigHeaders } from '@atproto/space';
import { serviceAuth, type Account, type Group } from '@saeris/terrarium';
import { EVENT, control, records, session } from './network.ts';

export type { Group };

/** A group, by its name in the sandbox (sandbox.ts). */
export const group = (name: string) => control<Group>(`/groups/${name}`);

/** The group's founder lets `who` in, as an admin does at the group host: their membership,
 *  written as the group. Their own side of it, their `org.atgrp.confirmation`, is left to their
 *  app. */
export async function admit(name: string, who: Account) {
	await control(`/groups/${name}/admit`, { account: who.name });
}

/** The group's host, as Terrarium's group helpers call it. */
function hostOf(at: Group) {
	const host = new URL(at.endpoint);
	return { fetch, host: host.origin, did: `did:web:${host.hostname}` };
}

/** Whether the person's own repo holds their side of a membership in the group: written by their
 *  app, never by the group. Read from their own PDS, signed in as them. */
export async function confirmed(who: Account, at: Group): Promise<boolean> {
	const params = new URLSearchParams({
		space: `at:space/${at.did}/org.atgrp.members/self`,
		repo: who.did,
		collection: 'org.atgrp.confirmation',
		rkey: 'self'
	});
	const response = await (
		await session(who)
	).handle(`/xrpc/com.atproto.space.getRecord?${params}`, { method: 'GET' });
	if (response.ok) return true;
	const { error } = (await response.json()) as { error?: string };
	// Cirrus says RepoNotFound while the person has nothing at all in the space, the reference PDS
	// RecordNotFound.
	if (error === 'RecordNotFound' || error === 'RepoNotFound') return false;
	throw new Error(`${who.handle}'s confirmation in ${at.handle}: ${response.status} ${error}`);
}

/** The DIDs of the groups the host counts the person a member of, as it tells them, by service
 *  auth from their own PDS. */
export async function groupsOf(who: Account, at: Group): Promise<string[]> {
	const host = hostOf(at);
	const lxm = 'org.atgrp.internal.getActorGroups';
	const token = await serviceAuth(host, who, lxm);
	const url = new URL(`/xrpc/${lxm}`, host.host);
	url.searchParams.set('actor', who.did);
	const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
	if (!response.ok) throw new Error(`${lxm} for ${who.handle}: ${response.status}`);
	return ((await response.json()) as { groups: { did: string }[] }).groups.map(({ did }) => did);
}

/** The group's public events, from its repo at its host. */
export const groupEvents = (at: Group) => records<{ name?: string }>(at.endpoint, at.did, EVENT);

/** A collection in the group's public repo at its host, as anyone reads it. */
export const groupRecords = <T = Record<string, unknown>>(at: Group, collection: string) =>
	records<T>(at.endpoint, at.did, collection);

/** An account in the sandbox, a person's or a group's: where its repos are. */
type Repo = { did: string; endpoint: string };

/** An account's calendar inbox. */
export const inboxOf = (owner: { did: string }) =>
	`at:space/${owner.did}/community.lexicon.calendar.inbox/self`;

/** A person's delegation for `space`, from their own PDS, signed in as them. */
async function personDelegation(reader: Account, space: string): Promise<string> {
	const delegated = await (
		await session(reader)
	).handle(`/xrpc/com.atproto.space.getDelegationToken?${new URLSearchParams({ space })}`, {
		method: 'GET'
	});
	if (!delegated.ok)
		throw new Error(`${reader.handle}'s PDS gave no delegation: ${delegated.status}`);
	return ((await delegated.json()) as { token: string }).token;
}

/** A group's delegation for its own `space`, from its host, through `held`, a session someone
 *  approved for it. */
async function groupDelegation(held: HeldTokens, at: Group, space: string): Promise<string> {
	const { status, answer } = await asGroup(held, at, 'com.atproto.space.getDelegationToken', {
		query: { space }
	});
	if (typeof answer.token !== 'string') {
		throw new Error(`${at.handle}'s host gave no delegation: ${status} ${String(answer.error)}`);
	}
	return answer.token;
}

/** What `space`'s authority, at `authority`'s host, answers for a space credential on `token`, a
 *  delegation, or with none, for anyone: the credential, and the key it is bound to, or throws
 *  with its answer. */
async function credential(space: string, authority: Repo, token: string | null) {
	const keypair = await P256Keypair.create();
	const issued = await fetch(
		new URL('/xrpc/com.atproto.space.authorizeSpaceSync', authority.endpoint),
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				space,
				credentialKey: keypair.did(),
				...(token ? { delegationToken: token } : {})
			})
		}
	);
	const granted = (await issued.json()) as { credential?: string; error?: string };
	if (!issued.ok || !granted.credential) throw new Error(granted.error ?? String(issued.status));
	return { credential: granted.credential, keypair };
}

/** The records of `collection` `writer` holds in `space`, read at its repo's host with a
 *  credential. */
async function listWith<T>(
	held: Awaited<ReturnType<typeof credential>>,
	space: string,
	writer: Repo,
	collection: string
): Promise<T[]> {
	const url = new URL('/xrpc/com.atproto.space.listRecords', writer.endpoint);
	url.search = new URLSearchParams({
		space,
		repo: writer.did,
		collection,
		limit: '100'
	}).toString();
	const { headers } = await createSpaceSigHeaders({
		authorization: `Atproto-Space-Credential ${held.credential}`,
		audience: writer.did as `did:${string}:${string}`,
		keypair: held.keypair
	});
	const response = await fetch(url, { headers });
	const answer = (await response.json()) as { records?: { value: T }[]; error?: string };
	// A writer with nothing there yet.
	if (answer.error === 'RepoNotFound') return [];
	if (!response.ok) throw new Error(`${writer.did}'s ${collection} in ${space}: ${answer.error}`);
	return (answer.records ?? []).map((record) => record.value);
}

/**
 * The records of `collection` that `writer` wrote in `owner`'s calendar inbox, as `reader` reads
 * them: with a space credential `owner`'s PDS, the inbox's authority, gives `reader` on a
 * delegation from their own PDS, at the host of the writer's repo. Throws with the authority's
 * answer when it refuses.
 */
export async function inboxRecords<T = Record<string, unknown>>(
	reader: Account,
	owner: Account,
	writer: Repo,
	collection: string
): Promise<T[]> {
	const space = inboxOf(owner);
	const held = await credential(space, owner, await personDelegation(reader, space));
	return listWith<T>(held, space, writer, collection);
}

/**
 * The records of `collection` that `writer` wrote in a group's own calendar inbox, as the group
 * reads them, independently of atmo's pages: with a credential its host gives the group on a
 * delegation the group signs through `held`, a session someone approved for it, at the host of the
 * writer's repo.
 */
export async function groupInboxRecords<T = Record<string, unknown>>(
	held: HeldTokens,
	owner: Group,
	writer: Repo,
	collection: string
): Promise<T[]> {
	const space = inboxOf(owner);
	const bought = await credential(space, owner, await groupDelegation(held, owner, space));
	return listWith<T>(bought, space, writer, collection);
}

/** The repos the group's host counts as writers in its calendar inbox, read as the group. */
export async function groupInboxWriters(held: HeldTokens, owner: Group): Promise<string[]> {
	const space = inboxOf(owner);
	const bought = await credential(space, owner, await groupDelegation(held, owner, space));
	const url = new URL('/xrpc/com.atproto.space.listWriters', owner.endpoint);
	url.searchParams.set('space', space);
	const { headers } = await createSpaceSigHeaders({
		authorization: `Atproto-Space-Credential ${bought.credential}`,
		audience: owner.did as `did:${string}:${string}`,
		keypair: bought.keypair
	});
	const response = await fetch(url, { headers });
	const answer = (await response.json()) as { repos?: { repo: string }[]; error?: string };
	if (!response.ok) throw new Error(`the writers in ${space}: ${answer.error}`);
	return (answer.repos ?? []).map(({ repo }) => repo);
}

/** Whether the group's host gives `who` a credential for the group's calendar inbox, on a
 *  delegation from their own PDS, or, signed in as nobody, with none: `true`, or what it answered
 *  instead. */
export async function mayReadInbox(who: Account | null, owner: Group): Promise<true | string> {
	const space = inboxOf(owner);
	try {
		await credential(space, owner, who ? await personDelegation(who, space) : null);
		return true;
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}

/** The records of `collection` `who` wrote in `owner`'s calendar inbox, as they read their own
 *  back from their own PDS, signed in as them. */
export async function ownInboxRecords<T = Record<string, unknown>>(
	who: Account,
	owner: { did: string },
	collection: string
): Promise<T[]> {
	const params = new URLSearchParams({
		space: inboxOf(owner),
		repo: who.did,
		collection,
		limit: '100'
	});
	const response = await (
		await session(who)
	).handle(`/xrpc/com.atproto.space.listRecords?${params}`, { method: 'GET' });
	const answer = (await response.json()) as { records?: { value: T }[]; error?: string };
	if (answer.error === 'RepoNotFound') return [];
	if (!response.ok) throw new Error(`${who.handle}'s own ${collection}: ${answer.error}`);
	return (answer.records ?? []).map((record) => record.value);
}

/** Writes `record` into `owner`'s calendar inbox as `writer`, from their own PDS, without atmo: as
 *  anyone may, since the inbox takes writes from anyone. */
export async function writeInInbox(
	writer: Account,
	owner: { did: string },
	collection: string,
	record: Record<string, unknown>
): Promise<void> {
	const response = await (
		await session(writer)
	).handle('/xrpc/com.atproto.space.createRecord', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			space: inboxOf(owner),
			repo: writer.did,
			collection,
			record: { $type: collection, ...record }
		})
	});
	if (!response.ok) {
		throw new Error(`${writer.handle}'s write in the inbox: ${await response.text()}`);
	}
}

/** The group's calendar inbox and its policy, as its host answers the group, or its error. */
export async function groupInbox(held: HeldTokens, owner: Group) {
	return asGroup(held, owner, 'com.atproto.space.getSpace', { query: { space: inboxOf(owner) } });
}

/** An OAuth session's access token and the DPoP key it is bound to, as a client stores them. */
export interface HeldTokens {
	dpopKey: JsonWebKey;
	tokenSet: { access_token: string };
}

/**
 * What the group's host answers `nsid` sent as the group with `held`, a session someone approved:
 * a query with `query`, or a procedure with `body`. DPoP-bound, as the OAuth client that holds the
 * session sends it, with a fresh proof, once more with the nonce the host asks for.
 */
export async function asGroup(
	held: HeldTokens,
	at: Group,
	nsid: string,
	{ query, body }: { query?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; answer: Record<string, unknown> }> {
	const key = createPrivateKey({ key: held.dpopKey, format: 'jwk' });
	const { kty, crv, x, y } = held.dpopKey;
	const b64 = (bytes: Buffer | string) => Buffer.from(bytes).toString('base64url');
	const token = held.tokenSet.access_token;
	const htu = `${at.endpoint}/xrpc/${nsid}`;
	const url = new URL(htu);
	if (query) url.search = new URLSearchParams(query).toString();
	const method = body === undefined ? 'GET' : 'POST';
	let nonce: string | undefined;
	for (let tries = 0; ; tries++) {
		const header = b64(JSON.stringify({ typ: 'dpop+jwt', alg: 'ES256', jwk: { kty, crv, x, y } }));
		const claims = b64(
			JSON.stringify({
				jti: b64(randomBytes(12)),
				htm: method,
				htu,
				iat: Math.floor(Date.now() / 1000),
				ath: b64(createHash('sha256').update(token).digest()),
				...(nonce ? { nonce } : {})
			})
		);
		const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
			key,
			dsaEncoding: 'ieee-p1363'
		});
		const response = await fetch(url, {
			method,
			headers: {
				authorization: `DPoP ${token}`,
				dpop: `${header}.${claims}.${b64(signature)}`,
				...(body === undefined ? {} : { 'content-type': 'application/json' })
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) })
		});
		const asked = response.headers.get('dpop-nonce');
		if (tries > 0 || !asked || asked === nonce || response.status !== 401) {
			const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>;
			return { status: response.status, answer };
		}
		nonce = asked;
	}
}

/** The status the group's host answers a read as the group with `held`: its roles, from its
 *  members space, which only the group reads. */
export async function readAsGroup(held: HeldTokens, at: Group): Promise<number> {
	const { status } = await asGroup(held, at, 'com.atproto.space.listRecords', {
		query: {
			space: `at:space/${at.did}/org.atgrp.members/self`,
			repo: at.did,
			collection: 'org.atgrp.role'
		}
	});
	return status;
}
