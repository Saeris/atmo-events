import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import type { Group } from './group';
import {
	checkInvite,
	decideCreateInvite,
	decideRevokeInvite,
	inviteSchema,
	invitesToWithdraw,
	isLive,
	membershipFor,
	newInviteCode,
	redemptionStep,
	type Invite,
	type JoinPolicy
} from './invites';
import { BAR, DOOR, GROUP, HOST, MAIN, NOW, OWNER, STAFF, STAFF_2, VENUE } from './testing';

/**
 * Invites are how a venue's own people join its group, and each one hands out access. The cases are the ways
 * that access could leak: a link that outlives its purpose, a link posted where it shouldn't be, and
 * a staff member whose links keep letting people in after they're gone.
 */

const NEW_STAFF = 'did:plc:newstaff';
/** A venue that stopped letting staff manage members: the members permission set taken out of Staff. */
const NO_STAFF_INVITES: Group = {
	...GROUP,
	roles: { ...GROUP.roles, staff: { canAssign: ['bar', 'door'] } }
};

const invite = (overrides: Partial<Invite> = {}): Invite => ({
	code: 'abcdefghij',
	roles: ['bar'],
	calendar: MAIN,
	createdBy: STAFF,
	createdAt: '2026-12-01T00:00:00.000Z',
	expiresAt: '2026-12-02T00:00:00.000Z',
	maxUses: 25,
	uses: 0,
	...overrides
});

const redeem = (
	given: Invite,
	overrides: { group?: Group; redeemer?: string; now?: Date } = {}
) => {
	const decision = checkInvite(given, {
		group: GROUP,
		redeemer: NEW_STAFF,
		now: NOW,
		...overrides
	});

	return decision.ok ? 'ok' : decision.code;
};

describe('making an invite', () => {
	it('is allowed exactly when the issuer could give the roles themselves', () => {
		expect(decideCreateInvite(GROUP, STAFF, invite()).ok).toBe(true);
		// Staff can't make staff, so they can't hand out a link that does.
		expect(decideCreateInvite(GROUP, STAFF, invite({ roles: ['staff'] })).ok).toBe(false);
		expect(decideCreateInvite(GROUP, BAR, invite()).ok).toBe(false);
		// An account that only submits events is no member, and can invite no one.
		expect(decideCreateInvite(GROUP, HOST, invite()).ok).toBe(false);
	});

	it('can be switched off for staff by taking the members permission out of their role', () => {
		expect(decideCreateInvite(NO_STAFF_INVITES, STAFF, invite()).ok).toBe(false);
		expect(decideCreateInvite(NO_STAFF_INVITES, OWNER, invite()).ok).toBe(true);
	});

	it('for a role that runs the group must name one account and work once, so it cannot be passed on', () => {
		const admin = { roles: ['admin'], maxUses: 1 } as const;

		expect(decideCreateInvite(GROUP, OWNER, admin)).toMatchObject({
			code: 'adminInviteMustBeNamed'
		});
		expect(decideCreateInvite(GROUP, OWNER, { ...admin, maxUses: 5, for: [NEW_STAFF] }).ok).toBe(
			false
		);
		expect(decideCreateInvite(GROUP, OWNER, { ...admin, for: [NEW_STAFF] }).ok).toBe(true);
		expect(decideCreateInvite(GROUP, VENUE, { ...admin, for: [NEW_STAFF] }).ok).toBe(true);
	});

	it('names roles the group has', () => {
		expect(decideCreateInvite(GROUP, OWNER, invite({ roles: ['headliner'] }))).toMatchObject({
			code: 'unknownRole'
		});
	});

	it('lasts at most 7 days, since it hands out access', () => {
		expect(v.is(inviteSchema, invite({ expiresAt: '2026-12-08T00:00:00.000Z' }))).toBe(true);
		expect(v.is(inviteSchema, invite({ expiresAt: '2026-12-08T00:00:01.000Z' }))).toBe(false);
		expect(v.is(inviteSchema, invite({ expiresAt: '2026-11-30T00:00:00.000Z' }))).toBe(false);
	});

	it('gives at least one role', () => {
		expect(v.is(inviteSchema, invite({ roles: [] }))).toBe(false);
	});

	it("gets a code that can't be misread and doesn't repeat", () => {
		const codes = Array.from({ length: 500 }, newInviteCode);

		expect(new Set(codes).size).toBe(codes.length);
		for (const code of codes) {
			expect(code).toMatch(/^[2-9a-km-zA-HJ-NP-Z]{10}$/u);
		}
	});
});

describe('using an invite', () => {
	it('works for someone new while the invite is live', () => {
		expect(redeem(invite())).toBe('ok');
	});

	it.each([
		['revoked', invite({ revokedAt: '2026-12-01T06:00:00.000Z' }), {}],
		['expired', invite(), { now: new Date('2026-12-02T00:00:00.000Z') }],
		['usedUp', invite({ maxUses: 5, uses: 5 }), {}],
		['notForYou', invite({ for: ['did:plc:someoneelse'] }), {}],
		['alreadyMember', invite(), { redeemer: BAR }],
		['alreadyMember', invite(), { redeemer: VENUE }]
	] as const)('is refused as %s', (code, given, overrides) => {
		expect(redeem(given, overrides)).toBe(code);
	});

	it('works for a member who lacks a role it gives, since under the open policy the redeemer is a member before the app can give the roles', () => {
		expect(redeem(invite({ roles: ['door'] }), { redeemer: BAR })).toBe('ok');
	});

	it('with no limit on uses keeps working until it expires', () => {
		expect(redeem(invite({ maxUses: 0, uses: 400 }))).toBe('ok');
	});

	it('stops working once its issuer leaves or is removed, so removing someone closes the doors they opened', () => {
		const { [STAFF]: _, ...members } = GROUP.members;

		expect(redeem(invite(), { group: { ...GROUP, members } })).toBe('issuerLostAccess');
	});

	it('stops working once its issuer can no longer give its roles', () => {
		const demoted: Group = { ...GROUP, members: { ...GROUP.members, [STAFF]: ['member', 'bar'] } };

		expect(redeem(invite(), { group: demoted })).toBe('issuerLostAccess');
		expect(redeem(invite(), { group: NO_STAFF_INVITES })).toBe('issuerLostAccess');
	});

	it("ends in the spec's own membership record, with the invite's roles and member, without which the group host refuses it (MemberRole)", () => {
		expect(membershipFor(invite(), NOW)).toEqual({
			$type: 'org.atgrp.membership',
			roles: ['member', 'bar'],
			createdAt: NOW.toISOString()
		});
		expect(membershipFor(invite({ roles: ['member', 'bar'] }), NOW).roles).toEqual([
			'member',
			'bar'
		]);
	});
});

describe('the steps of redeeming an invite, as the reference group host allows them', () => {
	const step = (
		overrides: {
			group?: Group;
			redeemer?: string;
			policy?: JoinPolicy;
			requested?: boolean;
			invited?: boolean;
			given?: Invite;
		} = {}
	) => {
		const {
			given = invite(),
			group = GROUP,
			redeemer = NEW_STAFF,
			policy = 'approval'
		} = overrides;
		const decision = redemptionStep(given, {
			group,
			redeemer,
			now: NOW,
			policy,
			requested: overrides.requested ?? false,
			...(overrides.invited === undefined ? {} : { invited: overrides.invited })
		});

		return decision;
	};
	const stepOf = (decision: ReturnType<typeof step>) =>
		decision.ok ? decision.step : decision.code;
	/** The group as the host leaves it once requestJoin admits NEW_STAFF with the default roles. */
	const admitted: Group = { ...GROUP, members: { ...GROUP.members, [NEW_STAFF]: ['member'] } };

	it.each([['open'], ['approval']] as const)(
		'start with requestJoin under %s, since the host admits no one who has not asked (JoinRequestNotFound)',
		(policy) => {
			expect(stepOf(step({ policy }))).toBe('requestJoin');
		}
	);

	it('under approval, admit a waiting request with the invite roles and member, so staff need not approve it again', () => {
		expect(step({ requested: true })).toEqual({
			ok: true,
			step: 'admit',
			membership: {
				$type: 'org.atgrp.membership',
				roles: ['member', 'bar'],
				createdAt: NOW.toISOString()
			}
		});
	});

	it('under open, give the invite roles to the member requestJoin just made, keeping the roles they were admitted with', () => {
		expect(step({ policy: 'open', group: admitted })).toEqual({
			ok: true,
			step: 'assignRoles',
			roles: ['member', 'bar']
		});
		const withDefault: Group = {
			...GROUP,
			roles: { ...GROUP.roles, regular: {} },
			members: { ...GROUP.members, [NEW_STAFF]: ['member', 'regular'] }
		};

		expect(step({ policy: 'open', group: withDefault })).toMatchObject({
			step: 'assignRoles',
			roles: ['member', 'regular', 'bar']
		});
	});

	it("under invite, say a link alone can't let them in, since requestJoin would answer JoinClosed", () => {
		expect(stepOf(step({ policy: 'invite' }))).toBe('addressedInviteNeeded');
		expect(stepOf(step({ policy: 'invite', invited: false }))).toBe('addressedInviteNeeded');
	});

	it('under invite, go on to requestJoin once an addressed invite waits in their inbox, which admits them whatever the policy', () => {
		expect(stepOf(step({ policy: 'invite', invited: true }))).toBe('requestJoin');
		expect(stepOf(step({ policy: 'invite', invited: true, group: admitted }))).toBe('assignRoles');
	});

	it('admit a request left waiting from before the policy changed, as the host still allows', () => {
		expect(stepOf(step({ policy: 'invite', requested: true }))).toBe('admit');
		expect(stepOf(step({ policy: 'open', requested: true }))).toBe('admit');
	});

	it("refuse to admit when the issuer can't give member, which the host checks of every role in a new membership", () => {
		const noMember: Group = {
			...GROUP,
			roles: {
				...GROUP.roles,
				staff: { ...GROUP.roles.staff, canAssign: ['bar', 'door'] }
			}
		};

		expect(stepOf(step({ group: noMember, requested: true }))).toBe('issuerCannotAdmit');
		// Giving roles to someone already a member changes only the roles added, so it still works.
		expect(
			stepOf(step({ group: { ...noMember, members: admitted.members }, policy: 'open' }))
		).toBe('assignRoles');
	});

	it('refuse whatever checkInvite refuses, at every step', () => {
		expect(stepOf(step({ given: invite({ revokedAt: NOW.toISOString() }), requested: true }))).toBe(
			'revoked'
		);
		expect(stepOf(step({ redeemer: BAR }))).toBe('alreadyMember');
		expect(stepOf(step({ redeemer: DOOR, given: invite({ roles: ['door'] }) }))).toBe(
			'alreadyMember'
		);
	});
});

describe('revoking an invite', () => {
	it('is open to whoever made it, anyone who could have, and the group account', () => {
		expect(decideRevokeInvite(GROUP, STAFF, invite()).ok).toBe(true);
		expect(decideRevokeInvite(GROUP, STAFF_2, invite()).ok).toBe(true);
		expect(decideRevokeInvite(GROUP, VENUE, invite()).ok).toBe(true);
		expect(decideRevokeInvite(GROUP, BAR, invite()).ok).toBe(false);
		// Another staff member can't revoke an admin's invite for a role they couldn't give.
		expect(
			decideRevokeInvite(GROUP, STAFF_2, invite({ createdBy: OWNER, roles: ['staff'] })).ok
		).toBe(false);
	});
});

describe('the invites list', () => {
	it('shows only invites someone could still use', () => {
		expect(isLive(invite(), NOW)).toBe(true);
		expect(isLive(invite({ revokedAt: NOW.toISOString() }), NOW)).toBe(false);
		expect(isLive(invite({ expiresAt: NOW.toISOString() }), NOW)).toBe(false);
		expect(isLive(invite({ maxUses: 1, uses: 1 }), NOW)).toBe(false);
		expect(isLive(invite({ maxUses: 0, uses: 40 }), NOW)).toBe(true);
	});
});

describe('removing whoever made invites', () => {
	it('withdraws the ones they made that could still be used, so they stay dead if the person comes back', () => {
		const theirs = invite({ code: 'theirsxxxx' });
		const used = invite({ code: 'usedupxxxx', maxUses: 1, uses: 1 });
		const someoneElses = invite({ code: 'otherxxxxx', createdBy: STAFF_2 });

		expect(
			invitesToWithdraw([theirs, used, someoneElses], STAFF, NOW).map((one) => one.code)
		).toEqual(['theirsxxxx']);
	});
});
