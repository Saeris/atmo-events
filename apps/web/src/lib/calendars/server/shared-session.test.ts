import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import type { GroupClient, GroupMeta } from '@atmo-dev/groups';

const group = vi.hoisted(() => ({
	resolveGroup: vi.fn(async (did: string) => ({ did, handle: 'hopyard.example', pds: '' })),
	storeCachedProfile: vi.fn(async () => {})
}));
vi.mock('#lib/groups/server/group.js', async (original) => ({
	...(await original<typeof import('#lib/groups/server/group.js')>()),
	...group
}));

import {
	finishAuthorise,
	readDirectory,
	sessionOwnInbox,
	sessionWriter,
	sharedSessionAvailable
} from './shared-session';

const VENUE = 'did:plc:hopyard';
const ALICE = 'did:plc:alice';
const BOB = 'did:plc:bob';

/** The sign-in state namespace, as Workers KV answers it. */
function kv() {
	const held = new Map<string, string>();
	return {
		held,
		get: async (key: string) => held.get(key) ?? null,
		put: async (key: string, value: string) => void held.set(key, value),
		delete: async (key: string) => void held.delete(key),
		list: async ({ prefix = '' }: { prefix?: string } = {}) => ({
			keys: [...held.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })),
			list_complete: true
		})
	};
}

const META: GroupMeta = {
	did: VENUE,
	name: 'The Hop Yard',
	joinPolicy: null,
	publicRead: true
};

/** A group as @atmo-dev/groups acts as it, recording what is asked of it. */
function client(): GroupClient & { calls: unknown[][] } {
	const calls: unknown[][] = [];
	const record =
		(name: string, answer: unknown = undefined) =>
		async (...args: unknown[]) => {
			calls.push([name, ...args]);
			return answer;
		};
	return {
		did: VENUE,
		calls,
		listRoles: async () => [
			{
				id: 'admin',
				default: false,
				bot: false,
				permissions: ['repo:*'],
				canAssign: ['*']
			},
			{
				id: 'staff',
				displayName: 'Staff',
				default: false,
				bot: false,
				permissions: [],
				canAssign: ['member']
			}
		],
		listMemberships: async () => ({
			members: [{ did: ALICE, roles: ['member', 'admin'], createdAt: '2026-11-01T00:00:00.000Z' }],
			cutOff: false
		}),
		readMeta: async () => META,
		putPublicRecord: record('putPublicRecord', { uri: 'at://x', cid: 'c' }),
		deletePublicRecord: record('deletePublicRecord'),
		admit: record('admit'),
		setMemberRoles: record('setMemberRoles')
	} as unknown as GroupClient & { calls: unknown[][] };
}

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(env, {
		OAUTH_PUBLIC_URL: 'https://atmo.example',
		CLIENT_ASSERTION_KEY: '{}',
		OAUTH_STATES: kv(),
		GROUP_HOST_URL: 'https://host.example',
		CALENDARS: 'true'
	});
});

describe('the shared session', () => {
	it('is there only with calendars on, where a group link could be made', () => {
		expect(sharedSessionAvailable()).toBe(true);
		Reflect.deleteProperty(env, 'CALENDARS');
		expect(sharedSessionAvailable()).toBe(false);
		Object.assign(env, { CALENDARS: 'true' });
		Reflect.deleteProperty(env, 'CLIENT_ASSERTION_KEY');
		expect(sharedSessionAvailable()).toBe(false);
	});

	// Its state shares a namespace with the sign-in library's. A state the library made must never
	// finish here, nor this one's there: either callback would act on an approval it never asked.
	it("finishes no approval whose state it didn't make", async () => {
		const states = env.OAUTH_STATES as unknown as ReturnType<typeof kv>;
		states.held.set(
			's1',
			JSON.stringify({ userState: { purpose: 'calendars', groupDid: VENUE, by: ALICE } })
		);
		expect(await finishAuthorise(new URLSearchParams({ state: 's1' }), ALICE)).toMatchObject({
			ok: false,
			group: null,
			cause: 'expired'
		});
	});

	// A person who can run calendars could otherwise be made to finish an approval someone else
	// started at the host, as the group, with that person's roles.
	it('is finished only by the person who started it, and the state is spent', async () => {
		const states = env.OAUTH_STATES as unknown as ReturnType<typeof kv>;
		states.held.set(
			'calendars:state:s1',
			JSON.stringify({ userState: { purpose: 'calendars', groupDid: VENUE, by: ALICE } })
		);
		expect(await finishAuthorise(new URLSearchParams({ state: 's1' }), BOB)).toMatchObject({
			ok: false,
			group: VENUE,
			cause: 'other-account'
		});
		expect(states.held.has('calendars:state:s1')).toBe(false);
	});
});

describe("the group's directory, read as the group", () => {
	it('is its roles by key, its members by DID, and its join policy, approval when it names none', async () => {
		const directory = await readDirectory(client());
		expect(directory).toEqual({
			roles: {
				admin: { permissions: ['repo:*'], canAssign: ['*'] },
				staff: { displayName: 'Staff', permissions: [], canAssign: ['member'] }
			},
			members: { [ALICE]: ['member', 'admin'] },
			joinPolicy: 'approval'
		});
		// A venue's pages name it by the copy of its public profile kept for visitors.
		expect(group.storeCachedProfile).toHaveBeenCalledOnce();
	});
});

describe("the group's own calendar inbox", () => {
	const INBOX = `at:space/${VENUE}/community.lexicon.calendar.inbox/self`;
	const json = (status: number, body: unknown) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { 'content-type': 'application/json' }
		});

	/** A group host as the group's session reaches it, with the space it keeps, if any. */
	function host(kept: { policy: Record<string, unknown> } | null) {
		const asked: { path: string; body?: unknown }[] = [];
		const handle = async (pathname: string, init: RequestInit) => {
			const path = pathname.split('?')[0]!;
			const body = init.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
			asked.push({ path, ...(body ? { body } : {}) });
			if (path === '/xrpc/com.atproto.space.createSpace') {
				if (kept) return json(400, { error: 'SpaceAlreadyExists' });
				kept = { policy: (body as { policy: Record<string, unknown> }).policy };
				return json(200, { space: INBOX });
			}
			if (path === '/xrpc/com.atproto.space.getSpace') {
				return kept
					? json(200, { space: INBOX, policy: { publicRead: false, ...kept.policy } })
					: json(400, { error: 'SpaceNotFound' });
			}
			return json(404, { error: 'XRPCNotSupported' });
		};
		return { asked, handle };
	}

	// Anyone must be able to write in it, and nobody but the group read it, or a note to the venue
	// would reach other submitters, or none would arrive at all.
	it('is made under the policy that lets anyone write in it and only the group read it', async () => {
		const at = host(null);
		const inbox = sessionOwnInbox(at.handle, VENUE);
		expect(await inbox.takes()).toBeNull();
		expect(await inbox.open()).toBe(true);
		expect(at.asked.find((call) => call.path.endsWith('createSpace'))?.body).toEqual({
			spaceType: 'community.lexicon.calendar.inbox',
			skey: 'self',
			policy: { $type: 'com.atproto.memberspace.policy', publicWrite: true }
		});
		expect(await inbox.takes()).toEqual([
			'community.lexicon.calendar.decline',
			'community.lexicon.calendar.note'
		]);
	});

	it('is used as it is when made before, and never when anyone may read it, or not write in it', async () => {
		const made = { $type: 'com.atproto.memberspace.policy', publicWrite: true };
		expect(await sessionOwnInbox(host({ policy: made }).handle, VENUE).open()).toBe(true);
		for (const policy of [
			{ ...made, publicRead: true },
			{ ...made, publicWrite: false },
			{ $type: 'com.atproto.personalspace.policy' }
		]) {
			const inbox = sessionOwnInbox(host({ policy }).handle, VENUE);
			expect(await inbox.open(), JSON.stringify(policy)).toBe(false);
			expect(await inbox.takes()).toBeNull();
		}
	});
});

describe('writes as the group', () => {
	// A calendar or listing made under a key that is taken would replace another's record.
	it('makes a record only where none is, and puts one where it may replace it', async () => {
		const acting = client();
		const writer = sessionWriter(acting);
		await writer.create('community.lexicon.calendar.calendar', 'main', { name: 'Main' });
		await writer.put('community.lexicon.calendar.listing', '3m', { status: 'x' });
		await writer.remove('community.lexicon.calendar.slot', '3n');
		expect(acting.calls).toEqual([
			[
				'putPublicRecord',
				'community.lexicon.calendar.calendar',
				'main',
				{ name: 'Main' },
				{ swapRecord: null }
			],
			['putPublicRecord', 'community.lexicon.calendar.listing', '3m', { status: 'x' }],
			['deletePublicRecord', 'community.lexicon.calendar.slot', '3n']
		]);
	});

	// The host's own methods, so it checks a waiting request and what the approver may assign.
	it("admits a waiting request, or changes a member's roles, by the host's own methods", async () => {
		const acting = client();
		const writer = sessionWriter(acting);
		await writer.membership(BOB, ['member', 'staff'], 'create');
		await writer.membership(ALICE, ['member'], 'update');
		expect(acting.calls).toEqual([
			['admit', BOB, { roles: ['member', 'staff'] }],
			['setMemberRoles', ALICE, ['member']]
		]);
	});
});
