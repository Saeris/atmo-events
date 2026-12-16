import { tokenOf } from './capabilities';
import type { AccessRecord } from './records';

/**
 * Starting points for an owner's `access` records, which it can edit like any other. The role ids are the owner's own `org.atgrp.role` keys; these are the ones the README's example uses. There is no preset for submitting: who may submit is the calendar's submissions policy and the owner's standing records, not a role.
 */
export const PRESETS = {
	/** Runs everything: give it to the group's `admin` role, group-wide. */
	admin: [tokenOf('administrator')],
	/** Runs a calendar day to day. */
	staff: [tokenOf('editCalendar'), tokenOf('manageSlots'), tokenOf('manageListings')]
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** The group-wide `access` record (key `self`) a new calendar app writes: the group's admins run every calendar. */
export const startingAccess = (adminRole = 'admin'): AccessRecord => ({
	$type: 'community.lexicon.calendar.access',
	grants: [{ role: adminRole, capabilities: [...PRESETS.admin] }]
});
