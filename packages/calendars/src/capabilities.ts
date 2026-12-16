import * as v from 'valibot';
import * as access from './lexicons/community.lexicon.calendar.access';
import { NSID } from './records';

/**
 * What one of the owner's roles can be allowed to do in a calendar: running it, never submitting to it, which is decided by the calendar's submissions policy and the owner's standing records (`calendars.ts`). Each capability is a token declared in `community.lexicon.calendar.access`, and an `access` grant stores the token's full name (`community.lexicon.calendar.access#manageSlots`), with no grammar to parse. The lexicon is the one list: the help a roles screen shows is each token's description, read from the generated schemas.
 *
 * Capabilities are divided by **calendar**: `group` capabilities count only from the group-wide `access` record (`self`), `calendar` capabilities from that record or the calendar's own.
 */

/** Where a capability counts from. */
export type Scope = 'group' | 'calendar';

export interface CapabilityDefinition {
	/** The token's name in `community.lexicon.calendar.access`. */
	readonly id: string;
	readonly label: string;
	readonly scope: Scope;
}

/** In the order a roles screen lists them. */
export const CAPABILITIES = [
	{ id: 'administrator', label: 'Do everything', scope: 'group' },
	{ id: 'createCalendar', label: 'Create and delete calendars', scope: 'group' },
	{ id: 'editCalendar', label: "Edit a calendar's details", scope: 'calendar' },
	{ id: 'manageAccess', label: 'Change who can do what', scope: 'calendar' },
	{ id: 'manageSlots', label: 'Add and change slots', scope: 'calendar' },
	{ id: 'manageListings', label: 'Accept, decline and remove events', scope: 'calendar' }
] as const satisfies readonly CapabilityDefinition[];

/** A capability by name, checked wherever code asks for one. */
export type CapabilityId = (typeof CAPABILITIES)[number]['id'];

/** The stored form of a capability: its token's full name. */
export const tokenOf = (id: CapabilityId): string => `${NSID.access}#${id}`;

/** Everything, including capabilities added later. */
export const ADMINISTRATOR: CapabilityId = 'administrator';

/** A capability with its stored token and the lexicon's description of it. */
export interface Found {
	readonly id: CapabilityId;
	readonly token: string;
	readonly label: string;
	readonly scope: Scope;
	/** The token's description in the lexicon, for a roles screen. */
	readonly help: string;
}

const ALL: readonly Found[] = CAPABILITIES.map(({ id, label, scope }) => ({
	id,
	token: tokenOf(id),
	label,
	scope,
	help: v.getDescription(access[id]) ?? ''
}));

/** Every capability, in the order a roles screen lists them. */
export const allCapabilities = (): readonly Found[] => ALL;

/**
 * The capability a stored string names, if any. Anything else, including another lexicon's token or a bare name, is never held, so a newer app's capabilities never widen what this one allows.
 */
export const findCapability = (stored: string): Found | undefined =>
	ALL.find((found) => found.token === stored);
