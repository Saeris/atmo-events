// atmo's groups against real group hosts in the sandbox, each person on their own PDS. At each host
// in sandbox.ts (Cumulus, a Worker, and Bluesky's reference host, as the machine has them): anyone
// finds the host's groups; carol on Cirrus and dave on the reference PDS join the open club at
// once, and dave asks to join the guild, whose founder lets him in; bob, whose role posts the
// club's events, signs atmo in as the club at the host's console and posts one as the club; carol,
// whose role posts nothing, is told so; and alice, the founder, turns on members-only events and
// posts one, which carol sees and erin, in no group, doesn't. Each outcome is checked where it
// lands (the host's records, the person's own repo, the group's repo, and what atmo serves
// afterwards), not only from what a page says after a click.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import { signIn as atTheirPds, signInAsGroup } from '@saeris/terrarium/playwright';
import { backAtAtmo, launch, signIn, visitor } from './browser.ts';
import { admit, confirmed, group, groupEvents, groupsOf, type Group } from './group-host.ts';
import { atmoEvent, person, rkeyOf, runCron } from './network.ts';
import { ATMO, GROUP_HOSTS, GROUPS, type GroupHost, type PersonName } from './sandbox.ts';

const run = Date.now().toString(36);
// Writes reach a PDS or the host, and atmo's own notice of them, within seconds.
const soon = { timeout: 30_000, interval: 500 };

/** The text of the page's main content, for checks that read as what a person sees. */
const shown = (page: Page) => page.locator('main').innerText();

/** A group's page in atmo, by its handle, as a person would follow a link to it. */
async function visit(page: Page, at: Group) {
	await page.goto(`${ATMO}/groups/${at.handle}`, { waitUntil: 'networkidle' });
}

/**
 * Presses a group page's join button, where it offers one. atmo asks a person's server to let it
 * act for them in groups only at their first group action, never at sign-in: then their own PDS
 * asks them first, at its own page, and back on the group's page atmo does what they pressed for.
 * Once they have let it, at this host or another, an open group's page offers a plain Join to
 * someone who isn't a member, and nothing to someone who is.
 */
async function pressJoin(page: Page, who: Account) {
	const asks = page.getByText("You'll go to your server to let atmo act for you in groups");
	if ((await asks.count()) > 0) {
		await page.getByRole('button', { name: /^join this group$/i }).click();
		await atTheirPds(page, who);
		await backAtAtmo(page);
		return;
	}
	const join = page.getByRole('button', { name: /^join$/i });
	if ((await join.count()) > 0) await join.click();
}

/**
 * From a group's page, approves atmo at the group host: atmo sends the member there, where they
 * sign in at its console as themselves, at their own PDS, and approve atmo as the group with what
 * their roles allow. The host then sends them back to atmo.
 */
async function approveAtHost(page: Page, who: Account, as: Group, button: RegExp) {
	await page.getByRole('button', { name: button }).click();
	await signInAsGroup(page, who, as);
	await backAtAtmo(page);
}

/** Fills atmo's event editor with an event tomorrow and publishes it, as `visibility` if given. */
async function publish(page: Page, name: string, visibility?: string) {
	if (visibility) await page.getByRole('radio', { name: visibility, exact: true }).click();
	await page.getByRole('textbox', { name: 'Event name' }).click();
	await page.keyboard.type(name);
	await page.getByRole('button', { name: /^start date/i }).click();
	await page.keyboard.press('ArrowRight'); // tomorrow, so the event is upcoming
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: /^publish/i }).click();
	await page.waitForURL((url) => !url.pathname.endsWith('/events/new'), { timeout: 45_000 });
	await page.waitForLoadState('networkidle');
}

let browser: Browser;
const people = {} as Record<PersonName, Account>;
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

beforeAll(async () => {
	if (GROUP_HOSTS.length === 0) return;
	for (const name of ['alice', 'bob', 'carol', 'dave', 'erin'] as const) {
		people[name] = await person(name);
	}
	browser = await launch();
});
afterAll(async () => {
	await browser?.close();
});

describe('atmo’s groups', () => {
	// Skipped, and said so in the run's report, where the setup's own line is easy to miss.
	if (GROUP_HOSTS.length === 0) {
		it.skip('at a group host, which the sandbox has none of (e2e/terrarium/README.md)', () => {});
	}
	for (const host of GROUP_HOSTS) describeHost(host);
});

function describeHost(host: GroupHost) {
	describe(`at ${host.label}, between Cirrus and the reference PDS`, () => {
		let club: Group;
		let guild: Group;
		const hostUrl = `https://${host.name}.terrarium.test`;
		beforeAll(async () => {
			[club, guild] = await Promise.all([group(host.club), group(host.guild)]);
		});

		it('lists the host’s groups to anyone, from the declarations the host published', async () => {
			// atmo has no list of groups of its own: it finds them by the `org.atgrp.declaration` the
			// host writes in a public group's repo, as Jetstream carries it.
			expect(club.endpoint).toBe(hostUrl);
			const page = await visitor(browser);
			await page.goto(`${ATMO}/groups`, { waitUntil: 'networkidle' });
			const made = Object.values(GROUPS).filter((each) => each.host === host.name).length;
			expect(await shown(page)).toMatch(
				new RegExp(`${host.name}\\.terrarium\\.test\\s*${made} groups`)
			);

			await page.goto(`${ATMO}/groups?server=${encodeURIComponent(hostUrl)}`, {
				waitUntil: 'networkidle'
			});
			const listed = await shown(page);
			// Each group by the handle atmo's index learned for it from Slingshot's resolveMiniDoc, as
			// it does a person's. A DID here would mean the index never learned who the group is.
			for (const each of [club, guild]) {
				expect(listed).toContain(`@${each.handle}`);
				expect(listed).not.toContain(each.did);
			}
			await page.context().close();
		});

		for (const name of ['carol', 'dave'] as const) {
			it(`lets ${name} into the open club at once, and atmo writes ${name}’s side of it`, async () => {
				const who = people[name];
				const page = await pageOf(who);
				await visit(page, club);
				await pressJoin(page, who);

				// An open group admits them at once, and the page reads the group with their own
				// access, its name and description from its meta space.
				await expect.poll(() => shown(page), soon).toContain("You're a member of this group now.");
				const text = await shown(page);
				expect(text).toContain('Picnic Club');
				expect(text).toContain('Picnics in the park, whatever the weather.');
				// The host counts them a member, and their own repo holds their confirmation, which
				// only their app could write.
				expect(await groupsOf(who, club)).toContain(club.did);
				expect(await confirmed(who, club)).toBe(true);
			});
		}

		it('lists the club among carol’s own groups', async () => {
			// Her groups are the host's to say, by its own method, asked as her.
			const page = await pageOf(people.carol);
			await page.goto(`${ATMO}/groups`, { waitUntil: 'networkidle' });
			await expect.poll(() => shown(page), soon).toMatch(/Your groups[\s\S]*Picnic Club/);
			expect(await shown(page)).toContain(`@${club.handle}`);
		});

		it('has dave wait to join the guild, which approves its members, until its founder lets him in', async () => {
			const { dave } = people;
			const page = await pageOf(dave);
			await visit(page, guild);
			// Already allowed to act in groups from the club: the page reads the guild as he may, and
			// offers to ask.
			await page.getByLabel(/message for the group's admins/i).fill('dave brings snacks.');
			await page.getByRole('button', { name: /^ask to join$/i }).click();
			await expect.poll(() => shown(page), soon).toContain('Request sent.');
			// Asking makes no one a member: the host keeps the request for the guild's admins, and it
			// still waits on a fresh load, read back from the host.
			expect(await groupsOf(dave, guild)).not.toContain(guild.did);
			await page.reload({ waitUntil: 'networkidle' });
			expect(await shown(page)).toContain('Request sent.');

			await admit(host.guild, dave);
			expect(await groupsOf(dave, guild)).toContain(guild.did);
			// The admin wrote the group's side alone: his own side is still for his app to write.
			expect(await confirmed(dave, guild)).toBe(false);

			// His next visit finds him let in, and offers to save his side of it in his own account.
			await page.reload({ waitUntil: 'networkidle' });
			await expect.poll(() => shown(page), soon).toContain("You're a member.");
			await page.getByRole('button', { name: /^save to my account$/i }).click();
			await expect.poll(() => confirmed(dave, guild), soon).toBe(true);
		});

		it('signs atmo in as the club for bob, whose role posts its events, and posts one as the club', async () => {
			const { bob } = people;
			const page = await pageOf(bob);
			await visit(page, club);
			// bob was let in when the club was made, but atmo knows him a member only once he lets it
			// act for him in groups; joining is then nothing to do.
			await pressJoin(page, bob);
			await expect.poll(() => shown(page), soon).toContain("You're a member.");

			await approveAtHost(page, bob, club, /^approve posting$/i);
			// The host's approval lets atmo post as the club, so atmo goes straight to the form.
			expect(new URL(page.url()).pathname).toMatch(/\/events\/new$/);
			const name = `Club picnic ${host.name} ${run}`;
			await publish(page, name);

			// Written to the club's own repo at the host, as the club: never to bob's.
			const posted = (await groupEvents(club)).find((record) => record.value.name === name);
			expect(posted?.uri).toMatch(new RegExp(`^at://${club.did}/`));
			// atmo tells its index of its own writes, as it does of a person's.
			await expect
				.poll(async () => (await atmoEvent(club.did, rkeyOf(posted!.uri)))?.value?.name, soon)
				.toBe(name);

			// On the club's page, to anyone, with the picture atmo made for it: a blob in the club's
			// repo at the host, which a browser loads from the image CDN's address.
			const anyone = await visitor(browser);
			await visit(anyone, club);
			await expect.poll(() => shown(anyone), soon).toContain(name);
			await anyone.goto(`${ATMO}/p/${club.did}/e/${rkeyOf(posted!.uri)}`, {
				waitUntil: 'networkidle'
			});
			const picture = anyone.locator(`img[src*="/plain/${club.did}/"]`).first();
			await expect
				.poll(
					() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
					soon
				)
				.toBe(true);
			await anyone.context().close();
		});

		it('lists the club among the groups with events coming, once atmo’s cron has found its next event', async () => {
			// The list reads each group's next event from what the cron last found.
			await runCron();
			const page = await visitor(browser);
			await expect
				.poll(
					async () => {
						await page.goto(`${ATMO}/groups`, { waitUntil: 'networkidle' });
						return shown(page);
					},
					{ timeout: 90_000, interval: 5_000 }
				)
				.toMatch(
					new RegExp(`Groups with events coming up[\\s\\S]*Club picnic ${host.name} ${run}`)
				);
			await page.context().close();
		});

		it('tells carol, a member whose role posts nothing, that it can’t post as the club', async () => {
			const page = await pageOf(people.carol);
			await visit(page, club);
			// Never offered posting outright: only asked to approve it at the host, which knows the
			// roles.
			expect(await page.getByRole('link', { name: /^post an event$/i }).count()).toBe(0);
			await approveAtHost(page, people.carol, club, /^approve posting$/i);

			// The host let the approval through with nothing her roles allow to write, so atmo kept
			// no link, and says why.
			expect(await shown(page)).toContain(
				"Your role in this group doesn't include posting events."
			);
			expect(await page.getByRole('link', { name: /^post an event$/i }).count()).toBe(0);
		});

		it('turns on members-only events for alice, the founder, and shows hers to members alone', async () => {
			const { alice } = people;
			const page = await pageOf(alice);
			await visit(page, club);
			await pressJoin(page, alice);
			await approveAtHost(page, alice, club, /^approve posting$/i);
			await visit(page, club);

			// Turning them on makes the club's calendar space, then asks the host once more, since a
			// link holds no scope for a space that wasn't there when it was approved.
			await page.getByRole('button', { name: /^posting tools$/i }).click();
			await approveAtHost(page, alice, club, /^turn on members-only events$/i);
			await expect
				.poll(() => shown(page), soon)
				.toContain('Done. Members-only events are on for Picnic Club.');

			await page.getByRole('link', { name: /^post an event$/i }).click();
			await page.waitForURL((url) => url.pathname.endsWith('/events/new'));
			const name = `Members' picnic ${host.name} ${run}`;
			await publish(page, name, 'Members only');
			// Never in the club's public repo.
			expect((await groupEvents(club)).map((record) => record.value.name)).not.toContain(name);

			// carol, a member, sees it on the club's page, marked members-only.
			const member = await pageOf(people.carol);
			await visit(member, club);
			const event = member.getByTestId('members-only-event').filter({ hasText: name });
			await expect.poll(() => event.count(), soon).toBe(1);
			expect(await event.innerText()).toContain('Members only');

			// erin, signed in but in no group, and a visitor, signed in as nobody, don't.
			const stranger = await pageOf(people.erin);
			await visit(stranger, club);
			expect(await shown(stranger)).toContain('Picnic Club');
			expect(await stranger.content()).not.toContain(name);
			const anyone = await visitor(browser);
			await visit(anyone, club);
			expect(await anyone.content()).not.toContain(name);
			await anyone.context().close();
		});
	});
}
