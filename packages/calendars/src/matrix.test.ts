import { describe, expect, it } from 'vitest';
import {
	decideAcceptSubmission,
	decideChangeStanding,
	decideCreateCalendar,
	decideDeclineSubmission,
	decideEditCalendar,
	decideListEvent,
	decideSlotChange,
	decideSubmission,
	decideUnlist,
	mayOfferEdit
} from './calendars';
import type { Decision } from './decision';
import { decideCreateInvite } from './invites';
import { decideChangeRoles } from './members';
import {
	accepted,
	BAR,
	event,
	GROUP,
	HOST,
	HOST_2,
	MAIN,
	NOW,
	OUTSIDER,
	OWNER,
	slot,
	STAFF,
	standing,
	stateOf,
	submission,
	VENUE
} from './testing';

/**
 * Who may do what, for each kind of account a venue calendar meets: the venue's own account, its owner (the group's admin), a staff member, a member of the bar staff who runs no calendar, a host with standing on the calendar, a second host without it, and someone who has nothing to do with the venue. The hosts are members of nothing here. Each row says why the line falls where it does; a change to any rule that moves it fails here.
 */

const PEOPLE = {
	venue: VENUE,
	owner: OWNER,
	staff: STAFF,
	bar: BAR,
	host: HOST,
	host2: HOST_2,
	outsider: OUTSIDER
} as const;

type Person = keyof typeof PEOPLE;
type Row = Readonly<Record<Person, boolean>>;

const hostsSubmission = submission(HOST);
const empty = stateOf();

const ACTIONS: ReadonlyArray<readonly [string, (actor: string) => Decision, Row]> = [
	[
		"create a calendar, which is the group's call, not one calendar's staff",
		(actor) => decideCreateCalendar(GROUP, actor, 'patio'),
		{
			venue: true,
			owner: true,
			staff: false,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		"edit the calendar's details, its submissions policy among them",
		(actor) => decideEditCalendar(GROUP, actor, MAIN),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		'add a slot',
		(actor) =>
			decideSlotChange(GROUP, actor, MAIN, { action: 'create', next: slot().value }, empty, NOW),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		"accept the host's submission, which a host can't do for themselves",
		(actor) =>
			decideAcceptSubmission(GROUP, actor, {
				submission: hostsSubmission,
				slot: slot(),
				event: event(HOST),
				state: empty,
				now: NOW
			}),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		"decline the host's submission",
		(actor) => decideDeclineSubmission(GROUP, actor, { submission: hostsSubmission, state: empty }),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		'list an event without a slot, which is how staff put their own events on',
		(actor) =>
			decideListEvent(GROUP, actor, { calendar: MAIN, event: event(HOST), state: empty, now: NOW }),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		"unlist the host's event, which its host may always do too",
		(actor) => decideUnlist(GROUP, actor, accepted(hostsSubmission, event(HOST))),
		{ venue: true, owner: true, staff: true, bar: false, host: true, host2: false, outsider: false }
	],
	[
		"be offered edit on the host's event, which only its author can write",
		(actor) => mayOfferEdit(actor, event(HOST).uri),
		{
			venue: false,
			owner: false,
			staff: false,
			bar: false,
			host: true,
			host2: false,
			outsider: false
		}
	],
	[
		'give the second host standing on the main calendar, which makes them no member',
		(actor) => decideChangeStanding(GROUP, actor, standing(HOST_2).value),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		'invite someone to the bar staff, since invites are for the venue’s own people',
		(actor) => decideCreateInvite(GROUP, actor, { roles: ['bar'], maxUses: 10 }),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	],
	[
		'move a member from the bar to the door',
		(actor) => decideChangeRoles(GROUP, actor, BAR, ['member', 'door']),
		{
			venue: true,
			owner: true,
			staff: true,
			bar: false,
			host: false,
			host2: false,
			outsider: false
		}
	]
];

describe.each(ACTIONS)('who may %s', (_, decide, row) => {
	it.each(Object.entries(row) as [Person, boolean][])('%s: %s', (person, expected) => {
		const decision = decide(PEOPLE[person]);

		expect(decision.ok).toBe(expected);

		if (!decision.ok) {
			// Every refusal says why, for the UI to show.
			expect(decision.reason.length).toBeGreaterThan(10);
		}
	});
});

describe('submitting their own event for the slot, on a calendar that takes submissions from accounts with standing', () => {
	it.each([
		['venue', 'cannotSubmit'],
		['owner', 'cannotSubmit'],
		['staff', 'cannotSubmit'],
		['bar', 'cannotSubmit'],
		['host', 'ok'],
		['host2', 'cannotSubmit'],
		['outsider', 'cannotSubmit']
	] as const)(
		'%s: %s, since standing decides, membership gives nothing, and staff list directly instead',
		(person, expected) => {
			const actor = PEOPLE[person];
			const decision = decideSubmission(GROUP, {
				submission: submission(actor),
				slot: slot(),
				event: event(actor),
				state: empty,
				now: NOW,
				submitted: []
			});

			expect(decision.ok ? 'ok' : decision.code).toBe(expected);
		}
	);
});
