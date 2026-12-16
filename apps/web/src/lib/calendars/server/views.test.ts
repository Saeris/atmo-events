import { describe, expect, it } from 'vitest';
import { tokenOf } from 'calendars/capabilities';
import { capabilitiesIn } from 'calendars/group';
import { PRESETS } from 'calendars/presets';
import { NSID, SUBMISSIONS_STANDING_ONLY } from 'calendars/records';
import { act, hashCode, type Action } from './act';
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
import {
	calendarView,
	inviteView,
	manageView,
	mineView,
	submitView,
	venueAccess,
	venueView
} from './views';

/**
 * What each page shows, and to whom. Showing a control is never enforcement, but showing private
 * things (members, roles, notes to staff, a decline, other submitters' requests) to the wrong
 * account is a leak, so these check who sees what.
 */

const run = (fake: Fake, actor: string, action: Action) =>
	act(fake.deps, {
		group: VENUE,
		actor,
		person: fake.person(actor),
		account: fake.person(actor),
		action
	});

const submit = (
	author: string,
	slot: string | null = FRIDAY
): Extract<Action, { type: 'submit' }> => ({
	type: 'submit',
	calendar: MAIN,
	events: [eventUri(author)],
	...(slot ? { slot } : {})
});

const submitted = async (fake: Fake, author: string, slot: string | null = FRIDAY) => {
	const result = await run(fake, author, submit(author, slot));
	return result.ok ? String((result.result.submissions as string[])[0]) : '';
};

const accepted = async (fake: Fake, author: string, slot: string | null = FRIDAY) => {
	const submission = await submitted(fake, author, slot);
	await run(fake, STAFF, { type: 'accept', submission });
	return submission;
};

const managed = async (fake: Fake, viewer: string) => {
	const view = await manageView(fake.deps, VENUE, 'main', viewer);
	if (typeof view !== 'object' || view === null) throw new Error(String(view));
	return view;
};

const SATURDAY = uri(VENUE, NSID.slot, 'saturday');
const moveToSaturday = (fake: Fake, author: string) => {
	fake.records.set(SATURDAY, {
		...fake.records.get(FRIDAY)!,
		startsAt: '2026-12-05T18:00:00.000Z',
		endsAt: '2026-12-05T23:00:00.000Z'
	});
	fake.records.set(eventUri(author), {
		...fake.records.get(eventUri(author))!,
		startsAt: '2026-12-05T19:00:00.000Z',
		endsAt: '2026-12-05T22:00:00.000Z'
	});
};

describe("a calendar's public page", () => {
	it('shows listed events and only the open, free, future slots', async () => {
		const fake = fakeVenue();
		const later = uri(VENUE, NSID.slot, 'later');
		fake.records.set(later, {
			$type: NSID.slot,
			calendar: MAIN,
			startsAt: '2026-12-11T18:00:00.000Z',
			endsAt: '2026-12-11T23:00:00.000Z',
			createdAt: '2026-11-20T00:00:00.000Z'
		});
		const before = await calendarView(fake.deps, VENUE, 'main', null);
		expect(before?.slots.map((slot) => slot.uri)).toEqual([FRIDAY, later]);

		await accepted(fake, HOST);
		const after = await calendarView(fake.deps, VENUE, 'main', null);

		expect(after?.events.map((event) => event.uri)).toEqual([eventUri(HOST)]);
		// Friday is taken now.
		expect(after?.slots.map((slot) => slot.uri)).toEqual([later]);
	});

	it("doesn't show a waiting submission's event", async () => {
		const fake = fakeVenue();
		await submitted(fake, HOST);

		expect((await calendarView(fake.deps, VENUE, 'main', null))?.events).toEqual([]);
	});

	it('tells any signed-in account whether it may submit, by the rule and never by membership, and a blocked account exactly what one without standing is told', async () => {
		const fake = fakeVenue();
		const you = async (viewer: string) =>
			(await calendarView(fake.deps, VENUE, 'main', viewer))?.you;

		// An open calendar: an outside account may submit; a member who runs nothing gets no more for
		// being one.
		expect(await you(HOST)).toEqual({
			refused: null,
			groups: [],
			manage: false,
			waiting: 0,
			queue: null,
			asked: []
		});
		expect((await you(BAR))?.refused).toBeNull();
		expect(await you(STAFF)).toMatchObject({ manage: true, queue: 0 });

		fake.records.set(MAIN, { ...fake.records.get(MAIN)!, submissions: SUBMISSIONS_STANDING_ONLY });
		await run(fake, OWNER, { type: 'giveStanding', subject: HOST_2 });
		await run(fake, OWNER, { type: 'block', subject: HOST_2 });
		expect((await you(HOST))?.refused).toBe("You can't submit events to this calendar.");
		expect((await you(HOST_2))?.refused).toBe((await you(HOST))?.refused);
		// Membership gives nothing either.
		expect((await you(BAR))?.refused).toBe((await you(HOST))?.refused);
	});

	// A group submits as itself, by its own standing, so a person the calendar refuses may still be
	// the way in for a group they post as, and a group it refuses must never be offered.
	it('names the groups the viewer posts as that the rule admits, judged as each group and never as the viewer', async () => {
		const fake = fakeVenue();
		fake.records.set(MAIN, { ...fake.records.get(MAIN)!, submissions: SUBMISSIONS_STANDING_ONLY });
		await run(fake, OWNER, { type: 'giveStanding', subject: HOST_2 });
		const you = await calendarView(fake.deps, VENUE, 'main', HOST, [HOST_2, OUTSIDER]);
		expect(you?.you).toMatchObject({
			refused: "You can't submit events to this calendar.",
			groups: [HOST_2]
		});

		await run(fake, OWNER, { type: 'block', subject: HOST_2 });
		expect((await calendarView(fake.deps, VENUE, 'main', HOST, [HOST_2]))?.you?.groups).toEqual([]);
	});

	it('tells a submitter how many of theirs wait, and staff how many wait for them', async () => {
		const fake = fakeVenue();
		await submitted(fake, HOST);
		fake.records.set(eventUri(HOST, 'other'), { ...fake.records.get(eventUri(HOST))! });
		const other = await run(fake, HOST, {
			...submit(HOST, null),
			events: [eventUri(HOST, 'other')]
		});
		await run(fake, STAFF, {
			type: 'decline',
			submission: other.ok ? String((other.result.submissions as string[])[0]) : ''
		});

		// The declined one no longer waits, and its author is told so on their own page.
		expect((await calendarView(fake.deps, VENUE, 'main', HOST))?.you).toMatchObject({
			waiting: 1,
			queue: null,
			// The one for Friday, so the page can say they asked for it.
			asked: [FRIDAY]
		});
		expect((await calendarView(fake.deps, VENUE, 'main', STAFF))?.you?.queue).toBe(1);
	});

	it('hides an event moved out of its slot while its move waits, at a time nobody agreed to, and still keeps its old slot from being offered', async () => {
		const fake = fakeVenue();
		await accepted(fake, HOST);
		moveToSaturday(fake, HOST);
		await submitted(fake, HOST, SATURDAY);

		const view = await calendarView(fake.deps, VENUE, 'main', null);
		expect(view?.events).toEqual([]);
		expect(view?.slots.map((slot) => slot.uri)).toEqual([SATURDAY]);
	});

	it('is not found for a calendar the venue does not have', async () => {
		expect(await calendarView(fakeVenue().deps, VENUE, 'nope', null)).toBeNull();
	});
});

describe('running a calendar', () => {
	it('is not shown to a submitter, or a member who runs nothing, at all', async () => {
		for (const who of [HOST, BAR]) {
			expect(await manageView(fakeVenue().deps, VENUE, 'main', who)).toBe('forbidden');
		}
	});

	it("queues only unanswered submissions, with the submitter's note, and says why one can't be accepted", async () => {
		const fake = fakeVenue();
		await run(fake, HOST, { ...submit(HOST), message: 'Bringing our own PA.' });
		await submitted(fake, HOST_2);
		const declined = await submitted(fake, NEWCOMER, null);
		await run(fake, STAFF, { type: 'decline', submission: declined });
		// Another takes Friday, so the requests for it can't be accepted now.
		await accepted(fake, OUTSIDER);

		const view = await managed(fake, STAFF);
		const queued = view.queue.flat();
		expect(queued.map((entry) => entry.author).sort()).toEqual([HOST, HOST_2].sort());
		// The venue's host keeps no inboxes, so atmo holds the note, and the page must say atmo can
		// read it.
		expect(queued.find((entry) => entry.author === HOST)?.message).toEqual({
			text: 'Bringing our own PA.',
			keptByAtmo: true
		});
		expect(
			queued.every((entry) => entry.blocked === 'Another event already holds this slot.')
		).toBe(true);
		expect(view.listed.map((entry) => entry.view)).toEqual(['listed']);
		// Staff see what they declined, apart from what waits.
		expect(view.declined.map((entry) => entry.submission)).toEqual([declined]);
	});

	it('groups submissions made together into their series, in the order they were made', async () => {
		const fake = fakeVenue();
		for (const rkey of ['two', 'three']) {
			fake.records.set(eventUri(HOST, rkey), { ...fake.records.get(eventUri(HOST))! });
		}
		await run(fake, HOST, {
			type: 'submit',
			calendar: MAIN,
			events: [eventUri(HOST), eventUri(HOST, 'two'), eventUri(HOST, 'three')]
		});
		await submitted(fake, HOST_2, null);

		const { queue } = await managed(fake, STAFF);
		expect(queue.map((series) => series.map((entry) => entry.event))).toEqual([
			[eventUri(HOST), eventUri(HOST, 'two'), eventUri(HOST, 'three')],
			[eventUri(HOST_2)]
		]);
	});

	it('says which waiting submission asks to move a listed event, and which listed event has changed since it was listed', async () => {
		const fake = fakeVenue();
		await accepted(fake, HOST);
		expect((await managed(fake, STAFF)).listed[0]).toMatchObject({
			view: 'listed',
			changed: false
		});

		moveToSaturday(fake, HOST);
		await submitted(fake, HOST, SATURDAY);
		const view = await managed(fake, STAFF);
		expect(view.queue.flat()).toEqual([expect.objectContaining({ move: true, blocked: null })]);
		expect(view.listed[0]).toMatchObject({ view: 'moveRequested', changed: true });
	});

	it('shows who has standing here, and the block list, only to those who may change them', async () => {
		const fake = fakeVenue();
		await run(fake, STAFF, { type: 'giveStanding', subject: HOST, calendar: MAIN });
		await run(fake, OWNER, { type: 'giveStanding', subject: HOST_2 });
		await run(fake, OWNER, { type: 'block', subject: OUTSIDER });

		const owner = await managed(fake, OWNER);
		expect(owner.standing.map(({ subject, everywhere }) => [subject, everywhere])).toEqual(
			expect.arrayContaining([
				[HOST, false],
				[HOST_2, true]
			])
		);
		expect(owner.blocked).toEqual([OUTSIDER]);
		expect(owner.can).toMatchObject({ standingHere: true, standingEverywhere: true });

		// Staff answer submissions on this calendar alone: they see its standing, not the block list,
		// which reaches every calendar.
		const staff = await managed(fake, STAFF);
		expect(staff.standing).toHaveLength(2);
		expect(staff.blocked).toEqual([]);
		expect(staff.can).toMatchObject({ standingHere: true, standingEverywhere: false });
	});
});

describe('a venue page', () => {
	it('shows members and roles to members only, and an outside account that submits is never one', async () => {
		const fake = fakeVenue();
		await accepted(fake, HOST);

		const outsider = await venueView(fake.deps, VENUE, HOST);
		expect(outsider.you).toBeNull();
		expect(outsider.members).toEqual([]);
		expect(outsider.access).toBeNull();

		const bar = await venueView(fake.deps, VENUE, BAR);
		expect(bar.members.map((member) => member.did).sort()).toEqual([BAR, OWNER, STAFF].sort());
		expect(bar.access?.editable).toBe(false);
		expect(bar.you?.inviteRoles).toEqual([]);
	});

	it('lets staff invite only to the roles they may assign', async () => {
		const view = await venueView(fakeVenue().deps, VENUE, STAFF);

		expect(view.you?.inviteRoles.sort()).toEqual(['bar', 'member']);
		expect((await venueView(fakeVenue().deps, VENUE, OWNER)).you?.administrator).toBe(true);
	});

	it('counts open slots for anyone, and waiting submissions only for those who answer them', async () => {
		const fake = fakeVenue();
		await submitted(fake, HOST);

		expect((await venueView(fake.deps, VENUE, null)).counts[MAIN]).toEqual({
			openSlots: 1,
			waiting: null
		});
		expect((await venueView(fake.deps, VENUE, HOST)).counts[MAIN]?.waiting).toBeNull();
		expect((await venueView(fake.deps, VENUE, STAFF)).counts[MAIN]?.waiting).toBe(1);

		await accepted(fake, HOST_2);
		// Friday is taken, so nothing is open; the first request for it still waits.
		expect((await venueView(fake.deps, VENUE, STAFF)).counts[MAIN]).toEqual({
			openSlots: 0,
			waiting: 1
		});
	});

	it("gives a calendar's own grants, the join policy and who approved atmo only to those who may see them", async () => {
		const fake = fakeVenue();

		const outsider = await venueView(fake.deps, VENUE, OUTSIDER);
		expect(outsider.calendarGrants).toEqual({});
		expect(outsider.joinPolicy).toBeNull();
		expect(outsider.approved).toBeNull();

		const bar = await venueView(fake.deps, VENUE, BAR);
		expect(bar.calendarGrants[MAIN]?.staff).toEqual([...PRESETS.staff, tokenOf('manageAccess')]);
		expect(bar.joinPolicy).toBe('approval');
		// Who runs the approval is an administrator's business.
		expect(bar.approved).toBeNull();
		expect((await venueView(fake.deps, VENUE, OWNER)).approved).toEqual({
			by: OWNER,
			at: expect.any(String)
		});
	});

	it("says why each cell of the grid can't be changed by this person, in the rule's words", async () => {
		const fake = fakeVenue();
		// Staff may change who does what on the main calendar, but only for the bar staff, whom their
		// role assigns.
		const grid = (await managed(fake, STAFF)).access!;
		expect(grid.editable).toBe(true);
		const slots = tokenOf('manageSlots');
		expect(grid.locked.staff?.[tokenOf('editCalendar')]).toBe(
			"You can't change what the staff role may do."
		);
		expect(grid.locked.bar?.[slots]).toBeUndefined();
		// Nor give what staff can't do themselves.
		expect(grid.locked.bar?.[tokenOf('manageAccess')]).toBeUndefined();

		// The owner may change every cell; a read-only grid locks nothing cell by cell.
		expect((await managed(fake, OWNER)).access?.locked).toEqual({});
		expect((await venueView(fake.deps, VENUE, BAR)).access?.locked).toEqual({});
	});

	it("shows in a calendar's grid what each role holds there from every calendar, so the grid says what the rules allow", async () => {
		const fake = fakeVenue();
		// The calendar has no access record of its own; every calendar lets the bar staff manage slots.
		fake.records.delete(uri(VENUE, NSID.access, 'main'));
		const self = fake.records.get(uri(VENUE, NSID.access, 'self')) as { grants: unknown[] };
		fake.records.set(uri(VENUE, NSID.access, 'self'), {
			...self,
			grants: [...self.grants, { role: 'bar', capabilities: [tokenOf('manageSlots')] }]
		});
		const grid = (await managed(fake, OWNER)).access!;
		expect(grid.grants).toEqual({});
		expect(grid.inherited.bar).toEqual([tokenOf('manageSlots')]);
		// And it isn't offered for changing here, so no reason is given for a cell nobody changes here.
		expect(grid.locked.bar?.[tokenOf('manageSlots')]).toBeUndefined();

		// Each role's ticks, inherited or its own, are what a member holding only that role holds here.
		const access = await venueAccess(fake.deps, VENUE);
		if (access.state !== 'ready') throw new Error(access.state);
		for (const [role, member] of [
			['admin', OWNER],
			['bar', BAR]
		] as const) {
			const ticked = grid.capabilities
				.map(({ token }) => token)
				.filter((token) =>
					[...(grid.inherited[role] ?? []), ...(grid.grants[role] ?? [])].includes(token)
				);
			expect(ticked, role).toEqual(
				capabilitiesIn(access.group, member, MAIN).filter((token) =>
					grid.capabilities.some((c) => c.token === token)
				)
			);
		}
		// The group-wide grid has nothing above it to inherit from.
		expect((await managed(fake, OWNER)).groupAccess?.inherited).toEqual({});
	});

	it('says when no administrator has set it up, and still lists its calendars', async () => {
		const fake = fakeVenue();
		fake.session.present = false;
		const view = await venueView(fake.deps, VENUE, OWNER);

		expect(view.setUp).toBe('notSetUp');
		expect(view.calendars.map((calendar) => calendar.rkey)).toEqual(['main']);
		expect(view.you).toBeNull();
	});
});

describe("a submitter's own submissions", () => {
	it('show a decline to its author, while to everyone else it looks unanswered', async () => {
		const fake = fakeVenue();
		const declined = await submitted(fake, HOST, null);
		await run(fake, STAFF, { type: 'decline', submission: declined });
		await accepted(fake, HOST_2);

		expect((await mineView(fake.deps, HOST)).submissions.map((s) => s.state)).toEqual(['declined']);
		expect((await mineView(fake.deps, HOST_2)).submissions).toEqual([
			expect.objectContaining({ state: 'listed', listing: expect.any(String) })
		]);
		// Nothing public says it: no listing, and the public page shows nothing of it.
		expect(fake.listings().some((l) => l.value.submission === declined)).toBe(false);
		expect(
			(await calendarView(fake.deps, VENUE, 'main', HOST_2))?.events.map((e) => e.uri)
		).toEqual([eventUri(HOST_2)]);
	});

	it('show a listed event as moveRequested while its move waits, and once the move is accepted, one listing and no stale request', async () => {
		const fake = fakeVenue();
		const first = await accepted(fake, HOST);
		moveToSaturday(fake, HOST);
		const move = await submitted(fake, HOST, SATURDAY);

		const waiting = (await mineView(fake.deps, HOST)).submissions;
		expect(waiting.map((s) => [s.uri, s.state])).toEqual(
			expect.arrayContaining([
				[first, 'moveRequested'],
				[move, 'waiting']
			])
		);

		await run(fake, STAFF, { type: 'accept', submission: move });
		expect((await mineView(fake.deps, HOST)).submissions.map((s) => [s.uri, s.state])).toEqual([
			[move, 'listed']
		]);
	});

	it('show one just sent or withdrawn as it is in their repo, however far behind the index is', async () => {
		const fake = fakeVenue();
		// An index that hears of nothing: the app's notice to it failed, or the firehose is slow.
		const frozen = await fake.deps.index.submissionsTo(MAIN);
		fake.deps.index = {
			...fake.deps.index,
			submissionsTo: async () => frozen,
			notify: async () => {}
		};
		const sent = await submitted(fake, HOST);
		expect((await mineView(fake.deps, HOST)).submissions.map((s) => s.state)).toEqual(['waiting']);
		expect((await calendarView(fake.deps, VENUE, 'main', HOST))?.you?.asked).toEqual([FRIDAY]);

		// Withdrawn, it is gone from both pages at once, so a submitter never sees Withdraw on what
		// they withdrew.
		await run(fake, HOST, { type: 'withdraw', submission: sent });
		expect((await mineView(fake.deps, HOST)).submissions).toEqual([]);
		expect((await calendarView(fake.deps, VENUE, 'main', HOST))?.you).toMatchObject({
			waiting: 0,
			asked: []
		});
	});
});

describe('submitting', () => {
	it("doesn't offer an event that already waits on the calendar, and says why, in the rule's words", async () => {
		const fake = fakeVenue();
		const sent = await submitted(fake, HOST);
		const offered = async () =>
			(await submitView(fake.deps, HOST, { slot: FRIDAY }))?.events.find(
				(event) => event.uri === eventUri(HOST)
			);

		expect(await offered()).toMatchObject({
			fits: true,
			refused:
				'This event is already waiting for an answer from this calendar. To ask again, or for another slot, withdraw that request first.'
		});
		// Withdrawn, it is offered again at once.
		await run(fake, HOST, { type: 'withdraw', submission: sent });
		expect((await offered())?.refused).toBeNull();
	});

	it('says whether the account may submit here at all, with the rule’s reason', async () => {
		const fake = fakeVenue();
		expect((await submitView(fake.deps, HOST, { calendar: MAIN }))?.may).toEqual({ ok: true });

		fake.records.set(MAIN, { ...fake.records.get(MAIN)!, submissions: SUBMISSIONS_STANDING_ONLY });
		expect((await submitView(fake.deps, HOST, { calendar: MAIN }))?.may).toEqual({
			ok: false,
			reason: "You can't submit events to this calendar."
		});
		fake.session.present = false;
		expect((await submitView(fake.deps, HOST, { calendar: MAIN }))?.may).toBeNull();
	});
});

describe("an invite's page", () => {
	it('says why someone who already holds its roles cannot use it', async () => {
		const fake = fakeVenue();
		const made = await run(fake, STAFF, {
			type: 'createInvite',
			roles: ['bar'],
			calendar: MAIN,
			lifetimeMs: 86_400_000,
			maxUses: 1
		});
		const hash = await hashCode(made.ok ? String(made.result.code) : '');

		expect((await inviteView(fake.deps, hash, BAR))?.you).toMatchObject({
			ok: false,
			code: 'alreadyMember'
		});
		expect(await inviteView(fake.deps, hash, NEWCOMER)).toMatchObject({
			calendar: { name: 'Live at the Hop Yard' },
			// What the role it gives may do, for the page to say before anyone joins.
			roles: [
				{
					key: 'bar',
					name: 'bar',
					grants: {
						everywhere: [],
						calendars: [{ name: 'Live at the Hop Yard', grants: [] }]
					}
				}
			],
			live: true,
			you: { ok: true }
		});
		expect(await inviteView(fake.deps, 'not-a-hash', NEWCOMER)).toBeNull();
	});

	it('says why a link no longer works, to anyone, so a newcomer knows to ask for another', async () => {
		const fake = fakeVenue();
		const made = await run(fake, STAFF, {
			type: 'createInvite',
			roles: ['bar'],
			lifetimeMs: 86_400_000,
			maxUses: 1
		});
		const hash = await hashCode(made.ok ? String(made.result.code) : '');
		const id = made.ok ? String(made.result.id) : '';
		expect((await inviteView(fake.deps, hash, null))?.ended).toBeNull();

		fake.invites.get(id)!.invite = { ...fake.invites.get(id)!.invite, uses: 1 };
		expect(await inviteView(fake.deps, hash, null)).toMatchObject({ live: false, ended: 'usedUp' });

		await run(fake, STAFF, { type: 'revokeInvite', id });
		expect((await inviteView(fake.deps, hash, null))?.ended).toBe('revoked');
	});
});
