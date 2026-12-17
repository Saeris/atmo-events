// What a person does on atmo's shared calendar pages, as they would do it: each a click or a few,
// waiting for what the page says back, and throwing with what it said when that isn't what was
// meant to happen. The story (./story.ts) and the calendar tests use these, and the demo plays the
// story.
import type { Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import { signIn as atTheirPds, signInAsGroup } from '@saeris/terrarium/playwright';
import { backAtAtmo, settle } from '../browser.ts';
import type { Group } from '../group-host.ts';
import { ATMO } from '../sandbox.ts';

/** The page's main content as a person reads it. */
export const shown = (page: Page) => page.locator('main').innerText();

export const venuePage = (venue: Group) => `${ATMO}/calendars/${venue.did}`;
export const calendarPage = (venue: Group, key: string) => `${venuePage(venue)}/${key}`;
export const managePage = (venue: Group, key: string) => `${calendarPage(venue, key)}/manage`;
export const submitPage = (venue: Group, key: string, as?: Group) =>
	`${ATMO}/calendars/submit?${new URLSearchParams({
		calendar: calendarUriOf(venue, key),
		...(as ? { as: as.did } : {})
	})}`;
export const MINE = `${ATMO}/calendars/mine`;

export const calendarUriOf = (venue: Group, key: string) =>
	`at://${venue.did}/community.lexicon.calendar.calendar/${key}`;

export async function visit(page: Page, url: string) {
	await page.goto(url, { waitUntil: 'networkidle' });
}

/** Waits for the page to say `what`, or throws with what it does say: an alert, or its main
 *  text. */
async function says(page: Page, what: RegExp, timeout = 45_000) {
	const main = page.locator('main');
	try {
		await main.getByText(what).first().waitFor({ timeout });
	} catch (error) {
		const alert = await page
			.getByRole('alert')
			.first()
			.innerText({ timeout: 1000 })
			.catch(() => null);
		throw new Error(
			`Expected the page to say ${what} at ${page.url()}, but it says: ${alert ?? (await shown(page).catch(() => '(nothing)'))}`,
			{ cause: error }
		);
	}
}

/** Signs in from a sign-in the page opens, such as an invite's "Sign in to join": the person types
 *  their handle in atmo's sign-in, and signs in at their own PDS. */
async function signInFromDialog(page: Page, who: Account) {
	await page.locator('input[name=handle]').fill(who.handle);
	await page
		.getByRole('button', { name: /^log in/i })
		.last()
		.click();
	// atmo may ask the person to confirm before it sends them to their PDS.
	const proceed = page.getByRole('button', { name: /^continue to log in/i });
	await Promise.race([
		proceed.waitFor({ timeout: 30_000 }).then(() => proceed.click()),
		page.waitForURL((url) => url.origin === who.endpoint, { timeout: 30_000 })
	]);
	await atTheirPds(page, who);
	await backAtAtmo(page);
}

// ---- a group's member ----

/**
 * From a group's page, its member lets atmo act for them in groups, which their own PDS asks first
 * (once, at their first group action), and then approves posting as the group at the group host,
 * signing in at its console as themselves and approving atmo as the group with what their roles
 * allow. Back on atmo, they are at the form for a new event as the group, or told their role
 * posts nothing.
 */
export async function approvePosting(page: Page, who: Account, as: Group) {
	await visit(page, `${ATMO}/groups/${as.handle}`);
	const asks = page.getByText("You'll go to your server to let atmo act for you in groups");
	if ((await asks.count()) > 0) {
		await page.getByRole('button', { name: /^join this group$/i }).click();
		await atTheirPds(page, who);
		await backAtAtmo(page);
	}
	await page.getByRole('button', { name: /^approve posting$/i }).click();
	await signInAsGroup(page, who, as);
	await backAtAtmo(page);
}

/** On atmo's form for a new event as a group, an event tomorrow, published. */
export async function publishEvent(page: Page, name: string) {
	await page.getByRole('textbox', { name: 'Event name' }).click();
	await page.keyboard.type(name);
	await page.getByRole('button', { name: /^start date/i }).click();
	await page.keyboard.press('ArrowRight'); // tomorrow, so the event is upcoming
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: /^publish/i }).click();
	await page.waitForURL((url) => !url.pathname.endsWith('/events/new'), { timeout: 45_000 });
	await settle(page);
}

/** A person changes their own event's times through atmo, as its editor saves an edit: the record
 *  put back in their repo, and the index told. */
export async function moveOwnEvent(
	page: Page,
	event: { uri: string; value: Record<string, unknown> },
	times: { startsAt: string; endsAt: string }
) {
	const rkey = event.uri.split('/').pop()!;
	const saved = await page.evaluate(
		inBrowser('/src/lib/atproto/repo.remote.ts', 'putRecord', {
			collection: 'community.lexicon.calendar.event',
			rkey,
			record: { ...event.value, ...times }
		})
	);
	if (!(saved as { ok: boolean }).ok) {
		throw new Error(`Moving ${event.uri}: ${JSON.stringify(saved)}`);
	}
	await page.evaluate(inBrowser('/src/lib/contrail.ts', 'notifyContrailOfUpdate', event.uri));
}

// ---- the venue's administrator ----

/** From the venue's page, an administrator approves atmo at the group host, signing in at its
 *  console as themselves and approving atmo as the group: `again` replaces an approval there is. */
export async function approveSharedSession(
	page: Page,
	owner: Account,
	venue: Group,
	again = false
) {
	await visit(page, venuePage(venue));
	await page
		.getByRole('button', { name: again ? /^approve again$/i : /^approve at the group host$/i })
		.click();
	await signInAsGroup(page, owner, venue);
	await backAtAtmo(page);
	await says(page, /^Approved\. atmo now runs these calendars/);
}

/** From a group's calendars page, an administrator turns on its own calendar inbox, which atmo
 *  makes at the group host as the group, and the page then says it is on. */
export async function turnOnInbox(page: Page, group: Group) {
	await visit(page, venuePage(group));
	await page.getByRole('button', { name: /^turn on the calendar inbox$/i }).click();
	await page
		.getByRole('heading', { name: /^calendar inbox: on$/i })
		.waitFor({ timeout: 45_000 })
		.catch(async (error) => {
			throw new Error(`The inbox didn't turn on: ${await shown(page)}`, { cause: error });
		});
}

export interface NewCalendar {
	key: string;
	name: string;
	description: string;
	timezone: string;
	/** Who it takes submissions from, as the form words it. */
	submissions: 'Any account' | 'Only accounts you give standing' | 'Nobody: only staff list events';
	/** One event at a time. */
	exclusive?: boolean;
}

/** From the venue's page: a new calendar, which opens its management page. */
export async function createCalendar(page: Page, venue: Group, calendar: NewCalendar) {
	await visit(page, venuePage(venue));
	// A new calendar's form opens in a dialog from the venue's page.
	await page
		.getByRole('button', { name: /^new calendar$/i })
		.first()
		.click();
	await page.getByLabel(/^short name/i).fill(calendar.key);
	await page.getByLabel(/^name$/i).fill(calendar.name);
	await page.getByLabel(/^what it's for/i).fill(calendar.description);
	await page.getByLabel(/^time zone/i).fill(calendar.timezone);
	await page
		.getByLabel(/^who can submit their events/i)
		.selectOption({ label: calendar.submissions });
	if (calendar.exclusive) {
		await page.getByRole('checkbox', { name: /one event at a time/i }).check();
	}
	await page.getByRole('button', { name: /^create calendar$/i }).click();
	await page.waitForURL((url) => url.pathname.endsWith(`/${calendar.key}/manage`), {
		timeout: 45_000
	});
	await settle(page);
}

export interface NewSlot {
	label: string;
	/** As typed: the calendar's own wall-clock time, `YYYY-MM-DDTHH:mm`. */
	starts: string;
	ends: string;
}

/** On a calendar's management page, a slot taking submissions. */
export async function addSlot(page: Page, slot: NewSlot) {
	const form = page
		.locator('form')
		.filter({ has: page.getByRole('button', { name: /^add slot$/i }) });
	await form.getByLabel(/^starts/i).fill(slot.starts);
	await form.getByLabel(/^ends/i).fill(slot.ends);
	await form.getByLabel(/^label/i).fill(slot.label);
	await form.getByRole('button', { name: /^add slot$/i }).click();
	// The slots list names each by its label.
	await page
		.locator('#slots')
		.getByRole('heading', { name: slot.label, exact: true })
		.waitFor({ timeout: 45_000 });
}

/** Ticks boxes in an access matrix ("Staff: Manage slots") and saves it. */
export async function grant(page: Page, matrix: RegExp, grants: Record<string, string[]>) {
	const region = page.getByRole('region', { name: matrix });
	for (const [role, capabilities] of Object.entries(grants)) {
		for (const capability of capabilities) {
			await region.getByRole('checkbox', { name: `${role}: ${capability}`, exact: true }).check();
		}
	}
	await region.getByRole('button', { name: /^save who can do what$/i }).click();
	// Saving asks first, listing what will change.
	await page
		.getByRole('dialog')
		.getByRole('button', { name: /^save changes$/i })
		.click();
	await region.getByRole('status').filter({ hasText: 'Saved.' }).waitFor({ timeout: 45_000 });
}

/** From the venue's page: an invite link giving `roles`, leading to a calendar, working once.
 *  Returns the link, which is shown only then. */
export async function makeInvite(page: Page, venue: Group, roles: string[], calendar: string) {
	await visit(page, venuePage(venue));
	const section = page.locator('section', {
		has: page.getByRole('heading', { name: /^invite links$/i })
	});
	for (const role of roles) {
		await section.getByRole('checkbox', { name: role, exact: true }).check();
	}
	await section.getByLabel(/^leads to calendar/i).selectOption({ label: calendar });
	await section.getByLabel(/^works/i).selectOption({ label: 'Once' });
	await section.getByRole('button', { name: /^make an invite link$/i }).click();
	const link = section.getByRole('textbox', { name: /^the invite link$/i });
	await link.waitFor({ timeout: 45_000 });
	return link.inputValue();
}

// ---- anyone ----

/** Someone signed out opens an invite link, signs in from it, and joins. */
export async function joinByInvite(page: Page, who: Account, link: string) {
	await visit(page, link);
	await page.getByRole('button', { name: /^sign in to join$/i }).click();
	await signInFromDialog(page, who);
	await page.getByRole('button', { name: /^join /i }).click();
	await says(page, /^You're in\./);
}

/** On the submit page, allows atmo to save submissions to the person's account first, at their own
 *  PDS, if it can't yet. */
export async function allowSubmitting(page: Page, who: Account) {
	await settle(page);
	const allow = page.getByRole('button', { name: /^allow submitting events$/i });
	if ((await allow.count()) > 0) {
		await allow.click();
		await atTheirPds(page, who);
		await backAtAtmo(page);
	}
}

/**
 * On a calendar's public page, someone asks for a slot with one of their own events: a new one by
 * its name, or an `existing` one they made already. Nothing is listed at once: the page says it was
 * sent to staff, or throws with what it said.
 */
export async function askForSlot(
	page: Page,
	who: Account,
	venue: Group,
	calendar: string,
	slot: string,
	event: { name: string; note?: string; existing?: boolean }
) {
	await visit(page, calendarPage(venue, calendar));
	// Each open slot is its own card in the calendar's timeline.
	await page
		.getByRole('article')
		.filter({ has: page.getByText(slot, { exact: true }) })
		.getByRole('link', { name: /^ask for this slot$/i })
		.click();
	await page.waitForURL((url) => url.pathname === '/calendars/submit', { timeout: 30_000 });
	await allowSubmitting(page, who);
	if (event.note) await page.getByLabel(/^a note for the venue's staff/i).fill(event.note);
	if (event.existing) {
		await page.getByRole('radio', { name: new RegExp(escape(event.name)) }).check();
		await page.getByRole('button', { name: /^ask for this slot$/i }).click();
	} else {
		await page.getByRole('button', { name: /^or create a new event for this slot$/i }).click();
		await page.getByLabel(/^name$/i).fill(event.name);
		await page.getByRole('button', { name: /^create and submit$/i }).click();
	}
	await says(page, /^Sent\. The venue's staff will decide/);
}

/** On a calendar's submit page with no slot, someone ticks several of their own events and
 *  submits them together, as one series. */
export async function submitTogether(
	page: Page,
	who: Account,
	venue: Group,
	calendar: string,
	names: string[]
) {
	await visit(page, submitPage(venue, calendar));
	await allowSubmitting(page, who);
	for (const name of names) {
		await page.getByRole('checkbox', { name: new RegExp(escape(name)) }).check();
	}
	await page
		.getByRole('button', { name: new RegExp(`^submit ${names.length} together$`, 'i') })
		.click();
	await says(page, new RegExp(`^Sent ${names.length} events together`));
}

export const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The queue entry on a calendar's management page for `event`. */
export const queued = (page: Page, event: string) =>
	page
		.locator('section', { has: page.getByRole('heading', { name: /^waiting submissions$/i }) })
		.getByRole('listitem')
		.filter({ hasText: event });

/** Staff answer a waiting submission on the calendar's management page, and it leaves the queue.
 *  A decline may carry `note`, staff's to its submitter. */
export async function answer(
	page: Page,
	venue: Group,
	calendar: string,
	event: string,
	how: 'Accept' | 'Decline',
	note?: string
) {
	await visit(page, managePage(venue, calendar));
	const entry = queued(page, event);
	await entry.getByRole('button', { name: how, exact: true }).click();
	// Each answer asks first, saying what it will do.
	const dialog = page.getByRole('dialog');
	if (note) await dialog.getByLabel(/^a note to /i).fill(note);
	await dialog
		.getByRole('button', {
			name: how === 'Accept' ? /^accept (and list|the move)$/i : /^decline it$/i
		})
		.click();
	await entry.waitFor({ state: 'detached', timeout: 45_000 });
}

/** Staff answer a series made together on the management page, the one holding `list`'s first
 *  event: they tick the ones to list, and the rest are declined, in one answer. */
export async function answerSeries(page: Page, venue: Group, calendar: string, list: string[]) {
	await visit(page, managePage(venue, calendar));
	const series = page.getByRole('region', { name: /^Series from / }).filter({ hasText: list[0] });
	for (const name of list) await series.getByRole('checkbox', { name: `List ${name}` }).check();
	await series.getByRole('button', { name: /^answer the series$/i }).click();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: /^answer the series$/i })
		.click();
	await says(page, /^Answered /);
}

/** On a calendar's management page, staff give an account standing, typed by its handle, here or
 *  on every calendar. */
export async function giveStanding(
	page: Page,
	venue: Group,
	calendar: string,
	handle: string,
	everywhere = false
) {
	await visit(page, managePage(venue, calendar));
	const section = page.locator('#standing');
	await section.getByLabel(/^handle or did$/i).fill(handle);
	if (everywhere) await section.getByLabel(/^where$/i).selectOption({ index: 1 });
	await section.getByRole('button', { name: /^give standing$/i }).click();
	await says(page, /^Gave /);
}

/** On a calendar's management page, staff block an account, typed by its handle, from every
 *  calendar of the venue. */
export async function block(
	page: Page,
	venue: Group,
	calendar: string,
	handle: string,
	name: string
) {
	await visit(page, managePage(venue, calendar));
	const section = page.locator('#standing');
	await section.getByLabel(/^handle or did$/i).fill(handle);
	await section.getByRole('button', { name: /^block$/i }).click();
	await section
		.getByRole('list', { name: /^blocked accounts$/i })
		.getByText(name)
		.waitFor({ timeout: 45_000 });
}

/** On a calendar's management page, staff unblock an account from the list. */
export async function unblock(page: Page, venue: Group, calendar: string, name: string) {
	await visit(page, managePage(venue, calendar));
	const blocked = page
		.getByRole('list', { name: /^blocked accounts$/i })
		.getByRole('listitem')
		.filter({ hasText: name });
	await blocked.getByRole('button', { name: /^unblock$/i }).click();
	await says(page, /^Unblocked /);
}

/** Staff take a listed event off the calendar from its management page. */
export async function unlistAsStaff(page: Page, venue: Group, calendar: string, event: string) {
	await visit(page, managePage(venue, calendar));
	const listed = page
		.locator('section', { has: page.getByRole('heading', { name: /^listed events$/i }) })
		.getByRole('listitem')
		.filter({ hasText: event });
	await listed.getByRole('button', { name: /^remove from calendar$/i }).click();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: /^remove from calendar$/i })
		.click();
	await listed.waitFor({ state: 'detached', timeout: 45_000 });
}

/** A submitter's own event, with where they submitted it, on their submissions page, or on a
 *  group's they post as. */
export const mine = (page: Page, event: string) =>
	page
		.locator('section', { has: page.getByRole('heading', { name: /^(your|.+'s) events$/i }) })
		.getByRole('listitem')
		.filter({ hasText: event });

/** A submitter withdraws their own submission while it waits, or once declined, from their
 *  submissions page. */
export async function withdrawOwn(page: Page, event: string) {
	await visit(page, MINE);
	const entry = mine(page, event);
	await entry.getByRole('button', { name: /^withdraw$/i }).click();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: /^withdraw request$/i })
		.click();
	await says(page, /^Withdrew /);
}

/**
 * Calls one of atmo's calendar commands (src/lib/calendars/calendars.remote.ts) from the page, as
 * the person signed in there, as the page's own buttons do: for what a page doesn't offer someone,
 * to show the server refuses it too. The dev server serves the module as the browser would load it.
 * Answers the command's result, or its refusal's status and message.
 */
export async function command(
	page: Page,
	name: string,
	input: Record<string, unknown>
): Promise<{ ok: true; result: unknown } | { ok: false; status: number; message: string }> {
	return page.evaluate(inBrowser('/src/lib/calendars/calendars.remote.ts', name, input));
}

/**
 * Source to evaluate in the page: imports `module` as the browser loads it from the dev server,
 * calls its export `name` with `input`, and answers its result, or its refusal's status and
 * message. A string, not a function, so the test runner's own transform of `import()` never
 * reaches the browser.
 */
export function inBrowser(module: string, name: string, input?: unknown): string {
	return `(async () => {
		const loaded = await import(${JSON.stringify(module)});
		try {
			return { ok: true, result: (await loaded[${JSON.stringify(name)}](${JSON.stringify(input ?? null)})) ?? null };
		} catch (e) {
			return { ok: false, status: e?.status ?? 0, message: e?.body?.message ?? String(e) };
		}
	})()`;
}
