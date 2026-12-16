// What atmo itself holds, read from the local databases its dev server keeps in the sandbox
// (ATMO_STATE_DIR): shared calendars' own database (CALENDARS_DB), where atmo keeps the shared
// group sessions and the private answers no inbox takes yet. Read only, beside the running dev
// server.
import type { JsonWebKey } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { ATMO_STATE_DIR } from './sandbox.ts';

const D1 = join(
	fileURLToPath(new URL('../..', import.meta.url)),
	ATMO_STATE_DIR,
	'v3/d1/miniflare-D1DatabaseObject'
);

/** The rows of `sql` in whichever of atmo's local databases holds `table`; none while no database
 *  does, as atmo makes its calendar tables the first time a calendars request needs them. */
function rows(table: string, sql: string, ...params: string[]): Record<string, unknown>[] {
	if (!existsSync(D1)) return [];
	for (const file of readdirSync(D1).filter((name) => name.endsWith('.sqlite'))) {
		const db = new DatabaseSync(join(D1, file), { readOnly: true });
		try {
			const made = db
				.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
				.get(table);
			if (made) return db.prepare(sql).all(...params) as Record<string, unknown>[];
		} finally {
			db.close();
		}
	}
	return [];
}

/** The submissions named in one of the tables atmo keeps private answers in: its declines, staff's
 *  notes beside them, and submitters' notes to staff. */
export function heldByAtmo(
	table: 'calendar_declines' | 'calendar_decline_notes' | 'calendar_messages'
): string[] {
	return rows(table, `SELECT submission FROM ${table}`).map((row) => String(row.submission));
}

/** The people whose own calendar inbox atmo made, or found, through their own sign-in when they
 *  first submitted. */
export function inboxesMade(): string[] {
	return rows('calendar_inboxes', 'SELECT account FROM calendar_inboxes').map((row) =>
		String(row.account)
	);
}

/** A group's shared session as atmo keeps it: who approved it, the scope the host granted, and the
 *  OAuth client's stored session, its tokens and DPoP key. */
export interface HeldSession {
	authorisedBy: string;
	scope: string;
	session: {
		dpopKey: JsonWebKey & { kid?: string; alg?: string };
		tokenSet: { access_token: string; refresh_token?: string; aud: string; scope: string };
	};
}

export function sharedSessionOf(group: string): HeldSession | undefined {
	const [row] = rows(
		'calendar_shared_sessions',
		'SELECT authorised_by, scope, session FROM calendar_shared_sessions WHERE group_did = ?',
		group
	);
	if (!row) return undefined;
	return {
		authorisedBy: String(row.authorised_by),
		scope: String(row.scope),
		session: JSON.parse(String(row.session)) as HeldSession['session']
	};
}
