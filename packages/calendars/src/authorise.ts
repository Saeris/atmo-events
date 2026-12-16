import { allow, deny, type Decision } from './decision';
import { confersAdministration, isAdministrator, rolesOf, type Group } from './group';
import { startingAccess } from './presets';
import type { AccessRecord } from './records';

/**
 * Who may let the one trusted application act as the group for its calendars (README, "How it is enforced").
 *
 * The application holds one shared session as the group, which an administrator approves once at the group host, and then writes calendars, slots, listings, access records and memberships for members it has checked against these rules. Approving it hands every member's checked requests the approver's authority, so only someone who already runs every calendar may give it: an administrator of the group's calendars.
 *
 * A group that has no group-wide `access` record yet has no calendar administrator. Then whoever holds a role that runs the group (`confersAdministration`) may approve, and the application first writes the starting `access` record giving that role `#administrator`, so the person who set it up is an administrator by the same records as everyone after them.
 */

export type AuthoriseDecision = Decision<{
	/** The group-wide `access` record (key `self`) to write before anything else, when the group had none. */
	readonly bootstrap?: AccessRecord;
}>;

export const decideAuthoriseApp = (group: Group, approver: string): AuthoriseDecision => {
	if (isAdministrator(group, approver)) {
		return allow;
	}

	if (group.access?.group === undefined) {
		const role = (rolesOf(group, approver) ?? []).find((held) =>
			confersAdministration(group, held)
		);

		if (role !== undefined) {
			return { ok: true, bootstrap: startingAccess(role) };
		}
	}

	return deny(
		'notAdministrator',
		"Only an administrator of this group's calendars can let an app run them."
	);
};
