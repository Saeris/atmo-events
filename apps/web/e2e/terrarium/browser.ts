// How the Terrarium tests act in a browser: open a Chromium on the sandbox's proxy, and walk a
// person through atmo's sign-in at their own PDS.
import { chromium, type Browser, type Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import { launchOptions, signIn as atTheirPds } from '@saeris/terrarium/playwright';
import { ATMO, CONTROL } from './sandbox.ts';

/**
 * A Chromium on the sandbox's proxy, as `terrarium browser` starts one: atmo at
 * https://atmo.internal, each PDS's pages and Jetstream at the network's addresses, and the proxy's
 * certificates trusted. The sandbox is in the dev server's process, so the browser reaches it
 * through its proxy, with the switches its control API gives, rather than by `route`.
 */
export async function launch(): Promise<Browser> {
	return chromium.launch(await launchOptions(CONTROL));
}

export const settle = (page: Page) => page.waitForLoadState('networkidle').catch(() => {});

/** Back at atmo from a trip to a PDS or a group host, once the page has settled. */
export async function backAtAtmo(page: Page) {
	await page.waitForURL((url) => url.origin === ATMO, { timeout: 45_000 });
	await settle(page);
}

/** A fresh browser context, nobody signed in. */
export async function visitor(browser: Browser): Promise<Page> {
	return (await browser.newContext()).newPage();
}

/** Signs the person in to atmo from the page it is on, through their own PDS, with every permission
 *  atmo's login dialog asks for by default. `opener` names the button that opens the dialog. */
export async function logIn(page: Page, who: Account, opener = /^log in$/i) {
	await page.getByRole('button', { name: opener }).first().click();
	await page.locator('input[name=handle]').fill(who.handle);
	await page
		.getByRole('button', { name: /^log in/i })
		.last()
		.click();
	await page.getByRole('button', { name: /^continue to log in/i }).click();
	await atTheirPds(page, who);
	await backAtAtmo(page);
}

/** A fresh browser context, signed in to atmo from its home page. */
export async function signIn(browser: Browser, who: Account): Promise<Page> {
	const page = await visitor(browser);
	await page.goto(ATMO, { waitUntil: 'networkidle' });
	await logIn(page, who);
	return page;
}
