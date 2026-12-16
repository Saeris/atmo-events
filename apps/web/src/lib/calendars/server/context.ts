// The way into a calendars page or command: calendars on, the venue a group at a group host this
// site acts at, and a refusal turned into an HTTP error carrying the rule's reason.
import { error } from '@sveltejs/kit';
import { resolveGroup } from '#lib/groups/server/group.js';
import { groups } from '#lib/groups/server/groups.js';
import { groupHostCheck } from '#lib/groups/server/host-api.js';
import { groupHostName } from '#lib/groups/server/known-group.js';
import { errorKind } from '#lib/groups/server/xrpc.js';
import type { ActResult } from './act';
import { requireCalendarsEnabled } from './enabled';
import { LockBusy } from './state';

export const VENUE_NOT_FOUND = 'Venue not found';

/** When its group host could not be checked just now, as a group's own page says it. */
export const VENUE_UNCHECKED = 'This venue could not be checked right now. Try again shortly.';

export interface Venue {
	did: string;
	handle: string | null;
	name: string;
}

/** A venue is a group at a group host this site acts at: one it asks (`allowedOrigin`) that
 *  passed the check of a group host, as a group's own page offers acts there only then. Anything
 *  else is the same 404; a host that could not be checked just now is said to be so. */
export async function requireVenue(actor: string): Promise<Venue> {
	requireCalendarsEnabled();
	const group = await resolveGroup(actor);
	const origin = group ? groups().allowedOrigin(group.pds) : null;
	if (!group || !origin) error(404, VENUE_NOT_FOUND);
	const check = await groupHostCheck(origin);
	if (check === 'unknown') error(503, VENUE_UNCHECKED);
	if (check !== 'host') error(404, VENUE_NOT_FOUND);
	const name = await groupHostName(group.did);
	return { did: group.did, handle: group.handle, name: name ?? group.handle ?? group.did };
}

/** Refusals a person can't fix by trying again: they lack the role, or it isn't theirs. */
const FORBIDDEN =
	/^(cannot|not(ThisGroup|You|Administrator|Author|ForYou)|roleNotAssignable|notHeld|issuer|submitPermission|groupAccount|memberRole|adminInviteMustBeNamed)/;
/** Refusals about something that isn't there. */
const MISSING =
	/^(unknown(Invite)?|calendarMissing|slotMissing|submissionGone|eventMissing|notListed)$/;

/** The rule's refusal as an HTTP error whose message is its reason. */
export function statusOf(code: string): 403 | 404 | 409 {
	if (FORBIDDEN.test(code)) return 403;
	if (MISSING.test(code)) return 404;
	return 409;
}

/** The result's data, or the refusal thrown as an error with the rule's reason. */
export function resultOf(result: ActResult): Record<string, unknown> {
	if (!result.ok) error(statusOf(result.code), result.reason);
	return result.result;
}

/** Runs a calendar write, turning a busy lock or an unreachable host into errors that say so, and
 *  nothing more. */
export async function writing<T>(what: string, run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (e) {
		if (e && typeof e === 'object' && 'status' in e && 'body' in e) throw e;
		if (e instanceof LockBusy) {
			error(503, 'Someone else is changing this calendar right now. Try again in a moment.');
		}
		console.error(`[calendars] ${what} failed: ${errorKind(e)}`);
		error(502, 'The group host or a server it needs could not be reached. Try again shortly.');
	}
}
