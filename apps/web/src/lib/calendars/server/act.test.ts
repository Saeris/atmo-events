import { describe, expect, it } from 'vitest';
import { tokenOf } from 'calendars/capabilities';
import { PRESETS } from 'calendars/presets';
import { LISTED, NSID, SUBMISSIONS_STANDING_ONLY, UNLISTED } from 'calendars/records';
import { act, hashCode, type Action } from './act';
import type { Locks } from './deps';
import {
	BAR,
	eventUri,
	fakeVenue,
	FRIDAY,
	HOST,
	HOST_2,
	MAIN,
	NEWCOMER,
	OUTSIDER,
	OWNER,
	STAFF,
	uri,
	VENUE,
	type Fake
} from './__fixtures__/venue';

/**
 * Every write as a venue goes through `act`, which must ask the calendars package's rules about the
 * person asking, against the venue as it is at that moment, before anything is written as the
 * group. These tests drive it as the pages do, against an in-memory group host, PDSs and database.
 * Everyone who submits is an outside account: the venue's group holds only its staff.
 */

const run = (fake: Fake, actor: string, action: Action) =>
	act(fake.deps, {
		group: VENUE,
		actor,
		person: fake.person(actor),
		account: fake.person(actor),
		action
	});

const submitFor = (
	author: string,
	slot: string | null = FRIDAY
): Extract<Action, { type: 'submit' }> => ({
	type: 'submit',
	calendar: MAIN,
	events: [eventUri(author)],
	...(slot ? { slot } : {})
});

const codeOf = (result: { ok: boolean; code?: string }) => (result.ok ? 'ok' : result.code);

const submissionOf = (result: Awaited<ReturnType<typeof act>>) =>
	result.ok ? String((result.result.submissions as string[])[0]) : '';

/** The main calendar, taking submissions only from accounts the venue has given standing. */
const standingOnly = (fake: Fake) =>
	fake.records.set(MAIN, { ...fake.records.get(MAIN)!, submissions: SUBMISSIONS_STANDING_ONLY });

/** The singer's gig, edited by its author to `times`. */
const edit = (fake: Fake, author: string, times: { startsAt: string; endsAt: string }) =>
	fake.records.set(eventUri(author), { ...fake.records.get(eventUri(author))!, ...times });

const SATURDAY = uri(VENUE, NSID.slot, 'saturday');

describe('submitting an event', () => {
	it("takes a promoter's submission without their being a member of the venue, in their own repo, and leaves it for staff, with nothing written as the venue", async () => {
		const fake = fakeVenue();
		const result = await run(fake, HOST, { ...submitFor(HOST), message: 'We bring our own PA.' });

		const submission = submissionOf(result);
		// The submitter's own record, in their own repository.
		expect(submission.startsWith(`at://${HOST}/${NSID.submission}/`)).toBe(true);
		expect(fake.records.get(submission)).toMatchObject({ calendar: MAIN, slot: FRIDAY });
		// Nothing is ever listed at once: staff decide every submission.
		expect(fake.venueWrites).toEqual([]);
		// The note is the app's to hold, never a record.
		expect(fake.messages.get(submission)).toBe('We bring our own PA.');
		// And the venue's members are only its staff, before and after.
		expect(fake.directory.members[HOST]).toBeUndefined();

		// A submitter can't answer their own submission.
		expect(codeOf(await run(fake, HOST, { type: 'accept', submission }))).toBe(
			'cannotManageListings'
		);
		expect(await run(fake, STAFF, { type: 'accept', submission })).toMatchObject({ ok: true });
		// The listing records the time it confirms and the version of the event it approved.
		expect(fake.listings().map((l) => l.value)).toEqual([
			expect.objectContaining({
				status: LISTED,
				event: eventUri(HOST),
				slot: FRIDAY,
				submission,
				startsAt: '2026-12-04T19:00:00.000Z',
				endsAt: '2026-12-04T22:00:00.000Z',
				eventCid: expect.stringMatching(/^bafy/)
			})
		]);
		// And never twice.
		expect(codeOf(await run(fake, STAFF, { type: 'accept', submission }))).toBe('alreadyAnswered');
		expect(fake.directory.members[HOST]).toBeUndefined();
	});

	it('refuses an account the calendar takes nothing from, writing nothing anywhere, until staff give it standing', async () => {
		const fake = fakeVenue();
		standingOnly(fake);
		const before = fake.records.size;

		expect(await run(fake, HOST, submitFor(HOST))).toMatchObject({
			ok: false,
			code: 'cannotSubmit'
		});
		expect(fake.records.size).toBe(before);

		expect(
			await run(fake, STAFF, { type: 'giveStanding', subject: HOST, calendar: MAIN })
		).toMatchObject({ ok: true });
		expect(codeOf(await run(fake, HOST, submitFor(HOST)))).toBe('ok');
		// Standing is the venue's public word, but it gives the account nothing in the group.
		expect(fake.directory.members[HOST]).toBeUndefined();
	});

	it('refuses a blocked account in exactly the words an account without standing gets, so the refusal never says it was blocked', async () => {
		const fake = fakeVenue();
		standingOnly(fake);
		await run(fake, OWNER, { type: 'giveStanding', subject: HOST });
		await run(fake, OWNER, { type: 'block', subject: HOST });

		const blocked = await run(fake, HOST, submitFor(HOST));
		const without = await run(fake, HOST_2, submitFor(HOST_2));
		expect(blocked).toEqual(without);
		expect(blocked).toMatchObject({ ok: false, code: 'cannotSubmit' });

		await run(fake, OWNER, { type: 'unblock', subject: HOST });
		expect(codeOf(await run(fake, HOST, submitFor(HOST)))).toBe('ok');
	});

	it("refuses another person's event: nobody submits for someone else", async () => {
		const fake = fakeVenue();
		const result = await run(fake, HOST, { ...submitFor(HOST), events: [eventUri(HOST_2)] });

		expect(codeOf(result)).toBe('notYourEvent');
	});

	it('asks for the submit permission before writing to the account', async () => {
		const fake = fakeVenue();
		const result = await act(fake.deps, {
			group: VENUE,
			actor: HOST,
			account: fake.person(HOST, { mayWrite: false }),
			action: submitFor(HOST)
		});

		expect(codeOf(result)).toBe('submitPermission');
	});

	it('takes a submission without a slot, which asks only to be listed', async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST, null)));
		await run(fake, STAFF, { type: 'accept', submission });

		expect(fake.listings()[0]?.value).toMatchObject({ startsAt: '2026-12-04T19:00:00.000Z' });
		expect(fake.listings()[0]?.value.slot).toBeUndefined();
	});

	it('takes one waiting submission of an event per calendar, and another once its author withdraws it, so staff never weigh one event twice', async () => {
		const fake = fakeVenue();
		const first = await run(fake, HOST, submitFor(HOST));
		const mine = () =>
			[...fake.records.keys()].filter((key) => key.startsWith(`at://${HOST}/${NSID.submission}/`));

		// Again, for the slot or with none: refused before anything is written to their repository.
		for (const slot of [FRIDAY, null]) {
			expect(codeOf(await run(fake, HOST, submitFor(HOST, slot)))).toBe('alreadyWaiting');
		}
		expect(mine()).toEqual([submissionOf(first)]);

		await run(fake, HOST, { type: 'withdraw', submission: submissionOf(first) });
		expect(codeOf(await run(fake, HOST, submitFor(HOST, null)))).toBe('ok');
	});

	it('refuses a second submission while a declined one stands just as while one waits, so the refusal itself tells the submitter nothing', async () => {
		const fake = fakeVenue();
		const declined = submissionOf(await run(fake, HOST, submitFor(HOST)));
		await run(fake, STAFF, { type: 'decline', submission: declined });
		const waiting = fakeVenue();
		await run(waiting, HOST, submitFor(HOST));

		expect(await run(fake, HOST, submitFor(HOST, null))).toEqual(
			await run(waiting, HOST, submitFor(HOST, null))
		);
	});

	it('takes events made together as one series, or none of them when one is refused', async () => {
		const fake = fakeVenue();
		for (const rkey of ['two', 'three']) {
			fake.records.set(eventUri(HOST, rkey), { ...fake.records.get(eventUri(HOST))! });
		}
		const events = [eventUri(HOST), eventUri(HOST, 'two'), eventUri(HOST, 'three')];
		const result = await run(fake, HOST, { type: 'submit', calendar: MAIN, events });

		const made = result.ok ? (result.result.submissions as string[]) : [];
		expect(made).toHaveLength(3);
		const series = new Set(made.map((submission) => fake.records.get(submission)?.series));
		expect(series.size).toBe(1);
		expect([...series][0]).toEqual(expect.any(String));

		// A series in which one can't go is refused whole, with nothing more written.
		const before = fake.records.size;
		fake.records.set(eventUri(HOST, 'four'), { ...fake.records.get(eventUri(HOST))! });
		expect(
			codeOf(
				await run(fake, HOST, {
					type: 'submit',
					calendar: MAIN,
					events: [eventUri(HOST, 'four'), eventUri(HOST)]
				})
			)
		).toBe('alreadyWaiting');
		expect(fake.records.size).toBe(before + 1);
	});

	it("says the venue isn't set up when no administrator approved a shared session", async () => {
		const fake = fakeVenue();
		fake.session.present = false;

		expect(codeOf(await run(fake, HOST, submitFor(HOST)))).toBe('notSetUp');
	});
});

describe('two staff accepting two submissions for one slot at once', () => {
	const twoWaiting = async (fake: Fake) => [
		submissionOf(await run(fake, HOST, submitFor(HOST))),
		submissionOf(await run(fake, HOST_2, submitFor(HOST_2)))
	];

	it('lists one and refuses the other with the reason, never listing both', async () => {
		const fake = fakeVenue();
		const [a, b] = await twoWaiting(fake);
		const [first, second] = await Promise.all([
			run(fake, STAFF, { type: 'accept', submission: a! }),
			run(fake, OWNER, { type: 'accept', submission: b! })
		]);

		expect([codeOf(first), codeOf(second)].sort()).toEqual(['ok', 'slotTaken']);
		expect(fake.listings()).toHaveLength(1);
	});

	it('would list both without the per-calendar lock, which is why every listing write takes it', async () => {
		const noLock: Locks = { run: (_key, fn) => fn() };
		const fake = fakeVenue({ locks: noLock });
		const [a, b] = await twoWaiting(fake);
		await Promise.all([
			run(fake, STAFF, { type: 'accept', submission: a! }),
			run(fake, OWNER, { type: 'accept', submission: b! })
		]);

		expect(fake.listings()).toHaveLength(2);
	});
});

describe('moving a listed event', () => {
	it('updates its one listing when staff accept the move: the slot, the submission, the time it confirms and the version approved', async () => {
		const fake = fakeVenue();
		fake.records.set(SATURDAY, {
			...fake.records.get(FRIDAY)!,
			startsAt: '2026-12-05T18:00:00.000Z',
			endsAt: '2026-12-05T23:00:00.000Z'
		});
		const first = submissionOf(await run(fake, HOST, submitFor(HOST)));
		await run(fake, STAFF, { type: 'accept', submission: first });
		const [before] = fake.listings();

		edit(fake, HOST, { startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T22:00:00.000Z' });
		const move = submissionOf(await run(fake, HOST, submitFor(HOST, SATURDAY)));
		expect(await run(fake, STAFF, { type: 'accept', submission: move })).toMatchObject({
			ok: true,
			result: { listing: before!.uri, moved: true }
		});

		const after = fake.listings();
		expect(after).toHaveLength(1);
		expect(after[0]!.uri).toBe(before!.uri);
		expect(after[0]!.value).toMatchObject({
			slot: SATURDAY,
			submission: move,
			startsAt: '2026-12-05T19:00:00.000Z',
			createdAt: before!.value.createdAt,
			updatedAt: expect.any(String)
		});
		expect(after[0]!.value.eventCid).not.toBe(before!.value.eventCid);
		// Friday is free again for anyone to ask for.
		expect(codeOf(await run(fake, HOST_2, submitFor(HOST_2)))).toBe('ok');
	});
});

describe('answering a series together', () => {
	const series = async (fake: Fake) => {
		for (const rkey of ['two', 'three']) {
			fake.records.set(eventUri(HOST, rkey), { ...fake.records.get(eventUri(HOST))! });
		}
		const result = await run(fake, HOST, {
			type: 'submit',
			calendar: MAIN,
			events: [eventUri(HOST), eventUri(HOST, 'two'), eventUri(HOST, 'three')]
		});
		return result.ok ? (result.result.submissions as string[]) : [];
	};

	it('lists the ones staff accept, in the order they were made, and declines the rest, in one answer', async () => {
		const fake = fakeVenue();
		const [a, b, c] = await series(fake);

		expect(
			await run(fake, STAFF, { type: 'answerSeries', accept: [c!, a!], decline: [b!] })
		).toMatchObject({ ok: true, result: { listed: 2, declined: 1 } });
		expect(fake.listings().map((l) => l.value.submission)).toEqual([a, c]);
		expect(fake.declines.has(b!)).toBe(true);
		// Declined, never published.
		expect(fake.listings().some((l) => l.value.submission === b)).toBe(false);
	});

	it('changes nothing when one of those accepted would be refused, and says why', async () => {
		const fake = fakeVenue();
		fake.records.set(MAIN, { ...fake.records.get(MAIN)!, exclusive: true });
		const [a, b, c] = await series(fake);

		// All three take the same evening, and the room holds one event at a time.
		expect(
			await run(fake, STAFF, { type: 'answerSeries', accept: [a!, b!], decline: [c!] })
		).toMatchObject({ ok: false, code: 'timeTaken' });
		expect(fake.listings()).toEqual([]);
		expect(fake.declines.size).toBe(0);
	});

	it('is staff’s alone', async () => {
		const fake = fakeVenue();
		const [a] = await series(fake);

		expect(codeOf(await run(fake, HOST, { type: 'answerSeries', accept: [a!], decline: [] }))).toBe(
			'cannotManageListings'
		);
	});
});

describe('declining', () => {
	it('is held by the app, never published, and answers a submission once only', async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));

		expect(await run(fake, STAFF, { type: 'decline', submission })).toMatchObject({ ok: true });
		expect(fake.declines.has(submission)).toBe(true);
		expect(fake.venueWrites).toEqual([]);

		expect(codeOf(await run(fake, STAFF, { type: 'decline', submission }))).toBe('alreadyAnswered');
		expect(codeOf(await run(fake, OWNER, { type: 'accept', submission }))).toBe('alreadyAnswered');
		expect(fake.listings()).toHaveLength(0);
	});

	it('holds when two staff decline at once: one decline, one refusal', async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));
		const results = await Promise.all([
			run(fake, STAFF, { type: 'decline', submission }),
			run(fake, OWNER, { type: 'decline', submission })
		]);

		expect(results.map(codeOf).sort()).toEqual(['alreadyAnswered', 'ok']);
	});

	it('is refused to another submitter, and to a member who runs no calendar', async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));

		for (const who of [HOST_2, BAR]) {
			expect(codeOf(await run(fake, who, { type: 'decline', submission }))).toBe(
				'cannotManageListings'
			);
		}
	});
});

describe('withdrawing a submission', () => {
	it('deletes it from the submitter’s own repository and forgets their note, so staff can no longer accept it', async () => {
		const fake = fakeVenue();
		const sent = await run(fake, HOST, { ...submitFor(HOST), message: 'Bringing our own PA.' });
		const submission = submissionOf(sent);

		expect(await run(fake, HOST, { type: 'withdraw', submission })).toMatchObject({ ok: true });
		expect(fake.records.has(submission)).toBe(false);
		expect(fake.messages.has(submission)).toBe(false);
		// Nothing was ever written as the venue.
		expect(fake.venueWrites).toEqual([]);
		expect(codeOf(await run(fake, STAFF, { type: 'accept', submission }))).toBe('submissionGone');
		// And the event can be asked for again.
		expect(codeOf(await run(fake, HOST, submitFor(HOST)))).toBe('ok');
	});

	it('is the author’s alone, refused to staff and to another submitter, with nothing deleted', async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));

		for (const who of [STAFF, OWNER, HOST_2]) {
			expect(codeOf(await run(fake, who, { type: 'withdraw', submission }))).toBe(
				'notYourSubmission'
			);
		}
		expect(fake.records.has(submission)).toBe(true);
	});

	it('works after a decline, and not once accepted', async () => {
		const fake = fakeVenue();
		const declined = submissionOf(await run(fake, HOST, submitFor(HOST)));
		await run(fake, STAFF, { type: 'decline', submission: declined });
		expect(await run(fake, HOST, { type: 'withdraw', submission: declined })).toMatchObject({
			ok: true
		});

		const listed = submissionOf(await run(fake, HOST_2, submitFor(HOST_2)));
		await run(fake, STAFF, { type: 'accept', submission: listed });
		expect(codeOf(await run(fake, HOST_2, { type: 'withdraw', submission: listed }))).toBe(
			'alreadyAnswered'
		);
		// Still on the calendar: taking it off is unlisting, which keeps the venue's record of it.
		expect(fake.records.has(listed)).toBe(true);
		expect(fake.listings()[0]?.value.status).toBe(LISTED);
	});

	it('needs nothing from the venue, so it works after atmo stops running its calendars', async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));
		fake.session.present = false;

		expect(await run(fake, HOST, { type: 'withdraw', submission })).toMatchObject({ ok: true });
		expect(fake.records.has(submission)).toBe(false);
	});
});

describe('unlisting', () => {
	it("lets an event's author take it off, keeping the listing as #unlisted so the slot frees", async () => {
		const fake = fakeVenue();
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));
		const accepted = await run(fake, STAFF, { type: 'accept', submission });
		const listing = accepted.ok ? String(accepted.result.listing) : '';

		expect(codeOf(await run(fake, HOST_2, { type: 'unlist', listing }))).toBe(
			'cannotManageListings'
		);
		expect(await run(fake, HOST, { type: 'unlist', listing })).toMatchObject({ ok: true });
		expect(fake.records.get(listing)).toMatchObject({ status: UNLISTED });
		// The slot is free again for someone else.
		const next = submissionOf(await run(fake, HOST_2, submitFor(HOST_2)));
		expect(codeOf(await run(fake, STAFF, { type: 'accept', submission: next }))).toBe('ok');
	});
});

describe('standing and the block list', () => {
	it('lets staff give an account standing on one calendar or all, and withdraw it, as public records in the venue’s repo', async () => {
		const fake = fakeVenue();
		const here = await run(fake, STAFF, { type: 'giveStanding', subject: HOST, calendar: MAIN });
		const everywhere = await run(fake, OWNER, { type: 'giveStanding', subject: HOST_2 });

		const standing = (result: typeof here) => (result.ok ? String(result.result.uri) : '');
		expect(fake.records.get(standing(here))).toMatchObject({ subject: HOST, calendar: MAIN });
		expect(fake.records.get(standing(everywhere))).toMatchObject({ subject: HOST_2 });
		expect(fake.records.get(standing(everywhere))?.calendar).toBeUndefined();
		// Once is enough.
		expect(
			codeOf(await run(fake, STAFF, { type: 'giveStanding', subject: HOST, calendar: MAIN }))
		).toBe('alreadyStanding');

		expect(
			await run(fake, STAFF, { type: 'withdrawStanding', standing: standing(here) })
		).toMatchObject({ ok: true });
		expect(fake.records.has(standing(here))).toBe(false);
	});

	it('refuses standing to someone who answers no submissions, and on every calendar to someone who answers them on one', async () => {
		const fake = fakeVenue();
		// Staff answer submissions on the main calendar only, by its own access record.
		const self = fake.records.get(uri(VENUE, NSID.access, 'self'))!;
		expect(JSON.stringify(self)).not.toContain('manageListings');

		expect(
			codeOf(await run(fake, BAR, { type: 'giveStanding', subject: HOST, calendar: MAIN }))
		).toBe('cannotManageListings');
		expect(codeOf(await run(fake, STAFF, { type: 'giveStanding', subject: HOST }))).toBe(
			'cannotManageListings'
		);
		expect(codeOf(await run(fake, STAFF, { type: 'block', subject: HOST }))).toBe(
			'cannotManageListings'
		);
		expect(fake.blocked.size).toBe(0);
	});

	it('keeps the block list in the app, never as a record', async () => {
		const fake = fakeVenue();
		const records = fake.records.size;

		expect(await run(fake, OWNER, { type: 'block', subject: HOST })).toMatchObject({ ok: true });
		expect(fake.blocked.has(HOST)).toBe(true);
		expect(fake.records.size).toBe(records);
		expect(fake.venueWrites).toEqual([]);
	});
});

describe('calendars and access', () => {
	it('lets an administrator create a calendar, never at the key self', async () => {
		const fake = fakeVenue();
		const details = { name: 'Patio' };

		expect(codeOf(await run(fake, STAFF, { type: 'createCalendar', key: 'patio', details }))).toBe(
			'cannotCreateCalendar'
		);
		expect(codeOf(await run(fake, OWNER, { type: 'createCalendar', key: 'self', details }))).toBe(
			'reservedKey'
		);
		expect(await run(fake, OWNER, { type: 'createCalendar', key: 'patio', details })).toMatchObject(
			{ ok: true }
		);
		expect(codeOf(await run(fake, OWNER, { type: 'createCalendar', key: 'patio', details }))).toBe(
			'keyTaken'
		);
	});

	it('saves who a calendar takes submissions from and whether its time is exclusive, which the rules then follow', async () => {
		const fake = fakeVenue();
		expect(
			await run(fake, STAFF, {
				type: 'editCalendar',
				calendar: MAIN,
				details: {
					name: 'Live at the Hop Yard',
					submissions: SUBMISSIONS_STANDING_ONLY,
					exclusive: true
				}
			})
		).toMatchObject({ ok: true });

		expect(fake.records.get(MAIN)).toMatchObject({
			submissions: SUBMISSIONS_STANDING_ONLY,
			exclusive: true
		});
		expect(codeOf(await run(fake, HOST, submitFor(HOST)))).toBe('cannotSubmit');
	});

	it('lets staff give the bar staff a calendar duty they hold, but not one only every calendar gives', async () => {
		const fake = fakeVenue();
		const grants = (bar: string[]) => ({
			$type: NSID.access,
			grants: [
				{ role: 'staff', capabilities: [...PRESETS.staff, tokenOf('manageAccess')] },
				{ role: 'bar', capabilities: bar }
			]
		});

		expect(
			await run(fake, STAFF, {
				type: 'changeAccess',
				calendar: MAIN,
				after: grants([tokenOf('manageSlots')])
			})
		).toMatchObject({ ok: true });
		expect(
			codeOf(
				await run(fake, STAFF, {
					type: 'changeAccess',
					calendar: MAIN,
					after: grants([tokenOf('createCalendar')])
				})
			)
		).toBe('groupWideOnly');
	});
});

describe('slots', () => {
	const friday = {
		startsAt: '2026-12-11T18:00:00.000Z',
		endsAt: '2026-12-11T23:00:00.000Z'
	};

	it('are refused to a submitter, with nothing written', async () => {
		const fake = fakeVenue();
		const result = await run(fake, HOST, { type: 'createSlot', calendar: MAIN, details: friday });

		expect(result).toMatchObject({ ok: false, code: 'cannotManageSlots' });
		expect(fake.venueWrites).toEqual([]);
	});

	it('are added by staff, and one holding a listed event is not removed', async () => {
		const fake = fakeVenue();
		expect(
			await run(fake, STAFF, { type: 'createSlot', calendar: MAIN, details: friday })
		).toMatchObject({ ok: true });
		const submission = submissionOf(await run(fake, HOST, submitFor(HOST)));
		await run(fake, STAFF, { type: 'accept', submission });

		expect(codeOf(await run(fake, STAFF, { type: 'deleteSlot', slot: FRIDAY }))).toBe('slotHeld');
	});

	it('take the lexicon as the judge of a record: a slot that ends before it starts is refused', async () => {
		const fake = fakeVenue();
		const result = await run(fake, STAFF, {
			type: 'createSlot',
			calendar: MAIN,
			details: { startsAt: friday.endsAt, endsAt: friday.startsAt }
		});

		expect(codeOf(result)).toBe('endsBeforeStart');
	});
});

describe('invites, which bring the venue’s own people in, never its submitters', () => {
	const create = async (
		fake: Fake,
		overrides: Partial<Extract<Action, { type: 'createInvite' }>> = {}
	) => {
		const result = await run(fake, STAFF, {
			type: 'createInvite',
			roles: ['bar'],
			calendar: MAIN,
			lifetimeMs: 86_400_000,
			maxUses: 1,
			...overrides
		});
		if (!result.ok) throw new Error(result.reason);
		return { code: String(result.result.code), id: String(result.result.id) };
	};

	it('keeps only a hash of the code', async () => {
		const fake = fakeVenue();
		const { code, id } = await create(fake);

		expect(fake.invites.get(id)?.codeHash).toBe(await hashCode(code));
		expect(JSON.stringify([...fake.invites.values()])).not.toContain(code);
	});

	it('is refused to a member whose role gives no roles, and to an outside account', async () => {
		const fake = fakeVenue();
		for (const who of [BAR, HOST]) {
			const result = await run(fake, who, {
				type: 'createInvite',
				roles: ['bar'],
				lifetimeMs: 86_400_000,
				maxUses: 1
			});
			expect(codeOf(result), who).toBe('cannotInvite');
		}
	});

	it('under an approval policy: asks to join, then the app admits them with the invite roles', async () => {
		const fake = fakeVenue({ joinPolicy: 'approval' });
		const { code, id } = await create(fake);
		const result = await run(fake, NEWCOMER, { type: 'redeemInvite', code });

		expect(result).toMatchObject({ ok: true, result: { step: 'admitted' } });
		expect(fake.directory.members[NEWCOMER]).toEqual(['member', 'bar']);
		expect(fake.venueWrites).toEqual(['create membership']);
		expect(fake.invites.get(id)?.invite.uses).toBe(1);
		expect(fake.confirmed.has(NEWCOMER)).toBe(true);
	});

	it("under an open policy: the host lets them in with its defaults, then the app adds the invite's roles", async () => {
		const fake = fakeVenue({ joinPolicy: 'open' });
		const { code, id } = await create(fake);
		const result = await run(fake, NEWCOMER, { type: 'redeemInvite', code });

		expect(result).toMatchObject({ ok: true, result: { step: 'rolesGiven' } });
		expect(fake.directory.members[NEWCOMER]).toEqual(['member', 'bar']);
		expect(fake.venueWrites).toEqual(['update membership']);
		expect(fake.invites.get(id)?.invite.uses).toBe(1);
	});

	it('works only as often as it allows, and not once revoked', async () => {
		const fake = fakeVenue({ joinPolicy: 'open' });
		const { code, id } = await create(fake);
		await run(fake, NEWCOMER, { type: 'redeemInvite', code });

		expect(codeOf(await run(fake, OUTSIDER, { type: 'redeemInvite', code }))).toBe('usedUp');

		const second = await create(fake, { maxUses: 5 });
		expect(await run(fake, STAFF, { type: 'revokeInvite', id: second.id })).toMatchObject({
			ok: true
		});
		expect(codeOf(await run(fake, OUTSIDER, { type: 'redeemInvite', code: second.code }))).toBe(
			'revoked'
		);
		expect(id).not.toBe(second.id);
	});

	it('tells someone a link alone cannot let them in under an invite-only policy', async () => {
		const fake = fakeVenue({ joinPolicy: 'invite' });
		const { code } = await create(fake);

		expect(await run(fake, NEWCOMER, { type: 'redeemInvite', code })).toMatchObject({
			ok: true,
			result: { step: 'addressedInviteNeeded' }
		});
		expect(fake.directory.members[NEWCOMER]).toBeUndefined();
	});

	it('is refused when the shared session cannot write memberships', async () => {
		const fake = fakeVenue();
		fake.session.manageMembers = false;

		expect(
			codeOf(
				await run(fake, STAFF, {
					type: 'createInvite',
					roles: ['bar'],
					lifetimeMs: 86_400_000,
					maxUses: 1
				})
			)
		).toBe('invitesUnavailable');
	});

	it('does not work with a wrong code', async () => {
		const fake = fakeVenue();
		await create(fake);

		expect(codeOf(await run(fake, NEWCOMER, { type: 'redeemInvite', code: 'nope' }))).toBe(
			'unknownInvite'
		);
	});
});
