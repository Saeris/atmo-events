// Two people on different PDS implementations use atmo in a Terrarium sandbox: alice on Cirrus
// hosts an event, bob on the reference PDS answers it, and alice sees his answer. Each signs in at
// their own PDS's OAuth page, so atmo's sign-in has to work against both implementations, and the
// event and RSVP are checked where they land (each person's repo, and what atmo serves on a fresh
// request), not from what a page says after a click.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import { launch, signIn } from './browser.ts';
import {
	EVENT,
	RSVP,
	atmoEvent,
	createRecord,
	person,
	records,
	rkeyOf,
	runCron
} from './network.ts';
import { ATMO } from './sandbox.ts';

const run = Date.now().toString(36);
const eventName = `Picnic ${run}`;
// Writes reach a PDS, and atmo's own notice of them, within seconds.
const soon = { timeout: 30_000, interval: 500 };

/** Runs atmo's cron until `check` passes. Each run reads Jetstream for CRON_DRAIN_MS. */
function afterIngest<T>(check: () => Promise<T>) {
	return expect.poll(
		async () => {
			await runCron();
			return check();
		},
		{ timeout: 120_000, interval: 1_000 }
	);
}

/** Whether atmo treats the page's visitor as signed in: creating an event sends anyone else to
 *  /login. */
async function signedIn(page: Page) {
	await page.goto(`${ATMO}/create`, { waitUntil: 'networkidle' });
	return new URL(page.url()).pathname === '/create';
}

let browser: Browser;
let alice: Account;
let bob: Account;
beforeAll(async () => {
	[alice, bob] = await Promise.all([person('alice'), person('bob')]);
	browser = await launch();
});
afterAll(async () => {
	await browser?.close();
});

describe('atmo between a Cirrus PDS and the reference PDS', () => {
	let host: Page;
	let guest: Page;
	let event: { uri: string; cid: string };
	const eventPage = () => `${ATMO}/p/${alice.did}/e/${rkeyOf(event.uri)}`;

	it('signs alice in at her Cirrus PDS', async () => {
		expect(alice.engine).toBe('cirrus');
		host = await signIn(browser, alice);
		expect(await signedIn(host)).toBe(true);
	});

	it('signs bob in at the reference PDS', async () => {
		expect(bob.engine).toBe('reference');
		guest = await signIn(browser, bob);
		expect(await signedIn(guest)).toBe(true);
	});

	it('publishes alice’s event to her repo, and atmo has it at once, without Jetstream', async () => {
		await host.goto(`${ATMO}/create`, { waitUntil: 'networkidle' });
		await host.locator('main [contenteditable=true]').first().click();
		await host.keyboard.type(eventName);
		await host.getByRole('button', { name: /^start date/i }).click();
		await host.keyboard.press('ArrowRight'); // tomorrow, so the event is upcoming
		await host.keyboard.press('Enter');
		await host.getByRole('button', { name: /^publish/i }).click();
		await host.waitForURL((url) => url.pathname !== '/create', { timeout: 45_000 });

		const published = (await records<{ name?: string }>(alice.endpoint, alice.did, EVENT)).find(
			(r) => r.value.name === eventName
		);
		expect(published).toBeDefined();
		event = { uri: published!.uri, cid: published!.cid };
		// No cron run: atmo tells its index of its own writes (rsvp.atmo.notifyOfUpdate).
		await expect
			.poll(async () => (await atmoEvent(alice.did, rkeyOf(event.uri)))?.value?.name, soon)
			.toBe(eventName);
	});

	it('lists the event on alice’s profile', async () => {
		await host.goto(`${ATMO}/p/${alice.did}`, { waitUntil: 'networkidle' });
		await expect.poll(() => host.getByText(eventName).count(), soon).toBeGreaterThan(0);
	});

	it('takes an event alice writes without atmo from Jetstream', async () => {
		const name = `Jetstream ${run}`;
		const written = await createRecord(alice, EVENT, {
			name,
			startsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
			mode: `${EVENT}#inperson`,
			status: `${EVENT}#scheduled`,
			createdAt: new Date().toISOString()
		});
		await afterIngest(
			async () => (await atmoEvent(alice.did, rkeyOf(written.uri)))?.value?.name
		).toBe(name);
	});

	it('takes bob’s RSVP to his repo on the reference PDS, and alice sees him going', async () => {
		await guest.goto(eventPage(), { waitUntil: 'networkidle' });
		await guest.getByRole('button', { name: /^going$/i }).click();

		const rsvp = async () =>
			(
				await records<{ subject?: { uri?: string }; status?: string }>(bob.endpoint, bob.did, RSVP)
			).find((r) => r.value.subject?.uri === event.uri)?.value.status;
		await expect.poll(rsvp, soon).toBe(`${RSVP}#going`);
		// atmo tells its index of the RSVP as it does of the event; the cron would take it from
		// Jetstream otherwise.
		await expect
			.poll(
				async () =>
					(await atmoEvent(alice.did, rkeyOf(event.uri)))?.rsvps?.going?.map((a) => a.did),
				soon
			)
			.toContain(bob.did);

		// And alice's own page for the event shows him among the people going: his avatar, named by
		// his handle, which atmo's index learns from Slingshot's resolveMiniDoc (Terrarium's own
		// answer in the sandbox). A DID there would mean the index never learned who he is.
		await host.goto(eventPage(), { waitUntil: 'networkidle' });
		const going = host.getByRole('img', { name: bob.handle });
		await expect.poll(() => going.count(), soon).toBeGreaterThan(0);
	});
});
