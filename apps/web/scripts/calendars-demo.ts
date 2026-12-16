// `pnpm --filter web demo:calendars`: the shared calendars story that
// e2e/terrarium/calendars.terrarium.ts tests (e2e/terrarium/calendars/story.ts), played in browser
// windows side by side at a pace a person can follow, on a fresh sandbox and dev server of its
// own. The venue's owner is on the left, playing staff too; the promoter, who is never a member,
// in the middle; the newcomer who joins the venue's own people by invite on the right; and, at
// the end, a window signed in as nobody over the owner's, for the public calendar. Then it closes
// every window and stops everything it started. Ctrl+C does the same at any point.
//
// Needs a group host, as the Terrarium tests do (e2e/terrarium/README.md): ATMO_GROUP_CONSOLE, and
// ATMO_GROUP_HOST_WORKER or ATMO_GROUP_HOST_COMMAND. The story runs at the first.
//
//   --pace <seconds>   How long each step's narration stays before the step plays: 2.5 by default.
//   --linger <seconds> How long the windows stay open once the story is over: 15 by default.
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import { launchOptions } from '@saeris/terrarium/playwright';

// Its own ports and state (e2e/terrarium/sandbox.ts), so a demo never meets a test run. Set before
// the sandbox's module is read.
process.env.ATMO_SANDBOX = 'demo';
const { CONTROL, GROUP_HOSTS } = await import('../e2e/terrarium/sandbox.ts');
const { default: setup } = await import('../e2e/terrarium/setup.ts');
const { logIn } = await import('../e2e/terrarium/browser.ts');
const { person } = await import('../e2e/terrarium/network.ts');
const { group } = await import('../e2e/terrarium/group-host.ts');
const { pdsOf, venueStory } = await import('../e2e/terrarium/calendars/story.ts');
const { venuePage } = await import('../e2e/terrarium/calendars/pages.ts');

/** Before each thing Playwright does in a page, for each click and keystroke to be seen. */
const SLOW_MO = 250;

const { values } = parseArgs({
	options: { pace: { type: 'string' }, linger: { type: 'string' } }
});
const seconds = (value: string | undefined, fallback: number, flag: string) => {
	const ms = value === undefined ? fallback : Number(value) * 1000;
	if (!Number.isFinite(ms) || ms < 0) {
		console.error(`--${flag} takes seconds, such as --${flag} 4.`);
		process.exit(1);
	}
	return ms;
};
const PAUSE = seconds(values.pace, 2_500, 'pace');
const LINGER = seconds(values.linger, 15_000, 'linger');
const host = GROUP_HOSTS[0];
if (!host) {
	console.error(
		'The demo needs a group host: set ATMO_GROUP_CONSOLE, and ATMO_GROUP_HOST_WORKER or ATMO_GROUP_HOST_COMMAND, as e2e/terrarium/README.md says.'
	);
	process.exit(1);
}

const closers: (() => Promise<unknown>)[] = [];
let stopping: Promise<never> | undefined;

/** Closes everything that started, last first, and exits. */
const stop = (code: number): Promise<never> =>
	(stopping ??= (async () => {
		for (const close of closers.reverse()) {
			await close().catch((error: unknown) => {
				console.error("Couldn't stop something:", error);
				code ||= 1;
			});
		}
		process.exit(code);
	})());

process.on('SIGINT', () => {
	console.log('\nStopping…');
	void stop(130);
});

/** Where a window goes, as fractions of the screen. */
interface Place {
	left: number;
	width: number;
}
// Thirds, each the screen's full height: atmo's side navigation keeps "Log in" at its foot, out of
// reach in a window half the screen's height.
const LEFT: Place = { left: 0, width: 1 / 3 };
const MIDDLE: Place = { left: 1 / 3, width: 1 / 3 };
const RIGHT: Place = { left: 2 / 3, width: 1 / 3 };

/** Moves the page's window to its place on the screen. */
async function tile(page: Page, place: Place) {
	// `availLeft` and `availTop` are Chromium's, for a taskbar on the left or at the top.
	const screen = await page.evaluate(() => ({
		left: 'availLeft' in window.screen ? Number(window.screen.availLeft) : 0,
		top: 'availTop' in window.screen ? Number(window.screen.availTop) : 0,
		width: window.screen.availWidth,
		height: window.screen.availHeight
	}));
	const cdp = await page.context().newCDPSession(page);
	const { windowId } = await cdp.send('Browser.getWindowForTarget');
	await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
	await cdp.send('Browser.setWindowBounds', {
		windowId,
		bounds: {
			left: Math.round(screen.left + place.left * screen.width),
			top: screen.top,
			width: Math.round(place.width * screen.width),
			height: screen.height
		}
	});
	await cdp.detach();
}

/** A window of its own, nobody signed in, its title saying whose it is. Each is a fresh context of
 *  Playwright's Chromium, which keeps no profile once closed. */
async function windowFor(browser: Browser, label: string, place: Place): Promise<Page> {
	const context = await browser.newContext({ viewport: null });
	await context.addInitScript((prefix) => {
		const mark = () => {
			if (!document.title.startsWith(prefix)) document.title = `${prefix}${document.title}`;
		};
		new MutationObserver(mark).observe(document, {
			subtree: true,
			childList: true,
			characterData: true
		});
		mark();
	}, `${label} · `);
	const page = await context.newPage();
	await tile(page, place);
	return page;
}

const beat = async (next: string) => {
	console.log(`\n  ${next}`);
	await sleep(PAUSE);
};

try {
	const started = Date.now();
	console.log(
		`Starting a fresh sandbox: a PLC directory, Cirrus and the reference PDS, Jetstream and ${host.label} as the group host, with atmo in it. This takes a minute or two…`
	);
	const stopAtmo = await setup();
	if (stopAtmo) closers.push(async () => stopAtmo());
	const [olive, hana, rex, venue] = await Promise.all([
		person('olive'),
		person('hana'),
		person('rex'),
		group(host.venue)
	]);
	// Playwright's own Chromium on the sandbox's proxy, as the tests launch it, with no profile of
	// anyone's: never an installed browser.
	const options = await launchOptions(CONTROL);
	const browser = await chromium.launch({ ...options, headless: false, slowMo: SLOW_MO });
	closers.push(() => browser.close());
	const who = (account: Account, role: string) => `${account.handle}, ${role} (${pdsOf(account)})`;
	const owner = await windowFor(browser, who(olive, 'owner of The Hop Yard'), LEFT);
	const promoter = await windowFor(browser, who(hana, 'a promoter, not a member'), MIDDLE);
	const newcomer = await windowFor(browser, who(rex, 'not a member yet'), RIGHT);

	await beat(
		`${olive.handle} and ${hana.handle} open The Hop Yard's page on atmo and sign in, each at their own PDS's page.`
	);
	for (const [page, account] of [
		[owner, olive],
		[promoter, hana]
	] as const) {
		// From the page's own button: a window a third of the screen wide keeps the side
		// navigation's behind its menu.
		await page.goto(venuePage(venue), { waitUntil: 'networkidle' });
		await logIn(page, account, /^sign in$/i);
	}
	await venueStory(
		venue,
		{
			owner: { account: olive, page: owner },
			// The owner, an administrator, answers as staff would, so the story fits three windows;
			// the tests have a member of staff on the reference PDS do it.
			staff: { account: olive, page: owner },
			promoter: { account: hana, page: promoter },
			newcomer: { account: rex, page: newcomer },
			visitor: () => windowFor(browser, 'anyone, signed out', LEFT)
		},
		Date.now().toString(36),
		beat
	);
	console.log(
		`\nThat's the story, in ${Math.round((Date.now() - started) / 1000)} s. The windows close in ${Math.round(LINGER / 1000)} s, and then everything stops.`
	);
	await sleep(LINGER);
	await stop(0);
} catch (error) {
	// Once stopping, a step fails because its window closed: that's no news.
	if (!stopping) {
		console.error('\nThe demo stopped:', error instanceof Error ? error.message : error);
		if (error instanceof Error && error.cause instanceof Error) console.error(error.cause.message);
		if (error instanceof Error && error.message.includes("Executable doesn't exist")) {
			console.error(
				"It opens Playwright's own Chromium: `pnpm --filter web exec playwright install chromium` fetches it."
			);
		}
	}
	await stop(1);
}
