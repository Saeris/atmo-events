// The live seams: shared calendars' own database for the app's own state, the app's database for
// the index, the group host and PDSs over the network.
import { env } from 'cloudflare:workers';
import * as TID from '@atcute/tid';
import type { ActorIdentifier } from '@atcute/lexicons';
import { recordsTableName, visibleRecordSql } from '@atmo-dev/contrail';
import type { GroupAt } from '@atmo-dev/groups';
import { NSID, type EventFacts, type Ref, type SubmissionRecord } from 'calendars/records';
import {
	flattenEventRecord,
	flattenEventRecords,
	listAuthoredEventsFromContrail,
	type FlatEventRecord
} from '#lib/contrail.js';
import { ensureInit, getServerClient, profilesOf } from '#lib/contrail/index.js';
import { holdsRpc, JOIN_REQUEST_NSID } from '#lib/groups/scopes.js';
import { confirmMembership } from '#lib/groups/server/confirmation.js';
import { requireGroupWriter } from '#lib/groups/server/context.js';
import { notifyIndex, resolveGroup } from '#lib/groups/server/group.js';
import { groups } from '#lib/groups/server/groups.js';
import { groupSession } from '#lib/groups/server/sign-in.js';
import { errorKind, xrpc, XrpcError } from '#lib/groups/server/xrpc.js';
import type { CallerSession } from '#lib/private-events/server/caller.js';
import {
	calendarInbox,
	grantsInboxRead,
	grantsInboxWrites,
	grantsOwnInbox,
	grantsSubmissionWrites
} from '../ids';
import { SUBMISSION_INDEX } from '../index-config';
import type { AccountActs, CalendarDeps, InboxReader, Index, PersonActs } from './deps';
import { inboxRecordsFrom, isInboxPolicy } from './inbox-space';
import { inboxBacked } from './inboxes';
import { publicRepos } from './repos';
import { calendarsDb } from './calendars-db';
import { sharedSession } from './shared-session';
import { d1AppState, d1Inboxes, d1Locks } from './state';
import { factsOf } from './facts';
import { parseSubmission } from './venue';

const EVENTS = recordsTableName('event');
const SUBMISSIONS = recordsTableName(SUBMISSION_INDEX);

/** D1 binds at most 100 values to one statement. */
const PART = 90;

interface Row {
	uri: string;
	did: string;
	rkey: string;
	cid: string | null;
	record: string;
}

async function rowsByUri(table: string, uris: readonly string[], visible: boolean) {
	const db = env.DB;
	await ensureInit(db);
	const rows: Row[] = [];
	for (let at = 0; at < uris.length; at += PART) {
		const part = uris.slice(at, at + PART);
		const { results } = await db
			.prepare(
				`SELECT r.uri, r.did, r.rkey, r.cid, r.record FROM ${table} r
				WHERE r.uri IN (${part.map(() => '?').join(', ')}) ${visible ? `AND ${visibleRecordSql('r')}` : ''}`
			)
			.bind(...part)
			.all<Row>();
		rows.push(...results);
	}
	return rows;
}

function submissionsFrom(rows: Row[]): Ref<SubmissionRecord>[] {
	return rows.flatMap((row) => {
		const parsed = parseSubmission({ uri: row.uri, value: JSON.parse(row.record) as unknown });
		return parsed ? [parsed] : [];
	});
}

export function liveIndex(): Index {
	const repos = publicRepos();
	return {
		async events(uris) {
			const found = new Map<string, EventFacts | null>();
			const rows = await rowsByUri(EVENTS, uris, false);
			for (const row of rows) found.set(row.uri, factsOf(row.uri, JSON.parse(row.record), row.cid));
			// Not indexed yet, or never: asked of the author's own repository.
			await Promise.all(
				uris
					.filter((uri) => !found.has(uri))
					.map(async (uri) => {
						const record = await repos.get(uri);
						found.set(uri, record ? factsOf(uri, record.value, record.cid) : null);
					})
			);
			return found;
		},
		async submissionsTo(calendar) {
			await ensureInit(env.DB);
			const { results } = await env.DB.prepare(
				`SELECT r.uri, r.did, r.rkey, r.cid, r.record FROM ${SUBMISSIONS} r
				WHERE json_extract(r.record, '$.calendar') = ? AND ${visibleRecordSql('r')}
				ORDER BY r.time_us DESC LIMIT 500`
			)
				.bind(calendar)
				.all<Row>();
			return submissionsFrom(results);
		},
		notify: (uri) => notifyIndex(uri),
		cards: (uris) => eventCards(uris),
		upcomingBy: (did, from) => upcomingEventsOf(did, from),
		async names(dids) {
			const found = new Map<string, { handle?: string; name?: string }>();
			if (dids.length === 0) return found;
			// Names are a nicety: a page that can't read them shows DIDs.
			const profiles = await profilesOf(env.DB, [...new Set(dids)]).catch(() => ({}));
			for (const [did, entries] of Object.entries(profiles)) {
				const entry = entries[0];
				const value = (entries.find((e) => e.value && typeof e.value === 'object')?.value ??
					{}) as { displayName?: unknown };
				found.set(did, {
					...(entry?.handle ? { handle: entry.handle } : {}),
					...(typeof value.displayName === 'string' && value.displayName
						? { name: value.displayName }
						: {})
				});
			}
			return found;
		}
	};
}

/** Event cards for a page, from the index only, and only those moderation leaves visible. */
export async function eventCards(uris: readonly string[]): Promise<Map<string, FlatEventRecord>> {
	const cards = new Map<string, FlatEventRecord>();
	for (const row of await rowsByUri(EVENTS, uris, true)) {
		const card = flattenEventRecord({
			uri: row.uri,
			did: row.did,
			rkey: row.rkey,
			cid: row.cid ?? undefined,
			value: JSON.parse(row.record)
		} as never);
		if (card) cards.set(row.uri, card);
	}
	return cards;
}

/** A person's events from `from` on, soonest first, for them to pick one to submit. */
export async function upcomingEventsOf(did: string, from: string): Promise<FlatEventRecord[]> {
	const response = await listAuthoredEventsFromContrail(getServerClient(env.DB), {
		actor: did as ActorIdentifier,
		sort: 'startsAt',
		order: 'asc',
		startsAtMin: from,
		limit: 50
	});
	return response ? flattenEventRecords(response.records) : [];
}

/** An account writing its own records through `handle`, which `scope` was granted to. Only a
 *  person's own sign-in makes their calendar inbox. */
function accountActs(
	did: string,
	handle: CallerSession['handle'],
	scope: string,
	person: boolean
): AccountActs {
	return {
		did,
		mayWrite: (collection) => collection === NSID.submission && grantsSubmissionWrites(scope),
		async put(collection, rkey, record) {
			const answer = await xrpc(handle, 'com.atproto.repo.putRecord', {
				body: { repo: did, collection, rkey, record }
			});
			return typeof answer.uri === 'string' ? answer.uri : `at://${did}/${collection}/${rkey}`;
		},
		async remove(collection, rkey) {
			await xrpc(handle, 'com.atproto.repo.deleteRecord', {
				body: { repo: did, collection, rkey }
			});
		},
		inbox: {
			make: person && grantsOwnInbox(scope, did, ['create']),
			note: grantsInboxWrites(scope, [NSID.note])
		},
		async makeInbox() {
			try {
				await xrpc(handle, 'com.atproto.space.createSpace', {
					body: {
						spaceType: NSID.inbox,
						skey: 'self',
						policy: { $type: 'com.atproto.memberspace.policy', publicWrite: true }
					}
				});
			} catch (e) {
				if (!(e instanceof XrpcError && e.error === 'SpaceAlreadyExists')) throw e;
			}
			const found = await xrpc(handle, 'com.atproto.space.getSpace', {
				query: { space: calendarInbox(did) }
			});
			return isInboxPolicy(found.policy);
		},
		async writeInbox(account, collection, record) {
			const answer = await xrpc(handle, 'com.atproto.space.createRecord', {
				body: { space: calendarInbox(account), repo: did, collection, record }
			});
			if (typeof answer.uri !== 'string') throw new Error('createRecord returned no URI');
			return answer.uri;
		}
	};
}

/** Calendar inboxes read with the person's own access: a space credential from their own server,
 *  which each inbox's authority gives only to whom it lets read, as far as their sign-in
 *  reaches. */
export function inboxReader(caller: CallerSession): InboxReader {
	return {
		async records(account, from) {
			if (!grantsInboxRead(caller.scope, account, caller.did)) return [];
			return inboxRecordsFrom(caller, calendarInbox(account), from);
		}
	};
}

/** A group's own calendar inbox read as the group, through its shared session, for someone the
 *  caller has let see the group's submissions; `null` where it has no shared session, or one that
 *  can't read its inbox. */
export async function groupInboxReader(group: string): Promise<InboxReader | null> {
	const inbox = (await sharedSession(group))?.ownInbox;
	return inbox
		? { records: async (account, from) => (account === group ? inbox.records(from) : []) }
		: null;
}

/** The group at its host's origin, as a person's own acts there take it: only at a group host
 *  this site asks, as lib/groups/members.remote.ts does. */
async function groupAt(did: string): Promise<GroupAt> {
	const resolved = await resolveGroup(did);
	const origin = resolved ? groups().allowedOrigin(resolved.pds) : null;
	if (!resolved || !origin) throw new Error('the group is not at a host this site asks');
	return { did: resolved.did, origin };
}

/** The person asking, acting through their own sign-in. */
export function personActs(caller: CallerSession): PersonActs {
	const person = groups().person(caller);
	return {
		...accountActs(caller.did, caller.handle, caller.scope, true),
		async requestJoin(group) {
			// Their confirmation is written once they are let in, by `confirm`.
			const { status } = await person.requestJoin(await groupAt(group), { confirm: false });
			return status === 'admitted' ? 'joined' : 'pending';
		},
		async joinWaiting(group) {
			if (!holdsRpc(caller.scope, JOIN_REQUEST_NSID)) return null;
			return (await person.getJoinRequest(await groupAt(group))) !== null;
		},
		async confirm(group) {
			try {
				await confirmMembership(caller, await groupAt(group));
			} catch (e) {
				console.warn(`[calendars] a confirmation not written: ${errorKind(e)}`);
			}
		}
	};
}

/** A group the person posts as, acting through the session they approved for it at its group host
 *  (lib/groups), which writes in the group's own repository. What it may write is the scope the
 *  host granted that session, which the host narrowed to the approving member's roles: the same
 *  404 as the group's own pages when the person holds no working link to it. */
export async function groupActs(groupDid: string, personDid: string): Promise<AccountActs> {
	const writer = await requireGroupWriter(groupDid, personDid);
	const session = await groupSession(groupDid, personDid);
	const scope = session ? (await session.getTokenInfo(false)).scope : '';
	return accountActs(groupDid, writer.handle, scope, false);
}

/** What a group's calendar inbox takes, asked of its host as the group, through its shared session:
 *  only the group may ask whether it keeps one, since the space is read by nobody else. A group
 *  with no shared session here, or a person, keeps none as far as this site can tell, and answers
 *  to it are held by the app. */
async function groupInbox(account: string): Promise<string[] | null> {
	const inbox = (await sharedSession(account))?.ownInbox;
	return inbox ? inbox.takes() : null;
}

export function liveDeps(): CalendarDeps {
	return {
		now: () => new Date(),
		repos: publicRepos(),
		index: liveIndex(),
		state: d1AppState(calendarsDb),
		inboxes: inboxBacked({
			held: d1Inboxes(calendarsDb),
			venue: sharedSession,
			groupInbox,
			now: () => new Date()
		}),
		locks: d1Locks(calendarsDb),
		venue: sharedSession,
		tid: () => TID.now()
	};
}
