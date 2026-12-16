import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ dev: false }));
vi.mock('$app/env', () => ({
	get dev() {
		return state.dev;
	}
}));

const batch = vi.fn(async () => []);
const prepare = vi.fn((sql: string) => ({ sql }));
const db = { batch, prepare } as unknown as D1Database;

const ON = { GROUP_HOST_URL: 'https://host.example', CALENDARS: 'true' };

/** A fresh copy of the module, which remembers that it made the tables, with its own settings. */
async function load(settings: Record<string, unknown> = ON, binding: D1Database | undefined = db) {
	vi.resetModules();
	const { env } = await import('cloudflare:workers');
	Object.assign(env, settings, { CALENDARS_DB: binding });
	return import('./calendars-db');
}

beforeEach(() => vi.clearAllMocks());

describe('shared calendars’ database', () => {
	it('is never created or altered by the deployed Worker', async () => {
		state.dev = false;
		const { calendarsDb } = await load();
		expect(await calendarsDb()).toBe(db);
		expect(prepare).not.toHaveBeenCalled();
		expect(batch).not.toHaveBeenCalled();
	});

	it('gets its tables on first use in development, once', async () => {
		state.dev = true;
		const { calendarsDb } = await load();
		await calendarsDb();
		await calendarsDb();
		expect(batch).toHaveBeenCalledOnce();
		const made = prepare.mock.calls.map(([sql]) => sql.split('(')[0]!.trim());
		expect(made).toHaveLength(10);
		expect(made.every((sql) => /^CREATE (TABLE|INDEX) IF NOT EXISTS /.test(sql))).toBe(true);
	});

	it('fails when it is not bound, rather than standing in something else', async () => {
		state.dev = false;
		const { calendarsDb } = await load(ON, null as never);
		await expect(calendarsDb()).rejects.toThrow('CALENDARS_DB is not bound');
	});

	// Calendars off must leave the app as it was: their database is bound in every deployment, so
	// the one way to it refuses, in development too, before it touches the binding.
	it('is never opened with calendars off, nor its tables made', async () => {
		for (const dev of [false, true]) {
			state.dev = dev;
			const { calendarsDb } = await load({ GROUP_HOST_URL: 'https://host.example' });
			await expect(calendarsDb()).rejects.toThrow('shared calendars are off');
		}
		expect(prepare).not.toHaveBeenCalled();
		expect(batch).not.toHaveBeenCalled();
	});
});
