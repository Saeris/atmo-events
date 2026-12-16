import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import CalendarPage from './+page.svelte';

// The public calendar chooses its main action and its empty state for who is looking: staff are
// sent to manage it, an account the calendar takes submissions from to submit, a visitor to sign
// in, and anyone else is told why not in the rule's words. Each sees the same events and slots, in
// one timeline in the calendar's zone.

const SLOT = 'at://did:plc:venue/community.lexicon.calendar.slot/friday';
const MAIN = 'at://did:plc:venue/community.lexicon.calendar.calendar/main';
/** A group the viewer posts as. */
const PROMOTER = 'did:plc:nightshift';

function page(
	you: Record<string, unknown> | null,
	opts: { signedIn?: boolean; empty?: boolean; submissions?: string } = {}
) {
	return render(CalendarPage, {
		props: {
			data: {
				venue: { did: 'did:plc:venue', handle: 'hopyard.test', name: 'The Hop Yard' },
				names: {},
				groupNames: { [PROMOTER]: 'The Night Shift' },
				signedIn: opts.signedIn ?? you !== null,
				view: {
					calendar: {
						uri: 'at://did:plc:venue/community.lexicon.calendar.calendar/main',
						rkey: 'main',
						name: 'Main stage',
						description: null,
						timezone: 'Europe/Berlin',
						place: null,
						address: null,
						submissions: opts.submissions ?? 'open',
						exclusive: false
					},
					events: [],
					slots: opts.empty
						? []
						: [
								{
									uri: SLOT,
									startsAt: '2030-01-04T18:00:00.000Z',
									endsAt: '2030-01-04T22:00:00.000Z',
									name: 'Friday night',
									description: null,
									open: true
								}
							],
					setUp: 'ready',
					you
				}
			} as never
		}
	}).body;
}

const host = { refused: null, groups: [], manage: false, waiting: 0, queue: null, asked: [] };
const staff = {
	refused: "You can't submit events to this calendar.",
	groups: [],
	manage: true,
	waiting: 0,
	queue: 3,
	asked: []
};

describe("a calendar's public page", () => {
	it('sends staff to manage it, saying how much waits for them', () => {
		const html = page(staff);
		expect(html).toContain('Manage calendar');
		expect(html).toMatch(/3 waiting/);
		expect(html).not.toContain('Ask for this slot');
	});

	it('lets an account the calendar takes submissions from ask for a slot, and says once that staff decide and the event stays theirs', () => {
		const html = page(host);
		expect(html).toContain('Ask for this slot');
		expect(html).toMatch(/staff decide, and the event\s+stays yours/);
		expect(html).not.toContain('Manage calendar');
	});

	it('marks a slot a submitter already asked for instead of offering it again', () => {
		const html = page({ ...host, waiting: 1, asked: [SLOT] });
		expect(html).toContain('You asked for this');
		expect(html).not.toContain('Ask for this slot');
		expect(html).toMatch(/You have 1 event waiting for staff at The Hop Yard/);
	});

	it('asks a visitor to sign in, saying who the calendar takes submissions from, which needs no membership', () => {
		const visitor = page(null, { signedIn: false });
		expect(visitor).toContain('Sign in to ask for a slot');
		expect(visitor).toContain(
			'Any account can submit its own events here, without joining The Hop Yard'
		);
	});

	it("tells an account the calendar refuses why, in the rule's words, never sending it to join", () => {
		const refused = page(
			{ ...host, refused: "You can't submit events to this calendar." },
			{ submissions: 'standingOnly' }
		);
		expect(refused).toContain("You can't submit events to this calendar.");
		expect(refused).toContain('It takes submissions from accounts The Hop Yard has given standing');
		expect(refused).not.toContain('Ask for this slot');
		expect(refused).not.toMatch(/invite|member/i);
	});

	// There is no list of calendars to choose from, so a calendar's own page is the way in: for a
	// group the calendar admits too, when it refuses the person who posts as it.
	it('sends someone it refuses to submit as a group they post as that it admits, saying whose turn it is', () => {
		const refusal = "You can't submit events to this calendar.";
		const html = page(
			{ ...host, refused: refusal, groups: [PROMOTER] },
			{ submissions: 'standingOnly' }
		);
		const as = `as=${encodeURIComponent(PROMOTER)}`;
		expect(html).toContain('Submit an event as The Night Shift');
		expect(html).toContain(`?calendar=${encodeURIComponent(MAIN)}&amp;${as}`);
		expect(html).toContain(`?slot=${encodeURIComponent(SLOT)}&amp;${as}`);
		expect(html).toMatch(/You can't submit events to this calendar\.\s+The Night Shift can ask/);

		// Admitted themselves, they submit as themselves, and choose a group on the submit page.
		const own = page({ ...host, groups: [PROMOTER] });
		expect(own).toContain('>Submit an event<');
		expect(own).not.toContain(as);
	});

	it('says what to do next when nothing is on, differently for each', () => {
		expect(page(staff, { empty: true })).toMatch(/Add open slots for others\s+to ask for/);
		expect(page(host, { empty: true })).toMatch(/You can still submit an event without a\s+slot/);
		expect(page(null, { signedIn: false, empty: true })).toContain('Check back soon.');
	});

	it('names the zone its times are in once', () => {
		const html = page(null, { signedIn: false });
		expect(html.match(/Berlin time/g)).toHaveLength(1);
	});
});
