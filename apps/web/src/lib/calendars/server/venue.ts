// A venue as the rules need it: its records read from its own repository, its roles and members
// read as the group, and a calendar's current state. Read fresh for each decision, inside the
// calendar's lock, since the rules are pure and judge only what they are handed.
import * as v from 'valibot';
import {
	decideDeclineSubmission,
	type CalendarState,
	type ListingState
} from 'calendars/calendars';
import type { Group } from 'calendars/group';
import {
	NSID,
	schemas,
	type AccessRecord,
	type CalendarRecord,
	type ListingRecord,
	type Ref,
	type SlotRecord,
	type StandingRecord,
	type SubmissionRecord
} from 'calendars/records';
import type { CalendarDeps, GroupDirectory, Kept, PublicRepos, VenueSession } from './deps';

/** The records that match their lexicon; others are left out, as a reader ignores what it can't
 *  read. */
function valid<T>(refs: Ref<unknown>[], schema: v.GenericSchema<unknown, T>): Ref<T>[] {
	return refs.flatMap((ref) => {
		const parsed = v.safeParse(schema, ref.value);
		return parsed.success ? [{ uri: ref.uri, value: parsed.output }] : [];
	});
}

export function rkeyOf(uri: string): string {
	return uri.split('/').at(-1) ?? '';
}

export function calendarUri(group: string, rkey: string): string {
	return `at://${group}/${NSID.calendar}/${rkey}`;
}

export const parseCalendar = (ref: Ref<unknown>) => valid([ref], schemas.calendar)[0] ?? null;
export const parseSlot = (ref: Ref<unknown>) => valid([ref], schemas.slot)[0] ?? null;
export const parseSubmission = (ref: Ref<unknown>) => valid([ref], schemas.submission)[0] ?? null;

export async function calendarsOf(
	deps: CalendarDeps,
	group: string
): Promise<Ref<CalendarRecord>[]> {
	return valid(await deps.repos.list(group, NSID.calendar), schemas.calendar);
}

export async function slotsOf(
	deps: CalendarDeps,
	group: string,
	calendar?: string
): Promise<Ref<SlotRecord>[]> {
	const slots = valid(await deps.repos.list(group, NSID.slot), schemas.slot);
	return calendar === undefined ? slots : slots.filter((slot) => slot.value.calendar === calendar);
}

export async function listingsOf(
	deps: CalendarDeps,
	group: string,
	calendar?: string
): Promise<Ref<ListingRecord>[]> {
	const listings = valid(await deps.repos.list(group, NSID.listing), schemas.listing);
	return calendar === undefined
		? listings
		: listings.filter((listing) => listing.value.calendar === calendar);
}

/** The group-wide `access` record (key `self`) and each calendar's, by the calendar's URI. */
export async function accessOf(repos: PublicRepos, group: string): Promise<Group['access']> {
	const records = valid(await repos.list(group, NSID.access), schemas.access);
	const calendars: Record<string, AccessRecord> = {};
	let self: AccessRecord | undefined;
	for (const record of records) {
		const key = rkeyOf(record.uri);
		if (key === 'self') self = record.value;
		else calendars[calendarUri(group, key)] = record.value;
	}
	return { ...(self ? { group: self } : {}), calendars };
}

/** The group as the package's rules take it. */
export function groupOf(did: string, directory: GroupDirectory, access: Group['access']): Group {
	return { did, roles: directory.roles, members: directory.members, access };
}

export interface LoadedGroup {
	group: Group;
	directory: GroupDirectory;
}

/** Roles and members through the shared session, and access records from the public repository. */
export async function loadGroup(
	deps: CalendarDeps,
	did: string,
	session: VenueSession
): Promise<LoadedGroup> {
	const [directory, access] = await Promise.all([session.directory(), accessOf(deps.repos, did)]);
	return { group: groupOf(did, directory, access), directory };
}

/** The owner's `standing` records: which accounts may submit to one of its calendars, or to all. */
export async function standingOf(
	deps: CalendarDeps,
	group: string
): Promise<Ref<StandingRecord>[]> {
	return valid(await deps.repos.list(group, NSID.standing), schemas.standing);
}

export interface LoadedCalendar {
	state: CalendarState;
	slots: Ref<SlotRecord>[];
	listings: ListingState[];
	/** The owner's declines, with whether the app holds each. */
	declines: (Kept & { submission: string })[];
}

/** A calendar as the rules judge it: the calendar itself, its listings, each with its event as it
 *  is now, its slots, the submissions to it the index knows of, the owner's standing records, its
 *  declines, read back from submitters' inboxes or held by the app, and its block list. */
export async function loadCalendar(
	deps: CalendarDeps,
	group: string,
	calendar: Ref<CalendarRecord>
): Promise<LoadedCalendar> {
	const [listed, slots, submissions, standing, blocked] = await Promise.all([
		listingsOf(deps, group, calendar.uri),
		slotsOf(deps, group, calendar.uri),
		deps.index.submissionsTo(calendar.uri),
		standingOf(deps, group),
		deps.state.blocked(group)
	]);
	const declines = await deps.inboxes.declined(calendar.uri, submissions);
	const declined = declines.map(({ submission }) => submission);
	const events = await deps.index.events([...new Set(listed.map((l) => l.value.event))]);
	const listings = listed.map((listing) => ({
		...listing,
		event: events.get(listing.value.event) ?? null
	}));
	return {
		state: { calendar, listings, slots, declined, submissions, standing, blocked },
		slots,
		listings,
		declines
	};
}

/** Whether a submission still waits for an answer, as the rules judge it: the owner may decline a
 *  submission only while nothing has answered it, a listing, a decline or an accepted move, so the
 *  rule's answer for the owner itself is this one. */
export function waits(submission: Ref<SubmissionRecord>, state: CalendarState): boolean {
	const owner: Group = { did: state.calendar.uri.split('/')[2] ?? '', roles: {}, members: {} };
	return decideDeclineSubmission(owner, owner.did, { submission, state }).ok;
}

/** A person's own submissions, read from their repository: what is there now, so a page they load
 *  after submitting or withdrawing one shows that change, whether or not the index has heard of it
 *  yet. */
export async function submissionsOf(
	deps: CalendarDeps,
	did: string
): Promise<Ref<SubmissionRecord>[]> {
	return valid(await deps.repos.list(did, NSID.submission), schemas.submission);
}

/** A submission read from its author's repository: what it says now, not what the index last
 *  saw. */
export async function readSubmission(
	deps: CalendarDeps,
	uri: string
): Promise<Ref<SubmissionRecord> | null> {
	const found = await deps.repos.get(uri);
	return found ? parseSubmission(found) : null;
}
