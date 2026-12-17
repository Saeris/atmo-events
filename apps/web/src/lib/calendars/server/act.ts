// The one way anything is written as a venue. `act` takes the person asking and what they ask for,
// reads the venue as it is now (inside a lock, for writes that must not race), asks the `calendars`
// package's rule, and only when the rule allows it writes through the group's shared session. A
// refusal comes back with the rule's own code and reason. Nothing else in the app holds a writer
// for a group's shared session.
import * as v from 'valibot';
import { decideAuthoriseApp } from 'calendars/authorise';
import {
	decideAcceptSeries,
	decideAcceptSubmission,
	decideChangeStanding,
	decideCreateCalendar,
	decideDeclineSubmission,
	decideEditCalendar,
	decideNote,
	decideSlotChange,
	decideSubmission,
	decideUnlist,
	decideWithdrawSubmission,
	groupSeries,
	type SlotChange
} from 'calendars/calendars';
import { deny, type Decision } from 'calendars/decision';
import {
	decideCreateInvite,
	decideRevokeInvite,
	inviteSchema,
	newInviteCode,
	redemptionStep
} from 'calendars/invites';
import { decideChangeAccess } from 'calendars/members';
import {
	LISTED,
	NSID,
	schemas,
	UNLISTED,
	type AccessRecord,
	type CalendarRecord,
	type EventFacts,
	type ListingRecord,
	type Ref,
	type SlotRecord,
	type SubmissionRecord
} from 'calendars/records';
import type { AccountActs, CalendarDeps, PersonActs, VenueSession } from './deps';
import { factsOf } from './facts';
import {
	calendarsOf,
	listingsOf,
	loadCalendar,
	loadGroup,
	readSubmission,
	rkeyOf,
	standingOf,
	submissionsOf,
	type LoadedCalendar
} from './venue';

/** What a calendar's details may hold, as the calendar record takes them. */
export interface CalendarDetails {
	name: string;
	description?: string;
	timezone?: string;
	locations?: CalendarRecord['locations'];
	/** Who it takes submissions from: one of the calendar lexicon's `submissions` values. */
	submissions?: string;
	/** Whether it holds one event at a time. */
	exclusive?: boolean;
}

export interface SlotDetails {
	startsAt: string;
	endsAt: string;
	status?: string;
	name?: string;
	description?: string;
}

export type Action =
	| { type: 'createCalendar'; key: string; details: CalendarDetails }
	| { type: 'editCalendar'; calendar: string; details: CalendarDetails }
	| { type: 'createSlot'; calendar: string; details: SlotDetails }
	| { type: 'updateSlot'; slot: string; details: SlotDetails }
	| { type: 'deleteSlot'; slot: string }
	/** One event, perhaps for a slot, or several made together as a series, for no slot. */
	| { type: 'submit'; calendar: string; events: string[]; slot?: string; message?: string }
	| { type: 'accept'; submission: string }
	/** `note`: staff's to the submitter, sent beside the decline. */
	| { type: 'decline'; submission: string; note?: string }
	/** Submissions to one calendar answered together, in the order they were made: those in `accept`
	 *  listed, those in `decline` declined. */
	| { type: 'answerSeries'; accept: string[]; decline: string[] }
	| { type: 'giveStanding'; subject: string; calendar?: string }
	| { type: 'withdrawStanding'; standing: string }
	| { type: 'block'; subject: string }
	| { type: 'unblock'; subject: string }
	| { type: 'withdraw'; submission: string }
	| { type: 'unlist'; listing: string }
	| { type: 'changeAccess'; calendar?: string; after: AccessRecord }
	| {
			type: 'createInvite';
			roles: string[];
			calendar?: string;
			lifetimeMs: number;
			maxUses: number;
			for?: string[];
	  }
	| { type: 'revokeInvite'; id: string }
	| { type: 'redeemInvite'; code: string }
	/** Makes the group's own calendar inbox, so notes to it and declines of its submissions go there
	 *  rather than to the app. */
	| { type: 'openInbox' }
	| { type: 'endSharedSession' };

export interface ActRequest {
	/** The group account the venue is. */
	group: string;
	/** Who is asking: the signed-in person, or for what an account writes in its own repository, that
	 *  account. */
	actor: string;
	/** The person acting as themselves, for their own steps at the group host (`redeemInvite`). */
	person?: PersonActs;
	/** The account writing in its own repository (`submit`, `withdraw`): the person, or a group they
	 *  post as. It is `actor`. */
	account?: AccountActs;
	action: Action;
}

export type ActResult = Decision<{ readonly result: Record<string, unknown> }>;

const done = (result: Record<string, unknown> = {}): ActResult => ({ ok: true, result });

/** The rule's refusal, as it is. */
const refusal = (decision: Decision): ActResult => {
	if (decision.ok) throw new Error('not a refusal');
	return decision;
};

const NOT_SET_UP = deny(
	'notSetUp',
	"This venue hasn't let atmo run its calendars yet. An administrator of the group can set that up on the venue's page."
);

const NO_INBOX = deny(
	'inboxUnavailable',
	"The group's approval doesn't let atmo make its calendar inbox or read it. An administrator can approve atmo again."
);

/** The record as its lexicon takes it, or the lexicon's complaint. */
function checked<T>(
	schema: v.GenericSchema<unknown, T>,
	value: unknown
): { ok: true; value: T } | { ok: false; reason: string } {
	const parsed = v.safeParse(schema, value);
	return parsed.success
		? { ok: true, value: parsed.output }
		: { ok: false, reason: parsed.issues[0]?.message ?? 'That is not a valid record.' };
}

const calendarLock = (calendar: string) => `calendar:${calendar}`;

/** SHA-256 of an invite code, hex: all that is stored of it. */
export async function hashCode(code: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The event as it is now, read from its author's repository, `null` when it is gone. */
async function currentEvent(deps: CalendarDeps, uri: string): Promise<EventFacts | null> {
	const found = await deps.repos.get(uri);
	return found ? factsOf(uri, found.value, found.cid) : null;
}

/** A `#listed` listing answering `submission`, as the group writes it: the slot it holds, the time
 *  it confirms and the version of the event it approved. Times or a CID the listing lexicon
 *  wouldn't take are left out, so a listing is never written that readers would skip; it then
 *  confirms no time, or no version. */
function listingFor(
	submission: Ref<SubmissionRecord>,
	event: EventFacts,
	createdAt: string
): Record<string, unknown> {
	const { calendar, slot } = submission.value;
	const record: ListingRecord = {
		$type: NSID.listing,
		calendar,
		event: submission.value.event,
		status: LISTED,
		...(slot ? { slot } : {}),
		submission: submission.uri,
		createdAt
	};
	const times = { ...record, startsAt: event.startsAt, endsAt: event.endsAt };
	const version = { ...record, eventCid: event.cid };
	return {
		...record,
		...(v.is(schemas.listing, times) ? { startsAt: event.startsAt, endsAt: event.endsAt } : {}),
		...(v.is(schemas.listing, version) ? { eventCid: event.cid } : {})
	};
}

/** Writes the listing an accepted submission gets: the one `updates` names rewritten, for a move,
 *  or a new one. */
async function listAnswer(
	deps: CalendarDeps,
	session: VenueSession,
	loaded: LoadedCalendar,
	submission: Ref<SubmissionRecord>,
	event: EventFacts,
	updates: string | undefined,
	now: Date
): Promise<string> {
	const current = updates ? loaded.listings.find((listing) => listing.uri === updates) : undefined;
	if (!current) {
		return session.writer.create(
			NSID.listing,
			deps.tid(),
			listingFor(submission, event, now.toISOString())
		);
	}
	return session.writer.put(NSID.listing, rkeyOf(current.uri), {
		...listingFor(submission, event, current.value.createdAt),
		updatedAt: now.toISOString()
	});
}

/** Reads, decides and writes, in that order, for one action. */
export async function act(deps: CalendarDeps, request: ActRequest): Promise<ActResult> {
	const { group: did, actor, action } = request;
	// A submitter's own record, deleted by them: it needs nothing from the venue, so it works even
	// after atmo stops running the venue's calendars.
	if (action.type === 'withdraw')
		return withdraw(deps, did, request.account, actor, action.submission);
	const session = await deps.venue(did);
	if (!session) return NOT_SET_UP;

	switch (action.type) {
		case 'createCalendar':
			return createCalendar(deps, session, did, actor, action);
		case 'editCalendar':
			return editCalendar(deps, session, did, actor, action);
		case 'createSlot':
		case 'updateSlot':
		case 'deleteSlot':
			return changeSlot(deps, session, did, actor, action);
		case 'submit':
			return submit(deps, session, did, request.account, actor, action);
		case 'accept':
			return accept(deps, session, did, actor, action.submission);
		case 'decline':
			return decline(deps, session, did, actor, action.submission, action.note);
		case 'answerSeries':
			return answerSeries(deps, session, did, actor, action);
		case 'giveStanding':
		case 'withdrawStanding':
			return changeStanding(deps, session, did, actor, action);
		case 'block':
		case 'unblock':
			return changeBlock(deps, session, did, actor, action);
		case 'unlist':
			return unlist(deps, session, did, actor, action.listing);
		case 'changeAccess':
			return changeAccess(deps, session, did, actor, action);
		case 'createInvite':
			return createInvite(deps, session, did, actor, action);
		case 'revokeInvite':
			return revokeInvite(deps, session, did, actor, action.id);
		case 'redeemInvite':
			return redeemInvite(deps, session, did, request.person, actor, action.code);
		case 'openInbox': {
			// What reaches the group privately, and where, is the group's own to set, as letting atmo
			// run it is: an administrator's, as they approve it.
			const { group } = await loadGroup(deps, did, session);
			const decision = decideAuthoriseApp(group, actor);
			if (!decision.ok) return refusal(decision);
			if (!session.ownInbox) return NO_INBOX;
			if (!(await session.ownInbox.open())) {
				return deny(
					'inboxTaken',
					"The group already has a calendar inbox that isn't one anyone can write in and only it reads, so atmo leaves it alone."
				);
			}
			return done({});
		}
		case 'endSharedSession': {
			// Ending it stops every member's calendar writes, so it is an administrator's to end, as it
			// was theirs to approve.
			const { group } = await loadGroup(deps, did, session);
			const decision = decideAuthoriseApp(group, actor);
			if (!decision.ok) return refusal(decision);
			await session.end();
			return done({});
		}
	}
}

// ---- calendars ----

const RECORD_KEY = /^[a-zA-Z0-9._:~-]{1,512}$/;

async function createCalendar(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'createCalendar' }>
): Promise<ActResult> {
	const { group } = await loadGroup(deps, did, session);
	const decision = decideCreateCalendar(group, actor, action.key);
	if (!decision.ok) return refusal(decision);
	if (!RECORD_KEY.test(action.key) || action.key === '.' || action.key === '..') {
		return deny('badKey', 'A calendar key may use letters, digits, and . _ : ~ - only.');
	}
	const record = checked(schemas.calendar, {
		$type: NSID.calendar,
		...action.details,
		createdAt: deps.now().toISOString()
	});
	if (!record.ok) return deny('invalidCalendar', record.reason);
	if ((await calendarsOf(deps, did)).some((calendar) => rkeyOf(calendar.uri) === action.key)) {
		return deny('keyTaken', 'This group already has a calendar with that key.');
	}
	const uri = await session.writer.create(NSID.calendar, action.key, { ...record.value });
	return done({ uri });
}

async function editCalendar(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'editCalendar' }>
): Promise<ActResult> {
	const { group } = await loadGroup(deps, did, session);
	const decision = decideEditCalendar(group, actor, action.calendar);
	if (!decision.ok) return refusal(decision);
	const current = (await calendarsOf(deps, did)).find((c) => c.uri === action.calendar);
	if (!current) return deny('calendarMissing', "That calendar can't be found.");
	const record = checked(schemas.calendar, {
		$type: NSID.calendar,
		...action.details,
		createdAt: current.value.createdAt
	});
	if (!record.ok) return deny('invalidCalendar', record.reason);
	const uri = await session.writer.put(NSID.calendar, rkeyOf(current.uri), { ...record.value });
	return done({ uri });
}

// ---- slots ----

async function changeSlot(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'createSlot' | 'updateSlot' | 'deleteSlot' }>
): Promise<ActResult> {
	const { group } = await loadGroup(deps, did, session);
	// The calendar a slot belongs to is read from the slot itself, then the slot again inside the
	// lock.
	const calendarUri =
		action.type === 'createSlot'
			? action.calendar
			: (await deps.repos.get(action.slot).then((found) => found?.value as SlotRecord | undefined))
					?.calendar;
	if (!calendarUri) return deny('slotMissing', "That slot can't be found.");
	const found = await findCalendar(deps, did, calendarUri);
	if (!found) return deny('calendarMissing', "That calendar can't be found.");

	return deps.locks.run(calendarLock(calendarUri), async () => {
		const loaded = await loadCalendar(deps, did, found);
		const now = deps.now();
		let change: SlotChange;
		let next: SlotRecord | undefined;
		if (action.type !== 'deleteSlot') {
			const existing =
				action.type === 'updateSlot'
					? loaded.slots.find((slot) => slot.uri === action.slot)
					: undefined;
			if (action.type === 'updateSlot' && !existing) {
				return deny('slotMissing', "That slot can't be found.");
			}
			const record = checked(schemas.slot, {
				$type: NSID.slot,
				calendar: calendarUri,
				...action.details,
				createdAt: existing?.value.createdAt ?? now.toISOString()
			});
			if (!record.ok) return deny('invalidSlot', record.reason);
			next = record.value;
			change = existing ? { action: 'update', slot: existing, next } : { action: 'create', next };
		} else {
			const existing = loaded.slots.find((slot) => slot.uri === action.slot);
			if (!existing) return deny('slotMissing', "That slot can't be found.");
			change = { action: 'delete', slot: existing };
		}
		const decision = decideSlotChange(group, actor, calendarUri, change, loaded.state, now);
		if (!decision.ok) return refusal(decision);

		if (change.action === 'delete') {
			await session.writer.remove(NSID.slot, rkeyOf(change.slot.uri));
			return done({ uri: change.slot.uri });
		}
		const rkey = change.action === 'update' ? rkeyOf(change.slot.uri) : deps.tid();
		const uri = await session.writer.put(NSID.slot, rkey, { ...next });
		return done({ uri });
	});
}

/** One of the group's calendars, as its repository has it now. */
async function findCalendar(deps: CalendarDeps, did: string, calendar: string) {
	return (await calendarsOf(deps, did)).find((c) => c.uri === calendar);
}

async function calendarExists(deps: CalendarDeps, did: string, calendar: string) {
	return (await findCalendar(deps, did, calendar)) !== undefined;
}

// ---- submissions and listings ----

const MESSAGE_MAX = 2000;

/** The slot a submission names, as the calendar has it: `null` when it can't be found, `undefined`
 *  when it names none. */
const slotFor = (loaded: LoadedCalendar, slot: string | undefined) =>
	slot ? (loaded.slots.find((candidate) => candidate.uri === slot) ?? null) : undefined;

/** Submits the account's own events: one, perhaps for a slot, or several as a series. Every
 *  submission is decided before any is written, so a series is taken whole or not at all, and each
 *  waits for staff. */
async function submit(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	account: AccountActs | undefined,
	actor: string,
	action: Extract<Action, { type: 'submit' }>
): Promise<ActResult> {
	// A submission is the account's own record, written by it: never for anyone else.
	if (!account || account.did !== actor) {
		return deny('notYou', 'Sign in as yourself to submit your events.');
	}
	if (!account.mayWrite(NSID.submission)) {
		return deny(
			'submitPermission',
			'atmo needs permission to save submissions to this account first.'
		);
	}
	if (action.events.length === 0) return deny('eventMissing', 'Choose an event to submit.');
	if (action.slot && action.events.length > 1) {
		return deny('oneEventPerSlot', 'A slot takes one event. Ask for it with one of them.');
	}
	const calendar = await findCalendar(deps, did, action.calendar);
	if (!calendar) return deny('calendarMissing', "That calendar can't be found.");
	const message = action.message?.trim().slice(0, MESSAGE_MAX) ?? '';
	const { group } = await loadGroup(deps, did, session);

	return deps.locks.run(calendarLock(action.calendar), async () => {
		const loaded = await loadCalendar(deps, did, calendar);
		const now = deps.now();
		// Made together, they share a series, so staff can answer them together.
		const series = action.events.length > 1 ? { series: deps.tid() } : {};
		const slot = slotFor(loaded, action.slot);
		// Read where they are written, inside the lock, so two submissions of one event sent at once
		// can't both find the other missing.
		const submitted = await submissionsOf(deps, actor);
		const made: Ref<SubmissionRecord>[] = [];
		for (const event of action.events) {
			const rkey = deps.tid();
			const submission: Ref<SubmissionRecord> = {
				uri: `at://${actor}/${NSID.submission}/${rkey}`,
				value: {
					$type: NSID.submission,
					calendar: action.calendar,
					...(action.slot ? { slot: action.slot } : {}),
					event,
					...series,
					createdAt: now.toISOString()
				}
			};
			const decision = decideSubmission(group, {
				submission,
				slot,
				event: await currentEvent(deps, event),
				state: loaded.state,
				now,
				submitted: [...submitted, ...made]
			});
			if (!decision.ok) return refusal(decision);
			made.push(submission);
		}

		for (const submission of made) {
			await account.put(NSID.submission, rkeyOf(submission.uri), { ...submission.value });
			await deps.index.notify(submission.uri);
		}
		// The submitter's own inbox, for the owner's answers, made the first time it can be.
		await deps.inboxes.open(account);
		if (message) {
			for (const submission of made) {
				await deps.inboxes.saveMessage({
					submission: submission.uri,
					calendar: action.calendar,
					author: actor,
					body: message,
					at: now.toISOString(),
					account
				});
			}
		}
		return done({ submissions: made.map((submission) => submission.uri) });
	});
}

/** A submission read where it is written, so a withdrawn one is never answered. */
async function liveSubmission(deps: CalendarDeps, uri: string) {
	return readSubmission(deps, uri);
}

async function accept(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	uri: string
): Promise<ActResult> {
	const first = await liveSubmission(deps, uri);
	if (!first) return deny('submissionGone', 'That submission was withdrawn.');
	const calendar = await findCalendar(deps, did, first.value.calendar);
	if (!calendar) return deny('calendarMissing', "That calendar can't be found.");
	const { group } = await loadGroup(deps, did, session);

	return deps.locks.run(calendarLock(calendar.uri), async () => {
		const submission = await liveSubmission(deps, uri);
		if (!submission || submission.value.calendar !== calendar.uri) {
			return deny('submissionGone', 'That submission was withdrawn.');
		}
		const loaded = await loadCalendar(deps, did, calendar);
		const event = await currentEvent(deps, submission.value.event);
		const now = deps.now();
		const decision = decideAcceptSubmission(group, actor, {
			submission,
			slot: slotFor(loaded, submission.value.slot),
			event,
			state: loaded.state,
			now
		});
		if (!decision.ok) return refusal(decision);
		if (!event) return deny('eventMissing', "The submitted event can't be found.");
		// Accepting a move rewrites the event's one listing, so it is never listed twice.
		const listing = await listAnswer(
			deps,
			session,
			loaded,
			submission,
			event,
			decision.updates,
			now
		);
		return done({ listing, ...(decision.updates ? { moved: true } : {}) });
	});
}

/** Answers submissions to one calendar together: those staff accept, in the order they were made,
 *  each against the calendar as it will be once those before it are listed, and those they decline.
 *  Every answer is decided before any is written, so a refusal changes nothing. */
async function answerSeries(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'answerSeries' }>
): Promise<ActResult> {
	const chosen = [...action.accept, ...action.decline];
	if (chosen.length === 0) return deny('nothingChosen', 'Choose what to accept and decline.');
	const first = await liveSubmission(deps, chosen[0]!);
	if (!first) return deny('submissionGone', 'One of those submissions was withdrawn.');
	const calendar = await findCalendar(deps, did, first.value.calendar);
	if (!calendar) return deny('calendarMissing', "That calendar can't be found.");
	const { group } = await loadGroup(deps, did, session);

	return deps.locks.run(calendarLock(calendar.uri), async () => {
		const read = await Promise.all(chosen.map((uri) => liveSubmission(deps, uri)));
		const submissions = read.filter(
			(submission): submission is Ref<SubmissionRecord> =>
				submission !== null && submission.value.calendar === calendar.uri
		);
		if (submissions.length !== chosen.length) {
			return deny('submissionGone', 'One of those submissions was withdrawn.');
		}
		const loaded = await loadCalendar(deps, did, calendar);
		const now = deps.now();
		const accepting = groupSeries(submissions.filter((s) => action.accept.includes(s.uri))).flat();
		const items = await Promise.all(
			accepting.map(async (submission) => ({
				submission,
				slot: slotFor(loaded, submission.value.slot),
				event: await currentEvent(deps, submission.value.event)
			}))
		);
		const answers = decideAcceptSeries(group, actor, { items, state: loaded.state, now });
		const refused = answers.find((answer) => !answer.ok);
		if (refused) return refusal(refused);
		const declining = submissions.filter((s) => action.decline.includes(s.uri));
		for (const submission of declining) {
			const decision = decideDeclineSubmission(group, actor, { submission, state: loaded.state });
			if (!decision.ok) return refusal(decision);
		}

		for (const [i, { submission, event }] of items.entries()) {
			const answer = answers[i];
			if (!answer?.ok || !event) continue;
			await listAnswer(deps, session, loaded, submission, event, answer.updates, now);
		}
		for (const submission of declining) {
			await deps.inboxes.decline({
				submission: submission.uri,
				calendar: calendar.uri,
				group: did,
				by: actor,
				at: now.toISOString()
			});
		}
		return done({ listed: items.length, declined: declining.length });
	});
}

async function decline(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	uri: string,
	note: string | undefined
): Promise<ActResult> {
	const first = await liveSubmission(deps, uri);
	if (!first) return deny('submissionGone', 'That submission was withdrawn.');
	const calendar = await findCalendar(deps, did, first.value.calendar);
	if (!calendar) return deny('calendarMissing', "That calendar can't be found.");
	const { group } = await loadGroup(deps, did, session);

	return deps.locks.run(calendarLock(calendar.uri), async () => {
		const loaded = await loadCalendar(deps, did, calendar);
		const decision = decideDeclineSubmission(group, actor, {
			submission: first,
			state: loaded.state
		});
		if (!decision.ok) return refusal(decision);
		const text = note?.trim().slice(0, MESSAGE_MAX);
		if (text) {
			const noting = decideNote(group, actor, { submission: first });
			if (!noting.ok) return refusal(noting);
		}
		const recorded = await deps.inboxes.decline({
			submission: uri,
			calendar: calendar.uri,
			group: did,
			by: actor,
			at: deps.now().toISOString(),
			...(text ? { note: text } : {})
		});
		// Declined by another request between the read and the write: the database's key says so.
		if (!recorded) return deny('alreadyAnswered', 'This submission has already been answered.');
		return done({});
	});
}

/** The author deletes their own submission while it waits, inside the calendar's lock so staff
 *  can't accept it in between, and the app forgets the note they sent with it. */
async function withdraw(
	deps: CalendarDeps,
	did: string,
	account: AccountActs | undefined,
	actor: string,
	uri: string
): Promise<ActResult> {
	if (!account || account.did !== actor) {
		return deny('notYou', 'Sign in as yourself to withdraw your submissions.');
	}
	const first = await liveSubmission(deps, uri);
	if (!first) return deny('submissionGone', 'That submission was already withdrawn.');
	if (first.value.calendar.split('/')[2] !== did) {
		return deny('notThisGroup', "That submission isn't to this group's calendar.");
	}
	if (!account.mayWrite(NSID.submission)) {
		return deny(
			'submitPermission',
			'atmo needs permission to change submissions in this account first.'
		);
	}
	const calendar = await findCalendar(deps, did, first.value.calendar);
	if (!calendar) return deny('calendarMissing', "That calendar can't be found.");

	return deps.locks.run(calendarLock(calendar.uri), async () => {
		const submission = await liveSubmission(deps, uri);
		if (!submission) return deny('submissionGone', 'That submission was already withdrawn.');
		const loaded = await loadCalendar(deps, did, calendar);
		const decision = decideWithdrawSubmission(actor, { submission, state: loaded.state });
		if (!decision.ok) return refusal(decision);
		await account.remove(NSID.submission, rkeyOf(uri));
		await deps.index.notify(uri);
		await deps.inboxes.forgetMessage(uri);
		return done({});
	});
}

async function unlist(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	uri: string
): Promise<ActResult> {
	const found = (await listingsOf(deps, did)).find((listing) => listing.uri === uri);
	if (!found) return deny('notListed', "That event isn't listed on this group's calendar.");
	const calendar = await findCalendar(deps, did, found.value.calendar);
	if (!calendar) return deny('calendarMissing', "That calendar can't be found.");
	const { group } = await loadGroup(deps, did, session);

	return deps.locks.run(calendarLock(calendar.uri), async () => {
		const loaded = await loadCalendar(deps, did, calendar);
		const listing = loaded.listings.find((candidate) => candidate.uri === uri);
		if (!listing) return deny('notListed', "That event isn't listed on this group's calendar.");
		const decision = decideUnlist(group, actor, listing);
		if (!decision.ok) return refusal(decision);
		await session.writer.put(NSID.listing, rkeyOf(uri), {
			...listing.value,
			status: UNLISTED,
			updatedAt: deps.now().toISOString()
		});
		return done({ uri });
	});
}

// ---- who may submit ----

/** Gives an account standing on one calendar or all of them, which is a `standing` record in the
 *  group's repo, or withdraws it, which deletes that record. */
async function changeStanding(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'giveStanding' | 'withdrawStanding' }>
): Promise<ActResult> {
	const { group } = await loadGroup(deps, did, session);
	return deps.locks.run(`standing:${did}`, async () => {
		const standing = await standingOf(deps, did);
		if (action.type === 'withdrawStanding') {
			const found = standing.find((given) => given.uri === action.standing);
			if (!found) return deny('standingMissing', "That standing can't be found.");
			const decision = decideChangeStanding(group, actor, found.value);
			if (!decision.ok) return refusal(decision);
			await session.writer.remove(NSID.standing, rkeyOf(found.uri));
			return done({ uri: found.uri });
		}
		if (action.calendar !== undefined && !(await calendarExists(deps, did, action.calendar))) {
			return deny('calendarMissing', "That calendar can't be found.");
		}
		const record = checked(schemas.standing, {
			$type: NSID.standing,
			subject: action.subject,
			...(action.calendar !== undefined ? { calendar: action.calendar } : {}),
			createdAt: deps.now().toISOString()
		});
		if (!record.ok) return deny('invalidStanding', record.reason);
		const decision = decideChangeStanding(group, actor, record.value);
		if (!decision.ok) return refusal(decision);
		if (
			standing.some(
				(given) =>
					given.value.subject === action.subject && given.value.calendar === action.calendar
			)
		) {
			return deny('alreadyStanding', 'That account already has standing there.');
		}
		const uri = await session.writer.create(NSID.standing, deps.tid(), { ...record.value });
		return done({ uri });
	});
}

/** Blocks an account from submitting to any of the group's calendars, or lifts that. The block list
 *  is the app's to hold, never a record, and it is decided as standing for every calendar is:
 *  whoever may say who submits everywhere may say who doesn't. */
async function changeBlock(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'block' | 'unblock' }>
): Promise<ActResult> {
	const { group } = await loadGroup(deps, did, session);
	const now = deps.now().toISOString();
	const decision = decideChangeStanding(group, actor, {
		$type: NSID.standing,
		subject: action.subject,
		createdAt: now
	});
	if (!decision.ok) return refusal(decision);
	if (action.type === 'unblock') await deps.state.unblock(did, action.subject);
	else await deps.state.block({ group: did, subject: action.subject, by: actor, at: now });
	return done({});
}

// ---- who may do what ----

async function changeAccess(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'changeAccess' }>
): Promise<ActResult> {
	if (action.calendar !== undefined && !(await calendarExists(deps, did, action.calendar))) {
		return deny('calendarMissing', "That calendar can't be found.");
	}
	const after = checked(schemas.access, { ...action.after, $type: NSID.access });
	if (!after.ok) return deny('invalidAccess', after.reason);

	return deps.locks.run(`access:${did}`, async () => {
		const { group } = await loadGroup(deps, did, session);
		const before =
			action.calendar === undefined
				? group.access?.group
				: group.access?.calendars?.[action.calendar];
		const decision = decideChangeAccess(group, actor, {
			...(action.calendar !== undefined ? { calendar: action.calendar } : {}),
			...(before ? { before } : {}),
			after: after.value
		});
		if (!decision.ok) return refusal(decision);
		const key = action.calendar === undefined ? 'self' : rkeyOf(action.calendar);
		const uri = await session.writer.put(NSID.access, key, { ...after.value });
		return done({ uri });
	});
}

// ---- invites ----

const NO_MEMBERS_WRITE = deny(
	'invitesUnavailable',
	"Invite links need atmo to add members, which the group's approval doesn't allow. An administrator whose role manages members can approve atmo again."
);

async function createInvite(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	action: Extract<Action, { type: 'createInvite' }>
): Promise<ActResult> {
	if (!session.manageMembers) return NO_MEMBERS_WRITE;
	if (action.calendar !== undefined && !(await calendarExists(deps, did, action.calendar))) {
		return deny('calendarMissing', "That calendar can't be found.");
	}
	const { group } = await loadGroup(deps, did, session);
	const decision = decideCreateInvite(group, actor, {
		roles: action.roles,
		maxUses: action.maxUses,
		for: action.for
	});
	if (!decision.ok) return refusal(decision);
	const now = deps.now();
	const code = newInviteCode();
	const invite = checked(inviteSchema, {
		code,
		roles: action.roles,
		...(action.calendar ? { calendar: action.calendar } : {}),
		createdBy: actor,
		createdAt: now.toISOString(),
		expiresAt: new Date(now.getTime() + action.lifetimeMs).toISOString(),
		maxUses: action.maxUses,
		uses: 0,
		...(action.for?.length ? { for: action.for } : {})
	});
	if (!invite.ok) return deny('invalidInvite', invite.reason);
	const id = crypto.randomUUID();
	await deps.state.addInvite({
		id,
		codeHash: await hashCode(code),
		group: did,
		invite: invite.value
	});
	// The code is shown once, to its maker, and never stored.
	return done({ id, code, expiresAt: invite.value.expiresAt });
}

async function revokeInvite(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	actor: string,
	id: string
): Promise<ActResult> {
	const stored = await deps.state.inviteById(id);
	if (!stored || stored.group !== did) return deny('unknownInvite', "That invite doesn't exist.");
	const { group } = await loadGroup(deps, did, session);
	const decision = decideRevokeInvite(group, actor, stored.invite);
	if (!decision.ok) return refusal(decision);
	await deps.state.revokeInvite(id, actor, deps.now().toISOString());
	return done({});
}

/** At most this many steps of `redemptionStep` in one request: ask to join, then be admitted or
 *  given the roles. */
const MAX_STEPS = 3;

async function redeemInvite(
	deps: CalendarDeps,
	session: VenueSession,
	did: string,
	person: PersonActs | undefined,
	actor: string,
	code: string
): Promise<ActResult> {
	if (!person || person.did !== actor) {
		return deny('notYou', 'Sign in as yourself to use an invite.');
	}
	const found = await deps.state.inviteByHash(await hashCode(code));
	if (!found || found.group !== did) {
		return deny('unknownInvite', "This invite link doesn't work. Check it, or ask for a new one.");
	}

	return deps.locks.run(`invite:${found.id}`, async () => {
		// What `requestJoin` answered in this request, for a sign-in that can't read the request back.
		let asked: 'joined' | 'pending' | null = null;
		for (let step = 0; step < MAX_STEPS; step++) {
			const current = await deps.state.inviteById(found.id);
			if (!current) return deny('unknownInvite', "This invite link doesn't work.");
			const { group, directory } = await loadGroup(deps, did, session);
			const waiting = await person.joinWaiting(did).catch(() => null);
			const next = redemptionStep(current.invite, {
				group,
				redeemer: actor,
				now: deps.now(),
				policy: directory.joinPolicy,
				requested: waiting ?? asked === 'pending'
			});
			if (!next.ok) return refusal(next);

			switch (next.step) {
				case 'addressedInviteNeeded':
					return done({ step: 'addressedInviteNeeded' });
				case 'requestJoin':
					if (asked !== null) {
						// Asked already in this request, and still not let in nor waiting: the host's answer
						// isn't one the steps know.
						return deny('joinStuck', "The group host didn't let you in. Try again shortly.");
					}
					asked = await person.requestJoin(did);
					continue;
				case 'admit':
				case 'assignRoles': {
					if (!session.manageMembers) return NO_MEMBERS_WRITE;
					const roles = next.step === 'admit' ? next.membership.roles : [...next.roles];
					await session.writer.membership(
						actor,
						roles,
						next.step === 'admit' ? 'create' : 'update'
					);
					if (!(await deps.state.useInvite(found.id))) {
						console.warn(`[calendars] ${did}: invite ${found.id} was used up as it was redeemed`);
					}
					await person.confirm(did);
					return done({ step: next.step === 'admit' ? 'admitted' : 'rolesGiven', roles });
				}
			}
		}
		return deny('joinStuck', "The group host didn't let you in. Try again shortly.");
	});
}
