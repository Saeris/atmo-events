import { afterEach, describe, expect, it } from 'vitest';
import type { Invite } from 'calendars/invites';
import { sqliteD1 } from './__fixtures__/d1';
import { d1AppState, d1Inboxes, d1Locks, LOCK_LEASE_MS, LockBusy, LOCK_WAIT_MS } from './state';

/**
 * The app holds what must not be a public record, and the database's own keys and atomic updates
 * are what keep it answered once and used no more than allowed, across every isolate of the Worker.
 */

const closers: (() => void)[] = [];
afterEach(() => {
	for (const close of closers.splice(0)) close();
});

/** A fresh database with the migration's tables, as the stores open it. */
function database() {
	const { db, close } = sqliteD1();
	closers.push(close);
	return async () => db;
}

const INVITE: Invite = {
	code: '',
	roles: ['bar'],
	createdBy: 'did:plc:staff',
	createdAt: '2026-12-01T12:00:00.000Z',
	expiresAt: '2026-12-02T12:00:00.000Z',
	maxUses: 2,
	uses: 0
};

describe('declines', () => {
	it('are recorded once: a second decline of the same submission is refused by the key', async () => {
		const state = d1Inboxes(database());
		const row = {
			submission: 'at://did:plc:host/community.lexicon.calendar.submission/a',
			calendar: 'at://did:plc:venue/community.lexicon.calendar.calendar/main',
			group: 'did:plc:venue',
			by: 'did:plc:staff',
			at: '2026-12-01T12:00:00.000Z'
		};

		expect(await state.decline(row)).toBe(true);
		expect(await state.decline({ ...row, by: 'did:plc:owner' })).toBe(false);
		expect(await state.declined(row.calendar)).toEqual([row.submission]);
	});

	it('are read back by the submitter among their own submissions alone, so one account never learns of a decline sent to another', async () => {
		const state = d1Inboxes(database());
		const of = (did: string, rkey: string) =>
			`at://${did}/community.lexicon.calendar.submission/${rkey}`;
		const row = (submission: string) => ({
			submission,
			calendar: 'at://did:plc:venue/community.lexicon.calendar.calendar/main',
			group: 'did:plc:venue',
			by: 'did:plc:staff',
			at: '2026-12-01T12:00:00.000Z'
		});
		await state.decline(row(of('did:plc:host', 'a')));
		await state.decline(row(of('did:plc:other', 'b')));

		expect(await state.declinedOf([of('did:plc:host', 'a'), of('did:plc:host', 'c')])).toEqual([
			of('did:plc:host', 'a')
		]);
		expect(await state.declinedOf([])).toEqual([]);
	});
});

describe('the block list', () => {
	it("is each owner's own, holds an account once however often it is blocked, and forgets it when unblocked", async () => {
		const state = d1AppState(database());
		const row = {
			group: 'did:plc:venue',
			subject: 'did:plc:host',
			by: 'did:plc:staff',
			at: '2026-12-01T12:00:00.000Z'
		};
		await state.block(row);
		await state.block({ ...row, by: 'did:plc:owner' });

		expect(await state.blocked('did:plc:venue')).toEqual(['did:plc:host']);
		expect(await state.blocked('did:plc:elsewhere')).toEqual([]);
		await state.unblock('did:plc:venue', 'did:plc:host');
		expect(await state.blocked('did:plc:venue')).toEqual([]);
	});
});

describe('messages to staff', () => {
	it('are forgotten once their submission is withdrawn, and only that one', async () => {
		const state = d1Inboxes(database());
		const of = (rkey: string) => `at://did:plc:host/community.lexicon.calendar.submission/${rkey}`;
		const row = (rkey: string) => ({
			submission: of(rkey),
			calendar: 'at://did:plc:venue/community.lexicon.calendar.calendar/main',
			author: 'did:plc:host',
			body: `Note ${rkey}`,
			at: '2026-12-01T12:00:00.000Z'
		});
		await state.saveMessage(row('a'));
		await state.saveMessage(row('b'));

		await state.forgetMessage(of('a'));

		expect(await state.messages([of('a'), of('b')])).toEqual(new Map([[of('b'), 'Note b']]));
	});
});

describe('invites', () => {
	it('are found by the hash of their code, and counted no further than their limit', async () => {
		const state = d1AppState(database());
		await state.addInvite({ id: 'i1', codeHash: 'h1', group: 'did:plc:venue', invite: INVITE });

		expect((await state.inviteByHash('h1'))?.invite).toEqual(INVITE);
		expect(await state.useInvite('i1')).toBe(true);
		expect(await state.useInvite('i1')).toBe(true);
		expect(await state.useInvite('i1')).toBe(false);
		expect((await state.inviteById('i1'))?.invite.uses).toBe(2);
	});

	it('count no use once revoked', async () => {
		const state = d1AppState(database());
		await state.addInvite({ id: 'i1', codeHash: 'h1', group: 'did:plc:venue', invite: INVITE });
		await state.revokeInvite('i1', 'did:plc:owner', '2026-12-01T13:00:00.000Z');

		expect(await state.useInvite('i1')).toBe(false);
		expect((await state.inviteById('i1'))?.invite).toMatchObject({
			revokedAt: '2026-12-01T13:00:00.000Z',
			revokedBy: 'did:plc:owner'
		});
	});
});

describe('the lock', () => {
	it('runs one holder at a time for a key', async () => {
		const locks = d1Locks(database());
		const order: string[] = [];
		const hold = (name: string) =>
			locks.run('calendar:main', async () => {
				order.push(`${name} in`);
				await new Promise((resolve) => setTimeout(resolve, 20));
				order.push(`${name} out`);
			});
		await Promise.all([hold('a'), hold('b')]);

		expect(order).toEqual(['a in', 'a out', 'b in', 'b out']);
	});

	it('lets go when the holder throws', async () => {
		const locks = d1Locks(database());
		await expect(
			locks.run('k', async () => {
				throw new Error('boom');
			})
		).rejects.toThrow('boom');

		expect(await locks.run('k', async () => 'free')).toBe('free');
	});

	it('is taken over once a holder that never let go has lapsed, and not before', async () => {
		const db = database();
		let now = 1_000_000;
		const clock = () => now;
		// A holder that dies inside its lease: its row stays.
		const stuck = d1Locks(db, clock).run('k', () => new Promise<never>(() => {}));
		void stuck;
		await new Promise((resolve) => setTimeout(resolve, 5));

		const waiting = d1Locks(db, () => (now += LOCK_WAIT_MS));
		await expect(waiting.run('k', async () => 'never')).rejects.toBeInstanceOf(LockBusy);

		now += LOCK_LEASE_MS;
		expect(await d1Locks(db, clock).run('k', async () => 'taken')).toBe('taken');
	});
});
