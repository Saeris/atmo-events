import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { PRESETS } from 'calendars/presets';
import VenuePage from './+page.svelte';

// A venue's page says who is looking and what they can do, names every role in one sentence made
// from what it holds, and gives each viewer the action that fits them: an administrator makes
// calendars, staff manage. Its roles are its own people's; an account that submits events is never
// a member, and is told it needn't be.

const VENUE = 'did:plc:venue';
const MAIN = `at://${VENUE}/community.lexicon.calendar.calendar/main`;
const t = (id: string) => `community.lexicon.calendar.access#${id}`;
const ROLES = [
	{ key: 'admin', name: 'Admin' },
	{ key: 'staff', name: 'Staff' },
	{ key: 'bar', name: 'Bar' },
	{ key: 'member', name: 'Member' }
];

function page(
	you: Record<string, unknown> | null,
	view: Record<string, unknown> = {},
	signedIn = you !== null
) {
	return render(VenuePage, {
		props: {
			data: {
				venue: { did: VENUE, handle: null, name: 'The Hop Yard' },
				names: { 'did:plc:rex': { handle: 'rex.test' } },
				signedIn,
				viewer: you ? 'did:plc:viewer' : null,
				canApprove: true,
				notice: null,
				noticeDone: false,
				view: {
					calendars: [
						{
							uri: MAIN,
							rkey: 'main',
							name: 'Main stage',
							description: null,
							timezone: null,
							place: null,
							address: null
						}
					],
					setUp: 'ready',
					you,
					members: [
						{ did: 'did:plc:rex', roles: ['member', 'bar'] },
						{ did: 'did:plc:viewer', roles: ['member', 'staff'] }
					],
					roles: ROLES,
					access: {
						roles: ROLES,
						capabilities: [],
						grants: {
							admin: [...PRESETS.admin],
							staff: [t('manageListings')],
							bar: []
						},
						inherited: {},
						editable: false,
						locked: {}
					},
					invites: [],
					invitesAvailable: true,
					lifetimes: [],
					uses: [],
					calendarGrants: { [MAIN]: {} },
					counts: { [MAIN]: { openSlots: 2, waiting: you ? 1 : null } },
					joinPolicy: 'approval',
					approved: null,
					inbox: null,
					...view
				}
			} as never
		}
	}).body;
}

const member = (roles: string[], perCalendar: string[], extra: Record<string, unknown> = {}) => ({
	member: true,
	roles: ['member', ...roles],
	administrator: false,
	createCalendar: false,
	perCalendar: { [MAIN]: perCalendar },
	inviteRoles: [],
	...extra
});

describe("a venue's page", () => {
	it('names every role in one sentence from what it holds, with who holds it', () => {
		const html = page(member(['staff'], [t('manageListings')]));
		expect(html).toContain('Belongs to the group, with nothing to do on its calendars yet.');
		expect(html).toContain('Answers submissions on every calendar.');
		expect(html).toContain('@rex.test');
		// Counts said openly.
		expect(html).toContain('2 members · Staff: 1 · Bar: 1');
		// No role is about submitting.
		expect(html).not.toMatch(/[Ss]ubmits their own events/);
	});

	it('tells staff what they do here and sends them to manage, with what waits', () => {
		const html = page(member(['staff'], [t('manageListings')]));
		expect(html).toMatch(/a member as\s+Staff/);
		expect(html).toContain('1 waiting for staff');
		expect(html).toContain('>Manage<');
	});

	it('sends a member who runs no calendar nowhere to manage', () => {
		const html = page(member(['bar'], []));
		expect(html).not.toContain('You help run it');
		expect(html).not.toContain('>Manage<');
	});

	it('tells a signed-in account that is not a member it needs no membership to submit', () => {
		const html = page(null, { members: [], access: null }, true);
		expect(html).toMatch(/You're not a member of The Hop Yard, and you don't need to be/);
		expect(html).not.toContain('invite');
	});

	it('offers an administrator a new calendar, and an empty venue the first one', () => {
		const admin = member(['admin'], [], { administrator: true, createCalendar: true });
		expect(page(admin)).toContain('New calendar');
		expect(page(admin, { calendars: [] })).toContain('Make the first one.');
		expect(page(null, { calendars: [] })).toContain(
			"The Hop Yard hasn't published any calendars yet."
		);
	});

	// Where private answers to the group go is the administrator's to set, so it is said to them
	// plainly: atmo keeps them and can read them, or the group's own inbox does.
	it('tells an administrator whether the calendar inbox is on, and offers to turn it on only while it is off', () => {
		const admin = member(['admin'], [], { administrator: true });
		const off = page(admin, { inbox: 'off' }).replace(/\s+/g, ' ');
		expect(off).toContain('Calendar inbox: off');
		expect(off).toContain('atmo keeps the notes that submitters send The Hop Yard');
		expect(off).toContain('Turn on the calendar inbox');
		const on = page(admin, { inbox: 'on' }).replace(/\s+/g, ' ');
		expect(on).toContain('Calendar inbox: on');
		expect(on).toContain('which anyone can write in and only The Hop Yard reads');
		expect(on).not.toContain('Turn on the calendar inbox');
		expect(page(admin, { inbox: 'approveAgain' })).toContain(
			"This approval doesn't let atmo make the inbox or read it."
		);
		// Staff don't see it at all.
		expect(page(member(['staff'], [t('manageListings')]))).not.toContain('Calendar inbox');
	});

	it('shows a visitor only the calendars, without members or roles', () => {
		const html = page(null, { members: [], access: null });
		expect(html).toContain('Sign in to see what you can do here.');
		expect(html).not.toContain('People and roles');
	});
});
