import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import {
	fakeVenue,
	FRIDAY,
	HOST,
	MAIN,
	OUTSIDER,
	STAFF,
	VENUE,
	eventUri,
	type Fake
} from './server/__fixtures__/venue';

/** A promoter that is a group, which HOST posts as. */
const PROMOTER = 'did:plc:nightshift';

const mocks = vi.hoisted(() => ({
	getRequestEvent: vi.fn(),
	fake: null as unknown as Fake,
	groupActs: vi.fn()
}));
// Each command keeps its schema, which SvelteKit checks the input against before the handler runs.
vi.mock('$app/server', () => ({
	command: (schema: unknown, handler: unknown) =>
		Object.assign(handler as object, { __: { type: 'command' }, schema }),
	getRequestEvent: mocks.getRequestEvent
}));
vi.mock('#lib/private-events/server/caller.js', () => ({
	callerSession: async (session: { did: string } | null) =>
		session ? { did: session.did, scope: '', handle: vi.fn() } : null
}));
vi.mock('./server/live', () => ({
	liveDeps: () => mocks.fake.deps,
	personActs: (caller: { did: string }) => mocks.fake.person(caller.did),
	groupActs: mocks.groupActs
}));
vi.mock('#lib/groups/server/group.js', () => ({
	resolveGroup: async (actor: string) =>
		actor === VENUE
			? { did: VENUE, handle: 'hopyard.example', pds: 'https://host.example' }
			: actor === 'host.example'
				? { did: HOST, handle: 'host.example', pds: 'https://pds.example' }
				: null
}));
// A venue is a group at a group host this site asks that passed the check of one.
vi.mock('#lib/groups/server/groups.js', () => ({
	groups: () => ({ allowedOrigin: (address: string) => new URL(address).origin })
}));
vi.mock('#lib/groups/server/host-api.js', () => ({ groupHostCheck: async () => 'host' }));
vi.mock('#lib/groups/server/known-group.js', () => ({ groupHostName: async () => 'The Hop Yard' }));

import {
	answerSubmission,
	giveStanding,
	saveSlot,
	submitEvent,
	unlistEvent
} from './calendars.remote';

/**
 * The commands are thin, but two things in them matter: the person acting is always the signed-in
 * one, never someone named in the request, and a refusal reaches the page as the rule's own reason
 * with a status that says what kind of refusal it is.
 */

const signIn = (did: string | null) =>
	mocks.getRequestEvent.mockReturnValue({ locals: { did, session: did ? { did } : null } });

beforeEach(() => {
	Object.assign(env, { GROUP_HOST_URL: 'https://host.example', CALENDARS: 'true' });
	mocks.fake = fakeVenue();
	mocks.groupActs.mockReset();
	mocks.groupActs.mockImplementation(async (group: string) => mocks.fake.person(group));
});

describe('calendar commands', () => {
	it('act as the signed-in person', async () => {
		signIn(HOST);
		const result = await submitEvent({
			group: VENUE,
			calendar: MAIN,
			events: [eventUri(HOST)],
			slot: FRIDAY
		});

		expect(String((result.submissions as string[])[0]).startsWith(`at://${HOST}/`)).toBe(true);
		expect(mocks.groupActs).not.toHaveBeenCalled();
	});

	it('act as a group only through the session the signed-in person holds for it, writing in the group’s repo', async () => {
		signIn(HOST);
		mocks.fake.records.set(eventUri(PROMOTER), { ...mocks.fake.records.get(eventUri(HOST))! });
		const result = await submitEvent({
			group: VENUE,
			calendar: MAIN,
			events: [eventUri(PROMOTER)],
			as: PROMOTER
		});

		// The person's own link to the group, asked for by who they are, never by the request alone.
		expect(mocks.groupActs).toHaveBeenCalledWith(PROMOTER, HOST);
		expect(String((result.submissions as string[])[0]).startsWith(`at://${PROMOTER}/`)).toBe(true);
	});

	// A group's listed event is the group's to take off, as a person's is theirs: its member does it
	// as the group, and as themselves they can't, since the event isn't theirs.
	it('take a group’s own event off a calendar only as the group', async () => {
		signIn(HOST);
		mocks.fake.records.set(eventUri(PROMOTER), { ...mocks.fake.records.get(eventUri(HOST))! });
		const {
			submissions: [submission]
		} = (await submitEvent({
			group: VENUE,
			calendar: MAIN,
			events: [eventUri(PROMOTER)],
			as: PROMOTER
		})) as { submissions: string[] };
		signIn(STAFF);
		const { listing } = (await answerSubmission({
			group: VENUE,
			submission: submission!,
			answer: 'accept'
		})) as { listing: string };

		signIn(HOST);
		await expect(unlistEvent({ group: VENUE, listing })).rejects.toMatchObject({ status: 403 });
		await unlistEvent({ group: VENUE, listing, as: PROMOTER });
		expect(mocks.groupActs).toHaveBeenLastCalledWith(PROMOTER, HOST);
		expect(mocks.fake.records.get(listing)).toMatchObject({
			status: 'community.lexicon.calendar.listing#unlisted'
		});
	});

	it('give standing to an account typed by its handle, as its DID', async () => {
		signIn(STAFF);
		const { uri } = await giveStanding({ group: VENUE, subject: 'host.example', calendar: 'main' });

		expect(mocks.fake.records.get(String(uri))).toMatchObject({ subject: HOST, calendar: MAIN });
		await expect(
			giveStanding({ group: VENUE, subject: 'nobody.example', calendar: 'main' })
		).rejects.toMatchObject({ status: 404 });
	});

	it("refuse with the rule's reason, as a 403 for something the person isn't allowed", async () => {
		// A calendar that takes submissions only from accounts with standing, which the outsider lacks.
		mocks.fake.records.set(MAIN, {
			...mocks.fake.records.get(MAIN)!,
			submissions: 'community.lexicon.calendar.calendar#standingOnly'
		});
		signIn(OUTSIDER);
		await expect(
			submitEvent({ group: VENUE, calendar: MAIN, events: [eventUri(OUTSIDER)], slot: FRIDAY })
		).rejects.toMatchObject({
			status: 403,
			body: { message: "You can't submit events to this calendar." }
		});

		signIn(HOST);
		await expect(
			saveSlot({
				group: VENUE,
				calendar: 'main',
				startsAt: '2026-12-11T18:00:00.000Z',
				endsAt: '2026-12-11T23:00:00.000Z',
				open: true
			})
		).rejects.toMatchObject({
			status: 403,
			body: { message: "You can't manage this calendar's slots." }
		});
	});

	it('refuse a second answer as a conflict, not a permission problem', async () => {
		signIn(HOST);
		const {
			submissions: [submission]
		} = (await submitEvent({
			group: VENUE,
			calendar: MAIN,
			events: [eventUri(HOST)]
		})) as { submissions: string[] };
		signIn(STAFF);
		await answerSubmission({ group: VENUE, submission: String(submission), answer: 'decline' });

		await expect(
			answerSubmission({ group: VENUE, submission: String(submission), answer: 'accept' })
		).rejects.toMatchObject({
			status: 409,
			body: { message: 'This submission has already been answered.' }
		});
	});

	it('ask a signed-out person to sign in, and find no venue that is not one', async () => {
		signIn(null);
		await expect(
			submitEvent({ group: VENUE, calendar: MAIN, events: [eventUri(HOST)] })
		).rejects.toMatchObject({ status: 401 });

		signIn(HOST);
		await expect(
			submitEvent({ group: 'did:plc:elsewhere', calendar: MAIN, events: [eventUri(HOST)] })
		).rejects.toMatchObject({ status: 404 });
	});

	it('answer as an address the site never had with calendars off', async () => {
		Object.assign(env, { CALENDARS: undefined });
		signIn(HOST);

		await expect(
			submitEvent({ group: VENUE, calendar: MAIN, events: [eventUri(HOST)] })
		).rejects.toMatchObject({ status: 404 });
		expect(mocks.fake.venueWrites).toEqual([]);
	});
});
