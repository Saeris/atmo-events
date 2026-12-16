// The app-held state in shared calendars' own database (./schema.ts, ./calendars-db.ts), and the
// locks that serialise writes. Each store opens the database when it is first asked something, so
// making one opens nothing.
import type { Invite } from 'calendars/invites';
import type { AppState, Locks, StoredInvite } from './deps';
import { TABLES } from './schema';

/** Opens the database: `calendarsDb` (./calendars-db.ts) live, a test's own otherwise. */
export type OpenDb = () => Promise<D1Database>;

interface InviteRow {
	id: string;
	group_did: string;
	roles: string;
	calendar: string | null;
	created_by: string;
	created_at: string;
	expires_at: string;
	max_uses: number;
	uses: number;
	for_dids: string | null;
	revoked_at: string | null;
	revoked_by: string | null;
}

function toInvite(row: InviteRow): StoredInvite {
	const invite: Invite = {
		// The rules never read it, and it is never stored.
		code: '',
		roles: JSON.parse(row.roles) as string[],
		...(row.calendar ? { calendar: row.calendar } : {}),
		createdBy: row.created_by,
		createdAt: row.created_at,
		expiresAt: row.expires_at,
		maxUses: Number(row.max_uses),
		uses: Number(row.uses),
		...(row.for_dids ? { for: JSON.parse(row.for_dids) as string[] } : {}),
		...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
		...(row.revoked_by ? { revokedBy: row.revoked_by } : {})
	};
	return { id: row.id, group: row.group_did, invite };
}

/** D1 binds at most 100 values to one statement. */
const PART = 90;

/** What the app holds of the private side of submissions where the parties' own inboxes can't hold
 *  it (./inboxes.ts), and which people have a calendar inbox it made or found. */
export interface HeldInboxes {
	declined(calendar: string): Promise<string[]>;
	declinedOf(submissions: readonly string[]): Promise<string[]>;
	/** Staff's notes beside the declines the app holds, by submission. */
	declineNotes(submissions: readonly string[]): Promise<Map<string, string>>;
	/** False when it was declined already. */
	decline(row: {
		submission: string;
		calendar: string;
		group: string;
		by: string;
		at: string;
		note?: string;
	}): Promise<boolean>;
	messages(submissions: readonly string[]): Promise<Map<string, string>>;
	saveMessage(row: {
		submission: string;
		calendar: string;
		author: string;
		body: string;
		at: string;
	}): Promise<void>;
	forgetMessage(submission: string): Promise<void>;
	/** Whether the app made or found the person's calendar inbox through their own sign-in. */
	hasInbox(account: string): Promise<boolean>;
	keepInbox(account: string, at: string): Promise<void>;
}

/** Declines, staff's notes beside them and submitters' notes to staff, held by the app where
 *  inboxes can't hold them (./inboxes.ts). */
export function d1Inboxes(open: OpenDb): HeldInboxes {
	/** Each submission's `body` in `table`, read in parts. */
	const bodies = async (table: string, submissions: readonly string[]) => {
		const found = new Map<string, string>();
		if (submissions.length === 0) return found;
		const db = await open();
		for (let at = 0; at < submissions.length; at += PART) {
			const part = submissions.slice(at, at + PART);
			const { results } = await db
				.prepare(
					`SELECT submission, body FROM ${table}
					WHERE submission IN (${part.map(() => '?').join(', ')})`
				)
				.bind(...part)
				.all<{ submission: string; body: string }>();
			for (const row of results) found.set(row.submission, row.body);
		}
		return found;
	};
	return {
		async declined(calendar) {
			const db = await open();
			const { results } = await db
				.prepare(`SELECT submission FROM ${TABLES.declines} WHERE calendar = ?`)
				.bind(calendar)
				.all<{ submission: string }>();
			return results.map((row) => row.submission);
		},
		async declinedOf(submissions) {
			const found: string[] = [];
			if (submissions.length === 0) return found;
			const db = await open();
			for (let at = 0; at < submissions.length; at += PART) {
				const part = submissions.slice(at, at + PART);
				const { results } = await db
					.prepare(
						`SELECT submission FROM ${TABLES.declines}
						WHERE submission IN (${part.map(() => '?').join(', ')})`
					)
					.bind(...part)
					.all<{ submission: string }>();
				found.push(...results.map((row) => row.submission));
			}
			return found;
		},
		declineNotes: (submissions) => bodies(TABLES.declineNotes, submissions),
		async decline({ submission, calendar, group, by, at, note }) {
			const db = await open();
			const result = await db
				.prepare(
					`INSERT INTO ${TABLES.declines} (submission, calendar, group_did, declined_by, declined_at)
					VALUES (?, ?, ?, ?, ?) ON CONFLICT(submission) DO NOTHING`
				)
				.bind(submission, calendar, group, by, at)
				.run();
			const declined = Number(result.meta.changes) === 1;
			if (declined && note) {
				await db
					.prepare(`INSERT INTO ${TABLES.declineNotes} (submission, body) VALUES (?, ?)`)
					.bind(submission, note)
					.run();
			}
			return declined;
		},
		messages: (submissions) => bodies(TABLES.messages, submissions),
		async saveMessage({ submission, calendar, author, body, at }) {
			const db = await open();
			await db
				.prepare(
					`INSERT INTO ${TABLES.messages} (submission, calendar, author, body, created_at)
					VALUES (?, ?, ?, ?, ?) ON CONFLICT(submission) DO NOTHING`
				)
				.bind(submission, calendar, author, body, at)
				.run();
		},
		async forgetMessage(submission) {
			const db = await open();
			await db
				.prepare(`DELETE FROM ${TABLES.messages} WHERE submission = ?`)
				.bind(submission)
				.run();
		},
		async hasInbox(account) {
			const db = await open();
			const row = await db
				.prepare(`SELECT account FROM ${TABLES.inboxes} WHERE account = ?`)
				.bind(account)
				.first<{ account: string }>();
			return row !== null;
		},
		async keepInbox(account, at) {
			const db = await open();
			await db
				.prepare(
					`INSERT INTO ${TABLES.inboxes} (account, made_at) VALUES (?, ?)
					ON CONFLICT(account) DO NOTHING`
				)
				.bind(account, at)
				.run();
		}
	};
}

export function d1AppState(open: OpenDb): AppState {
	return {
		async blocked(group) {
			const db = await open();
			const { results } = await db
				.prepare(`SELECT subject FROM ${TABLES.blocks} WHERE group_did = ? ORDER BY blocked_at`)
				.bind(group)
				.all<{ subject: string }>();
			return results.map((row) => row.subject);
		},
		async block({ group, subject, by, at }) {
			const db = await open();
			await db
				.prepare(
					`INSERT INTO ${TABLES.blocks} (group_did, subject, blocked_by, blocked_at)
					VALUES (?, ?, ?, ?) ON CONFLICT(group_did, subject) DO NOTHING`
				)
				.bind(group, subject, by, at)
				.run();
		},
		async unblock(group, subject) {
			const db = await open();
			await db
				.prepare(`DELETE FROM ${TABLES.blocks} WHERE group_did = ? AND subject = ?`)
				.bind(group, subject)
				.run();
		},
		async addInvite({ id, codeHash, group, invite }) {
			const db = await open();
			await db
				.prepare(
					`INSERT INTO ${TABLES.invites} (id, code_hash, group_did, roles, calendar, created_by,
						created_at, expires_at, max_uses, uses, for_dids)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
				)
				.bind(
					id,
					codeHash,
					group,
					JSON.stringify(invite.roles),
					invite.calendar ?? null,
					invite.createdBy,
					invite.createdAt,
					invite.expiresAt,
					invite.maxUses,
					invite.for ? JSON.stringify(invite.for) : null
				)
				.run();
		},
		async inviteByHash(codeHash) {
			const db = await open();
			const row = await db
				.prepare(`SELECT * FROM ${TABLES.invites} WHERE code_hash = ?`)
				.bind(codeHash)
				.first<InviteRow>();
			return row ? toInvite(row) : null;
		},
		async inviteById(id) {
			const db = await open();
			const row = await db
				.prepare(`SELECT * FROM ${TABLES.invites} WHERE id = ?`)
				.bind(id)
				.first<InviteRow>();
			return row ? toInvite(row) : null;
		},
		async invites(group) {
			const db = await open();
			const { results } = await db
				.prepare(`SELECT * FROM ${TABLES.invites} WHERE group_did = ? ORDER BY created_at DESC`)
				.bind(group)
				.all<InviteRow>();
			return results.map(toInvite);
		},
		async revokeInvite(id, by, at) {
			const db = await open();
			await db
				.prepare(
					`UPDATE ${TABLES.invites} SET revoked_at = ?, revoked_by = ?
					WHERE id = ? AND revoked_at IS NULL`
				)
				.bind(at, by, id)
				.run();
		},
		async useInvite(id) {
			const db = await open();
			const result = await db
				.prepare(
					`UPDATE ${TABLES.invites} SET uses = uses + 1
					WHERE id = ? AND revoked_at IS NULL AND (max_uses = 0 OR uses < max_uses)`
				)
				.bind(id)
				.run();
			return Number(result.meta.changes) === 1;
		}
	};
}

/** How long one holder keeps a lock at most, should it never let go: longer than any write it
 *  serialises takes. */
export const LOCK_LEASE_MS = 30_000;
/** How long a request waits for a lock before giving up. */
export const LOCK_WAIT_MS = 10_000;

export class LockBusy extends Error {
	constructor(readonly key: string) {
		super(`${key} is busy`);
		this.name = 'LockBusy';
	}
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A lease in D1, which runs one statement at a time, so taking it is one atomic upsert that
 *  succeeds only for a free or lapsed key. A Worker's isolates share nothing else that is
 *  consistent. */
export function d1Locks(open: OpenDb, clock: () => number = Date.now): Locks {
	return {
		async run(key, run) {
			const db = await open();
			const holder = crypto.randomUUID();
			const giveUp = clock() + LOCK_WAIT_MS;
			for (let attempt = 0; ; attempt++) {
				const now = clock();
				const taken = await db
					.prepare(
						`INSERT INTO ${TABLES.locks} (key, holder, until) VALUES (?, ?, ?)
						ON CONFLICT(key) DO UPDATE SET holder = excluded.holder, until = excluded.until
						WHERE ${TABLES.locks}.until < ?`
					)
					.bind(key, holder, now + LOCK_LEASE_MS, now)
					.run();
				if (Number(taken.meta.changes) === 1) break;
				if (clock() >= giveUp) throw new LockBusy(key);
				await pause(Math.min(50 * 2 ** attempt, 500));
			}
			try {
				return await run();
			} finally {
				await db
					.prepare(`DELETE FROM ${TABLES.locks} WHERE key = ? AND holder = ?`)
					.bind(key, holder)
					.run()
					.catch((e) => console.warn(`[calendars] the lock on ${key} lapses on its own:`, e));
			}
		}
	};
}

/** Within one process, for tests. */
export function memoryLocks(): Locks {
	const tails = new Map<string, Promise<unknown>>();
	return {
		run(key, run) {
			const before = tails.get(key) ?? Promise.resolve();
			const mine = before.then(run, run);
			tails.set(
				key,
				mine.catch(() => {})
			);
			return mine;
		}
	};
}
