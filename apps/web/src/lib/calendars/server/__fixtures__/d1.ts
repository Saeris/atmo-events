// A D1 binding over real SQLite, enough for the calendar tables: prepare, bind, run, all and first.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export function sqliteD1(): { db: D1Database; close: () => void } {
	const sqlite = new DatabaseSync(':memory:');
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
