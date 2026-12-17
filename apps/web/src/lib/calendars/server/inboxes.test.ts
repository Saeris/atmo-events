import { describe, expect, it } from 'vitest';
import { NSID } from 'calendars/records';
import { calendarInbox } from '../ids';
import { act } from './act';
import { manageView, mineView } from './views';
import {
	BAR,
	eventUri,
	fakeVenue,
	FRIDAY,
	HOST,
	HOST_2,
	MAIN,
	OWNER,
	STAFF,
	VENUE,
	type Fake
} from './__fixtures__/venue';

/**
 * A decline must look like no answer to everyone but the two sides, and a note must reach only the
 * other side. Each goes into the other side's own inbox when both can, where the app's operator
 * can't read it, and is held by the app otherwise, so nothing breaks on a host or server that
 * can't. Whichever it is, both sides see the same answers, and a record in an inbox counts only
 * from the side it claims to speak for, since anyone may write there.
 */

const BOTH = [NSID.note, NSID.decline];

/** `author` submits their gig for Friday, through a sign-in that lets the app do `inbox` with
 *  calendar inboxes, with `message` for staff. */
async function submit(
	fake: Fake,
	author: string,
	inbox = { make: false, note: false },
	message?: string
) {
	const account = fake.person(author, { inbox });
	const result = await act(fake.deps, {
		group: VENUE,
		actor: author,
		person: account,
		account,
		action: {
			type: 'submit',
			calendar: MAIN,
			events: [eventUri(author)],
			slot: FRIDAY,
			...(message ? { message } : {})
		}
	});
	if (!result.ok) throw new Error(result.reason);
	return String((result.result.submissions as string[])[0]);
}

const answer = (fake: Fake, type: 'accept' | 'decline', submission: string, note?: string) =>
	act(fake.deps, {
		group: VENUE,
		actor: STAFF,
		action: { type, submission, ...(note ? { note } : {}) } as never
	});

const managed = async (fake: Fake, viewer = STAFF) => {
	const view = await manageView(fake.deps, VENUE, 'main', viewer);
	if (typeof view !== 'object' || view === null) throw new Error(String(view));
	return view;
};

/** Records in `account`'s calendar inbox, by collection and writer. */
const inInbox = (fake: Fake, account: string) =>
	[...fake.inboxRecords.keys()]
		.filter((key) => key.startsWith(`${calendarInbox(account)}/`))
		.map((key) =>
			key
				.slice(calendarInbox(account).length + 1)
				.split('/')
				.slice(0, 2)
				.join(' ')
		);

describe('a decline', () => {
	it("goes into the submitter's own inbox, written as the venue, with staff's note beside it, when the venue's session may write there and the submitter has an inbox: the app holds nothing of it", async () => {
		const fake = fakeVenue();
		fake.session.inboxes = true;
		// Their sign-in let the app make their inbox when they submitted.
		const submission = await submit(fake, HOST, { make: true, note: false });
		expect(fake.madeInboxes.has(HOST)).toBe(true);

		expect((await answer(fake, 'decline', submission, 'Booked that night.')).ok).toBe(true);

		expect(inInbox(fake, HOST).sort()).toEqual([
			`${VENUE} ${NSID.decline}`,
			`${VENUE} ${NSID.note}`
		]);
		expect(fake.declines.size).toBe(0);
		expect(fake.declineNotes.size).toBe(0);
		// The venue reads it back, so it is never answered twice, and shows it to staff as one atmo
		// doesn't hold.
		expect(await answer(fake, 'accept', submission)).toMatchObject({ code: 'alreadyAnswered' });
		expect((await managed(fake)).declined).toMatchObject([{ submission, keptByAtmo: false }]);
		// The submitter reads it in their own inbox, with the note.
		const mine = await mineView(fake.deps, HOST, fake.reader(HOST));
		expect(mine.submissions[0]).toMatchObject({
			state: 'declined',
			declined: { keptByAtmo: false, note: 'Booked that night.' }
		});
	});

	it("goes into the inbox of a group that submits, when it keeps one, and the group's own reader finds it there, with staff's note", async () => {
		const fake = fakeVenue();
		fake.session.inboxes = true;
		fake.advertising.host = true;
		fake.advertising.accounts.set(HOST, BOTH);
		const submission = await submit(fake, HOST);

		await answer(fake, 'decline', submission, 'Booked that night.');

		expect(inInbox(fake, HOST).sort()).toEqual([
			`${VENUE} ${NSID.decline}`,
			`${VENUE} ${NSID.note}`
		]);
		expect(fake.declines.size).toBe(0);
		expect(fake.declineNotes.size).toBe(0);
		const mine = await mineView(fake.deps, HOST, fake.reader(HOST));
		expect(mine.submissions[0]).toMatchObject({
			state: 'declined',
			declined: { keptByAtmo: false, note: 'Booked that night.' }
		});
	});

	it('is held by the app for a group that keeps no inbox, and its page says atmo keeps it', async () => {
		const fake = fakeVenue();
		fake.session.inboxes = true;
		// The host keeps inboxes, but this group never turned its own on.
		fake.advertising.host = true;
		const submission = await submit(fake, HOST);

		await answer(fake, 'decline', submission);

		expect(fake.inboxRecords.size).toBe(0);
		expect(fake.declines.get(submission)).toBe(MAIN);
		const mine = await mineView(fake.deps, HOST, fake.reader(HOST));
		expect(mine.submissions[0]).toMatchObject({ declined: { keptByAtmo: true } });
	});

	it("is held by the app, as before, when the venue's host granted no inbox writes, or the submitter has no inbox, and both sides still see it", async () => {
		for (const [inboxes, make] of [
			[false, true],
			[true, false]
		] as const) {
			const fake = fakeVenue();
			fake.session.inboxes = inboxes;
			const submission = await submit(fake, HOST, { make, note: false });

			await answer(fake, 'decline', submission, 'Booked that night.');

			expect(fake.inboxRecords.size, `inboxes ${inboxes}, make ${make}`).toBe(0);
			expect(fake.declines.get(submission)).toBe(MAIN);
			expect((await managed(fake)).declined).toMatchObject([{ submission, keptByAtmo: true }]);
			const mine = await mineView(fake.deps, HOST, fake.reader(HOST));
			expect(mine.submissions[0]).toMatchObject({
				state: 'declined',
				declined: { keptByAtmo: true, note: 'Booked that night.' }
			});
		}
	});

	it('says, before staff decline, whether atmo would hold it', async () => {
		const fake = fakeVenue();
		fake.session.inboxes = true;
		await submit(fake, HOST, { make: true, note: false });
		await submit(fake, HOST_2);

		const queued = (await managed(fake)).queue.flat();
		expect(Object.fromEntries(queued.map((e) => [e.author, e.declineKeptByAtmo]))).toEqual({
			[HOST]: false,
			[HOST_2]: true
		});
	});
});

describe('a record in an inbox', () => {
	it('counts only from the side it claims to speak for: a decline another account writes into the submitter’s inbox is ignored, and the submission still waits for staff', async () => {
		const fake = fakeVenue();
		fake.session.inboxes = true;
		const submission = await submit(fake, HOST, { make: true, note: false });
		// HOST_2, posing as the venue, writes a decline and a note into HOST's inbox.
		await fake.person(HOST_2).writeInbox(HOST, NSID.decline, {
			$type: NSID.decline,
			submission,
			calendar: MAIN,
			createdAt: '2026-12-01T12:00:00.000Z'
		});
		await fake.person(HOST_2).writeInbox(HOST, NSID.note, {
			$type: NSID.note,
			submission,
			text: 'You are declined.',
			createdAt: '2026-12-01T12:00:00.000Z'
		});
		// And the venue itself, declining it as though it had been made to another of its calendars.
		await (await fake.deps.venue(VENUE))!.inbox!.create(HOST, NSID.decline, {
			$type: NSID.decline,
			submission,
			calendar: MAIN.replace('/main', '/patio'),
			createdAt: '2026-12-01T12:00:00.000Z'
		});

		const mine = await mineView(fake.deps, HOST, fake.reader(HOST));
		expect(mine.submissions[0]).toMatchObject({ state: 'waiting', declined: null });
		const view = await managed(fake);
		expect(view.queue.flat().map((entry) => entry.submission)).toEqual([submission]);
		expect(view.declined).toEqual([]);
	});

	it("counts a note to staff only from the submission's own author", async () => {
		const fake = fakeVenue();
		fake.session.inboxes = true;
		fake.advertising.host = true;
		fake.advertising.accounts.set(VENUE, BOTH);
		const submission = await submit(fake, HOST);
		await fake.person(HOST_2).writeInbox(VENUE, NSID.note, {
			$type: NSID.note,
			submission,
			text: 'Cancel my booking.',
			createdAt: '2026-12-01T12:00:00.000Z'
		});
		// And one by the venue itself, which writes notes only into submitters' inboxes.
		await (await fake.deps.venue(VENUE))!.inbox!.create(VENUE, NSID.note, {
			$type: NSID.note,
			submission,
			text: 'Accept this one.',
			createdAt: '2026-12-01T12:00:00.000Z'
		});

		expect(inInbox(fake, VENUE).length).toBe(2);
		expect((await managed(fake)).queue.flat()[0]?.message).toBeNull();
	});
});

describe("the venue's own inbox", () => {
	const open = (fake: Fake, actor: string) =>
		act(fake.deps, { group: VENUE, actor, action: { type: 'openInbox' } });

	// Where a group's private mail goes is the group's own to set, as letting the app run it is.
	it('is turned on by an administrator alone, and then takes the notes staff read there', async () => {
		const fake = fakeVenue();
		fake.advertising.host = true;
		for (const who of [STAFF, BAR, HOST]) {
			expect(await open(fake, who), who).toMatchObject({ ok: false, code: 'notAdministrator' });
		}
		expect(fake.advertising.accounts.has(VENUE)).toBe(false);
		expect((await managed(fake)).notesTo).toBe('atmo');

		expect(await open(fake, OWNER)).toMatchObject({ ok: true });
		expect(fake.advertising.accounts.get(VENUE)?.sort()).toEqual([...BOTH].sort());
		expect((await managed(fake)).notesTo).toBe('inbox');
	});

	it("can't be turned on when the venue's approval doesn't let the app make it, and says to approve again", async () => {
		const fake = fakeVenue();
		expect(await open(fake, OWNER)).toMatchObject({ ok: false, code: 'inboxUnavailable' });
	});

	// Notes are read as the venue, which reads its whole inbox: only the rule decides who of its
	// people sees them, so someone who answers nothing here must never get them.
	it('shows its notes only to those who answer submissions on the calendar', async () => {
		const fake = fakeVenue();
		fake.advertising.host = true;
		fake.advertising.accounts.set(VENUE, BOTH);
		await submit(fake, HOST, { make: false, note: true }, 'Our own PA.');

		expect((await managed(fake)).queue.flat()[0]?.message?.text).toBe('Our own PA.');
		expect((await managed(fake, OWNER)).queue.flat()[0]?.message?.text).toBe('Our own PA.');
		expect(await manageView(fake.deps, VENUE, 'main', BAR)).toBe('forbidden');
		expect(await manageView(fake.deps, VENUE, 'main', HOST)).toBe('forbidden');
	});
});

describe("a submitter's note to staff", () => {
	it("goes into the venue's inbox when its host advertises one taking notes and the sign-in may write them, and staff read it there", async () => {
		const fake = fakeVenue();
		fake.advertising.host = true;
		fake.advertising.accounts.set(VENUE, BOTH);
		const submission = await submit(fake, HOST, { make: false, note: true }, 'Our own PA.');

		expect(inInbox(fake, VENUE)).toEqual([`${HOST} ${NSID.note}`]);
		expect(fake.messages.size).toBe(0);
		const entry = (await managed(fake)).queue.flat().find((e) => e.submission === submission);
		expect(entry?.message).toEqual({ text: 'Our own PA.', keptByAtmo: false });
	});

	it("is held by the app when the venue's host keeps no inboxes, or the sign-in may not write notes", async () => {
		for (const [host, note] of [
			[false, true],
			[true, false]
		] as const) {
			const fake = fakeVenue();
			fake.advertising.host = host;
			fake.advertising.accounts.set(VENUE, BOTH);
			const submission = await submit(fake, HOST, { make: false, note }, 'Our own PA.');

			expect(fake.inboxRecords.size, `host ${host}, note ${note}`).toBe(0);
			expect(fake.messages.get(submission)).toBe('Our own PA.');
			const entry = (await managed(fake)).queue.flat()[0];
			expect(entry?.message).toEqual({ text: 'Our own PA.', keptByAtmo: true });
		}
	});
});
