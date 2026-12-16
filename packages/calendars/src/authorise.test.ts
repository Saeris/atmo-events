import { describe, expect, it } from 'vitest';
import { decideAuthoriseApp } from './authorise';
import { tokenOf } from './capabilities';
import type { Group } from './group';
import { BAR, GROUP, HOST, OUTSIDER, OWNER, STAFF } from './testing';

/**
 * Approving the shared session hands the approver's authority to every request the app checks, so it must never let someone who runs one calendar, or nothing, give the app the power to run them all.
 */

const codeOf = (decision: { ok: boolean; code?: string }) => (decision.ok ? 'ok' : decision.code);

/** The Hop Yard before any calendar app wrote its group-wide access record. */
const FRESH: Group = { ...GROUP, access: {} };

describe('letting the trusted app run the calendars', () => {
	it('is for an administrator of every calendar, and the group account', () => {
		expect(decideAuthoriseApp(GROUP, OWNER)).toEqual({ ok: true });
		expect(codeOf(decideAuthoriseApp(GROUP, GROUP.did))).toBe('ok');
	});

	it('is refused to staff who run one calendar, a member who runs none, a host with standing, and an outsider', () => {
		for (const who of [STAFF, BAR, HOST, OUTSIDER]) {
			expect(codeOf(decideAuthoriseApp(GROUP, who))).toBe('notAdministrator');
		}
	});

	it("starts a fresh group's access with the approver's administering role", () => {
		const decision = decideAuthoriseApp(FRESH, OWNER);

		expect(decision).toEqual({
			ok: true,
			bootstrap: {
				$type: 'community.lexicon.calendar.access',
				grants: [{ role: 'admin', capabilities: [tokenOf('administrator')] }]
			}
		});
	});

	it('never bootstraps for a role that does not run the group, even in a fresh group', () => {
		// Staff manage members but can't assign every role, so they don't run the group.
		expect(codeOf(decideAuthoriseApp(FRESH, STAFF))).toBe('notAdministrator');
	});

	it('never bootstraps once a group-wide record exists, so an old admin role cannot take it back', () => {
		const handedOver: Group = {
			...GROUP,
			access: {
				...GROUP.access,
				group: {
					$type: 'community.lexicon.calendar.access',
					grants: [{ role: 'staff', capabilities: [tokenOf('administrator')] }]
				}
			}
		};

		expect(codeOf(decideAuthoriseApp(handedOver, OWNER))).toBe('notAdministrator');
		expect(codeOf(decideAuthoriseApp(handedOver, STAFF))).toBe('ok');
	});
});
