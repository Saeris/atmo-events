import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CALENDAR_SCHEMA } from './schema';

describe('shared calendars’ tables', () => {
	it('are the tables the migration creates in the deployed database', () => {
		const migration = readFileSync(
			new URL('../../../../migrations/calendars/0001_calendars.sql', import.meta.url),
			'utf8'
		);
		const statements = migration
			// A checkout with Windows line endings has them in the file and never in the code, where a
			// template literal reads each as a plain line feed.
			.replace(/\r\n/g, '\n')
			.split('\n')
			.filter((line) => !line.startsWith('--'))
			.join('\n')
			.split(';')
			.map((sql) => sql.trim())
			.filter(Boolean);
		expect(statements).toEqual([...CALENDAR_SCHEMA]);
	});
});
