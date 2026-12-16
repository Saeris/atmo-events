// A D1 binding over real SQLite, with shared calendars' tables as the migration makes them, enough
// for the calendar stores: prepare, bind, run, all and first.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { CALENDAR_SCHEMA } from '../schema';

export function sqliteD1(): { db: D1Database; close: () => void } {
	const sqlite = new DatabaseSync(':memory:');
	for (const sql of CALENDAR_SCHEMA) sqlite.exec(sql);
	const prepare = (sql: string, params: SQLInputValue[] = []): D1PreparedStatement =>
		({
			bind: (...values: SQLInputValue[]) => prepare(sql, values),
			run: async () => {
				const { changes } = sqlite.prepare(sql).run(...params);
				return { success: true, results: [], meta: { changes: Number(changes) } };
			},
			all: async () => ({
				success: true,
				results: sqlite.prepare(sql).all(...params),
				meta: { changes: 0 }
			}),
			first: async () => sqlite.prepare(sql).get(...params) ?? null
		}) as unknown as D1PreparedStatement;
	return { db: { prepare } as unknown as D1Database, close: () => sqlite.close() };
}
