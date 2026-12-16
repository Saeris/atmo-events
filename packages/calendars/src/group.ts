import {
	ADMINISTRATOR,
	allCapabilities,
	findCapability,
	tokenOf,
	type CapabilityId,
	type Found
} from './capabilities';
import { authorOf, type AccessRecord } from './records';

/**
 * Who among the owner's own people may run its calendars.
 *
 * A calendar belongs to an account, a person or a group. A group account (Atmosphere Groups, `org.atgrp`) has **roles** (`org.atgrp.role`: an id, `permissions[]` and `canAssign[]`), and each member holds some of them (`org.atgrp.membership`); a person's account is a `Group` with no roles and no members, which runs its calendars itself. Roles are flat and unioned: nothing ever takes a capability away. The members are the owner's staff: an account that submits events is never made a member, and membership gives nothing when submitting (`calendars.ts`).
 *
 * What a role may do in a calendar is declared by the group in `community.lexicon.calendar.access`
 * records: one keyed `self` for every calendar, and one per calendar. A member's capabilities in a
 * calendar are the union of what their roles get from both. The group account itself may do
 * everything, as the spec makes it implicitly a member with every permission, and so may anyone
 * holding `#administrator` group-wide.
 *
 * Who manages whom follows the spec's `canAssign`, not an order of roles: see `members.ts`.
 *
 * Pure: the caller reads the group's records and hands them in.
 */

/** An `org.atgrp.role` record, as far as these rules read it. */
export interface RoleRecord {
	readonly displayName?: string;
	/** atproto permission strings for acting as the group, including `include:` permission sets. */
	readonly permissions?: readonly string[];
	/** Keys of roles this role may assign, or `*` for every role. */
	readonly canAssign?: readonly string[];
}

export interface Group {
	/** The owner's DID: a group account, or a person's account with no roles or members. */
	readonly did: string;
	/** `org.atgrp.role` records, by record key (the role id). */
	readonly roles: Readonly<Record<string, RoleRecord>>;
	/** Each member's roles, from their `org.atgrp.membership` record, by DID. */
	readonly members: Readonly<Record<string, readonly string[]>>;
	readonly access?: {
		/** The `community.lexicon.calendar.access` record keyed `self`: applies to every calendar. */
		readonly group?: AccessRecord;
		/** The `access` record for each calendar, by the calendar's URI. */
		readonly calendars?: Readonly<Record<string, AccessRecord>>;
	};
}

/** A role as people know it: its display name, or its key when it has none. */
export const roleName = (group: Group, role: string): string =>
	group.roles[role]?.displayName || role;

export const isGroupAccount = (group: Group, did: string | undefined): boolean => did === group.did;

/** Whether a record, such as a calendar, was written by this group. */
export const ownedBy = (group: Group, uri: string): boolean => authorOf(uri) === group.did;

/** A member's roles that the group still defines; `undefined` for someone who isn't a member. */
export const rolesOf = (group: Group, did: string | undefined): readonly string[] | undefined => {
	const held = did === undefined ? undefined : group.members[did];

	return held?.filter((role) => Object.hasOwn(group.roles, role));
};

/** Members, and the group account, which the spec makes implicitly a member. */
export const isMember = (group: Group, did: string | undefined): boolean =>
	isGroupAccount(group, did) || rolesOf(group, did) !== undefined;

/** The role every member of a group holds: the reference group host refuses a membership without it (`MemberRole`). */
export const MEMBER_ROLE = 'member';

/** `roles` with `member` among them, first, and each role once. */
export const withMemberRole = (roles: readonly string[]): string[] => [
	...new Set([MEMBER_ROLE, ...roles])
];

interface Held {
	readonly administrator: boolean;
	readonly capabilities: ReadonlySet<CapabilityId>;
}

const NOTHING: Held = { administrator: false, capabilities: new Set() };

const storedFor = (record: AccessRecord | undefined, roles: readonly string[]): string[] =>
	(record?.grants ?? [])
		.filter((grant) => roles.includes(grant.role))
		.flatMap((grant) => grant.capabilities);

/** Group-wide capabilities count only from the `self` record; others from either. */
const foundFor = (group: Group, roles: readonly string[], calendar?: string): Found[] => [
	...storedFor(group.access?.group, roles).flatMap((stored) => findCapability(stored) ?? []),
	...(calendar === undefined ? [] : storedFor(group.access?.calendars?.[calendar], roles))
		.flatMap((stored) => findCapability(stored) ?? [])
		.filter((found) => found.scope === 'calendar')
];

const heldByRoles = (group: Group, roles: readonly string[], calendar?: string): Held => {
	const capabilities = new Set(foundFor(group, roles, calendar).map((found) => found.id));

	return { administrator: capabilities.has(ADMINISTRATOR), capabilities };
};

/**
 * What a member holds in a calendar, or group-wide when `calendar` is `undefined`. Nothing at all
 * in a calendar this group didn't write, whoever is asking: the group's roles reach only its own.
 */
const heldIn = (group: Group, did: string | undefined, calendar?: string): Held => {
	if (calendar !== undefined && !ownedBy(group, calendar)) {
		return NOTHING;
	}

	if (isGroupAccount(group, did)) {
		return { ...NOTHING, administrator: true };
	}

	return heldByRoles(group, rolesOf(group, did) ?? [], calendar);
};

/** What is held, as stored tokens: in a calendar, only what one calendar can give, and everything for an administrator. */
const tokensOf = (held: Held, calendar?: string): string[] =>
	allCapabilities().flatMap(({ id, token, scope }) => {
		if (calendar !== undefined && scope === 'group' && id !== ADMINISTRATOR) {
			// Group-wide capabilities aren't something one calendar gives; ask group-wide.
			return [];
		}

		return held.administrator || held.capabilities.has(id) ? [token] : [];
	});

/** Whether a member may do everything in the group's calendars. */
export const isAdministrator = (group: Group, did: string | undefined): boolean =>
	heldIn(group, did).administrator;

/** Whether a member holds a capability in a calendar, or group-wide when `calendar` is `undefined`. */
export const holds = (
	group: Group,
	did: string | undefined,
	id: CapabilityId,
	calendar?: string
): boolean => {
	const held = heldIn(group, did, calendar);

	return held.administrator || held.capabilities.has(id);
};

/** A member's effective capabilities in a calendar, as stored tokens, for a UI to show and offer. Group-wide when `calendar` is `undefined`. */
export const capabilitiesIn = (
	group: Group,
	did: string | undefined,
	calendar?: string
): string[] => tokensOf(heldIn(group, did, calendar), calendar);

/**
 * What holding `role` gives in a calendar, as stored tokens, counted as `capabilitiesIn` counts a member's: the union of the group-wide record and the calendar's own, everything for `#administrator` group-wide. Group-wide when `calendar` is `undefined`, which is what the role holds in every calendar. A roles screen shows a role's ticks from this, so they say what the rules allow.
 */
export const roleCapabilitiesIn = (group: Group, role: string, calendar?: string): string[] =>
	(calendar !== undefined && !ownedBy(group, calendar)) || !Object.hasOwn(group.roles, role)
		? []
		: tokensOf(heldByRoles(group, [role], calendar), calendar);

/**
 * Every role a member may assign, revoke or eject: the union of `canAssign` across their roles,
 * `*` for every role. The group account may assign every role.
 */
export const assignable = (group: Group, did: string | undefined): '*' | ReadonlySet<string> => {
	if (isGroupAccount(group, did)) {
		return '*';
	}

	const entries = (rolesOf(group, did) ?? []).flatMap((role) => group.roles[role]?.canAssign ?? []);

	return entries.includes('*') ? '*' : new Set(entries);
};

export const mayAssign = (group: Group, did: string | undefined, role: string): boolean => {
	const union = assignable(group, did);

	return union === '*' || union.has(role);
};

/**
 * The permission sets that let a session write `org.atgrp.membership` records as the group. A role
 * that holds a permission only through some other set it `include:`s isn't recognised: resolving
 * sets needs the network, so a group that does this should list one of these directly.
 */
export const MEMBERSHIP_PERMISSIONS = [
	'include:org.atgrp.authManageMembers',
	'include:org.atgrp.authManageAdmin'
] as const;

/** Whether a member's roles let an app write memberships as the group for them. */
export const mayWriteMemberships = (group: Group, did: string | undefined): boolean =>
	isGroupAccount(group, did) ||
	(rolesOf(group, did) ?? []).some((role) =>
		(group.roles[role]?.permissions ?? []).some((permission) =>
			(MEMBERSHIP_PERMISSIONS as readonly string[]).includes(permission)
		)
	);

/**
 * Whether a role runs the group: it may assign every role, carries the admin permission set, or is
 * given `#administrator` group-wide. Such a role is never handed out by a link anyone could
 * pass on (`invites.ts`).
 */
export const confersAdministration = (group: Group, role: string): boolean => {
	const record = group.roles[role];

	return (
		(record?.canAssign ?? []).includes('*') ||
		(record?.permissions ?? []).includes('include:org.atgrp.authManageAdmin') ||
		storedFor(group.access?.group, [role]).includes(tokenOf(ADMINISTRATOR))
	);
};
