// Every change to a shared calendar. Each command checks the input's shape, finds the venue, and
// hands the signed-in person and what they asked for to `act` (./server/act.ts), which asks the
// calendars package's rule before anything is written. A refusal comes back as an error whose
// message is the rule's own reason.
import { error } from '@sveltejs/kit';
import { command, getRequestEvent } from '$app/server';
import * as v from 'valibot';
import * as lex from '@saeris/valicon';
import * as TID from '@atcute/tid';
import { INVITE_LIFETIMES, INVITE_USES } from 'calendars/invites';
import {
	NSID,
	SUBMISSIONS_CLOSED,
	SUBMISSIONS_OPEN,
	SUBMISSIONS_STANDING_ONLY
} from 'calendars/records';
import { resolveGroup } from '#lib/groups/server/group.js';
import { callerSession } from '#lib/private-events/server/caller.js';
import { act, hashCode, type Action, type CalendarDetails } from './server/act';
import { requireVenue, resultOf, writing } from './server/context';
import { requireCalendarsEnabled } from './server/enabled';
import { groupActs, liveDeps, personActs } from './server/live';
import { calendarUri } from './server/venue';

const did = v.pipe(v.string(), lex.did());
const atUri = v.pipe(v.string(), lex.atUri());
const rkey = v.pipe(v.string(), lex.recordKey());
const datetime = v.pipe(v.string(), lex.datetime());
/** An account as someone types it: its handle or its DID. */
const identifier = v.pipe(v.string(), v.trim(), lex.atIdentifier());
const text = (max: number) => v.optional(v.pipe(v.string(), v.trim(), v.maxLength(max)));

async function signedIn() {
	requireCalendarsEnabled();
	const { locals } = getRequestEvent();
	if (!locals.did) error(401, 'Sign in first.');
	const caller = await callerSession(locals.session ?? null);
	if (!caller) error(401, 'Sign in again.');
	return personActs(caller);
}

/** Finds the venue, then runs the action for the signed-in person, or, for what an account writes
 *  in its own repository, for the group `as` they post as, through the session they approved for
 *  it. */
async function run(group: string, action: Action, as?: string) {
	const person = await signedIn();
	const venue = await requireVenue(group);
	const account = as ? await groupActs(as, person.did) : person;
	const result = await writing(action.type, () =>
		act(liveDeps(), { group: venue.did, actor: account.did, person, account, action })
	);
	return resultOf(result);
}

/** The DID of an account typed as a handle or a DID, a person's or a group's. */
async function didOf(typed: string): Promise<string> {
	const found = await resolveGroup(typed);
	if (!found) error(404, 'No account goes by that. Check the handle.');
	return found.did;
}

const POLICIES = {
	open: SUBMISSIONS_OPEN,
	standingOnly: SUBMISSIONS_STANDING_ONLY,
	closed: SUBMISSIONS_CLOSED
} as const;

const calendarFields = {
	name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64)),
	description: text(3000),
	timezone: text(64),
	placeName: text(200),
	street: text(200),
	locality: text(200),
	country: text(10),
	submissions: v.picklist(['open', 'standingOnly', 'closed']),
	exclusive: v.boolean()
};

function details(input: {
	name: string;
	description?: string | undefined;
	timezone?: string | undefined;
	placeName?: string | undefined;
	street?: string | undefined;
	locality?: string | undefined;
	country?: string | undefined;
	submissions: keyof typeof POLICIES;
	exclusive: boolean;
}): CalendarDetails {
	const address = input.country
		? {
				$type: 'community.lexicon.location.address' as const,
				country: input.country,
				...(input.placeName ? { name: input.placeName } : {}),
				...(input.street ? { street: input.street } : {}),
				...(input.locality ? { locality: input.locality } : {})
			}
		: null;
	return {
		name: input.name,
		...(input.description ? { description: input.description } : {}),
		...(input.timezone ? { timezone: input.timezone } : {}),
		...(address ? { locations: [address] as CalendarDetails['locations'] } : {}),
		submissions: POLICIES[input.submissions],
		exclusive: input.exclusive
	};
}

export const createCalendar = command(
	v.object({ group: did, key: rkey, ...calendarFields }),
	async ({ group, key, ...input }) =>
		run(group, { type: 'createCalendar', key, details: details(input) })
);

export const editCalendar = command(
	v.object({ group: did, calendar: rkey, ...calendarFields }),
	async ({ group, calendar, ...input }) =>
		run(group, {
			type: 'editCalendar',
			calendar: calendarUri(group, calendar),
			details: details(input)
		})
);

export const saveSlot = command(
	v.object({
		group: did,
		calendar: rkey,
		slot: v.optional(atUri),
		startsAt: datetime,
		endsAt: datetime,
		open: v.boolean(),
		name: text(64),
		description: text(3000)
	}),
	async ({ group, calendar, slot, open, name, description, startsAt, endsAt }) => {
		const slotDetails = {
			startsAt: new Date(startsAt).toISOString(),
			endsAt: new Date(endsAt).toISOString(),
			status: open
				? 'community.lexicon.calendar.slot#open'
				: 'community.lexicon.calendar.slot#closed',
			...(name ? { name } : {}),
			...(description ? { description } : {})
		};
		return run(
			group,
			slot
				? { type: 'updateSlot', slot, details: slotDetails }
				: { type: 'createSlot', calendar: calendarUri(group, calendar), details: slotDetails }
		);
	}
);

export const removeSlot = command(v.object({ group: did, slot: atUri }), async ({ group, slot }) =>
	run(group, { type: 'deleteSlot', slot })
);

/** Submits the account's own events: one, perhaps for a slot, or several made together as a series.
 *  The account is the signed-in person, or a group `as` they post as. */
export const submitEvent = command(
	v.object({
		group: did,
		calendar: atUri,
		events: v.pipe(v.array(atUri), v.minLength(1), v.maxLength(10)),
		slot: v.optional(atUri),
		message: text(2000),
		as: v.optional(did)
	}),
	async ({ group, calendar, events, slot, message, as }) =>
		run(
			group,
			{
				type: 'submit',
				calendar,
				events,
				...(slot ? { slot } : {}),
				...(message ? { message } : {})
			},
			as
		)
);

/** An ordinary event in the person's own repository, for a slot they have no event for yet. It is
 *  theirs like any other: nothing about it is the venue's. */
export const createEventForSlot = command(
	v.object({
		name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64)),
		description: text(3000),
		startsAt: datetime,
		endsAt: datetime,
		/** The calendar's usual place, copied unchanged, as the calendar lexicon intends. */
		calendar: v.optional(atUri)
	}),
	async ({ name, description, startsAt, endsAt, calendar }) => {
		const person = await signedIn();
		const deps = liveDeps();
		const found = calendar ? await deps.repos.get(calendar).catch(() => null) : null;
		const locations = (found?.value as { locations?: unknown } | undefined)?.locations;
		const rkey = TID.now();
		const uri = await writing('creating an event', () =>
			person.put(NSID.event, rkey, {
				$type: NSID.event,
				name,
				...(description ? { description } : {}),
				startsAt: new Date(startsAt).toISOString(),
				endsAt: new Date(endsAt).toISOString(),
				mode: 'community.lexicon.calendar.event#inperson',
				status: 'community.lexicon.calendar.event#scheduled',
				...(Array.isArray(locations) ? { locations } : {}),
				createdAt: new Date().toISOString()
			})
		);
		await deps.index.notify(uri);
		return { uri };
	}
);

/** Accepts or declines a submission; a decline may carry staff's note to its submitter. */
export const answerSubmission = command(
	v.object({
		group: did,
		submission: atUri,
		answer: v.picklist(['accept', 'decline']),
		note: text(2000)
	}),
	async ({ group, submission, answer, note }) =>
		run(
			group,
			answer === 'decline'
				? { type: 'decline', submission, ...(note ? { note } : {}) }
				: { type: 'accept', submission }
		)
);

/** Submissions made together answered together: some accepted, the rest declined. */
export const answerSeries = command(
	v.object({
		group: did,
		accept: v.pipe(v.array(atUri), v.maxLength(50)),
		decline: v.pipe(v.array(atUri), v.maxLength(50))
	}),
	async ({ group, accept, decline }) => run(group, { type: 'answerSeries', accept, decline })
);

/** The author withdraws their own submission while it still waits: it is deleted from their
 *  account, or from the group's they post as. */
export const withdrawSubmission = command(
	v.object({ group: did, submission: atUri, as: v.optional(did) }),
	async ({ group, submission, as }) => run(group, { type: 'withdraw', submission }, as)
);

/** Gives an account, typed as a handle or a DID, standing on one calendar, or on every calendar
 *  when none is named. */
export const giveStanding = command(
	v.object({ group: did, subject: identifier, calendar: v.optional(rkey) }),
	async ({ group, subject, calendar }) =>
		run(group, {
			type: 'giveStanding',
			subject: await didOf(subject),
			...(calendar ? { calendar: calendarUri(group, calendar) } : {})
		})
);

export const withdrawStanding = command(
	v.object({ group: did, standing: atUri }),
	async ({ group, standing }) => run(group, { type: 'withdrawStanding', standing })
);

/** Blocks an account, typed as a handle or a DID, from submitting to any of the group's calendars,
 *  or unblocks one by the DID the block list shows, which needs no resolving. */
export const blockAccount = command(
	v.object({ group: did, subject: identifier, blocked: v.boolean() }),
	async ({ group, subject, blocked }) =>
		run(group, {
			type: blocked ? 'block' : 'unblock',
			subject: !blocked && v.is(did, subject) ? subject : await didOf(subject)
		})
);

/** Takes a listed event off a calendar: staff may take off any, its author only their own, as
 *  themselves or as a group `as` they post as. */
export const unlistEvent = command(
	v.object({ group: did, listing: atUri, as: v.optional(did) }),
	async ({ group, listing, as }) => run(group, { type: 'unlist', listing }, as)
);

export const saveAccess = command(
	v.object({
		group: did,
		calendar: v.optional(rkey),
		grants: v.pipe(
			v.array(
				v.object({
					role: rkey,
					capabilities: v.pipe(v.array(v.pipe(v.string(), v.maxLength(128))), v.maxLength(50))
				})
			),
			v.maxLength(100)
		)
	}),
	async ({ group, calendar, grants }) =>
		run(group, {
			type: 'changeAccess',
			...(calendar ? { calendar: calendarUri(group, calendar) } : {}),
			after: {
				$type: NSID.access,
				// A role with nothing left is left out.
				grants: grants.filter((grant) => grant.capabilities.length > 0)
			}
		})
);

export const createInvite = command(
	v.object({
		group: did,
		roles: v.pipe(v.array(rkey), v.minLength(1), v.maxLength(10)),
		calendar: v.optional(rkey),
		lifetimeMs: v.picklist(INVITE_LIFETIMES.map(({ ms }) => ms)),
		maxUses: v.picklist([...INVITE_USES]),
		for: v.optional(v.pipe(v.array(did), v.maxLength(100)))
	}),
	async ({ group, calendar, ...input }) =>
		run(group, {
			type: 'createInvite',
			roles: input.roles,
			...(calendar ? { calendar: calendarUri(group, calendar) } : {}),
			lifetimeMs: input.lifetimeMs,
			maxUses: input.maxUses,
			...(input.for?.length ? { for: input.for } : {})
		})
);

export const revokeInvite = command(
	v.object({ group: did, id: v.pipe(v.string(), v.uuid()) }),
	async ({ group, id }) => run(group, { type: 'revokeInvite', id })
);

const INVITE_CODE = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9]{10}$/));

/** Redeems a link invite, following the steps `redemptionStep` gives for the group's join
 *  policy. */
export const redeemInvite = command(v.object({ code: INVITE_CODE }), async ({ code }) => {
	requireCalendarsEnabled();
	const found = await liveDeps().state.inviteByHash(await hashCode(code));
	if (!found) error(404, "This invite link doesn't work. Check it, or ask for a new one.");
	return run(found.group, { type: 'redeemInvite', code });
});

/** Turns on the group's own calendar inbox, made as the group at its host. */
export const openCalendarInbox = command(v.object({ group: did }), async ({ group }) =>
	run(group, { type: 'openInbox' })
);

export const endSharedSession = command(v.object({ group: did }), async ({ group }) =>
	run(group, { type: 'endSharedSession' })
);
