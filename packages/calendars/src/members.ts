import { hasReservedKey, RESERVED_CALENDAR_KEY } from './calendars';
import { ADMINISTRATOR, findCapability } from './capabilities';
import { allow, deny, type Decision } from './decision';
import {
	holds,
	isAdministrator,
	isGroupAccount,
	isMember,
	MEMBER_ROLE,
	mayAssign,
	mayWriteMemberships,
	roleName,
	ownedBy,
	type Group
} from './group';
import type { AccessRecord } from './records';

/**
 * Who manages whom, and who may change what roles may do.
 *
 * taproom.social decided this with an ordered list of roles, where nobody acts on a role or a person
 * at or above their own. Atmosphere Groups has no order: each role says which roles its holders may
 * assign (`canAssign`), and the group host checks that on every membership write. These rules follow
 * the spec, so what an app offers matches what the host will accept; a venue gets "staff can't touch
 * other staff" by leaving `staff` out of the Staff role's `canAssign`.
 *
 * What survives from taproom unchanged is "nobody grants more than they hold", which the spec also
 * requires of role and policy writes, and which applies here to the calendar's `access` records.
 */

/** A membership write as the spec's host checks it: memberships permission, and `canAssign` covering every role it adds or removes. */
const checkRoleChange = (
	group: Group,
	actor: string,
	changed: readonly string[]
): Decision | undefined => {
	if (!mayWriteMemberships(group, actor)) {
		return deny('cannotManageMembers', "You can't manage this group's members.");
	}

	const outside = changed.find((role) => !mayAssign(group, actor, role));

	return outside === undefined
		? undefined
		: deny(
				'roleNotAssignable',
				`You can't give or take away the ${roleName(group, outside)} role.`
			);
};

/** Whether `actor` may set `target`'s roles to `next`: every role added or removed must be one they may assign. */
export const decideChangeRoles = (
	group: Group,
	actor: string,
	target: string,
	next: readonly string[]
): Decision => {
	if (isGroupAccount(group, target)) {
		return deny('groupAccount', 'The group account holds everything; it has no roles to change.');
	}

	const current = group.members[target];

	if (current === undefined) {
		return deny('notMember', "They aren't a member yet. Invite them instead.");
	}

	const unknown = next.find((role) => !Object.hasOwn(group.roles, role));

	if (unknown !== undefined) {
		return deny('unknownRole', `This group has no ${unknown} role.`);
	}

	// The reference group host refuses such a write (`MemberRole`): everyone in the group holds `member`.
	if (!next.includes(MEMBER_ROLE)) {
		return deny(
			'memberRole',
			`Everyone in the group keeps the ${roleName(group, MEMBER_ROLE)} role. To put someone out, remove them instead.`
		);
	}

	const changed = [
		...next.filter((role) => !current.includes(role)),
		...current.filter((role) => !next.includes(role))
	];

	return checkRoleChange(group, actor, changed) ?? allow;
};

/** Whether `actor` may remove `target` from the group: every role they hold must be one `actor` may assign. */
export const decideRemoveMember = (group: Group, actor: string, target: string): Decision => {
	if (isGroupAccount(group, target)) {
		return deny('groupAccount', "The group account can't be removed from itself.");
	}

	const current = group.members[target];

	if (current === undefined) {
		return deny('notMember', "They aren't a member.");
	}

	return checkRoleChange(group, actor, current) ?? allow;
};

/** Who may manage whom: whether `actor` may change or remove `target`. */
export const canManage = (group: Group, actor: string, target: string): boolean =>
	isMember(group, target) && decideRemoveMember(group, actor, target).ok;

const capabilitiesOf = (record: AccessRecord | undefined, role: string): readonly string[] =>
	record?.grants.find((grant) => grant.role === role)?.capabilities ?? [];

/**
 * Whether `actor` may replace an `access` record: the group-wide one when `calendar` is
 * `undefined`, or the one for `calendar`.
 *
 * They need `#manageAccess` where the record applies. Every role whose capabilities change
 * must be one they may assign, as the spec requires of policy writes. Every capability they add must
 * be one they hold there: nobody grants more than they hold. Only an administrator makes another.
 * A calendar keyed `self` has no access record of its own, since `access/self` is every calendar's.
 */
export const decideChangeAccess = (
	group: Group,
	actor: string,
	change: {
		readonly calendar?: string;
		readonly before?: AccessRecord;
		readonly after: AccessRecord;
	}
): Decision => {
	const { calendar, before, after } = change;

	if (calendar !== undefined && !ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	if (calendar !== undefined && hasReservedKey(calendar)) {
		return deny(
			'reservedKey',
			`A calendar keyed "${RESERVED_CALENDAR_KEY}" can't have its own access settings: they would apply to every calendar.`
		);
	}

	if (!holds(group, actor, 'manageAccess', calendar)) {
		return deny('cannotManageAccess', "You can't change who may do what here.");
	}

	const roles = after.grants.map((grant) => grant.role);

	if (new Set(roles).size !== roles.length) {
		return deny('duplicateRole', 'Each role may appear once.');
	}

	for (const role of new Set([...roles, ...(before?.grants ?? []).map((grant) => grant.role)])) {
		const was = capabilitiesOf(before, role);
		const now = capabilitiesOf(after, role);
		const added = now.filter((stored) => !was.includes(stored));

		if (added.length === 0 && was.every((stored) => now.includes(stored))) {
			continue;
		}

		if (!mayAssign(group, actor, role)) {
			return deny(
				'roleNotAssignable',
				`You can't change what the ${roleName(group, role)} role may do.`
			);
		}

		if (now.length > 0 && !Object.hasOwn(group.roles, role)) {
			return deny('unknownRole', `This group has no ${role} role.`);
		}

		for (const stored of added) {
			const found = findCapability(stored);

			if (!found) {
				return deny('unknownCapability', `${stored} isn't a calendar capability.`);
			}

			if (calendar !== undefined && found.scope === 'group') {
				return deny('groupWideOnly', `${found.label} can only be given for every calendar.`);
			}

			const held =
				found.id === ADMINISTRATOR
					? isAdministrator(group, actor)
					: holds(group, actor, found.id, calendar);

			if (!held) {
				return deny('notHeld', `You can't give "${found.label}", which you don't hold here.`);
			}
		}
	}

	return allow;
};
