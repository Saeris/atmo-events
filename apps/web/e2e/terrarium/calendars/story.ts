// The shared calendars story, as calendars.terrarium.ts tests it and scripts/calendars-demo.ts plays
// it, so the two can't drift apart. Each step is done on the pages, as the person would, and
// throws when what it waits for doesn't happen.
import type { Page } from 'playwright';
import type { Account } from '@saeris/terrarium';
import type { Group } from '../group-host.ts';
import {
	addSlot,
	answer,
	approveSharedSession,
	askForSlot,
	calendarPage,
	createCalendar,
	grant,
	joinByInvite,
	makeInvite,
	managePage,
	queued,
	shown,
	unlistAsStaff,
	venuePage,
	visit
} from './pages.ts';

/** Someone in the story: their account, and the page they use atmo in, in a browser of their
 *  own. */
export interface Person {
	readonly account: Account;
	readonly page: Page;
}

export interface Cast {
	/** The venue's founder, its administrator, signed in to atmo. */
	owner: Person;
	/** On the venue's staff, signed in. The demo has the owner play staff too, so the story fits
	 *  three windows. */
	staff: Person;
	/** A promoter who brings her own events and is never a member of the venue, signed in. */
	promoter: Person;
	/** Not yet a member, and not signed in: joins the venue's own people by the owner's invite
	 *  link, as bar staff. */
	newcomer: Person;
	/** A page signed in as nobody, for the public calendar at the end; asked for only then. */
	visitor: () => Promise<Page>;
}

/** Which PDS an account is on, by name. */
export const pdsOf = ({ engine }: Account): string =>
	engine === 'reference' ? 'the reference PDS' : 'Cirrus';

export const CALENDAR = {
	key: 'main',
	name: 'Main stage',
	description: 'Live nights in the garden. Promoters and bands bring the acts; the bar stays open.',
	timezone: 'Europe/Berlin',
	submissions: 'Any account'
} as const;

/** The day `days` from today on the calendar's own clock, `YYYY-MM-DD`. */
export function dayFromNow(days: number): string {
	return new Intl.DateTimeFormat('en-CA', { timeZone: CALENDAR.timezone }).format(
		new Date(Date.now() + days * 86_400_000)
	);
}

/** Four evenings from tomorrow, 19:00 to 23:00 at the venue. */
export const SLOTS = [1, 2, 3, 4].map((days) => ({
	label: `Night ${days}`,
	starts: `${dayFromNow(days)}T19:00`,
	ends: `${dayFromNow(days)}T23:00`
}));

/** The roles as the venue's group names them (e2e/terrarium/sandbox.ts) and the capabilities as
 *  the matrix labels them. Only the venue's own people have roles: submitting is never one. */
export const ACCESS = {
	Staff: ["Edit a calendar's details", 'Add and change slots', 'Accept, decline and remove events']
};

/** The events the story's promoter brings, each with its run's mark so reruns, and the same story
 *  at another group host, never meet another's. */
export function eventsOf(mark: string) {
	return {
		jazz: `Jazz in the garden ${mark}`,
		market: `Record market ${mark}`
	};
}

export interface StoryResult {
	events: ReturnType<typeof eventsOf>;
	invite: string;
}

/**
 * The story: the owner lets atmo run the venue's calendars, makes a calendar open to any account
 * with four open nights, and says what staff may do; invites a newcomer to the venue's own people
 * as bar staff, who joins; a promoter who is no member of the venue asks for Night 1 with an event
 * of her own, which waits until staff accept it, and for Night 4, which staff accept and then take
 * off the calendar; and anyone signed out sees what is listed and the nights still open.
 *
 * `beat` is told what happens next, before each step: the demo says it and gives a person watching
 * time to follow. The tests leave it out.
 */
export async function venueStory(
	venue: Group,
	cast: Cast,
	mark: string,
	beat: (next: string) => Promise<void> = async () => {}
): Promise<StoryResult> {
	const { owner, staff, promoter: hana, newcomer: rex } = cast;
	const events = eventsOf(mark);
	const at = (who: Person) => `${who.account.handle} (${pdsOf(who.account)})`;

	await beat(
		`${at(owner)} founded ${venue.handle} at the group host. On the venue's page, they let atmo run its calendars: they approve atmo once, at the group host's console, as the group.`
	);
	await approveSharedSession(owner.page, owner.account, venue);

	await beat(
		`${owner.account.handle} makes a calendar, “${CALENDAR.name}”, on Berlin time, open to any account's events.`
	);
	await createCalendar(owner.page, venue, CALENDAR);
	await beat(
		`…and offers four open nights on it, 19:00 to 23:00 venue time. Each is a record in the group's own repo, written by atmo as the group.`
	);
	for (const slot of SLOTS) await addSlot(owner.page, slot);

	await beat(
		`${owner.account.handle} says what staff can do in every calendar: details, slots and answering submissions. Nobody gets a role to submit.`
	);
	await visit(owner.page, venuePage(venue));
	await grant(owner.page, /^who can do what, in every calendar$/i, ACCESS);

	await beat(
		`${owner.account.handle} makes an invite link that brings whoever opens it into the venue's own people, as Bar staff.`
	);
	const invite = await makeInvite(owner.page, venue, ['Bar'], CALENDAR.name);

	await beat(
		`${at(rex)}, not a member yet, opens the link, signs in at their own PDS, and joins The Hop Yard as Bar staff.`
	);
	await joinByInvite(rex.page, rex.account, invite);

	await beat(
		`${at(hana)} is a promoter, never a member of The Hop Yard. She asks for Night 1 with a new event of her own; atmo asks her PDS first for permission to save the submission to her own account.`
	);
	await askForSlot(hana.page, hana.account, venue, CALENDAR.key, 'Night 1', {
		name: events.jazz,
		note: 'A trio, we bring our own PA.'
	});

	await beat(
		`${staff.account.handle}, on staff, sees it waiting on the calendar's management page, with her note, and accepts it.`
	);
	await visit(staff.page, managePage(venue, CALENDAR.key));
	const waiting = await queued(staff.page, events.jazz).innerText();
	if (!waiting.includes('A trio, we bring our own PA.')) {
		throw new Error(`The queue doesn't show the promoter's note for ${events.jazz}: ${waiting}`);
	}
	await answer(staff.page, venue, CALENDAR.key, events.jazz, 'Accept');
	await beat(`It's on the public calendar now, and Night 1 is no longer offered.`);
	await visit(hana.page, calendarPage(venue, CALENDAR.key));
	const publicNow = await shown(hana.page);
	if (!publicNow.includes(events.jazz)) throw new Error(`${events.jazz} isn't on the calendar.`);
	if (/\bNight 1\b/.test(publicNow)) throw new Error('Night 1 is still offered once taken.');

	await beat(`${hana.account.handle} asks for Night 4 too, and staff accept it…`);
	await askForSlot(hana.page, hana.account, venue, CALENDAR.key, 'Night 4', {
		name: events.market
	});
	await answer(staff.page, venue, CALENDAR.key, events.market, 'Accept');
	await beat(
		`…and then take it off the calendar. Its listing is kept, marked unlisted, and Night 4 opens again.`
	);
	await unlistAsStaff(staff.page, venue, CALENDAR.key, events.market);

	await beat(`Anyone, signed out, sees what's listed and the nights still open.`);
	const visitor = await cast.visitor();
	await visit(visitor, calendarPage(venue, CALENDAR.key));
	const seen = await shown(visitor);
	if (!seen.includes(events.jazz)) {
		throw new Error(`The public calendar doesn't list ${events.jazz}.`);
	}
	if (seen.includes(events.market)) throw new Error(`The public calendar lists ${events.market}.`);
	for (const open of ['Night 2', 'Night 3', 'Night 4']) {
		if (!seen.includes(open)) throw new Error(`The public calendar doesn't offer ${open}.`);
	}
	return { events, invite };
}
