import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import MinePage from './+page.svelte';

// A host's own page shows each of their events once, with every calendar it is submitted to and how
// it stands there, so they can see that the venue's listing is a separate thing from their event.
// What they can do depends on that state: withdraw a request that waits, take a listed event off,
// and never anything that would delete the event itself.

const HOST = 'did:plc:host';
const VENUE = 'did:plc:venue';
const card = {
	uri: `at://${HOST}/community.lexicon.calendar.event/quiz`,
	did: HOST,
	rkey: 'quiz',
	cid: null,
	name: 'Pub quiz',
	startsAt: '2030-01-04T19:00:00.000Z',
	endsAt: '2030-01-04T22:00:00.000Z'
};
const submission = (
	rkey: string,
	calendar: string,
	state: string,
	listing: string | null = null,
	declined: { keptByAtmo: boolean; note: string | null } | null = state === 'declined'
		? { keptByAtmo: true, note: null }
		: null
) => ({
	uri: `at://${HOST}/community.lexicon.calendar.submission/${rkey}`,
	to: `at://${VENUE}/community.lexicon.calendar.calendar/${calendar}`,
	calendar: {
		uri: '',
		name: calendar === 'main' ? 'Main stage' : 'Late bar',
		group: VENUE,
		rkey: calendar,
		timezone: 'Europe/Berlin'
	},
	event: card.uri,
	card,
	slot: null,
	createdAt: '2030-01-01T12:00:00.000Z',
	state,
	listing,
	declined
});

/** A group HOST posts as. */
const PROMOTER = 'did:plc:nightshift';

const page = (
	submissions: unknown[],
	events: unknown[] = [card],
	as: { as: string | null; groups: { did: string; name: string }[] } = { as: null, groups: [] }
) =>
	render(MinePage, {
		props: {
			data: { view: { submissions, events }, venues: { [VENUE]: 'The Hop Yard' }, ...as } as never
		}
	}).body;

describe("a host's submissions", () => {
	it('shows an event once, with where it waits and where it is listed', () => {
		const html = page([
			submission('a', 'main', 'waiting'),
			submission('b', 'late', 'listed', `at://${VENUE}/community.lexicon.calendar.listing/l`)
		]);
		expect(html.match(/Pub quiz/g)).toHaveLength(1);
		expect(html).toContain('Waiting at The Hop Yard');
		expect(html).toContain('On the calendar');
		// Why it waits, where it waits.
		expect(html).toMatch(/Staff at The Hop Yard decide whether to list it/);
	});

	it('offers withdrawing only what waits, and taking off only what is listed', () => {
		const waiting = page([submission('a', 'main', 'waiting')]);
		expect(waiting).toContain('>Withdraw<');
		expect(waiting).not.toContain('Remove from this calendar');

		const listed = page([
			submission('b', 'main', 'listed', `at://${VENUE}/community.lexicon.calendar.listing/l`)
		]);
		expect(listed).toContain('Remove from this calendar');
		expect(listed).not.toContain('>Withdraw<');
		expect(listed).not.toMatch(/>Delete/);

		// Taken off already: nothing to do but submit it again.
		const off = page([
			submission('c', 'main', 'notListed', `at://${VENUE}/community.lexicon.calendar.listing/l`)
		]);
		expect(off).toContain('Taken off the calendar');
		expect(off).not.toContain('Remove from this calendar');
		expect(off).not.toContain('>Withdraw<');
	});

	it('tells the submitter of a decline, and offers to withdraw it so the event can be submitted again', () => {
		const html = page([submission('a', 'main', 'declined')]);
		expect(html).toContain('Declined by The Hop Yard');
		expect(html).toContain('to everyone else it looks unanswered');
		expect(html).toContain('>Withdraw<');
	});

	// A decline atmo keeps is known to its operator, one in the submitter's own inbox isn't: the page
	// must never claim more privacy than there is.
	it("says who knows of a decline by where it is kept, and shows staff's note beside it", () => {
		const held = page([submission('a', 'main', 'declined')]);
		expect(held).toContain('Only you and its staff know, and atmo, which keeps it');

		const inInbox = page([
			submission('a', 'main', 'declined', null, { keptByAtmo: false, note: 'Booked that night.' })
		]);
		expect(inInbox).toContain('Only you and its staff know: to everyone else');
		expect(inInbox).not.toContain('atmo, which keeps it');
		expect(inInbox).toContain('Note from The Hop Yard');
		expect(inInbox).toContain('Booked that night.');
	});

	it('says a listed event is hidden while its move waits, or because it overlaps another or left its time, never that it is on the calendar', () => {
		const listing = `at://${VENUE}/community.lexicon.calendar.listing/l`;
		expect(page([submission('a', 'main', 'moveRequested', listing)])).toContain(
			'Listed, move waiting'
		);
		for (const state of ['overlapsAnother', 'outOfTime']) {
			const html = page([submission('a', 'main', state, listing)]);
			expect(html, state).toContain('Listed, but hidden');
			expect(html, state).not.toContain('On the calendar');
		}
	});

	// A group submits as itself, so its members who post for it follow its submissions as a person
	// follows their own, and must never take the group's for their own.
	it("shows a group's submissions as the group's, with the way back to the person's own", () => {
		const groups = [{ did: PROMOTER, name: 'The Night Shift' }];
		const html = page([submission('a', 'main', 'waiting')], [card], { as: PROMOTER, groups });
		expect(html).toContain("The Night Shift's calendar submissions");
		expect(html).toContain("The Night Shift's events");
		expect(html).not.toContain('Your calendar submissions');
		expect(html).toContain('Waiting at The Hop Yard');
		expect(html).toContain('href="/calendars/mine"');

		// As themselves, the group is one link away.
		const own = page([], [card], { as: null, groups });
		expect(own).toContain('Your calendar submissions');
		expect(own).toContain(`href="/calendars/mine?as=${encodeURIComponent(PROMOTER)}"`);
	});

	it('says an event with no submissions is on no calendar, and what to do with none at all', () => {
		expect(page([])).toContain('Not on any venue');
		expect(page([], [])).toContain('No events yet');
	});
});
