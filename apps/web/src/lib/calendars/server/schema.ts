// The tables shared calendars add to the app's database, made the first time a calendars request
// needs them, as the groups' own table is (lib/groups/server/declared.ts): `CREATE … IF NOT
// EXISTS`, so each statement is safe to run again, and only while calendars are on. Everything here
// is state the app holds instead of a record: what must not be public (declines and staff's notes
// beside them, messages to staff, blocks) where the parties' own inboxes can't hold it, which
// accounts have a calendar inbox the app made or found, what is a bearer secret (invites, kept only
// as a hash of their code), the shared group sessions, and the locks that serialise writes to one
// calendar or one invite.

export const TABLES = {
	sessions: 'calendar_shared_sessions',
	declines: 'calendar_declines',
	declineNotes: 'calendar_decline_notes',
	messages: 'calendar_messages',
	inboxes: 'calendar_inboxes',
	blocks: 'calendar_blocks',
	invites: 'calendar_invites',
	locks: 'calendar_locks'
} as const;

const STATEMENTS = [
	// One per group. `session` is the OAuth client's stored session (its tokens and DPoP key), never
	// sent to a browser. `expires_at` is 90 days from the last store, as a group host keeps a grant
	// 90 days from its last refresh.
	`CREATE TABLE IF NOT EXISTS ${TABLES.sessions} (
		group_did TEXT PRIMARY KEY,
		session TEXT NOT NULL,
		authorised_by TEXT NOT NULL,
		authorised_at TEXT NOT NULL,
		scope TEXT NOT NULL,
		expires_at TEXT NOT NULL
	)`,
	// The primary key is what makes a submission declined once only.
	`CREATE TABLE IF NOT EXISTS ${TABLES.declines} (
		submission TEXT PRIMARY KEY,
		calendar TEXT NOT NULL,
		group_did TEXT NOT NULL,
		declined_by TEXT NOT NULL,
		declined_at TEXT NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS idx_calendar_declines_calendar ON ${TABLES.declines}(calendar)`,
	// Staff's note to a submitter, written beside a decline the app holds.
	`CREATE TABLE IF NOT EXISTS ${TABLES.declineNotes} (
		submission TEXT PRIMARY KEY,
		body TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS ${TABLES.messages} (
		submission TEXT PRIMARY KEY,
		calendar TEXT NOT NULL,
		author TEXT NOT NULL,
		body TEXT NOT NULL,
		created_at TEXT NOT NULL
	)`,
	// A person's calendar inbox, made or found by the app through their own sign-in when they
	// submitted: nobody else can ask their server whether they have one, and an owner's answer
	// written into one that isn't there would reach nobody.
	`CREATE TABLE IF NOT EXISTS ${TABLES.inboxes} (
		account TEXT PRIMARY KEY,
		made_at TEXT NOT NULL
	)`,
	// An owner's block list: one row per account it blocked from submitting to any of its calendars.
	`CREATE TABLE IF NOT EXISTS ${TABLES.blocks} (
		group_did TEXT NOT NULL,
		subject TEXT NOT NULL,
		blocked_by TEXT NOT NULL,
		blocked_at TEXT NOT NULL,
		PRIMARY KEY (group_did, subject)
	)`,
	// `id` names an invite to the people who manage it; `code_hash` finds it from a link. The code
	// itself is never stored.
	`CREATE TABLE IF NOT EXISTS ${TABLES.invites} (
		id TEXT PRIMARY KEY,
		code_hash TEXT NOT NULL UNIQUE,
		group_did TEXT NOT NULL,
		roles TEXT NOT NULL,
		calendar TEXT,
		created_by TEXT NOT NULL,
		created_at TEXT NOT NULL,
		expires_at TEXT NOT NULL,
		max_uses INTEGER NOT NULL,
		uses INTEGER NOT NULL DEFAULT 0,
		for_dids TEXT,
		revoked_at TEXT,
		revoked_by TEXT
	)`,
	`CREATE INDEX IF NOT EXISTS idx_calendar_invites_group ON ${TABLES.invites}(group_did)`,
	// A lease: whoever holds `key` until `until` (ms since the epoch) runs alone.
	`CREATE TABLE IF NOT EXISTS ${TABLES.locks} (
		key TEXT PRIMARY KEY,
		holder TEXT NOT NULL,
		until INTEGER NOT NULL
	)`
];

const ready = new WeakMap<object, Promise<void>>();

/** Once per database and isolate. A failure is tried again on the next request. */
export function ensureCalendarSchema(db: D1Database): Promise<void> {
	let made = ready.get(db);
	if (!made) {
		made = (async () => {
			for (const statement of STATEMENTS) await db.prepare(statement).run();
		})().catch((e) => {
			ready.delete(db);
			throw e;
		});
		ready.set(db, made);
	}
	return made;
}
