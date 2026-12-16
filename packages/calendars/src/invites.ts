import { atUri, datetime, did } from '@saeris/valicon';
import * as v from 'valibot';
import { allow, deny, type Decision } from './decision';
import {
	confersAdministration,
	isGroupAccount,
	MEMBER_ROLE,
	mayAssign,
	mayWriteMemberships,
	roleName,
	withMemberRole,
	type Group
} from './group';

/**
 * Invites: how people join a group to host on its calendars, ported from taproom.social's
 * Discord-style invites.
 *
 * An invite is a code that gives roles when used. It expires (never later than 7 days), can be used
 * a set number of times, can be limited to named accounts, and can be revoked. **An invite is only as
 * good as the person who made it, at the moment it is used**: if they have left, or lost the right to
 * hand out its roles, it stops working, so removing someone also closes the doors they opened.
 *
 * Atmosphere Groups has an `org.atgrp.invite` record, written into one named account's inbox space,
 * and it carries no roles. It has no way to invite someone the group can't name yet. So an invite
 * here is **app-held state, never a record**: its code is a bearer secret, and a record anyone can
 * read can't hold one. Redeeming it ends in the spec's own records: the app writes the member's
 * `org.atgrp.membership` as the group, and the member writes their `org.atgrp.confirmation`. To
 * invite a known account, make an invite `for` them and also deliver an `org.atgrp.invite` to their
 * inbox, so spec-aware apps show it; the roles still come from this invite.
 *
 * Redeeming goes through the group host's own join flow, because the reference host refuses a membership for anyone without a waiting join request (`JoinRequestNotFound`) and any membership without the `member` role (`MemberRole`). `redemptionStep` says what to do next for each join policy and join state; the app calls it again after each step until the redeemer holds the invite's roles. A link alone is not enough under the `invite` policy.
 *
 * Pure, except `newInviteCode`: the app stores invites, counts uses and reads the group.
 */

/** How long an invite may last: Discord's choices, without "never", since an invite hands out access. */
export const INVITE_LIFETIMES = [
	{ label: '30 minutes', ms: 30 * 60_000 },
	{ label: '1 hour', ms: 60 * 60_000 },
	{ label: '6 hours', ms: 6 * 60 * 60_000 },
	{ label: '12 hours', ms: 12 * 60 * 60_000 },
	{ label: '1 day', ms: 24 * 60 * 60_000 },
	{ label: '7 days', ms: 7 * 24 * 60 * 60_000 }
] as const;

const LONGEST = INVITE_LIFETIMES.at(-1)?.ms ?? 0;

/** How many times an invite may be used, `0` for no limit. The default is 1. */
export const INVITE_USES = [1, 5, 10, 25, 50, 100, 0] as const;

/** Letters and digits that can't be misread for each other (no 0/O, 1/l/I), for a code someone may read out. */
const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LENGTH = 10;

const didString = v.pipe(v.string(), did());
const timestamp = v.pipe(v.string(), datetime());

export const inviteSchema = v.pipe(
	v.object({
		code: v.pipe(v.string(), v.length(CODE_LENGTH)),
		/** The `org.atgrp.role` keys given to whoever uses it. */
		roles: v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1), v.maxLength(10)),
		/** The calendar the invite leads to, for the join page to show. It scopes nothing: what the roles may do there is the calendar's `access` record. */
		calendar: v.optional(v.pipe(v.string(), atUri())),
		createdBy: didString,
		createdAt: timestamp,
		expiresAt: timestamp,
		/** `0` for no limit. */
		maxUses: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)),
		uses: v.pipe(v.number(), v.integer(), v.minValue(0)),
		/** Only these accounts may use it. */
		for: v.optional(v.pipe(v.array(didString), v.minLength(1), v.maxLength(100))),
		revokedAt: v.optional(timestamp),
		revokedBy: v.optional(didString)
	}),
	v.check((invite) => {
		const lasts = Date.parse(invite.expiresAt) - Date.parse(invite.createdAt);

		return lasts > 0 && lasts <= LONGEST;
	}, 'An invite lasts at most 7 days.')
);

export type Invite = v.InferOutput<typeof inviteSchema>;

/** A new invite code: ten characters, about 58 bits, from a cryptographic source. Guessing one also has to beat the app's rate limit. */
export const newInviteCode = (): string => {
	// Bytes at or above the last whole multiple of the alphabet are dropped, so every character is equally likely.
	const limit = 256 - (256 % ALPHABET.length);
	let code = '';

	while (code.length < CODE_LENGTH) {
		for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LENGTH))) {
			if (byte < limit && code.length < CODE_LENGTH) {
				code += ALPHABET[byte % ALPHABET.length];
			}
		}
	}

	return code;
};

/**
 * Whether `issuer` may make an invite giving `roles`: exactly when they could give those roles to a
 * member themselves (the memberships permission, and every role in their `canAssign`). An invite that
 * makes someone run the group must name one account and work once, so it can't be passed on.
 */
export const decideCreateInvite = (
	group: Group,
	issuer: string,
	invite: {
		readonly roles: readonly string[];
		readonly maxUses: number;
		readonly for?: readonly string[] | undefined;
	}
): Decision => {
	if (!mayWriteMemberships(group, issuer)) {
		return deny('cannotInvite', "You can't invite people to this group.");
	}

	const unknown = invite.roles.find((role) => !Object.hasOwn(group.roles, role));

	if (unknown !== undefined) {
		return deny('unknownRole', `This group has no ${unknown} role.`);
	}

	const outside = invite.roles.find((role) => !mayAssign(group, issuer, role));

	if (outside !== undefined) {
		return deny('roleNotAssignable', `You can't give the ${roleName(group, outside)} role.`);
	}

	if (
		invite.roles.some((role) => confersAdministration(group, role)) &&
		(invite.maxUses !== 1 || invite.for?.length !== 1)
	) {
		return deny(
			'adminInviteMustBeNamed',
			'An invite that makes someone an administrator must name one account and work once.'
		);
	}

	return allow;
};

/** Whether `revoker` may revoke an invite: whoever made it, anyone who could have, and the group account. */
export const decideRevokeInvite = (group: Group, revoker: string, invite: Invite): Decision =>
	isGroupAccount(group, revoker) ||
	invite.createdBy === revoker ||
	decideCreateInvite(group, revoker, invite).ok
		? allow
		: deny('cannotRevoke', "You can't revoke this invite.");

export type InviteRefusal =
	| 'revoked'
	| 'expired'
	| 'usedUp'
	| 'notForYou'
	| 'alreadyMember'
	| 'issuerLostAccess'
	| 'issuerCannotAdmit';

const REASONS: Readonly<Record<InviteRefusal, string>> = {
	revoked: 'This invite was revoked.',
	expired: 'This invite has expired.',
	usedUp: 'This invite has been used as many times as it allows.',
	notForYou: 'This invite is for someone else.',
	alreadyMember: 'You already have everything this invite gives.',
	issuerLostAccess: "Whoever made this invite can't hand out these roles any more.",
	issuerCannotAdmit:
		"Whoever made this invite can't let new members in: their roles can't give the member role."
};

/**
 * Whether `redeemer` may use an invite now, and if not, why, for the join page to say. The issuer's
 * right to give the invite's roles is checked against the group as it is now, not as it was.
 *
 * A member may use one too, to gain the roles it gives: under the `open` policy the host admits the redeemer with the default roles before the app can give the invite's, so redemption passes through being a member. Only someone who already holds every role it gives, or the group account, is refused.
 */
export const checkInvite = (
	invite: Invite,
	redemption: { readonly group: Group; readonly redeemer: string; readonly now: Date }
): Decision => {
	const { group, redeemer, now } = redemption;
	const refuse = (code: InviteRefusal) => deny(code, REASONS[code]);

	if (invite.revokedAt) {
		return refuse('revoked');
	}

	if (now.getTime() >= Date.parse(invite.expiresAt)) {
		return refuse('expired');
	}

	if (invite.maxUses > 0 && invite.uses >= invite.maxUses) {
		return refuse('usedUp');
	}

	if (invite.for && !invite.for.includes(redeemer)) {
		return refuse('notForYou');
	}

	const current = group.members[redeemer];

	if (
		isGroupAccount(group, redeemer) ||
		(current !== undefined && invite.roles.every((role) => current.includes(role)))
	) {
		return refuse('alreadyMember');
	}

	return decideCreateInvite(group, invite.createdBy, invite).ok
		? allow
		: refuse('issuerLostAccess');
};

/**
 * The `org.atgrp.membership` record the app writes as the group, keyed by the redeemer's DID, when `redemptionStep` says to admit them: the invite's roles, with `member`, which every membership must hold. The app also counts the use; the member writes their own `org.atgrp.confirmation`.
 */
export const membershipFor = (
	invite: Invite,
	now: Date
): {
	readonly $type: 'org.atgrp.membership';
	readonly roles: string[];
	readonly createdAt: string;
} => ({
	$type: 'org.atgrp.membership',
	roles: withMemberRole(invite.roles),
	createdAt: now.toISOString()
});

/** An Atmosphere Groups group's `joinPolicy`, from its `org.atgrp.config`. */
export type JoinPolicy = 'open' | 'approval' | 'invite';

/** What to do next to redeem an invite. */
export type RedemptionStep =
	/** Not a member and no request waiting: the redeemer calls `requestJoin` on the group host, then the app asks again with what it answered. */
	| { readonly step: 'requestJoin' }
	/**
	 * The group admits people only by an invite addressed to them, and none waits for the redeemer, so a link alone can't let them in: `requestJoin` would answer `JoinClosed`. An `org.atgrp.invite` has to reach their inbox first, written as the group by a member holding `invite`, and only if they have an inbox; then `requestJoin` admits them whatever the policy.
	 */
	| { readonly step: 'addressedInviteNeeded' }
	/** A join request waits: the app writes this membership as the group, which admits them. */
	| {
			readonly step: 'admit';
			readonly membership: ReturnType<typeof membershipFor>;
	  }
	/** A member already, as `requestJoin` makes them under `open` or with an addressed invite: the app updates their membership to these roles. */
	| { readonly step: 'assignRoles'; readonly roles: readonly string[] };

/**
 * The next step in redeeming an invite, or why it can't be redeemed: the one function a join page and the app's redemption handler both follow, so what the app does matches what the reference group host accepts.
 *
 * `group.members` says whether the redeemer is a member and with what roles; `requested` whether a join request from them waits (`requestJoin` answered `pending`, or `getJoinRequest` returns one); `invited` whether an `org.atgrp.invite` from the group waits in their inbox. A request left waiting from before the policy changed can still be admitted, so `requested` wins over the policy.
 */
export const redemptionStep = (
	invite: Invite,
	redemption: {
		readonly group: Group;
		readonly redeemer: string;
		readonly now: Date;
		readonly policy: JoinPolicy;
		readonly requested: boolean;
		readonly invited?: boolean;
	}
): Decision<RedemptionStep> => {
	const { group, redeemer, now, policy, requested, invited = false } = redemption;
	const checked = checkInvite(invite, { group, redeemer, now });

	if (!checked.ok) {
		return checked;
	}

	const current = group.members[redeemer];

	if (current !== undefined) {
		return { ok: true, step: 'assignRoles', roles: withMemberRole([...current, ...invite.roles]) };
	}

	if (requested) {
		// The host checks every role of a new membership against the writer's `canAssign`, `member` included.
		return mayAssign(group, invite.createdBy, MEMBER_ROLE)
			? { ok: true, step: 'admit', membership: membershipFor(invite, now) }
			: deny('issuerCannotAdmit', REASONS.issuerCannotAdmit);
	}

	return policy === 'invite' && !invited
		? { ok: true, step: 'addressedInviteNeeded' }
		: { ok: true, step: 'requestJoin' };
};

/** Whether an invite could still be used by someone: not revoked, expired or used up. What the invites list shows. */
export const isLive = (invite: Invite, now: Date): boolean =>
	invite.revokedAt === undefined &&
	now.getTime() < Date.parse(invite.expiresAt) &&
	(invite.maxUses === 0 || invite.uses < invite.maxUses);

/**
 * The invites to revoke when their maker is removed or loses roles: every one they made that could
 * still be used. They would stop working anyway (`issuerLostAccess`), but if the person is later
 * let back in, links they handed out before must not come back to life.
 */
export const invitesToWithdraw = (
	invites: readonly Invite[],
	issuer: string,
	now: Date
): Invite[] => invites.filter((invite) => invite.createdBy === issuer && isLive(invite, now));
