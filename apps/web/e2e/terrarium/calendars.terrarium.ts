// atmo's shared calendars against real group hosts in the sandbox, with the venue's people and the
// accounts that submit to it on both PDS engines, at each host in sandbox.ts (Cumulus, a Worker,
// and Bluesky's reference host, as the machine has them): the story a venue and a promoter who
// never joins it live through (./calendars/story.ts, which the demo plays too), then the rest of
// the model, between two accounts that cooperate without either joining the other, and the
// boundaries that keep each account to its part. Every boundary is checked three ways where it
// can be: the page doesn't offer it, the server refuses it when asked anyway (the page's own
// command, sent from the person's own page), and nothing changed where it would have landed (the
// group's repo at its host, the person's repo at their PDS, what the public page serves).
//
// Declines and notes go into the other side's calendar inbox where it keeps one, and are held by
// atmo otherwise (atmo-state.ts reads what atmo holds): a person's inbox is made at their first
// submission; The Hop Yard and The Night Shift turn theirs on partway through, and The Vines never
// do. What lands in a group's inbox is read back as the group, at its host, with a session atmo
// holds for it, never from atmo's pages.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import { signIn as atTheirPds } from '@saeris/terrarium/playwright';
import { grantsInboxWrites } from '../../src/lib/calendars/ids.ts';
import { heldByAtmo, inboxesMade, sharedSessionOf } from './atmo-state.ts';
import { backAtAtmo, launch, signIn, visitor as freshVisitor } from './browser.ts';
import {
	addSlot,
	answer,
	answerSeries,
	approvePosting,
	approveSharedSession,
	askForSlot,
	block,
	calendarPage,
	calendarUriOf,
	command,
	createCalendar,
	escape,
	giveStanding,
	inBrowser,
	managePage,
	mine,
	MINE,
	moveOwnEvent,
	publishEvent,
	queued,
	shown,
	submitPage,
	submitTogether,
	turnOnInbox,
	unblock,
	venuePage,
	visit,
	withdrawOwn,
	type NewCalendar
} from './calendars/pages.ts';
import { CALENDAR, dayFromNow, venueStory, type StoryResult } from './calendars/story.ts';
import {
	asGroup,
	confirmed,
	group,
	groupEvents,
	groupInbox,
	groupInboxRecords,
	groupInboxWriters,
	groupRecords,
	groupsOf,
	inboxOf,
	inboxRecords,
	mayReadInbox,
	ownInboxRecords,
	readAsGroup,
	writeInInbox,
	type Group
} from './group-host.ts';
import { person, records, type RepoRecord } from './network.ts';
import { ATMO, GROUP_HOSTS, type GroupHost } from './sandbox.ts';

const NS = 'community.lexicon.calendar';
const LISTED = `${NS}.listing#listed`;
const UNLISTED = `${NS}.listing#unlisted`;
const DECLINE = `${NS}.decline`;
const NOTE = `${NS}.note`;
const REFUSED = "You can't submit events to this calendar.";

const run = Date.now().toString(36);
// Writes reach a PDS or the host, and atmo's own notice of them, within seconds.
const soon = { timeout: 30_000, interval: 500 };

interface Listing {
	calendar: string;
	event: string;
	slot?: string;
	submission?: string;
	status: string;
	startsAt?: string;
	endsAt?: string;
	eventCid?: string;
}
interface Slot {
	calendar: string;
	name?: string;
	startsAt: string;
	endsAt: string;
}
interface EventRecord {
	name: string;
	startsAt?: string;
	endsAt?: string;
}
interface Submission {
	calendar: string;
	event: string;
	slot?: string;
	series?: string;
}

type CalendarPerson = 'olive' | 'sam' | 'hana' | 'rex' | 'ivy' | 'nora';

let browser: Browser;
const people = {} as Record<CalendarPerson, Account>;
/** Each person's own browser, signed in to atmo once, as a person stays signed in. */
const pages = new Map<string, Page>();
async function pageOf(who: Account) {
	let page = pages.get(who.did);
	if (!page) {
		page = await signIn(browser, who);
		pages.set(who.did, page);
	}
	return page;
}
/** Who has let atmo save submissions to their own account: asked once, at their own PDS. */
const submitting = new Set<string>();

const eventNamed = async (who: Account, name: string) =>
	(await records<EventRecord>(who.endpoint, who.did, `${NS}.event`)).find(
		(r) => r.value.name === name
	);
const submissionsOf = (who: Account) =>
	records<Submission>(who.endpoint, who.did, `${NS}.submission`);
/** What a calendar's page says of who may submit there, as the person looking reads it. */
const note = async (page: Page) =>
	(await page.locator('header').getByRole('note').innerText()).trim();
/** Each record's URI and CID, to tell that nothing in a collection changed. */
const fingerprint = <T>(found: RepoRecord<T>[]) => found.map((r) => `${r.uri} ${r.cid}`).sort();

/** A fresh browser with nobody signed in. */
const visitor = () => freshVisitor(browser);

/** An event of the person's own, made through atmo, at the times given. */
async function newEvent(page: Page, name: string, starts: string, ends: string) {
	const made = await command(page, 'createEventForSlot', { name, startsAt: starts, endsAt: ends });
	expect(made.ok, name).toBe(true);
	return (made as { result: { uri: string } }).result.uri;
}

/** The person lets atmo save submissions to their own account, at their own PDS, from any page:
 *  once, as a person is asked once. */
async function allowSubmitting(page: Page, who: Account) {
	if (submitting.has(who.did)) return;
	void page
		.evaluate(inBrowser('/src/lib/calendars/ask-submit.ts', 'askSubmitPermission'))
		.catch(() => {});
	await atTheirPds(page, who);
	await backAtAtmo(page);
	submitting.add(who.did);
}

beforeAll(async () => {
	if (GROUP_HOSTS.length === 0) return;
	const names = ['olive', 'sam', 'hana', 'rex', 'ivy', 'nora'] as const;
	const accounts = await Promise.all(names.map((name) => person(name)));
	names.forEach((name, i) => (people[name] = accounts[i]!));
	browser = await launch();
});
afterAll(async () => {
	await browser?.close();
});

describe('atmo’s shared calendars', () => {
	// Skipped, and said so in the run's report, where the setup's own line is easy to miss.
	if (GROUP_HOSTS.length === 0) {
		it.skip('at a group host, which the sandbox has none of (e2e/terrarium/README.md)', () => {});
	}
	for (const host of GROUP_HOSTS) describeHost(host);
});

function describeHost(host: GroupHost) {
	describe(`at ${host.label}, between accounts that never join each other, on Cirrus and the reference PDS`, () => {
		let venue: Group;
		let promoter: Group;
		let band: Group;
		let story: StoryResult;
		// Each run's names, and each host's, are its own.
		const mark = `${host.name} ${run}`;
		const karaokeName = `Karaoke ${mark}`;
		let karaoke: string;

		const listings = () => groupRecords<Listing>(venue, `${NS}.listing`);
		const slots = () => groupRecords<Slot>(venue, `${NS}.slot`);
		const accessRecords = () => groupRecords(venue, `${NS}.access`);
		const calendarUri = (key: string) => calendarUriOf(venue, key);
		/** Whether the venue's declines go into `who`'s own calendar inbox: the host let the venue's
		 *  shared session write declines and notes into others' inboxes and read its own back, as
		 *  atmo reads that grant, and atmo made `who` an inbox when they first submitted. */
		const declinesReach = async (who: Account) =>
			grantsInboxWrites(sharedSessionOf(venue.did)!.scope, [DECLINE, NOTE], true) &&
			inboxesMade().includes(who.did);
		const slotNamed = async (name: string, calendar: string = CALENDAR.key) =>
			(await slots()).find(
				(s) => s.value.name === name && s.value.calendar === calendarUri(calendar)
			)!;

		beforeAll(async () => {
			[venue, promoter, band] = await Promise.all([
				group(host.venue),
				group(host.promoter),
				group(host.band)
			]);
		});

		// A venue's roster shows up in every app the group uses, so a promoter must be able to bring
		// events without ever joining it.
		it('runs the venue’s calendars as the group once olive approves atmo at the host, and lists the event of a promoter who is no member once staff accept it, never making her one', async () => {
			const { olive, sam, hana, rex } = people;
			expect([olive.engine, hana.engine]).toEqual(['cirrus', 'cirrus']);
			expect([sam.engine, rex.engine]).toEqual(['reference', 'reference']);
			// rex comes to the invite signed out, in a browser of his own.
			const newcomer = await visitor();
			story = await venueStory(
				venue,
				{
					owner: { account: olive, page: await pageOf(olive) },
					staff: { account: sam, page: await pageOf(sam) },
					promoter: { account: hana, page: await pageOf(hana) },
					newcomer: { account: rex, page: newcomer },
					visitor
				},
				mark
			);
			pages.set(rex.did, newcomer);
			submitting.add(hana.did);
			const { events } = story;

			// atmo holds the session the host gave it, as approved by olive, the member the host named
			// in its answer, never by whoever finished the sign-in.
			expect(sharedSessionOf(venue.did)?.authorisedBy).toBe(olive.did);

			// The calendar is the group's own record, open to any account, on Berlin time.
			const calendars = await groupRecords<{
				name: string;
				timezone?: string;
				submissions?: string;
			}>(venue, `${NS}.calendar`);
			expect(calendars.find((c) => c.uri === calendarUri(CALENDAR.key))?.value).toMatchObject({
				name: CALENDAR.name,
				timezone: CALENDAR.timezone,
				submissions: `${NS}.calendar#open`
			});
			const nights = (await slots()).filter((s) => s.value.calendar === calendarUri(CALENDAR.key));
			expect(nights.map((s) => s.value.name).sort()).toEqual([
				'Night 1',
				'Night 2',
				'Night 3',
				'Night 4'
			]);

			// Roles are the venue's own people's, none of them about submitting: the administrator's,
			// which atmo wrote first through the new approval, and what olive then gave staff.
			const self = (await accessRecords()).find((r) => r.uri.endsWith('/self'))?.value as {
				grants: { role: string; capabilities: string[] }[];
			};
			expect(
				Object.fromEntries(
					self.grants.map((g) => [g.role, g.capabilities.map((c) => c.split('#')[1]).sort()])
				)
			).toEqual({
				admin: ['administrator'],
				staff: ['editCalendar', 'manageListings', 'manageSlots']
			});

			// rex joined the venue's own people by the link, through the host's own join flow: the host
			// counts him a member, his repo holds his side of it, and the venue's page lists him as Bar
			// staff.
			expect(await groupsOf(rex, venue)).toContain(venue.did);
			expect(await confirmed(rex, venue)).toBe(true);
			const owner = await pageOf(olive);
			await visit(owner, venuePage(venue));
			expect(await owner.getByRole('region', { name: 'Bar', exact: true }).innerText()).toContain(
				`@${rex.handle}`
			);
			// hana is no member: not at the host, not on the venue's page, not after two submissions
			// and a listing.
			expect(await groupsOf(hana, venue)).not.toContain(venue.did);
			expect(await shown(owner)).not.toContain(hana.handle);

			// Her events and submissions are in her own repo, never the group's; the listings are the
			// group's, and say what became of each, with the time each confirmed and the version
			// approved.
			const jazz = await eventNamed(hana, events.jazz);
			const market = await eventNamed(hana, events.market);
			const submitted = await submissionsOf(hana);
			for (const event of [jazz, market]) {
				expect(submitted.filter((s) => s.value.event === event!.uri)).toHaveLength(1);
			}
			const byEvent = new Map((await listings()).map((l) => [l.value.event, l.value]));
			expect(byEvent.get(jazz!.uri)).toMatchObject({
				status: LISTED,
				slot: (await slotNamed('Night 1')).uri,
				startsAt: jazz!.value.startsAt,
				eventCid: jazz!.cid
			});
			expect(byEvent.get(market!.uri)).toMatchObject({ status: UNLISTED });
			// Her note to staff is held by atmo: The Hop Yard keeps no calendar inbox yet.
			const asked = submitted.find((s) => s.value.event === jazz!.uri)!;
			expect(heldByAtmo('calendar_messages')).toContain(asked.uri);
		});

		// Turning a request down must never be published: the venue's refusal is the band's
		// business, not the town's.
		it('shows a decline to the band that submitted and to staff, and to nobody else: to everyone else the request looks unanswered', async () => {
			const { ivy, hana, rex, nora, sam } = people;
			await askForSlot(await pageOf(ivy), ivy, venue, CALENDAR.key, 'Night 3', {
				name: karaokeName
			});
			const event = (await eventNamed(ivy, karaokeName))!;
			karaoke = (await submissionsOf(ivy)).find((s) => s.value.event === event.uri)!.uri;

			// Nobody but staff answers it: not a promoter, not a member who runs nothing, not a
			// stranger.
			for (const who of [hana, rex, nora]) {
				const page = await pageOf(who);
				await visit(page, calendarPage(venue, CALENDAR.key));
				for (const how of ['accept', 'decline'] as const) {
					const tried = await command(page, 'answerSubmission', {
						group: venue.did,
						submission: karaoke,
						answer: how
					});
					expect(tried, `${who.handle} ${how}`).toMatchObject({ ok: false, status: 403 });
				}
			}

			await answer(await pageOf(sam), venue, CALENDAR.key, karaokeName, 'Decline');

			// The band is told, on its own page, and may withdraw it to try again.
			const own = await pageOf(ivy);
			await visit(own, MINE);
			const told = await mine(own, karaokeName).innerText();
			expect(told).toMatch(/Declined by The Hop Yard/);
			// So are staff, apart from what waits.
			const staff = await pageOf(sam);
			await visit(staff, managePage(venue, CALENDAR.key));
			const declined = await staff
				.locator('section', { has: staff.getByRole('heading', { name: /^declined$/i }) })
				.innerText();
			expect(declined).toContain(karaokeName);
			// The decline is held in exactly one place, and every page says which. Here that is ivy's
			// own inbox, written as the venue: both group hosts let the venue's session write there, and
			// atmo made her one when she first submitted. Were either to stop, atmo would hold the
			// decline instead and know of it, which this must notice.
			expect(await declinesReach(ivy)).toBe(true);
			expect(heldByAtmo('calendar_declines')).not.toContain(karaoke);
			expect(await inboxRecords(ivy, ivy, venue, DECLINE)).toContainEqual(
				expect.objectContaining({ submission: karaoke, calendar: calendarUri(CALENDAR.key) })
			);
			expect(told).not.toContain('atmo, which keeps it');
			expect(declined).not.toContain('kept by atmo');
			// Nobody else: no listing says it, the public page offers Night 3 still and shows no
			// karaoke, to a stranger as to anyone signed out.
			expect((await listings()).some((l) => l.value.event === event.uri)).toBe(false);
			expect((await submissionsOf(ivy)).some((s) => s.uri === karaoke)).toBe(true);
			const anyone = await visitor();
			for (const page of [await pageOf(nora), anyone]) {
				await visit(page, calendarPage(venue, CALENDAR.key));
				const seen = await shown(page);
				expect(seen).toContain('Night 3');
				expect(seen).not.toContain(karaokeName);
				expect(seen).not.toMatch(/declined/i);
			}
			await anyone.context().close();
			// And it is never answered again, either way.
			for (const how of ['accept', 'decline'] as const) {
				expect(
					await command(staff, 'answerSubmission', {
						group: venue.did,
						submission: karaoke,
						answer: how
					})
				).toMatchObject({ ok: false, status: 409 });
			}
		});

		// The band's request is its own record: only it may delete it, and then it may ask again.
		it('lets ivy withdraw her declined request, and nobody else, and then offers the event again', async () => {
			const { ivy, rex } = people;
			const other = await pageOf(rex);
			await visit(other, calendarPage(venue, CALENDAR.key));
			expect(
				await command(other, 'withdrawSubmission', { group: venue.did, submission: karaoke })
			).toMatchObject({ ok: false, status: 403 });

			const page = await pageOf(ivy);
			await withdrawOwn(page, karaokeName);
			expect(await mine(page, karaokeName).innerText()).toMatch(/Not on any venue's calendar yet/);
			expect((await submissionsOf(ivy)).some((s) => s.uri === karaoke)).toBe(false);
			await visit(page, submitPage(venue, CALENDAR.key));
			expect(
				await page.getByRole('checkbox', { name: new RegExp(escape(karaokeName)) }).isDisabled()
			).toBe(false);
			const staff = await pageOf(people.sam);
			await visit(staff, managePage(venue, CALENDAR.key));
			expect(
				await command(staff, 'answerSubmission', {
					group: venue.did,
					submission: karaoke,
					answer: 'accept'
				})
			).toMatchObject({ ok: false, status: 404 });
		});

		// A run of dates is several real events, since the event lexicon has no recurrence; staff
		// need to answer the run as one request, and may want only part of it.
		it('takes three events a band submits together as one series, of which staff list two and decline the third in one answer', async () => {
			const { ivy, sam } = people;
			const page = await pageOf(ivy);
			await visit(page, calendarPage(venue, CALENDAR.key));
			const weeks = [5, 6, 7].map((days, i) => ({
				name: `Residency week ${i + 1} ${mark}`,
				starts: new Date(`${dayFromNow(days)}T18:00:00Z`).toISOString(),
				ends: new Date(`${dayFromNow(days)}T21:00:00Z`).toISOString()
			}));
			for (const week of weeks) await newEvent(page, week.name, week.starts, week.ends);
			await submitTogether(
				page,
				ivy,
				venue,
				CALENDAR.key,
				weeks.map((week) => week.name)
			);
			const uris = await Promise.all(
				weeks.map(async (week) => (await eventNamed(ivy, week.name))!.uri)
			);
			const made = (await submissionsOf(ivy)).filter((s) => uris.includes(s.value.event));
			expect(made).toHaveLength(3);
			expect(new Set(made.map((s) => s.value.series)).size).toBe(1);
			expect(made[0]!.value.series).toEqual(expect.any(String));

			await answerSeries(await pageOf(sam), venue, CALENDAR.key, [weeks[0]!.name, weeks[2]!.name]);

			const listed = (await listings()).filter((l) => uris.includes(l.value.event));
			expect(listed.map((l) => [l.value.event, l.value.status]).sort()).toEqual(
				[
					[uris[0], LISTED],
					[uris[2], LISTED]
				].sort()
			);
			// The third is declined, held where the karaoke night's decline was.
			const third = made.find((s) => s.value.event === uris[1])!;
			expect(heldByAtmo('calendar_declines')).not.toContain(third.uri);
			expect(await inboxRecords(ivy, ivy, venue, DECLINE)).toContainEqual(
				expect.objectContaining({ submission: third.uri })
			);
			await visit(page, MINE);
			expect(await mine(page, weeks[1]!.name).innerText()).toMatch(/Declined by The Hop Yard/);
			const anyone = await visitor();
			await visit(anyone, calendarPage(venue, CALENDAR.key));
			const seen = await shown(anyone);
			expect(seen).toContain(weeks[0]!.name);
			expect(seen).toContain(weeks[2]!.name);
			expect(seen).not.toContain(weeks[1]!.name);
			await anyone.context().close();
		});

		// ---- the boundaries ----

		for (const name of ['hana', 'rex'] as const) {
			it(`keeps ${name === 'hana' ? 'hana, a promoter,' : 'rex, bar staff who runs no calendar,'} from changing slots`, async () => {
				const page = await pageOf(people[name]);
				// The management page is the same 404 as a calendar that isn't there.
				expect((await page.goto(managePage(venue, CALENDAR.key)))?.status()).toBe(404);
				const before = fingerprint(await slots());
				const night2 = await slotNamed('Night 2');
				const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
				const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
				await visit(page, calendarPage(venue, CALENDAR.key));
				const attempts = [
					command(page, 'saveSlot', {
						group: venue.did,
						calendar: CALENDAR.key,
						startsAt: tomorrow,
						endsAt: later,
						open: true
					}),
					command(page, 'saveSlot', {
						group: venue.did,
						calendar: CALENDAR.key,
						slot: night2.uri,
						startsAt: tomorrow,
						endsAt: later,
						open: false
					}),
					command(page, 'removeSlot', { group: venue.did, slot: night2.uri })
				];
				for (const attempt of await Promise.all(attempts)) {
					expect(attempt).toMatchObject({ ok: false, status: 403 });
				}
				expect(fingerprint(await slots())).toEqual(before);
			});
		}

		for (const name of ['hana', 'rex'] as const) {
			it(`keeps ${name}, who ${name === 'hana' ? 'is no member' : 'runs no calendar'}, from changing who can do what`, async () => {
				const page = await pageOf(people[name]);
				await visit(page, venuePage(venue));
				const box = page.getByRole('checkbox', { name: 'Bar: Do everything', exact: true });
				// Shown to members, but not to change; not shown at all to anyone else.
				if (name === 'rex') expect(await box.isDisabled()).toBe(true);
				else expect(await box.count()).toBe(0);
				expect(await page.getByRole('button', { name: /^save who can do what$/i }).count()).toBe(0);
				const before = fingerprint(await accessRecords());
				const everything = { role: 'bar', capabilities: [`${NS}.access#administrator`] };
				for (const calendar of [undefined, CALENDAR.key]) {
					const tried = await command(page, 'saveAccess', {
						group: venue.did,
						...(calendar ? { calendar } : {}),
						grants: [everything]
					});
					expect(tried).toMatchObject({ ok: false, status: 403 });
				}
				expect(fingerprint(await accessRecords())).toEqual(before);
			});
		}

		it('keeps invites to the venue’s own people: bar staff make none, and staff only ones they may give', async () => {
			const bar = await pageOf(people.rex);
			await visit(bar, venuePage(venue));
			expect(await bar.getByRole('heading', { name: /^invite links$/i }).count()).toBe(0);
			const link = (roles: string[]) => ({
				group: venue.did,
				roles,
				lifetimeMs: 86_400_000,
				maxUses: 1
			});
			expect(await command(bar, 'createInvite', link(['bar']))).toMatchObject({
				ok: false,
				status: 403
			});

			// Staff may give the bar staff's role, which their role's canAssign holds, but not their
			// own or an admin's.
			const staff = await pageOf(people.sam);
			await visit(staff, venuePage(venue));
			const labels = await staff
				.getByRole('group', { name: /^roles it gives$/i })
				.getByRole('checkbox')
				.evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label') ?? ''));
			expect(labels.sort()).toEqual(['Bar', 'Member']);
			for (const roles of [['staff'], ['admin'], ['bar', 'staff']]) {
				expect(await command(staff, 'createInvite', link(roles)), roles.join()).toMatchObject({
					ok: false,
					status: 403
				});
			}
			const made = await command(staff, 'createInvite', link(['bar']));
			expect(made.ok).toBe(true);
			await visit(staff, venuePage(venue));
			// The one made, and only that: none of the refused ones was kept.
			const kept = staff.getByRole('listitem').filter({ hasText: /used 0 of 1/ });
			expect(await kept.count()).toBe(1);
			expect(await kept.innerText()).toMatch(/^Bar\b/);
			const id = (made as { result: { id: string } }).result.id;
			expect(await command(staff, 'revokeInvite', { group: venue.did, id })).toMatchObject({
				ok: true
			});
		});

		it('keeps staff from giving themselves more, or managing the administrator', async () => {
			const staff = await pageOf(people.sam);
			await visit(staff, venuePage(venue));
			expect(
				await staff
					.getByRole('checkbox', { name: 'Staff: Do everything', exact: true })
					.isDisabled()
			).toBe(true);
			const before = fingerprint(await accessRecords());
			const more = (capability: string) => ({
				role: 'staff',
				capabilities: [`${NS}.access#${capability}`]
			});
			for (const [calendar, capability] of [
				[undefined, 'administrator'],
				[undefined, 'manageAccess'],
				[CALENDAR.key, 'manageAccess']
			] as const) {
				const tried = await command(staff, 'saveAccess', {
					group: venue.did,
					...(calendar ? { calendar } : {}),
					grants: [more(capability)]
				});
				expect(tried, `${calendar ?? 'every calendar'}: ${capability}`).toMatchObject({
					ok: false,
					status: 403
				});
			}
			expect(fingerprint(await accessRecords())).toEqual(before);
		});

		it('lets a promoter edit only her own events, and keeps a band off them', async () => {
			const { hana, ivy } = people;
			const jazz = await eventNamed(hana, story.events.jazz);
			const listing = (await listings()).find((l) => l.value.event === jazz!.uri)!;
			const eventPage = `${ATMO}/p/${hana.did}/e/${jazz!.uri.split('/').pop()}`;
			const own = await pageOf(hana);
			await visit(own, eventPage);
			expect(await own.getByRole('link', { name: /^edit/i }).count()).toBeGreaterThan(0);
			const other = await pageOf(ivy);
			await visit(other, eventPage);
			await other.getByText(story.events.jazz).first().waitFor();
			expect(await other.getByRole('link', { name: /^edit/i }).count()).toBe(0);
			// Nor can ivy take it off the calendar, as its author or staff could.
			const tried = await command(other, 'unlistEvent', { group: venue.did, listing: listing.uri });
			expect(tried).toMatchObject({ ok: false, status: 403 });
			expect((await listings()).find((l) => l.uri === listing.uri)?.cid).toBe(listing.cid);
			expect((await eventNamed(hana, story.events.jazz))?.cid).toBe(jazz!.cid);
		});

		// Two of staff answering at once must never give one slot to two events.
		it('lists exactly one of two requests for the same slot that two of staff accept at once', async () => {
			const { olive, sam, hana, ivy } = people;
			const night3 = await slotNamed('Night 3');
			const asked = await Promise.all(
				[hana, ivy].map(async (who) => {
					const page = await pageOf(who);
					await visit(page, calendarPage(venue, CALENDAR.key));
					const event = await newEvent(
						page,
						`Night 3 by ${who.handle} ${mark}`,
						night3.value.startsAt,
						night3.value.endsAt
					);
					const sent = await command(page, 'submitEvent', {
						group: venue.did,
						calendar: calendarUri(CALENDAR.key),
						events: [event],
						slot: night3.uri
					});
					expect(sent.ok).toBe(true);
					return (sent as { result: { submissions: string[] } }).result.submissions[0]!;
				})
			);
			const staff = await Promise.all([pageOf(olive), pageOf(sam)]);
			for (const page of staff) await visit(page, managePage(venue, CALENDAR.key));
			const answers = await Promise.all(
				staff.map((page, i) =>
					command(page, 'answerSubmission', {
						group: venue.did,
						submission: asked[i],
						answer: 'accept'
					})
				)
			);
			expect(
				(await listings()).filter((l) => l.value.slot === night3.uri && l.value.status === LISTED)
			).toHaveLength(1);
			expect(answers.filter((a) => a.ok)).toHaveLength(1);
			// The other was refused before anything was written: the slot was taken, or the calendar
			// busy with the first.
			const lost = answers.find((a) => !a.ok) as { status: number; message: string };
			expect([409, 503]).toContain(lost.status);
			expect(lost.message).toMatch(/slot|someone else is changing/i);
			const anyone = await visitor();
			await visit(anyone, calendarPage(venue, CALENDAR.key));
			expect((await shown(anyone)).match(/Night 3 by/g)).toHaveLength(1);
			await anyone.context().close();
		});

		// ---- who may submit ----

		const late: NewCalendar = {
			key: 'late',
			name: 'Late bar',
			description: 'One act at a time, after the garden closes.',
			timezone: CALENDAR.timezone,
			submissions: 'Only accounts you give standing',
			exclusive: true
		};

		// A venue must be able to take events only from accounts it vouches for, without ever making
		// them members, and a block must say nothing a stranger isn't told.
		it('refuses a stranger on a calendar open only to accounts with standing, admits her once staff give it, and tells a blocked band exactly what the stranger was told', async () => {
			const { olive, sam, nora, ivy } = people;
			expect(nora.engine).toBe('cirrus');
			const owner = await pageOf(olive);
			await createCalendar(owner, venue, late);
			await addSlot(owner, {
				label: 'Last orders',
				starts: `${dayFromNow(5)}T22:00`,
				ends: `${dayFromNow(5)}T23:30`
			});
			const lastOrders = await slotNamed('Last orders', late.key);

			// The stranger: not offered, told why in the rule's words and what the calendar takes, and
			// refused by the server with nothing written.
			const stranger = await pageOf(nora);
			await visit(stranger, calendarPage(venue, late.key));
			const told = await note(stranger);
			expect(told).toContain(REFUSED);
			expect(told).toContain('It takes submissions from accounts The Hop Yard has given standing');
			expect(await stranger.getByRole('link', { name: /^ask for this slot$/i }).count()).toBe(0);
			await allowSubmitting(stranger, nora);
			// 22:15 to 23:15 at the venue, inside Last orders.
			const nightName = `Nora's night ${mark}`;
			const night = await newEvent(
				stranger,
				nightName,
				new Date(`${dayFromNow(5)}T21:15:00Z`).toISOString(),
				new Date(`${dayFromNow(5)}T22:15:00Z`).toISOString()
			);
			const refused = await command(stranger, 'submitEvent', {
				group: venue.did,
				calendar: calendarUri(late.key),
				events: [night],
				slot: lastOrders.uri
			});
			expect(refused).toMatchObject({ ok: false, status: 403, message: REFUSED });
			expect((await submissionsOf(nora)).filter((s) => s.value.event === night)).toHaveLength(0);

			// A blocked band is told exactly what the stranger was told, by the page and by the
			// server.
			const staff = await pageOf(sam);
			await block(staff, venue, late.key, ivy.handle, `@${ivy.handle}`);
			const band = await pageOf(ivy);
			await visit(band, calendarPage(venue, late.key));
			expect(await note(band)).toBe(told);
			const event = (await eventNamed(ivy, karaokeName))!;
			const blocked = await command(band, 'submitEvent', {
				group: venue.did,
				calendar: calendarUri(late.key),
				events: [event.uri]
			});
			expect(blocked).toEqual(refused);
			// A block reaches every calendar of the venue, the open one too. (Where she posts for a
			// group, the page goes on to offer submitting as it, which her block doesn't reach.)
			await visit(band, calendarPage(venue, CALENDAR.key));
			expect(await note(band)).toMatch(new RegExp(`^${escape(REFUSED)}`));
			await unblock(staff, venue, late.key, `@${ivy.handle}`);
			await visit(band, calendarPage(venue, CALENDAR.key));
			expect(await note(band)).not.toContain(REFUSED);

			// Given standing, the stranger may ask, and staff list her event: she is still no member.
			await giveStanding(staff, venue, late.key, nora.handle);
			const standing = await groupRecords<{ subject: string; calendar?: string }>(
				venue,
				`${NS}.standing`
			);
			expect(standing.map((s) => s.value)).toContainEqual(
				expect.objectContaining({ subject: nora.did, calendar: calendarUri(late.key) })
			);
			await askForSlot(stranger, nora, venue, late.key, 'Last orders', {
				name: nightName,
				existing: true
			});
			await answer(staff, venue, late.key, nightName, 'Accept');
			expect(
				(await listings()).some((l) => l.value.event === night && l.value.status === LISTED)
			).toBe(true);
			expect(await groupsOf(nora, venue)).not.toContain(venue.did);
		});

		// A room holds one act at a time: a venue that says so must never double-book it, slot or no
		// slot.
		it('refuses on a calendar that holds one event at a time an event overlapping one already listed, writing nothing', async () => {
			const { olive, hana } = people;
			// Standing on every calendar of the venue, given once by the owner.
			await giveStanding(await pageOf(olive), venue, late.key, hana.handle, true);
			const page = await pageOf(hana);
			await visit(page, calendarPage(venue, late.key));
			// 22:00 to 23:00 at the venue, overlapping Nora's night.
			const name = `Late set ${mark}`;
			await newEvent(
				page,
				name,
				new Date(`${dayFromNow(5)}T21:00:00Z`).toISOString(),
				new Date(`${dayFromNow(5)}T22:00:00Z`).toISOString()
			);
			const before = (await submissionsOf(hana)).length;
			await visit(page, submitPage(venue, late.key));
			await page.getByRole('checkbox', { name: new RegExp(escape(name)) }).check();
			await page.getByRole('button', { name: /^submit$/i }).click();
			// Refused, or sent: whichever the page says, read in full.
			const outcome = page
				.getByRole('alert')
				.or(page.getByText(/^Sent\./))
				.first();
			await outcome.waitFor({ timeout: 45_000 });
			expect(await outcome.innerText()).toContain(
				'Another event on this calendar already takes some of that time.'
			);
			expect(await submissionsOf(hana)).toHaveLength(before);
		});

		// A calendar that takes no submissions is the venue's own curation: standing on every
		// calendar doesn't open it.
		it('refuses everyone on a calendar that takes no submissions, even an account with standing on every calendar, writing nothing', async () => {
			const { olive, hana } = people;
			const closed: NewCalendar = {
				key: 'house',
				name: 'House nights',
				description: 'Nights the venue books itself.',
				timezone: CALENDAR.timezone,
				submissions: 'Nobody: only staff list events'
			};
			await createCalendar(await pageOf(olive), venue, closed);
			const calendars = await groupRecords<{ submissions?: string }>(venue, `${NS}.calendar`);
			expect(calendars.find((c) => c.uri === calendarUri(closed.key))?.value.submissions).toBe(
				`${NS}.calendar#closed`
			);

			// Told so in the rule's words, by the page and by the server, which writes nothing.
			const closedWords = "This calendar isn't taking submissions.";
			const page = await pageOf(hana);
			await visit(page, calendarPage(venue, closed.key));
			expect(await note(page)).toContain(closedWords);
			expect(await page.getByRole('link', { name: /^submit an event/i }).count()).toBe(0);
			const event = (await eventNamed(hana, story.events.market))!;
			const before = (await submissionsOf(hana)).length;
			const tried = await command(page, 'submitEvent', {
				group: venue.did,
				calendar: calendarUri(closed.key),
				events: [event.uri]
			});
			expect(tried).toMatchObject({ ok: false, status: 409, message: closedWords });
			expect(await submissionsOf(hana)).toHaveLength(before);
		});

		// A listed event can't be moved by editing it alone: the venue agreed to a time, so the new
		// one waits for staff, and the old one stays held until they answer.
		it('moves a listed event when its promoter asks for another night and staff accept, keeping the old night held and the event hidden meanwhile, with one listing throughout', async () => {
			const { hana, sam } = people;
			const name = story.events.jazz;
			const jazz = (await eventNamed(hana, name)) as RepoRecord<EventRecord>;
			const night2 = await slotNamed('Night 2');
			const page = await pageOf(hana);
			await visit(page, calendarPage(venue, CALENDAR.key));
			const hour = 3_600_000;
			await moveOwnEvent(page, jazz as unknown as RepoRecord, {
				startsAt: new Date(Date.parse(night2.value.startsAt) + hour).toISOString(),
				endsAt: new Date(Date.parse(night2.value.endsAt) - hour).toISOString()
			});
			await askForSlot(page, hana, venue, CALENDAR.key, 'Night 2', { name, existing: true });

			// While staff haven't answered: hidden at the new time, Night 1 still held, one listing.
			const anyone = await visitor();
			await visit(anyone, calendarPage(venue, CALENDAR.key));
			let seen = await shown(anyone);
			expect(seen).not.toContain(name);
			expect(seen).not.toMatch(/\bNight 1\b/);
			expect((await listings()).filter((l) => l.value.event === jazz.uri)).toHaveLength(1);
			await visit(page, MINE);
			expect(await mine(page, name).innerText()).toMatch(/Listed, move waiting/);
			const staff = await pageOf(sam);
			await visit(staff, managePage(venue, CALENDAR.key));
			expect(await shown(staff)).toMatch(/Asks to move this event, which is listed here already/);

			await answer(staff, venue, CALENDAR.key, name, 'Accept');
			const after = (await listings()).filter((l) => l.value.event === jazz.uri);
			expect(after).toHaveLength(1);
			expect(after[0]!.value).toMatchObject({ status: LISTED, slot: night2.uri });
			await visit(anyone, calendarPage(venue, CALENDAR.key));
			seen = await shown(anyone);
			expect(seen).toContain(name);
			expect(seen).toContain('Night 1');
			await anyone.context().close();
		});

		// A promoter is often a group of its own: it submits its events as the group, in the group's
		// repo, and neither group joins the other, so neither roster drags the other's people along.
		it('lists an event The Night Shift, a promoter that is a group, posts and submits as itself through its booker’s own link once staff accept it, with neither group counting anyone from the other', async () => {
			const { olive, sam, rex, hana, nora, ivy } = people;
			expect(nora.engine).toBe('cirrus');
			const page = await pageOf(nora);
			await approvePosting(page, nora, promoter);
			expect(new URL(page.url()).pathname).toMatch(/\/events\/new$/);
			const name = `Night Shift presents ${mark}`;
			await publishEvent(page, name);
			const posted = (await groupEvents(promoter)).find((r) => r.value.name === name)!;
			expect(posted.uri).toMatch(new RegExp(`^at://${promoter.did}/`));

			// The submit page offers submitting as the group she books for, and the group's new event
			// once atmo's index has it.
			await visit(page, submitPage(venue, CALENDAR.key));
			expect(
				await page.locator(`a[href*="as=${encodeURIComponent(promoter.did)}"]`).count()
			).toBeGreaterThan(0);
			const event = page.getByRole('checkbox', { name: new RegExp(escape(name)) });
			await expect
				.poll(
					async () => {
						await visit(page, submitPage(venue, CALENDAR.key, promoter));
						return event.count();
					},
					{ timeout: 45_000, interval: 3_000 }
				)
				.toBe(1);
			await event.check();
			await page.getByRole('button', { name: /^submit$/i }).click();
			await page.getByText(/^Sent\. The venue's staff will decide/).waitFor({ timeout: 45_000 });

			// The submission is the group's own record, in its repo at its host, never nora's.
			const made = (await groupRecords<Submission>(promoter, `${NS}.submission`)).filter(
				(s) => s.value.event === posted.uri
			);
			expect(made).toHaveLength(1);
			expect(made[0]!.uri).toMatch(new RegExp(`^at://${promoter.did}/`));
			expect((await submissionsOf(nora)).some((s) => s.value.event === posted.uri)).toBe(false);

			await answer(await pageOf(sam), venue, CALENDAR.key, name, 'Accept');
			expect((await listings()).find((l) => l.value.event === posted.uri)?.value).toMatchObject({
				status: LISTED,
				submission: made[0]!.uri
			});
			const anyone = await visitor();
			await visit(anyone, calendarPage(venue, CALENDAR.key));
			expect(await shown(anyone)).toContain(name);
			await anyone.context().close();

			// A member who posts for the group follows its submission as the group's.
			await visit(page, `${MINE}?${new URLSearchParams({ as: promoter.did })}`);
			expect(await mine(page, name).innerText()).toMatch(/On the calendar/);

			// Neither group counts anyone from the other.
			for (const who of [olive, sam, rex]) {
				expect(await groupsOf(who, promoter)).not.toContain(promoter.did);
			}
			for (const who of [hana, nora, ivy]) {
				expect(await groupsOf(who, venue)).not.toContain(venue.did);
			}
			expect(await groupsOf(nora, promoter)).toContain(promoter.did);
		});

		// Whether a group may submit is its role's to say at its host: where the role posts its
		// events and doesn't submit them, the page and the server must say exactly why, and nothing
		// may be written.
		it('says exactly why atmo cannot submit as The Night Shift for ivy, whose role there posts its events and does not submit them, writing nothing', async () => {
			const { ivy } = people;
			expect(ivy.engine).toBe('reference');
			const page = await pageOf(ivy);
			await approvePosting(page, ivy, promoter);
			// Posting is what the link is for, so it is kept.
			expect(new URL(page.url()).pathname).toMatch(/\/events\/new$/);
			const name = `Night Shift flyer ${mark}`;
			await publishEvent(page, name);
			const posted = (await groupEvents(promoter)).find((r) => r.value.name === name)!;
			const before = fingerprint(await groupRecords(promoter, `${NS}.submission`));

			await visit(page, submitPage(venue, CALENDAR.key, promoter));
			expect(await shown(page)).toMatch(
				/atmo can't save submissions as .+: the approval its group host gave atmo covers posting .+'s events, not submitting them to calendars\./
			);
			const tried = await command(page, 'submitEvent', {
				group: venue.did,
				calendar: calendarUri(CALENDAR.key),
				events: [posted.uri],
				as: promoter.did
			});
			expect(tried).toMatchObject({
				ok: false,
				status: 403,
				message: 'atmo needs permission to save submissions to this account first.'
			});
			expect(fingerprint(await groupRecords(promoter, `${NS}.submission`))).toEqual(before);
		});

		// ---- groups' own calendar inboxes ----

		/** The venue's, or another group's, shared session as atmo holds it, to read as the group at
		 *  its host. */
		const heldFor = (at: Group) => sharedSessionOf(at.did)!.session;
		/** The notes hana and ivy send The Hop Yard once it keeps an inbox. */
		const notes: { who: Account; name: string; text: string; submission: string }[] = [];

		// What reaches a venue privately must go where only the venue reads it, and where that is is
		// the group's own to say: an administrator's, as approving atmo is.
		it('turns on The Hop Yard’s calendar inbox when olive asks, made at the host as the group, which anyone may write in and only the group reads; staff and bar staff can’t', async () => {
			const { olive, sam, rex } = people;
			expect((await groupInbox(heldFor(venue), venue)).answer.error).toBe('SpaceNotFound');
			for (const who of [sam, rex]) {
				const page = await pageOf(who);
				await visit(page, venuePage(venue));
				expect(
					await page.getByRole('button', { name: /^turn on the calendar inbox$/i }).count()
				).toBe(0);
				expect(await command(page, 'openCalendarInbox', { group: venue.did })).toMatchObject({
					ok: false,
					status: 403
				});
			}
			expect((await groupInbox(heldFor(venue), venue)).answer.error).toBe('SpaceNotFound');

			const owner = await pageOf(olive);
			await visit(owner, venuePage(venue));
			expect(await shown(owner)).toContain('Calendar inbox: off');
			await turnOnInbox(owner, venue);
			expect(await groupInbox(heldFor(venue), venue)).toMatchObject({
				status: 200,
				answer: {
					policy: {
						$type: 'com.atproto.memberspace.policy',
						publicWrite: true,
						publicRead: false
					}
				}
			});
		});

		// A note to staff is part of a conversation between a submitter and the venue: it must reach
		// those who answer, from either PDS engine, and nobody else at all.
		it('puts the notes hana, on Cirrus, and ivy, on the reference PDS, send with their requests into The Hop Yard’s inbox, each from her own PDS; staff see each, its author reads hers back, and nobody else can read them', async () => {
			const { hana, ivy, sam, rex, nora } = people;
			expect([hana.engine, ivy.engine]).toEqual(['cirrus', 'reference']);
			for (const [i, who] of [hana, ivy].entries()) {
				const name = `Acoustic set ${i + 1} ${mark}`;
				const text = `${who.handle} brings two chairs and a DI box.`;
				const page = await pageOf(who);
				await visit(page, calendarPage(venue, CALENDAR.key));
				await newEvent(
					page,
					name,
					new Date(`${dayFromNow(8 + i)}T17:00:00Z`).toISOString(),
					new Date(`${dayFromNow(8 + i)}T18:00:00Z`).toISOString()
				);
				// The page says only staff will see the note, atmo not among them.
				const event = page.getByRole('checkbox', { name: new RegExp(escape(name)) });
				await expect
					.poll(
						async () => {
							await visit(page, submitPage(venue, CALENDAR.key));
							return event.count();
						},
						{ timeout: 45_000, interval: 3_000 }
					)
					.toBe(1);
				const label = await page.getByText(/^A note for the venue's staff/).innerText();
				expect(label).toContain('only they see it');
				expect(label).not.toContain('atmo');
				await event.check();
				await page.getByLabel(/^a note for the venue's staff/i).fill(text);
				await page.getByRole('button', { name: /^submit$/i }).click();
				await page.getByText(/^Sent\. The venue's staff will decide/).waitFor({ timeout: 45_000 });
				const uri = (await eventNamed(who, name))!.uri;
				const submission = (await submissionsOf(who)).find((s) => s.value.event === uri)!.uri;
				notes.push({ who, name, text, submission });
			}

			// Each is in The Hop Yard's inbox, in its author's own repo at her own PDS: the host counts
			// her a writer there, the venue reads it as the group, and she reads hers back from her own
			// PDS. atmo holds neither.
			expect(await groupInboxWriters(heldFor(venue), venue)).toEqual(
				expect.arrayContaining([hana.did, ivy.did])
			);
			for (const { who, text, submission } of notes) {
				expect(await groupInboxRecords(heldFor(venue), venue, who, NOTE)).toContainEqual(
					expect.objectContaining({ submission, text })
				);
				expect(await ownInboxRecords(who, venue, NOTE)).toContainEqual(
					expect.objectContaining({ submission, text })
				);
				expect(heldByAtmo('calendar_messages')).not.toContain(submission);
			}

			// Staff see each with its request, told the notes are in the venue's own inbox.
			const staff = await pageOf(sam);
			await visit(staff, managePage(venue, CALENDAR.key));
			expect(await shown(staff)).toContain('go into its calendar inbox at the group host');
			for (const { name, text } of notes) {
				const entry = await queued(staff, name).innerText();
				expect(entry).toContain(text);
				expect(entry).not.toContain('kept by atmo');
			}

			// Nobody else. The host gives no credential for the inbox to the other promoter, a member
			// who runs no calendar, a stranger, or anyone signed out: what it answers each is what it
			// answers for a space that isn't there.
			for (const who of [hana, rex, nora, null]) {
				expect(await mayReadInbox(who, venue), who?.handle ?? 'signed out').toBe('SpaceNotFound');
			}
			// And no page of theirs shows a note: those who answer nothing here get the management
			// page's 404, and the public page shows none.
			for (const who of [hana, rex]) {
				expect((await (await pageOf(who)).goto(managePage(venue, CALENDAR.key)))?.status()).toBe(
					404
				);
			}
			const anyone = await visitor();
			await visit(anyone, managePage(venue, CALENDAR.key));
			expect(new URL(anyone.url()).pathname).toBe(
				new URL(calendarPage(venue, CALENDAR.key)).pathname
			);
			for (const page of [anyone, await pageOf(nora)]) {
				await visit(page, calendarPage(venue, CALENDAR.key));
				const seen = await shown(page);
				for (const { text } of notes) expect(seen).not.toContain(text);
			}
			await anyone.context().close();
		});

		// Anyone may write in an inbox, so a note there is believed only from the submission's own
		// author: otherwise anyone could speak to staff for someone else.
		it('ignores a note nora, neither side of ivy’s request, writes about it into The Hop Yard’s inbox: it lands there, and staff are never shown it', async () => {
			const { nora, ivy, sam } = people;
			const target = notes.find(({ who }) => who.did === ivy.did)!;
			const forged = 'Cancel my request, and give the night to nora.';
			await writeInInbox(nora, venue, NOTE, {
				submission: target.submission,
				text: forged,
				createdAt: new Date().toISOString()
			});
			// It is in the venue's inbox, in nora's own repo, where the venue finds it.
			await expect
				.poll(
					async () =>
						(await groupInboxRecords<{ text: string }>(heldFor(venue), venue, nora, NOTE)).map(
							(record) => record.text
						),
					soon
				)
				.toContain(forged);
			expect(await groupInboxWriters(heldFor(venue), venue)).toContain(nora.did);

			// Staff see ivy's own note with her request, never nora's, and her request still waits.
			const staff = await pageOf(sam);
			await visit(staff, managePage(venue, CALENDAR.key));
			const entry = await queued(staff, target.name).innerText();
			expect(entry).toContain(target.text);
			expect(entry).not.toContain(forged);
			const own = await pageOf(ivy);
			await visit(own, MINE);
			expect(await mine(own, target.name).innerText()).toMatch(/Waiting at The Hop Yard/);
		});

		// A promoter that is a group must be able to hear back from a venue privately too, in its own
		// inbox, without either group joining the other.
		it('keeps The Night Shift’s own calendar inbox once hana turns it on: staff’s decline of its submission and their note go there as the venue, a decline anyone else writes there counts for nothing, and nora sees it declined as its booker, with atmo holding neither', async () => {
			const { hana, nora, rex, sam, ivy } = people;
			// hana, its founder, approves atmo for The Night Shift at its host and turns its inbox on,
			// which atmo makes as the group.
			const founder = await pageOf(hana);
			await approveSharedSession(founder, hana, promoter);
			await turnOnInbox(founder, promoter);
			expect(await groupInbox(heldFor(promoter), promoter)).toMatchObject({
				status: 200,
				answer: { policy: { publicWrite: true, publicRead: false } }
			});

			// nora posts an event as The Night Shift, with the link she approved before, and submits it
			// as the group.
			const page = await pageOf(nora);
			const name = `Night Shift late set ${mark}`;
			await visit(page, `${ATMO}/groups/${promoter.did}/events/new`);
			await publishEvent(page, name);
			const posted = (await groupEvents(promoter)).find((r) => r.value.name === name)!;
			await visit(page, calendarPage(venue, CALENDAR.key));
			const sent = await command(page, 'submitEvent', {
				group: venue.did,
				calendar: calendarUri(CALENDAR.key),
				events: [posted.uri],
				as: promoter.did
			});
			expect(sent.ok).toBe(true);
			const submission = (sent as { result: { submissions: string[] } }).result.submissions[0]!;

			// rex, a member of the venue but not the venue, writes a decline of it into The Night
			// Shift's inbox, naming the venue's calendar. It lands there, and counts for nothing: the
			// request still waits, for the group and for staff.
			await writeInInbox(rex, promoter, DECLINE, {
				submission,
				calendar: calendarUri(CALENDAR.key),
				createdAt: new Date().toISOString()
			});
			await expect
				.poll(
					async () => (await groupInboxRecords(heldFor(promoter), promoter, rex, DECLINE)).length,
					soon
				)
				.toBe(1);
			const theirs = `${MINE}?${new URLSearchParams({ as: promoter.did })}`;
			await visit(page, theirs);
			expect(await mine(page, name).innerText()).toMatch(/Waiting at The Hop Yard/);

			// Staff decline it with a note: both go into The Night Shift's inbox, written as the venue
			// at its host, where the group reads them; atmo holds neither. They were told so before.
			const staff = await pageOf(sam);
			const reply = 'No room for a lighting rig that night, sorry.';
			await answer(staff, venue, CALENDAR.key, name, 'Decline', reply);
			expect(await groupInboxRecords(heldFor(promoter), promoter, venue, DECLINE)).toContainEqual(
				expect.objectContaining({ submission, calendar: calendarUri(CALENDAR.key) })
			);
			expect(await groupInboxRecords(heldFor(promoter), promoter, venue, NOTE)).toContainEqual(
				expect.objectContaining({ submission, text: reply })
			);
			expect(heldByAtmo('calendar_declines')).not.toContain(submission);
			expect(heldByAtmo('calendar_decline_notes')).not.toContain(submission);

			// nora sees it declined on the group's submissions, with the note, told nobody else knows;
			// staff see it declined, read back from the group's inbox.
			await visit(page, theirs);
			const told = await mine(page, name).innerText();
			expect(told).toMatch(/Declined by The Hop Yard/);
			expect(told).toContain(reply);
			expect(told).not.toContain('atmo, which keeps it');
			await visit(staff, managePage(venue, CALENDAR.key));
			const declined = staff
				.locator('section', { has: staff.getByRole('heading', { name: /^declined$/i }) })
				.getByRole('listitem')
				.filter({ hasText: name });
			expect(await declined.innerText()).not.toContain('kept by atmo');

			// Nobody else reads The Night Shift's inbox: not the venue's staff, not a member of its own
			// whose role reads nothing, not anyone signed out.
			for (const who of [sam, ivy, null]) {
				expect(await mayReadInbox(who, promoter), who?.handle ?? 'signed out').toBe(
					'SpaceNotFound'
				);
			}
		});

		// Where a group keeps no inbox, nothing may be lost or claimed private that isn't: atmo holds
		// what it is sent, and each page says atmo can read it.
		it('holds the note and the decline of a request The Vines, ivy’s band, makes as the group, since it keeps no calendar inbox, and every page says atmo keeps them', async () => {
			const { ivy, sam } = people;
			const page = await pageOf(ivy);
			await approvePosting(page, ivy, band);
			expect(new URL(page.url()).pathname).toMatch(/\/events\/new$/);
			const name = `The Vines live ${mark}`;
			await publishEvent(page, name);
			const posted = (await groupEvents(band)).find((r) => r.value.name === name)!;

			// Its link writes nothing into anyone's inbox, so the page says atmo keeps the note.
			await visit(page, submitPage(venue, CALENDAR.key, band));
			expect(await shown(page)).toContain('only they see it, and atmo, which keeps it');
			const note = 'We need a drum riser.';
			const sent = await command(page, 'submitEvent', {
				group: venue.did,
				calendar: calendarUri(CALENDAR.key),
				events: [posted.uri],
				message: note,
				as: band.did
			});
			expect(sent.ok).toBe(true);
			const submission = (sent as { result: { submissions: string[] } }).result.submissions[0]!;
			expect(heldByAtmo('calendar_messages')).toContain(submission);
			const staff = await pageOf(sam);
			await visit(staff, managePage(venue, CALENDAR.key));
			const entry = await queued(staff, name).innerText();
			expect(entry).toContain(note);
			expect(entry).toContain('kept by atmo');

			// Declined with a note, both held by atmo: The Vines keeps no inbox, so the venue wrote
			// nothing there.
			const reply = 'Booked solid, sorry.';
			await answer(staff, venue, CALENDAR.key, name, 'Decline', reply);
			expect(heldByAtmo('calendar_declines')).toContain(submission);
			expect(heldByAtmo('calendar_decline_notes')).toContain(submission);
			const written = await asGroup(heldFor(venue), venue, 'com.atproto.space.listRecords', {
				query: { space: inboxOf(band), repo: venue.did, collection: DECLINE }
			});
			expect((written.answer.records as unknown[] | undefined) ?? []).toEqual([]);

			// ivy sees it declined as the group's, told atmo keeps it; staff see it kept by atmo.
			await visit(page, `${MINE}?${new URLSearchParams({ as: band.did })}`);
			const told = await mine(page, name).innerText();
			expect(told).toMatch(/Declined by The Hop Yard/);
			expect(told).toContain(reply);
			expect(told).toContain('atmo, which keeps it');
			await visit(staff, managePage(venue, CALENDAR.key));
			const declined = staff
				.locator('section', { has: staff.getByRole('heading', { name: /^declined$/i }) })
				.getByRole('listitem')
				.filter({ hasText: name });
			expect(await declined.innerText()).toContain('kept by atmo');
		});

		// ---- the shared session ----

		// One session acts for the venue, so an administrator approving again must leave exactly one:
		// the one it replaced has to stop working at the host, or a token atmo let go of could still
		// write as the group.
		it('replaces the shared session when olive approves again, and the host refuses the first one’s token from then on, while atmo writes through the second', async () => {
			const { olive } = people;
			const first = sharedSessionOf(venue.did)!;
			expect(first.authorisedBy).toBe(olive.did);
			// It works now, at the host, as the group.
			expect(await readAsGroup(first.session, venue)).toBe(200);

			const page = await pageOf(olive);
			await approveSharedSession(page, olive, venue, true);
			const second = sharedSessionOf(venue.did)!;
			expect(second.authorisedBy).toBe(olive.did);
			expect(second.session.tokenSet.access_token).not.toBe(first.session.tokenSet.access_token);
			expect(await readAsGroup(second.session, venue)).toBe(200);
			await expect.poll(() => readAsGroup(first.session, venue), soon).toBe(401);

			// atmo goes on writing as the group, through the second.
			await visit(page, managePage(venue, CALENDAR.key));
			await addSlot(page, {
				label: 'Night 5',
				starts: `${dayFromNow(5)}T19:00`,
				ends: `${dayFromNow(5)}T21:00`
			});
			expect(await slotNamed('Night 5')).toBeDefined();
		});
	});
}
