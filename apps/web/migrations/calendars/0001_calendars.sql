-- Shared calendars' app-held state, for the CALENDARS_DB database, and nothing else: the shared
-- group sessions (tokens and DPoP keys), declines, notes, blocks, invites (only a hash of each
-- code) and the locks that serialise writes.
-- The same statements as CALENDAR_SCHEMA in src/lib/calendars/server/schema.ts; a test keeps the
-- two the same.
-- Apply before deploying: wrangler d1 migrations apply atmo-events-calendars --remote
CREATE TABLE IF NOT EXISTS calendar_shared_sessions (
	group_did TEXT PRIMARY KEY,
	session TEXT NOT NULL,
	authorised_by TEXT NOT NULL,
	authorised_at TEXT NOT NULL,
	scope TEXT NOT NULL,
	expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_declines (
	submission TEXT PRIMARY KEY,
	calendar TEXT NOT NULL,
	group_did TEXT NOT NULL,
	declined_by TEXT NOT NULL,
	declined_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_calendar_declines_calendar ON calendar_declines (calendar);
CREATE TABLE IF NOT EXISTS calendar_decline_notes (
	submission TEXT PRIMARY KEY,
	body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_messages (
	submission TEXT PRIMARY KEY,
	calendar TEXT NOT NULL,
	author TEXT NOT NULL,
	body TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_inboxes (
	account TEXT PRIMARY KEY,
	made_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_blocks (
	group_did TEXT NOT NULL,
	subject TEXT NOT NULL,
	blocked_by TEXT NOT NULL,
	blocked_at TEXT NOT NULL,
	PRIMARY KEY (group_did, subject)
);
CREATE TABLE IF NOT EXISTS calendar_invites (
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
);
CREATE INDEX IF NOT EXISTS idx_calendar_invites_group ON calendar_invites (group_did);
CREATE TABLE IF NOT EXISTS calendar_locks (
	key TEXT PRIMARY KEY,
	holder TEXT NOT NULL,
	until INTEGER NOT NULL
);
