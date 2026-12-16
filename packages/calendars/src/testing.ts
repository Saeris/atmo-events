import type { CalendarState, ListingState } from './calendars';
import { tokenOf } from './capabilities';
import type { Group } from './group';
import { PRESETS, startingAccess } from './presets';
import {
	LISTED,
	NSID,
	SLOT_OPEN,
	SUBMISSIONS_STANDING_ONLY,
	type CalendarRecord,
	type EventFacts,
	type ListingRecord,
	type Ref,
	type SlotRecord,
	type StandingRecord,
	type SubmissionRecord
} from './records';

/**
 * One venue for every test: The Hop Yard, a taproom run as a group account whose members are its own staff, with a main calendar that takes submissions from accounts it has given standing, and a patio calendar run separately. As on the reference group host, every member holds `member`, and a role that admits or removes members needs `member` in its `canAssign`.
 *
 * Everyone who submits is an outside account and a member of nothing here: a singer, a second band, a booking agent, and The Night Shift, a promoter that is itself a group with members of its own. Neither group is a member of the other.
 */

export const VENUE = 'did:plc:hopyard';
export const OTHER_VENUE = 'did:plc:elsewhere';

// The Hop Yard's members.
export const OWNER = 'did:plc:owner';
export const STAFF = 'did:plc:staff';
export const STAFF_2 = 'did:plc:staff2';
/** Bar staff: a member who runs no calendar. */
export const BAR = 'did:plc:bar';
/** Door staff, likewise. */
export const DOOR = 'did:plc:door';

// Outside accounts.
export const HOST = 'did:plc:host';
export const HOST_2 = 'did:plc:host2';
/** A booking agent, who writes the events of the acts they represent in their own repository. */
export const AGENT = 'did:plc:agent';
/** The Night Shift, a promoter that is a group account. */
export const PROMOTER = 'did:plc:nightshift';
/** A member of The Night Shift's group, and nothing at the Hop Yard. */
export const PROMOTER_MEMBER = 'did:plc:nightshiftbooker';
export const OUTSIDER = 'did:plc:outsider';

export const uri = (did: string, collection: string, rkey: string) =>
	`at://${did}/${collection}/${rkey}`;

export const MAIN = uri(VENUE, NSID.calendar, 'main');
export const PATIO = uri(VENUE, NSID.calendar, 'patio');
export const ELSEWHERE = uri(OTHER_VENUE, NSID.calendar, 'main');

export const NOW = new Date('2026-12-01T12:00:00.000Z');

export const GROUP: Group = {
	did: VENUE,
	roles: {
		member: {},
		admin: { permissions: ['include:org.atgrp.authManageAdmin'], canAssign: ['*'] },
		staff: {
			permissions: ['include:org.atgrp.authManageMembers'],
			canAssign: ['member', 'bar', 'door']
		},
		bar: {},
		door: {}
	},
	members: {
		[OWNER]: ['member', 'admin'],
		[STAFF]: ['member', 'staff'],
		[STAFF_2]: ['member', 'staff'],
		[BAR]: ['member', 'bar'],
		[DOOR]: ['member', 'door']
	},
	access: {
		group: startingAccess(),
		calendars: {
			[MAIN]: {
				$type: 'community.lexicon.calendar.access',
				grants: [{ role: 'staff', capabilities: [...PRESETS.staff, tokenOf('manageAccess')] }]
			}
		}
	}
};

/** The Night Shift's own group: the promoter's people, none of them the Hop Yard's. */
export const PROMOTER_GROUP: Group = {
	did: PROMOTER,
	roles: { member: {}, admin: { canAssign: ['*'] } },
	members: { [PROMOTER_MEMBER]: ['member', 'admin'] }
};

/** A calendar of the Hop Yard's, taking submissions only from accounts with standing unless `overrides` say otherwise. */
export const calendar = (
	overrides: Partial<CalendarRecord> = {},
	key = 'main'
): Ref<CalendarRecord> => ({
	uri: uri(VENUE, NSID.calendar, key),
	value: {
		$type: 'community.lexicon.calendar.calendar',
		name: key === 'main' ? 'Live at the Hop Yard' : 'The patio',
		submissions: SUBMISSIONS_STANDING_ONLY,
		exclusive: false,
		createdAt: '2026-11-01T00:00:00.000Z',
		...overrides
	}
});

/** Standing the Hop Yard gives `subject`: on `onCalendar`, or on every calendar when `null`. */
export const standing = (
	subject: string,
	onCalendar: string | null = MAIN,
	rkey = `standing-${subject.split(':').at(-1)}`
): Ref<StandingRecord> => ({
	uri: uri(VENUE, NSID.standing, rkey),
	value: {
		$type: 'community.lexicon.calendar.standing',
		subject,
		...(onCalendar === null ? {} : { calendar: onCalendar }),
		createdAt: '2026-11-15T00:00:00.000Z'
	}
});

/** The singer and the agent may submit to the main calendar; The Night Shift to every calendar. The second band has no standing. */
export const STANDING = [standing(HOST), standing(AGENT), standing(PROMOTER, null)];

/** The main calendar as the app reads it, with its Friday slot and nothing listed. */
export const stateOf = (overrides: Partial<CalendarState> = {}): CalendarState => ({
	calendar: calendar(),
	listings: [],
	slots: [slot()],
	standing: STANDING,
	...overrides
});

/** Friday evening, 18:00 to 23:00, three days after NOW. */
export const slot = (overrides: Partial<SlotRecord> = {}, rkey = 'friday'): Ref<SlotRecord> => ({
	uri: uri(VENUE, NSID.slot, rkey),
	value: {
		$type: 'community.lexicon.calendar.slot',
		calendar: MAIN,
		startsAt: '2026-12-04T18:00:00.000Z',
		endsAt: '2026-12-04T23:00:00.000Z',
		status: SLOT_OPEN,
		createdAt: '2026-11-20T00:00:00.000Z',
		...overrides
	}
});

/** An event by `author`, 19:00 to 22:00 on the Friday. */
export const event = (author: string, overrides: Partial<EventFacts> = {}): EventFacts => ({
	uri: uri(author, NSID.event, 'gig'),
	startsAt: '2026-12-04T19:00:00.000Z',
	endsAt: '2026-12-04T22:00:00.000Z',
	...overrides
});

/** `author`'s submission of `theEvent` to the main calendar, for `theSlot` (`null` for none: a plain request to be listed). */
export const submission = (
	author: string,
	theSlot: Ref<SlotRecord> | null = slot(),
	theEvent: EventFacts = event(author)
): Ref<SubmissionRecord> => ({
	uri: uri(author, NSID.submission, `sub-${theSlot?.uri.split('/').at(-1) ?? 'none'}`),
	value: {
		$type: 'community.lexicon.calendar.submission',
		calendar: theSlot?.value.calendar ?? MAIN,
		...(theSlot ? { slot: theSlot.uri } : {}),
		event: theEvent.uri,
		createdAt: '2026-12-01T11:00:00.000Z'
	}
});

export const listing = (
	value: Partial<ListingRecord> & Pick<ListingRecord, 'event'>,
	theEvent: EventFacts | null,
	rkey = 'l1'
): ListingState => ({
	uri: uri(VENUE, NSID.listing, rkey),
	value: {
		$type: 'community.lexicon.calendar.listing',
		calendar: MAIN,
		status: LISTED,
		createdAt: '2026-12-01T11:30:00.000Z',
		...value
	},
	event: theEvent
});

/** The listing the venue writes when it accepts `theSubmission`. */
export const accepted = (
	theSubmission: Ref<SubmissionRecord>,
	theEvent: EventFacts | null,
	rkey = 'l1'
): ListingState =>
	listing(
		{
			event: theSubmission.value.event,
			...(theSubmission.value.slot ? { slot: theSubmission.value.slot } : {}),
			submission: theSubmission.uri
		},
		theEvent,
		rkey
	);
