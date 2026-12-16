// A private event across two PDS implementations: fay, on the reference PDS, makes it in a space on
// her PDS and shares an invite link; gus, on Cirrus, opens the link, signs in through it and
// answers, which puts him on its guest list; fay sees his answer; and erin, who has no link, is
// never let in. Who may read the space is checked where it is decided, at fay's PDS, as atmo asks
// it for each person: a delegation from their own PDS, exchanged at hers for a credential.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { P256Keypair } from '@atproto/crypto';
import type { Account } from '@saeris/terrarium';
import { launch, logIn, signIn, visitor } from './browser.ts';
import { EVENT, person, records, session } from './network.ts';
import { ATMO } from './sandbox.ts';

const run = Date.now().toString(36);
const eventName = `Secret dinner ${run}`;
const soon = { timeout: 30_000, interval: 500 };

/** Whether the host's PDS lets `who` read the event's space, as atmo asks it for them. */
async function mayRead(who: Account, host: Account, space: string): Promise<boolean> {
	const delegated = await (
		await session(who)
	).handle(`/xrpc/com.atproto.space.getDelegationToken?${new URLSearchParams({ space })}`, {
		method: 'GET'
	});
	expect(delegated.status).toBe(200);
	const { token } = (await delegated.json()) as { token: string };
	const key = await P256Keypair.create();
	const answer = await fetch(new URL('/xrpc/com.atproto.space.authorizeSpaceSync', host.endpoint), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ space, credentialKey: key.did(), delegationToken: token })
	});
	return answer.status === 200;
}

const heading = (page: Page) => page.getByRole('heading', { name: eventName }).first();

let browser: Browser;
let fay: Account;
let gus: Account;
let erin: Account;
beforeAll(async () => {
	[fay, gus, erin] = await Promise.all([person('fay'), person('gus'), person('erin')]);
	browser = await launch();
});
afterAll(async () => {
	await browser?.close();
});

describe('a private event on the reference PDS, with an invite link', () => {
	let host: Page;
	let guest: Page;
	let eventPath: string;
	let space: string;
	let link: string;

	it('is made by fay in a space on her PDS, and not in her public repo', async () => {
		expect(fay.engine).toBe('reference');
		// Private events are asked for at sign-in by default, so hosting needs no further step.
		host = await signIn(browser, fay);
		await host.goto(`${ATMO}/create`, { waitUntil: 'networkidle' });
		await host.locator('main [contenteditable=true]').first().click();
		await host.keyboard.type(eventName);
		await host.getByRole('button', { name: /^start date/i }).click();
		await host.keyboard.press('ArrowRight');
		await host.keyboard.press('Enter');
		await host.getByText('Private', { exact: true }).click();
		await host.getByRole('button', { name: /^make it private$/i }).click();
		await host.getByRole('button', { name: /^publish/i }).click();
		await host.waitForURL((url) => url.pathname.includes('/private/'), { timeout: 45_000 });
		await host.waitForLoadState('networkidle');
		eventPath = new URL(host.url()).pathname;
		await heading(host).waitFor();
		space = `at:space/${fay.did}/community.lexicon.calendar.collection/${eventPath.split('/').pop()}`;

		const published = await records<{ name?: string }>(fay.endpoint, fay.did, EVENT);
		expect(published.map((record) => record.value.name)).not.toContain(eventName);
	});

	it('gives fay an invite link, with its secret in the fragment', async () => {
		await host.getByRole('button', { name: /^copy invite link$/i }).click();
		const shown = host.getByRole('textbox', { name: /^invite link$/i });
		await shown.waitFor({ timeout: 30_000 });
		link = await shown.inputValue();
		const url = new URL(link);
		expect(url.origin).toBe(ATMO);
		expect(url.pathname).toMatch(/^\/invite\/[A-Za-z0-9_-]{22}$/);
		expect(url.hash).toMatch(/^#[A-Za-z0-9_-]{43}$/);
	});

	it('shows the event to anyone with the link, and lets no one in for seeing it', async () => {
		const page = await visitor(browser);
		await page.goto(link, { waitUntil: 'networkidle' });
		await heading(page).waitFor({ timeout: 30_000 });
		await page.getByText('Private event. Answering adds you to its guest list.').waitFor();
		expect(await page.getByTestId('guest-list').count()).toBe(0);
		await page.context().close();
		expect(await mayRead(gus, fay, space)).toBe(false);
	});

	it('lets gus, on Cirrus, sign in through the link and answer, which adds him', async () => {
		guest = await visitor(browser);
		await guest.goto(link, { waitUntil: 'networkidle' });
		await heading(guest).waitFor({ timeout: 30_000 });
		await logIn(guest, gus, /^log in to rsvp$/i);
		// Back on the link's page, whose address lost its fragment on the way.
		expect(new URL(guest.url()).pathname).toBe(new URL(link).pathname);
		// Signed in, and still not on the list: only an answer adds him.
		expect(await mayRead(gus, fay, space)).toBe(false);

		await guest.getByRole('button', { name: /^going$/i }).click();
		await guest.waitForURL((url) => url.pathname === eventPath, { timeout: 45_000 });
		await guest.getByText("You're Going").first().waitFor({ timeout: 30_000 });
		expect(await mayRead(gus, fay, space)).toBe(true);
		// Read again on a fresh load, with his own access: his answer is in the space.
		await guest.reload({ waitUntil: 'networkidle' });
		await guest.getByText("You're Going").first().waitFor({ timeout: 30_000 });
	});

	it('shows fay gus’s answer', async () => {
		const page = await host.context().newPage();
		await expect
			.poll(async () => {
				await page.goto(`${ATMO}${eventPath}`, { waitUntil: 'networkidle' });
				return page.locator(`[data-guest="${gus.did}"]`).textContent();
			}, soon)
			.toContain('Going');
		await page.close();
	});

	it('keeps erin, who has no link, out', async () => {
		expect(await mayRead(erin, fay, space)).toBe(false);
		const page = await signIn(browser, erin);
		const response = await page.goto(`${ATMO}${eventPath}`, { waitUntil: 'networkidle' });
		expect(response?.status()).toBe(404);
		expect(await page.content()).not.toContain(eventName);
		await page.context().close();
	});
});
