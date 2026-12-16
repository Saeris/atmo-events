import { env } from 'cloudflare:workers';
import { dev } from '$app/env';
import { calendarsEnabled } from './enabled';
import { CALENDAR_SCHEMA } from './schema';

let created: Promise<unknown> | undefined;

/** Shared calendars' own database, and the only way to it: with calendars off it is never opened,
 *  so nothing reads or writes it. Deployed, its tables come from migrations/calendars and the
 *  Worker never creates or alters them; a missing table fails every calendars request rather than
 *  being made on the fly. Under `pnpm dev` and in the Terrarium sandbox the tables are created in
 *  the local database on first use, as the invite links' are (lib/private-events/server). */
export async function calendarsDb(): Promise<D1Database> {
	if (!calendarsEnabled()) throw new Error('shared calendars are off');
	const db = env.CALENDARS_DB;
	if (!db) throw new Error('CALENDARS_DB is not bound');
	if (dev) {
		created ??= db.batch(CALENDAR_SCHEMA.map((sql) => db.prepare(sql))).catch((e) => {
			created = undefined;
			throw e;
		});
		await created;
	}
	return db;
}
