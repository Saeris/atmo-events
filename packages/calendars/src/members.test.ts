import { describe, expect, it } from 'vitest';
import { allCapabilities, tokenOf } from './capabilities';
import {
	assignable,
	capabilitiesIn,
	confersAdministration,
	holds,
	isAdministrator,
	roleCapabilitiesIn,
	type Group
} from './group';
import { decideCreateInvite } from './invites';
import { canManage, decideChangeAccess, decideChangeRoles, decideRemoveMember } from './members';
import type { AccessRecord } from './records';
import {
	BAR,
	DOOR,
	ELSEWHERE,
	GROUP,
	HOST,
	MAIN,
	OUTSIDER,
	OWNER,
	PATIO,
	STAFF,
	STAFF_2,
	uri,
	VENUE
} from './testing';

/**
 * The ways access could leak: someone granting more than they hold, acting on people they don't
 * manage, carrying a calendar's capabilities to another, or a capability a newer app invented
 * quietly counting here.
 */

const codeOf = (decision: { ok: boolean; code?: string }) => (decision.ok ? 'ok' : decision.code);

const access = (...grants: AccessRecord['grants']): AccessRecord => ({
	$type: 'community.lexicon.calendar.access',
	grants
});

const MAIN_ACCESS = GROUP.access?.calendars?.[MAIN];

const withMain = (...grants: AccessRecord['grants']): Group => ({
	...GROUP,
	access: { ...GROUP.access, calendars: { [MAIN]: access(...grants) } }
});

describe("a member's capabilities in a calendar", () => {
	it("are their roles' union: someone on the door who also works the bar holds what each role holds", () => {
		const group: Group = {
			...withMain(
				{ role: 'bar', capabilities: [tokenOf('manageSlots')] },
				{ role: 'door', capabilities: [tokenOf('manageListings')] }
			),
			members: { ...GROUP.members, [DOOR]: ['member', 'door', 'bar'] }
		};

		expect(capabilitiesIn(group, DOOR, MAIN)).toEqual([
			tokenOf('manageSlots'),
			tokenOf('manageListings')
		]);
	});

	it("don't carry over to another calendar, so staff of the main calendar are nobody on the patio", () => {
		expect(capabilitiesIn(GROUP, STAFF, PATIO)).toEqual([]);
		expect(holds(GROUP, STAFF, 'manageSlots', PATIO)).toBe(false);
	});

	it('are nothing for an account that only submits events here, since it is no member', () => {
		expect(capabilitiesIn(GROUP, HOST, MAIN)).toEqual([]);
	});

	it('come from the group-wide record in every calendar', () => {
		const group: Group = {
			...GROUP,
			access: {
				...GROUP.access,
				group: access({ role: 'staff', capabilities: [tokenOf('manageSlots')] })
			}
		};

		expect(holds(group, STAFF, 'manageSlots', PATIO)).toBe(true);
	});

	it("are nothing at all in another group's calendar, even for this group's own account", () => {
		expect(capabilitiesIn(GROUP, VENUE, ELSEWHERE)).toEqual([]);
		expect(capabilitiesIn(GROUP, OWNER, ELSEWHERE)).toEqual([]);
	});

	it('are everything for the group account and its administrators', () => {
		expect(isAdministrator(GROUP, VENUE)).toBe(true);
		expect(isAdministrator(GROUP, OWNER)).toBe(true);
		expect(holds(GROUP, OWNER, 'manageListings', PATIO)).toBe(true);
	});

	it('stop when a role is deleted, though memberships still name it', () => {
		const { staff: _, ...roles } = GROUP.roles;

		expect(capabilitiesIn({ ...GROUP, roles }, STAFF, MAIN)).toEqual([]);
	});
});

describe("a role's capabilities, as a roles screen shows them", () => {
	it('count what every calendar gives as held in each calendar, so a calendar with no record of its own is not shown as giving nothing', () => {
		const group: Group = {
			...GROUP,
			access: {
				...GROUP.access,
				group: access({ role: 'bar', capabilities: [tokenOf('manageSlots')] }),
				calendars: {}
			}
		};

		expect(roleCapabilitiesIn(group, 'bar')).toEqual([tokenOf('manageSlots')]);
		expect(roleCapabilitiesIn(group, 'bar', PATIO)).toEqual([tokenOf('manageSlots')]);
	});

	it('are what a member holding only that role holds, in the calendar and everywhere, by the same count the rules make', () => {
		const group: Group = {
			...GROUP,
			access: {
				group: access(
					{ role: 'admin', capabilities: [tokenOf('administrator')] },
					{ role: 'staff', capabilities: [tokenOf('manageSlots')] },
					{ role: 'bar', capabilities: [tokenOf('editCalendar')] }
				),
				calendars: GROUP.access?.calendars ?? {}
			}
		};

		for (const [role, member] of [
			['admin', OWNER],
			['staff', STAFF],
			['bar', BAR],
			['door', DOOR]
		] as const) {
			for (const calendar of [undefined, MAIN, PATIO]) {
				expect(roleCapabilitiesIn(group, role, calendar), `${role} in ${calendar}`).toEqual(
					capabilitiesIn(group, member, calendar)
				);
			}
		}
	});

	it("are nothing in another group's calendar, or for a role the group no longer has", () => {
		expect(roleCapabilitiesIn(GROUP, 'admin', ELSEWHERE)).toEqual([]);
		expect(roleCapabilitiesIn(GROUP, 'gone', MAIN)).toEqual([]);
	});
});

describe('administrator, which belongs to the whole group', () => {
	it("doesn't count when a calendar's own record gives it, which would quietly hand over every calendar", () => {
		const scoped = withMain({ role: 'bar', capabilities: [tokenOf('administrator')] });

		expect(isAdministrator(scoped, BAR)).toBe(false);
		expect(holds(scoped, BAR, 'manageSlots', MAIN)).toBe(false);
	});

	it("nor does creating calendars, which no one calendar's record can give", () => {
		const scoped = withMain({ role: 'bar', capabilities: [tokenOf('createCalendar')] });

		expect(holds(scoped, BAR, 'createCalendar')).toBe(false);
	});

	it('marks a role that runs the group, which a link must never hand out', () => {
		expect(confersAdministration(GROUP, 'admin')).toBe(true);
		expect(confersAdministration(GROUP, 'staff')).toBe(false);
		expect(confersAdministration(GROUP, 'bar')).toBe(false);
	});
});

describe('capabilities as stored', () => {
	it('count only when this package defines them, so a newer app can never widen what this one allows', () => {
		const group = withMain({
			role: 'bar',
			capabilities: [
				'community.lexicon.calendar.access#superSlots',
				// A bare name, another lexicon's token of the same name, and the old grammar.
				'manageSlots',
				'community.lexicon.calendar.slot#manageSlots',
				'slots:manage=yes',
				'community.lexicon.calendar.access#manageSlots=yes'
			]
		});

		expect(capabilitiesIn(group, BAR, MAIN)).toEqual([]);
	});

	it('give nothing for the submitting tokens an earlier draft defined, since who may submit is no longer a role', () => {
		const old = withMain({
			role: 'bar',
			capabilities: [
				'community.lexicon.calendar.access#submit',
				'community.lexicon.calendar.access#autoAccept'
			]
		});

		expect(capabilitiesIn(old, BAR, MAIN)).toEqual([]);
	});

	it('are each described by the lexicon, so a roles screen has something to show', () => {
		for (const found of allCapabilities()) {
			expect(found.help.length).toBeGreaterThan(20);
		}
	});

	it("are described in words a roles screen's reader follows, since any app showing the lexicon's help shows them: never a token name or a record key", () => {
		for (const found of allCapabilities()) {
			expect(found.help, found.id).not.toMatch(/#|`|\bself\b/);
			// Nor another capability by its token's name, rather than by what it does ("administrator" is a word too).
			for (const other of allCapabilities().filter(({ id }) => /[A-Z]/.test(id))) {
				expect(found.help, `${found.id} names ${other.id}`).not.toContain(other.id);
			}
		}
	});
});

describe('a refusal', () => {
	it('names a role as the group shows it to people, not by its record key, which only the records use', () => {
		const named: Group = {
			...GROUP,
			roles: {
				...GROUP.roles,
				member: { displayName: 'Member' },
				staff: { ...GROUP.roles.staff, displayName: 'Staff' },
				door: { displayName: 'Door' }
			}
		};
		expect(
			decideChangeAccess(named, STAFF, {
				calendar: MAIN,
				before: MAIN_ACCESS,
				after: access({ role: 'staff', capabilities: [tokenOf('manageSlots')] })
			})
		).toMatchObject({ reason: "You can't change what the Staff role may do." });
		expect(decideChangeRoles(named, STAFF, BAR, ['member', 'bar', 'staff'])).toMatchObject({
			reason: "You can't give or take away the Staff role."
		});
		expect(decideChangeRoles(named, OWNER, BAR, ['bar'])).toMatchObject({
			reason:
				'Everyone in the group keeps the Member role. To put someone out, remove them instead.'
		});
		expect(decideCreateInvite(named, STAFF, { roles: ['staff'], maxUses: 1 })).toMatchObject({
			reason: "You can't give the Staff role."
		});
		// A role with no display name has only its key to go by.
		expect(decideChangeRoles(GROUP, STAFF, BAR, ['member', 'bar', 'staff'])).toMatchObject({
			reason: "You can't give or take away the staff role."
		});
	});
});

describe('who manages whom', () => {
	it("follows the spec's canAssign, so staff manage the bar and door staff but not each other", () => {
		expect(canManage(GROUP, STAFF, BAR)).toBe(true);
		expect(canManage(GROUP, STAFF, STAFF_2)).toBe(false);
		expect(canManage(GROUP, STAFF, OWNER)).toBe(false);
		expect(canManage(GROUP, OWNER, STAFF)).toBe(true);
		expect(canManage(GROUP, BAR, DOOR)).toBe(false);
	});

	it('never reaches an account that only submits events, which is no member to manage', () => {
		expect(canManage(GROUP, OWNER, HOST)).toBe(false);
	});

	it('never lets staff promote anyone to staff, themselves included', () => {
		expect(codeOf(decideChangeRoles(GROUP, STAFF, BAR, ['member', 'staff']))).toBe(
			'roleNotAssignable'
		);
		expect(codeOf(decideChangeRoles(GROUP, STAFF, STAFF, ['member', 'staff', 'admin']))).toBe(
			'roleNotAssignable'
		);
	});

	it('lets staff move people between the roles they may assign', () => {
		expect(codeOf(decideChangeRoles(GROUP, STAFF, BAR, ['member', 'door']))).toBe('ok');
		expect(codeOf(decideChangeRoles(GROUP, STAFF, DOOR, ['member', 'bar', 'door']))).toBe('ok');
	});

	it('never writes a membership without member, which the group host refuses: putting someone out is a removal', () => {
		expect(codeOf(decideChangeRoles(GROUP, OWNER, BAR, ['door']))).toBe('memberRole');
		expect(codeOf(decideChangeRoles(GROUP, OWNER, BAR, []))).toBe('memberRole');
	});

	it("doesn't let staff remove someone who also holds a role they can't assign", () => {
		const alsoStaff: Group = {
			...GROUP,
			members: { ...GROUP.members, [BAR]: ['member', 'bar', 'staff'] }
		};

		expect(codeOf(decideRemoveMember(alsoStaff, STAFF, BAR))).toBe('roleNotAssignable');
		expect(codeOf(decideRemoveMember(GROUP, STAFF, BAR))).toBe('ok');
	});

	it('needs the members permission set as well as canAssign, which is what the host checks before writing', () => {
		const noPermission: Group = {
			...GROUP,
			roles: { ...GROUP.roles, staff: { canAssign: ['bar', 'door'] } }
		};

		expect(codeOf(decideChangeRoles(noPermission, STAFF, BAR, ['member', 'door']))).toBe(
			'cannotManageMembers'
		);
	});

	it('names no role the group lacks, and leaves the group account alone', () => {
		expect(codeOf(decideChangeRoles(GROUP, OWNER, BAR, ['headliner']))).toBe('unknownRole');
		expect(codeOf(decideChangeRoles(GROUP, OWNER, VENUE, ['bar']))).toBe('groupAccount');
		expect(codeOf(decideChangeRoles(GROUP, OWNER, OUTSIDER, ['bar']))).toBe('notMember');
	});

	it("puts a '*' in canAssign over every role, including ones made later", () => {
		expect(assignable(GROUP, OWNER)).toBe('*');
		expect(
			codeOf(
				decideChangeRoles({ ...GROUP, roles: { ...GROUP.roles, headliner: {} } }, OWNER, BAR, [
					'member',
					'headliner'
				])
			)
		).toBe('ok');
	});
});

describe('changing what roles may do in a calendar', () => {
	/** `calendar` null for the group-wide record. */
	const change = (actor: string, after: AccessRecord, calendar: string | null = MAIN) =>
		codeOf(
			decideChangeAccess(GROUP, actor, {
				...(calendar === null ? {} : { calendar }),
				before: calendar === null ? GROUP.access?.group : MAIN_ACCESS,
				after
			})
		);
	const mainWith = (...grants: AccessRecord['grants']) =>
		access(
			...(MAIN_ACCESS?.grants ?? []).filter(
				(grant) => !grants.some((next) => next.role === grant.role)
			),
			...grants
		);

	/** Staff who may manage access and answer submissions here, and nothing else. */
	const weakStaff: Group = withMain(
		{ role: 'staff', capabilities: [tokenOf('manageAccess'), tokenOf('manageListings')] },
		{ role: 'bar', capabilities: [] }
	);
	const weakChange = (bar: readonly string[]) =>
		codeOf(
			decideChangeAccess(weakStaff, STAFF, {
				calendar: MAIN,
				before: weakStaff.access?.calendars?.[MAIN],
				after: access(
					{ role: 'staff', capabilities: [tokenOf('manageAccess'), tokenOf('manageListings')] },
					{ role: 'bar', capabilities: [...bar] }
				)
			})
		);

	it("never lets anyone give a capability they don't hold: staff who don't run slots can't let the bar run them", () => {
		expect(weakChange([tokenOf('manageSlots')])).toBe('notHeld');
		expect(weakChange([tokenOf('manageListings')])).toBe('ok');
	});

	it("never lets anyone change a role they can't assign, including their own", () => {
		expect(
			change(STAFF, mainWith({ role: 'staff', capabilities: [tokenOf('editCalendar')] }))
		).toBe('roleNotAssignable');
	});

	it('lets only an administrator make another, and only group-wide', () => {
		expect(change(STAFF, mainWith({ role: 'bar', capabilities: [tokenOf('administrator')] }))).toBe(
			'groupWideOnly'
		);
		expect(
			change(
				OWNER,
				access(
					{ role: 'admin', capabilities: [tokenOf('administrator')] },
					{ role: 'staff', capabilities: [tokenOf('administrator')] }
				),
				null
			)
		).toBe('ok');
		expect(
			change(
				STAFF,
				access(
					{ role: 'admin', capabilities: [tokenOf('administrator')] },
					{ role: 'bar', capabilities: [tokenOf('administrator')] }
				),
				null
			)
		).toBe('cannotManageAccess');
	});

	it("doesn't let someone who manages one calendar's access widen it to every calendar", () => {
		const managesGroupWide: Group = {
			...GROUP,
			access: {
				...GROUP.access,
				group: access(
					{ role: 'admin', capabilities: [tokenOf('administrator')] },
					{ role: 'staff', capabilities: [tokenOf('manageAccess')] }
				)
			}
		};

		// They hold #manageSlots only on the main calendar, so they can't give it everywhere.
		expect(
			codeOf(
				decideChangeAccess(managesGroupWide, STAFF, {
					before: managesGroupWide.access?.group,
					after: access(...(managesGroupWide.access?.group?.grants ?? []), {
						role: 'bar',
						capabilities: [tokenOf('manageSlots')]
					})
				})
			)
		).toBe('notHeld');
	});

	it("refuses capabilities that don't exist rather than storing something that will mean nothing", () => {
		expect(
			change(
				STAFF,
				mainWith({ role: 'bar', capabilities: ['community.lexicon.calendar.access#submit'] })
			)
		).toBe('unknownCapability');
	});

	it('takes each role once, so two grants for one role never disagree', () => {
		expect(
			change(OWNER, access(...(MAIN_ACCESS?.grants ?? []), { role: 'staff', capabilities: [] }))
		).toBe('duplicateRole');
	});

	it('allows what staff hold, for roles they may assign', () => {
		expect(
			change(
				STAFF,
				mainWith({ role: 'bar', capabilities: [tokenOf('manageSlots'), tokenOf('manageListings')] })
			)
		).toBe('ok');
		expect(change(STAFF, mainWith({ role: 'door', capabilities: [] }))).toBe('ok');
	});

	it("is refused to members who don't manage access, to outsiders, and to anyone acting on another group's calendar", () => {
		expect(change(BAR, mainWith({ role: 'bar', capabilities: [tokenOf('manageSlots')] }))).toBe(
			'cannotManageAccess'
		);
		expect(change(HOST, mainWith({ role: 'door', capabilities: [] }))).toBe('cannotManageAccess');
		expect(change(OWNER, mainWith(), ELSEWHERE)).toBe('notThisGroup');
	});

	it("is refused for a calendar keyed self, even to the owner, since its access record would be every calendar's", () => {
		const keyedSelf = uri(VENUE, 'community.lexicon.calendar.calendar', 'self');

		expect(change(OWNER, access(), keyedSelf)).toBe('reservedKey');
	});
});
