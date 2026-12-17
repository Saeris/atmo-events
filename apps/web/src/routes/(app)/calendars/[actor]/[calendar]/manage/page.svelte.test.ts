import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import ManagePage from './+page.svelte';

// The management page is the staff's working surface: each waiting submission with who, what, when,
// its slot and whether it asks to move a listed event, a series made together answered together,
// each listed event with how it stands and whether it changed since it was listed, each slot with
// what holds it or asks for it, and who may submit. A thing staff can't do here says why where it
// is, rather than greying out silently.

const VENUE = 'did:plc:venue';
const slotUri = (rkey: string) => `at://${VENUE}/community.lexicon.calendar.slot/${rkey}`;
const slot = (rkey: string, heldBy: string | null = null) => ({
	uri: slotUri(rkey),
	startsAt: '2030-01-04T18:00:00.000Z',
	endsAt: '2030-01-04T22:00:00.000Z',
	name: `Night ${rkey}`,
	description: null,
	open: true,
	heldBy
});
const event = (did: string, name: string) => ({
	uri: `at://${did}/community.lexicon.calendar.event/${name}`,
	did,
	rkey: name,
	cid: null,
	name,
	startsAt: '2030-01-04T19:00:00.000Z',
	endsAt: '2030-01-04T21:00:00.000Z'
});

function page(view: Record<string, unknown>) {
	return render(ManagePage, {
		props: {
			data: {
				venue: { did: VENUE, handle: null, name: 'The Hop Yard' },
				names: { 'did:plc:host': { name: 'Rex' } },
				view: {
					calendar: {
						uri: `at://${VENUE}/community.lexicon.calendar.calendar/main`,
						rkey: 'main',
						name: 'Main stage',
						description: null,
						timezone: 'Europe/Berlin',
						place: null,
						address: null,
						submissions: 'standingOnly',
						exclusive: false
					},
					can: {
						editCalendar: false,
						manageSlots: true,
						manageListings: true,
						manageAccess: false,
						standingHere: false,
						standingEverywhere: false
					},
					slots: [],
					queue: [],
					notesTo: 'atmo',
					declined: [],
					listed: [],
					standing: [],
					blocked: [],
					access: null,
					groupAccess: null,
					...view
				}
			} as never
		}
	}).body;
}

describe("a calendar's management page", () => {
	const queued = (rkey: string, name: string, extra: Record<string, unknown> = {}) => {
		const card = event('did:plc:host', name);
		return {
			submission: `at://did:plc:host/community.lexicon.calendar.submission/${rkey}`,
			author: 'did:plc:host',
			event: card.uri,
			card,
			slot: null,
			message: null,
			createdAt: '2030-01-01T12:00:00.000Z',
			blocked: null,
			move: false,
			...extra
		};
	};

	it('shows a waiting submission with who sent it, its slot and their note, and says once that a decline publishes nothing', () => {
		const html = page({
			slots: [slot('2')],
			queue: [
				[
					queued('a', 'Pub quiz', {
						slot: slot('2'),
						message: { text: 'We bring the buzzers.', keptByAtmo: false }
					})
				]
			]
		});
		expect(html).toContain('by Rex');
		expect(html).toContain('Night 2');
		expect(html).toContain('We bring the buzzers.');
		// Staff are told once what a decline does: only the submitter learns of it.
		expect(html).toMatch(/only the submitter is told, and to everyone else it looks\s+unanswered/);
		// And the slot it asks for says a request waits for it.
		expect(html).toMatch(/1\s+request\s+waiting/);
	});

	it('says a request asks to move an event listed here, which accepting moves rather than lists twice', () => {
		const html = page({ queue: [[queued('a', 'Pub quiz', { move: true })]] });
		expect(html).toMatch(/Asks to move this event, which is listed here already/);
	});

	it('shows a series made together as one request, each event ticked to list or left to decline, answered together', () => {
		const html = page({
			queue: [[queued('a', 'Week one'), queued('b', 'Week two'), queued('c', 'Week three')]]
		});
		expect(html).toContain('3 events from Rex, made together');
		for (const name of ['Week one', 'Week two', 'Week three']) {
			expect(html).toMatch(new RegExp(`<input[^>]*aria-label="List ${name}"`));
		}
		expect(html.match(/>Answer the series</g)).toHaveLength(1);
	});

	it('says when a listed event is hidden, and why, and when it changed since it was listed', () => {
		const jazz = event('did:plc:host', 'Jazz');
		const html = page({
			listed: [
				{
					listing: `at://${VENUE}/community.lexicon.calendar.listing/l`,
					event: jazz.uri,
					card: jazz,
					slot: null,
					view: 'outOfTime',
					changed: true
				}
			]
		});
		expect(html).toContain('Changed since you listed it');
		expect(html).toContain('its author moved it away from the time you listed it at');
	});

	it('shows who has standing and who is blocked to someone who may change them, and says standing makes no one a member', () => {
		const html = page({
			can: {
				editCalendar: false,
				manageSlots: false,
				manageListings: true,
				manageAccess: false,
				standingHere: true,
				standingEverywhere: true
			},
			standing: [{ uri: 'at://s', subject: 'did:plc:host', everywhere: true }],
			blocked: ['did:plc:spammer']
		});
		expect(html).toContain('Only accounts given standing may submit');
		expect(html).toContain('never makes anyone a member of');
		expect(html).toMatch(/Rex<\/span>[\s\S]*every calendar of The Hop Yard/);
		expect(html).toContain('did:plc:spammer');
		expect(html).toContain('>Unblock<');
		// Without the say over every calendar, the block list isn't shown at all.
		expect(
			page({
				can: {
					editCalendar: false,
					manageSlots: false,
					manageListings: true,
					manageAccess: false,
					standingHere: true,
					standingEverywhere: false
				},
				blocked: []
			})
		).not.toContain('Blocked');
	});

	it('won’t offer to remove a slot an event holds, and says what to do first', () => {
		const jazz = event('did:plc:host', 'Jazz');
		const html = page({
			slots: [slot('1', jazz.uri)],
			listed: [
				{
					listing: `at://${VENUE}/community.lexicon.calendar.listing/l`,
					event: jazz.uri,
					card: jazz,
					slot: slot('1'),
					view: 'listed',
					changed: false
				}
			]
		});
		expect(html).toContain('Taken by Jazz');
		const remove = html.match(
			/<button[^>]*>(?:<!--[^>]*-->|\s)*Remove(?:<!--[^>]*-->|\s)*<\/button>/
		)?.[0];
		expect(remove).toMatch(/\sdisabled/);
		expect(remove).toMatch(/aria-describedby="held-/);
		expect(html).toContain('remove that event from the calendar first');
		// A listing is removed from the calendar, never deleted.
		expect(html).toContain('Remove from calendar');
		expect(html).not.toMatch(/>Delete</);
	});

	it("shows in the calendar's own grid what each role may do here because every calendar gives it, ticked and said in words, and not to be changed here", () => {
		const token = (id: string) => `community.lexicon.calendar.access#${id}`;
		const html = page({
			can: {
				editCalendar: false,
				manageSlots: false,
				manageListings: false,
				manageAccess: true,
				standingHere: false,
				standingEverywhere: false
			},
			access: {
				calendar: `at://${VENUE}/community.lexicon.calendar.calendar/main`,
				roles: [{ key: 'bar', name: 'Bar' }],
				capabilities: [
					{ token: token('manageSlots'), label: 'Add and change slots', help: '' },
					{ token: token('editCalendar'), label: "Edit a calendar's details", help: '' }
				],
				// This calendar's own record gives the bar staff nothing; every calendar lets them manage
				// slots.
				grants: {},
				inherited: { bar: [token('manageSlots')] },
				editable: true,
				locked: {}
			}
		});
		const box = (label: string) =>
			html.match(new RegExp(`<input[^>]*aria-label="Bar: ${label}"[^>]*>`))?.[0] ?? '';
		// The attribute, not a `checked:` or `disabled:` style in the box's class.
		const CHECKED = /\schecked(?![\w:-])/;
		const DISABLED = /\sdisabled(?![\w:-])/;
		// Held, as the rules count it, and fixed here: not a box anyone can untick on this calendar.
		expect(box('Add and change slots')).toMatch(CHECKED);
		expect(box('Add and change slots')).toMatch(DISABLED);
		// Said in words, not only by a greyed tick, and explained, with the way to where it is set.
		expect(box('Add and change slots')).toMatch(/aria-describedby="[^"]*-everywhere"/);
		expect(html).toMatch(/every calendar<\/span>/);
		expect(html).toContain(`href="/calendars/${VENUE}#every-calendar"`);
		// What only this calendar could give stays the calendar's own to tick.
		expect(box("Edit a calendar's details")).toMatch(/^<input/);
		expect(box("Edit a calendar's details")).not.toMatch(CHECKED);
		expect(box("Edit a calendar's details")).not.toMatch(DISABLED);
	});

	// A decline atmo keeps is known to its operator, one in a submitter's own inbox isn't: staff must
	// never be told more privacy than there is.
	it('says who else sees declines by where each is kept', () => {
		const declined = (rkey: string, keptByAtmo: boolean) => ({
			submission: `at://did:plc:host/community.lexicon.calendar.submission/${rkey}`,
			author: 'did:plc:host',
			event: event('did:plc:host', rkey).uri,
			card: event('did:plc:host', `Declined ${rkey}`),
			keptByAtmo
		});
		const inInbox = page({ declined: [declined('a', false)] });
		expect(inInbox).toContain('Only you and each submitter see these. To everyone else');
		expect(inInbox).not.toContain('kept by atmo');
		const mixed = page({ declined: [declined('a', false), declined('b', true)] });
		expect(mixed).toContain('and atmo sees those it keeps');
		expect(mixed.match(/kept by atmo/g)).toHaveLength(1);
	});

	// Where a venue keeps no calendar inbox, atmo holds every note a submitter sends it: staff are
	// told so, never that a note is private from atmo, and offered no inbox to turn on here, where
	// only an administrator's page offers it.
	it('says in a sentence that atmo holds submitters’ notes, and offers no inbox to turn on', () => {
		const shown = page({ notesTo: 'atmo' }).replace(/\s+/g, ' ');
		expect(shown).toContain(
			'atmo holds the notes submitters send The Hop Yard, and can read them.'
		);
		expect(shown).not.toMatch(/Turn on the calendar inbox|Let atmo read|atmo doesn't keep/);
	});

	// With the venue's inbox on, a note there is private from atmo's operator and one atmo holds
	// isn't: each says which, never more privacy than there is.
	it('says notes go into the venue’s inbox when it keeps one, and marks each note atmo holds', () => {
		const shown = page({
			notesTo: 'inbox',
			queue: [
				[queued('a', 'Pub quiz', { message: { text: 'Buzzers.', keptByAtmo: false } })],
				[queued('b', 'Bingo', { message: { text: 'Balls.', keptByAtmo: true } })]
			]
		}).replace(/\s+/g, ' ');
		expect(shown).toContain(
			'go into its calendar inbox at the group host, which only The Hop Yard reads'
		);
		expect(shown).not.toContain('atmo holds the notes');
		expect(shown.match(/Note from Rex · kept by atmo/g)).toHaveLength(1);
	});

	it('says what to do next when nothing waits, from whether others have anything to ask for', () => {
		expect(page({ slots: [] })).toContain('Add an open slot below');
		expect(page({ slots: [slot('3')] })).toContain('Your open slots are on the public page');
	});
});
