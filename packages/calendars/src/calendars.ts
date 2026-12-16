import { datetime, parseAtUri } from '@saeris/valicon';
import * as v from 'valibot';
import { allow, deny, type Decision, type Refusal } from './decision';
import { tokenOf } from './capabilities';
import { holds, ownedBy, roleCapabilitiesIn, type Group } from './group';
import {
	authorOf,
	EVENT_CANCELLED,
	LISTED,
	NSID,
	SLOT_CLOSED,
	SUBMISSIONS_OPEN,
	SUBMISSIONS_STANDING_ONLY,
	type CalendarRecord,
	type DeclineRecord,
	type EventFacts,
	type ListingRecord,
	type NoteRecord,
	type Ref,
	type SlotRecord,
	type StandingRecord,
	type SubmissionRecord
} from './records';

/**
 * The rules for a calendar's records: the calendar, its slots, submissions, and the listings the owner writes in answer.
 *
 * Each rule is pure. The caller reads the current state (the calendar, its listings, each with its event as it is now, the owner's standing records, and what the application holds for the owner: the submissions it has declined and the accounts it has blocked) and passes it in, and the server serialises writes to a calendar, so two submissions for one slot can't both be checked against a state where it is free.
 *
 * A state is never changed once passed to a rule: the rules derive what every question needs from it once, kept as long as the state object is, and answer every later question about it from that. To ask about a different state, pass a new object.
 */

/** A listing as the rules need it: the record, and its event as it is now, `null` once deleted. */
export interface ListingState extends Ref<ListingRecord> {
	readonly event: EventFacts | null;
}

export interface CalendarState {
	/** The calendar, as read now: who it takes submissions from, and whether its time is exclusive. */
	readonly calendar: Ref<CalendarRecord>;
	/** The calendar's listings. Others in the array are ignored. */
	readonly listings: readonly ListingState[];
	/** The calendar's slots, which say whether each listed event still fits the slot it holds. A listing whose slot isn't among them is treated as out of it. */
	readonly slots?: readonly Ref<SlotRecord>[];
	/**
	 * The URIs of submissions the owner has declined. A decline is never a public record (it would announce a rejection), so the application passes in what it holds, and a declined submission is never answered a second time.
	 */
	readonly declined?: readonly string[];
	/** The submissions to this calendar the application knows of, read from their authors' repositories, so a listed event whose move waits shows as `moveRequested`. Answered and declined ones are ignored. */
	readonly submissions?: readonly Ref<SubmissionRecord>[];
	/** The owner's `standing` records. Any not written by the calendar's owner are ignored. */
	readonly standing?: readonly Ref<StandingRecord>[];
	/** The DIDs of accounts the owner has blocked from submitting. Never a record: the application holds the list, as it holds declines. */
	readonly blocked?: readonly string[];
}

const rkeyOf = (uri: string): string => parseAtUri(uri)?.rkey ?? '';

/**
 * Whether a listing counts in `state`: it names the calendar the state describes, and it is the owner's word, a record, with a key, written in the repository of the owner of that calendar. Anyone can write a record shaped like a listing in their own repository, so one written anywhere else counts for nothing, however the caller came by it: it holds no slot, shows nothing, answers nothing and takes no time. Nor does one whose URI names no record, which has no key to be ordered by. A listing of another calendar is judged only by a state of that calendar, whose exclusivity applies to it.
 */
const counts = (listing: ListingState, state: CalendarState): boolean =>
	countsFor(listing, state.calendar.uri, authorOf(state.calendar.uri));

const countsFor = (listing: ListingState, calendar: string, owner: string | undefined): boolean => {
	if (listing.value.calendar !== calendar) {
		return false;
	}

	const { key, author } = listingAddress(listing);

	return key !== undefined && author !== undefined && author === owner;
};

/** What the rules read off a record's URIs: its record key and author, and the key and author of the record it names (a listing's submission, a submission's event). */
interface Address {
	readonly key?: string;
	readonly author?: string;
	readonly names?: { readonly key: string; readonly author?: string };
}

/** Each record's `Address`, read once per record object: a record is never changed once passed, so a state advanced from another (`decideAcceptSeries`) reads no URI again. */
const addresses = new WeakMap<object, Address>();

const addressOf = (record: { readonly uri: string }, names?: string): Address => {
	let address = addresses.get(record);

	if (address === undefined) {
		address = {
			key: parseAtUri(record.uri)?.rkey,
			author: authorOf(record.uri),
			...(names === undefined ? {} : { names: { key: rkeyOf(names), author: authorOf(names) } })
		};
		addresses.set(record, address);
	}

	return address;
};

const listingAddress = (listing: ListingState): Address =>
	addressOf(listing, listing.value.submission);

const submissionAddress = (submission: Ref<SubmissionRecord>): Address =>
	addressOf(submission, submission.value.event);

const DATETIME = v.pipe(v.string(), datetime());

/** A time in milliseconds, or `NaN` for anything but a Lexicon datetime. A time without an offset would be read in the server's own time zone, so one event would fit a slot on one server and not another: it counts as no time at all, and is refused as a missing time is. */
const time = (value: string | undefined): number =>
	v.is(DATETIME, value) ? Date.parse(value) : Number.NaN;

/** A span of time with a start and an end, as events, slots and the time a listing confirmed have. */
interface Span {
	readonly startsAt?: string;
	readonly endsAt?: string;
}

/** A span's start and end in milliseconds, each `NaN` where it has no time. */
type Times = readonly [starts: number, ends: number];

const timesOf = (span: Span): Times => [time(span.startsAt), time(span.endsAt)];

/** The times of each span the index reads (an event, a slot, a listing's confirmed time), parsed once per record object, which is never changed once passed. */
const spans = new WeakMap<Span, Times>();

const timesOnce = (span: Span): Times => {
	let times = spans.get(span);

	if (times === undefined) {
		times = timesOf(span);
		spans.set(span, times);
	}

	return times;
};

const fitsIn = ([starts, ends]: Times, [from, to]: Times): boolean =>
	Number.isFinite(starts) && Number.isFinite(ends) && starts < ends && starts >= from && ends <= to;

/** Whether an event's current times lie within a slot, or another span. An event without both times never fits. */
export const fits = (event: EventFacts, slot: Span): boolean =>
	fitsIn(timesOf(event), timesOf(slot));

/** How many of `sorted`, ascending, are less than `value`. */
const countBelow = (sorted: readonly number[], value: number): number => {
	let [low, high] = [0, sorted.length];

	while (low < high) {
		const middle = (low + high) >>> 1;

		if (sorted[middle]! < value) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}

	return low;
};

/** The time one listing takes on an exclusive calendar (`derive`). */
interface Taking {
	readonly event: string;
	readonly starts: number;
	readonly ends: number;
}

/**
 * What every question about one state needs, derived from it once (`indexOf`) and answered from here, so no question re-reads every listing. The state's listings are grouped by the event, slot and submission each names when the index is made; each answer (who holds a slot, which listing an event is listed by, which listing answers a submission, how every listing stands) is derived from its group the first time it is asked and kept, so a server that asks one question of a state it has just read reads only the listings that question concerns.
 */
interface Index {
	/** The calendar the state describes, and its owner. */
	readonly calendar: string;
	readonly owner: string | undefined;
	/** The state's listings naming its calendar, one per URI; whether each counts (`counts`) is read when a question needs it. */
	readonly listings: readonly ListingState[];
	readonly byEvent: ReadonlyMap<string, readonly ListingState[]>;
	readonly bySlot: ReadonlyMap<string, readonly ListingState[]>;
	readonly bySubmission: ReadonlyMap<string, readonly ListingState[]>;
	readonly declined: ReadonlySet<string>;
	/** The state's slots, by URI. */
	readonly slots: ReadonlyMap<string, Ref<SlotRecord>>;
	/** Answers derived so far: by event, the listing it is listed by; by slot, its holder; by submission, the listing answering it; by event and author (`latestKey`), the highest record key of that author's submissions of the event that a listing names. */
	readonly current: Map<string, ListingState | undefined>;
	readonly holders: Map<string, ListingState | undefined>;
	readonly answers: Map<string, ListingState | undefined>;
	readonly latest: Map<string, string | undefined>;
	/** How each listing stands, and the time each takes, derived when first asked. */
	derived: Derived | undefined;
}

interface Derived {
	/** Each listing's view (`viewOf`). */
	readonly views: ReadonlyMap<ListingState, ListingView>;
	/** On an exclusive calendar, when each time a listing takes starts, ascending, and for each prefix of them the time that ends last and the one that ends next to last, for `checkTime`. Only an event's current listing takes time, so those two are never one event's. */
	readonly starts: readonly number[];
	readonly last: readonly Taking[];
	readonly nextToLast: readonly (Taking | undefined)[];
}

/** The derived index of each state a rule has been given, kept exactly as long as the state, so nothing has to be disposed. A state is never changed once passed (see the README), so its index never goes stale. */
const indexes = new WeakMap<CalendarState, Index>();

const indexOf = (state: CalendarState): Index => {
	const known = indexes.get(state);

	if (known) {
		return known;
	}

	const calendar = state.calendar.uri;
	const seen = new Set<string>();
	const listings = state.listings.filter(
		(listing) =>
			listing.value.calendar === calendar && !seen.has(listing.uri) && seen.add(listing.uri)
	);
	const group = (by: (listing: ListingState) => string | undefined) => {
		const groups = new Map<string, ListingState[]>();

		for (const listing of listings) {
			const key = by(listing);

			if (key !== undefined) {
				const found = groups.get(key);

				if (found) {
					found.push(listing);
				} else {
					groups.set(key, [listing]);
				}
			}
		}

		return groups;
	};
	const slots = new Map<string, Ref<SlotRecord>>();

	for (const slot of state.slots ?? []) {
		if (!slots.has(slot.uri)) {
			slots.set(slot.uri, slot);
		}
	}

	const index: Index = {
		calendar,
		owner: authorOf(calendar),
		listings,
		byEvent: group((listing) => listing.value.event),
		bySlot: group((listing) => listing.value.slot),
		bySubmission: group((listing) => listing.value.submission),
		declined: new Set(state.declined),
		slots,
		current: new Map(),
		holders: new Map(),
		answers: new Map(),
		latest: new Map(),
		derived: undefined
	};

	indexes.set(state, index);

	return index;
};

/** `cache`'s answer for `key`, derived by `find` the first time it is asked. */
const once = <T>(cache: Map<string, T>, key: string, find: () => T): T => {
	if (!cache.has(key)) {
		cache.set(key, find());
	}

	return cache.get(key) as T;
};

const countsIn = (index: Index, listing: ListingState): boolean =>
	countsFor(listing, index.calendar, index.owner);

/**
 * Whether listing `a` comes before `b` in the order every reader breaks ties by: by record key, which for the TIDs listings are keyed by is the order they were written in, then by the whole URI, so no two listings tie and no answer depends on the order the caller read them in.
 */
const before = (a: ListingState, b: ListingState): boolean => {
	const [first, second] = [listingAddress(a).key ?? '', listingAddress(b).key ?? ''];

	return first < second || (first === second && a.uri < b.uri);
};

/** The first of `listings` in the order `before` decides. */
const firstOf = (listings: readonly ListingState[]): ListingState | undefined =>
	listings.reduce<ListingState | undefined>(
		(first, listing) => (first === undefined || before(listing, first) ? listing : first),
		undefined
	);

/**
 * The listing by which `event` is on the calendar: of its `#listed` listings that count, the first in the order. An event is listed at most once on a calendar; if two apps writing at once, or a listing made by hand, left two, every reader takes this one, and the other holds no slot, takes no time and is never shown (`listedTwice`).
 */
const currentOf = (index: Index, event: string): ListingState | undefined =>
	once(index.current, event, () =>
		firstOf(
			(index.byEvent.get(event) ?? []).filter(
				(listing) => listing.value.status === LISTED && countsIn(index, listing)
			)
		)
	);

/** The holder of a slot (`holderOf`): the first listing in it whose event still exists, by which its event is on the calendar. */
const holderIn = (index: Index, slot: string): ListingState | undefined =>
	once(index.holders, slot, () =>
		firstOf(
			(index.bySlot.get(slot) ?? []).filter(
				(listing) =>
					listing.value.status === LISTED &&
					listing.event !== null &&
					currentOf(index, listing.value.event) === listing
			)
		)
	);

/** The first listing that counts naming a submission. */
const answerOf = (index: Index, submission: string): ListingState | undefined =>
	once(index.answers, submission, () =>
		firstOf((index.bySubmission.get(submission) ?? []).filter((l) => countsIn(index, l)))
	);

const latestKey = (event: string, author: string | undefined): string => `${event} ${author ?? ''}`;

/**
 * Whether a listing answers a submission: it names the submission, or a later submission of the same event by the same author, as accepting a move replaces the submission a listing names. So once a move is accepted, the submission it replaced waits for nothing.
 */
const isListingAnswer = (index: Index, submission: Ref<SubmissionRecord>): boolean => {
	const { calendar, event } = submission.value;

	if (calendar !== index.calendar) {
		return false;
	}

	if (answerOf(index, submission.uri) !== undefined) {
		return true;
	}

	const { key, author } = submissionAddress(submission);
	const latest = once(index.latest, latestKey(event, author), () =>
		(index.byEvent.get(event) ?? []).reduce<string | undefined>((highest, listing) => {
			const names = listingAddress(listing).names;

			return names !== undefined &&
				names.author === author &&
				countsIn(index, listing) &&
				(highest === undefined || names.key > highest)
				? names.key
				: highest;
		}, undefined)
	);

	return latest !== undefined && latest > (key ?? '');
};

/** Whether the owner has answered a submission: declined it, or answered it with a listing. */
const isAnswered = (index: Index, submission: Ref<SubmissionRecord>): boolean =>
	index.declined.has(submission.uri) || isListingAnswer(index, submission);

/**
 * The listing holding a slot, if any: one listed in it whose event still exists, and by which that event is on the calendar. An event moved out of the slot keeps holding it until staff unlist it, so a host can't lose a slot by nudging a time, and nobody else can take it while that's sorted out. A deleted event frees the slot.
 *
 * If two listings would hold one slot, as two apps writing at once or a listing made by hand can leave, the one with the lower record key holds it: for the TIDs listings are keyed by, the one written first. Every reader decides who holds a slot through this function, so no two disagree.
 */
export const holderOf = (state: CalendarState, slot: string): ListingState | undefined =>
	holderIn(indexOf(state), slot);

/** How a listing stands now, which its stored status alone can't say. */
export type ListingView =
	/** On the calendar. */
	| 'listed'
	/** Listed, but its event no longer fits its slot, and no move of it waits: hidden from the public calendar, still holding the slot, and shown to staff to sort out. */
	| 'outOfSlot'
	/** Listed without a slot, but its event has left the time the listing confirmed, and no move of it waits: hidden from the public calendar, still holding that time, and shown to staff to sort out. */
	| 'outOfTime'
	/** Listed, its event moved out of its slot or the time it confirmed, and the author's submission asking for the new time waits for staff: hidden from the public at the time nobody has agreed to, still holding the old one. */
	| 'moveRequested'
	/** Listed in a slot another listing holds (`holderOf`): hidden, and shown to staff to unlist one. */
	| 'slotHeldByAnother'
	/** On an exclusive calendar, listed at a time another listed event with a lower record key takes: hidden, and shown to staff to unlist one. */
	| 'overlapsAnother'
	/** Its event is listed on the calendar by another listing with a lower record key: hidden, holding nothing, and shown to staff to unlist one. */
	| 'listedTwice'
	/** Listed, but its event was deleted: hidden, and the slot is free. */
	| 'eventGone'
	/** Taken off, or a status this package doesn't know. */
	| 'notListed';

/** The time a listing confirmed: its slot's span, or without a slot the `startsAt` and `endsAt` it records, if it records both. */
const confirmedOf = (index: Index, listing: ListingState): Times | undefined => {
	const { slot, startsAt, endsAt } = listing.value;

	if (slot !== undefined) {
		const found = index.slots.get(slot);

		return found && timesOnce(found.value);
	}

	return startsAt !== undefined && endsAt !== undefined ? timesOnce(listing.value) : undefined;
};

/** How a listing that counts stands by its own slot, or the time it confirmed, before any overlap with others is weighed. */
const placed = (index: Index, moving: ReadonlySet<string>, listing: ListingState): ListingView => {
	const { status, event, slot } = listing.value;

	if (status !== LISTED) {
		return 'notListed';
	}

	if (listing.event === null) {
		return 'eventGone';
	}

	if (currentOf(index, event) !== listing) {
		return 'listedTwice';
	}

	if (slot !== undefined && holderIn(index, slot) !== listing) {
		return 'slotHeldByAnother';
	}

	const confirmed = confirmedOf(index, listing);

	// Without a slot, a listing that records no time confirmed none, as listings written before they recorded one: its event shows at whatever time it has.
	if (slot === undefined && confirmed === undefined) {
		return 'listed';
	}

	if (confirmed && fitsIn(timesOnce(listing.event), confirmed)) {
		return 'listed';
	}

	return moving.has(event) ? 'moveRequested' : slot === undefined ? 'outOfTime' : 'outOfSlot';
};

/**
 * How every listing in a state stands, and on an exclusive calendar the time each takes: its event's, while it is listed where it fits; the whole time it confirmed (its slot's span, or the time it records), while its event has moved out of it, since the owner agreed to that and not to the new time; otherwise none.
 *
 * On an exclusive calendar, a listed event that overlaps the time a listing before it takes is `overlapsAnother`: the listings are weighed in order, each against the latest end of the times taken by those before it that start before it ends.
 */
const derive = (index: Index, state: CalendarState): Derived => {
	// The events whose author has asked to move them: a submission of the event to the calendar, by its author, that nothing has answered.
	const moving = new Set(
		(state.submissions ?? [])
			.filter((submission) => {
				const { author, names } = submissionAddress(submission);

				return (
					submission.value.calendar === index.calendar &&
					author === names?.author &&
					!isAnswered(index, submission)
				);
			})
			.map((submission) => submission.value.event)
	);
	// The listings that count, in the order every reader breaks ties by.
	const ordered = index.listings
		.filter((listing) => countsIn(index, listing))
		.map((listing) => ({ listing, key: listingAddress(listing).key ?? '' }))
		.sort((a, b) =>
			a.key !== b.key ? (a.key < b.key ? -1 : 1) : a.listing.uri < b.listing.uri ? -1 : 1
		)
		.map(({ listing }) => listing);
	const all = ordered.map((listing) => {
		const view = placed(index, moving, listing);
		const times =
			view === 'listed'
				? timesOnce(listing.event!)
				: view === 'outOfSlot' || view === 'outOfTime' || view === 'moveRequested'
					? confirmedOf(index, listing)
					: undefined;

		return { listing, view, times };
	});
	const views = new Map(all.map(({ listing, view }) => [listing, view]));

	if (state.calendar.value.exclusive !== true) {
		return { views, starts: [], last: [], nextToLast: [] };
	}

	const taken = all
		.flatMap(({ listing, times }) =>
			times && Number.isFinite(times[0]) && Number.isFinite(times[1])
				? [{ event: listing.value.event, starts: times[0], ends: times[1] }]
				: []
		)
		.sort((a, b) => a.starts - b.starts);
	const starts = taken.map((taking) => taking.starts);
	// A Fenwick tree over the starts: the latest end of the times inserted so far, by how many starts precede.
	const tree = Array<number>(starts.length + 1).fill(Number.NEGATIVE_INFINITY);

	for (const { listing, view, times } of all) {
		if (view === 'listed' && times && Number.isFinite(times[0]) && Number.isFinite(times[1])) {
			let reach = Number.NEGATIVE_INFINITY;

			for (let at = countBelow(starts, times[1]); at > 0; at -= at & -at) {
				reach = Math.max(reach, tree[at]!);
			}

			if (reach > times[0]) {
				views.set(listing, 'overlapsAnother');
			}
		}

		if (times && Number.isFinite(times[0]) && Number.isFinite(times[1])) {
			for (let at = countBelow(starts, times[0]) + 1; at <= starts.length; at += at & -at) {
				tree[at] = Math.max(tree[at]!, times[1]);
			}
		}
	}

	const last: Taking[] = [];
	const nextToLast: (Taking | undefined)[] = [];
	let [first, second]: [Taking | undefined, Taking | undefined] = [undefined, undefined];

	for (const taking of taken) {
		if (first === undefined || taking.ends > first.ends) {
			[first, second] = [taking, first];
		} else if (second === undefined || taking.ends > second.ends) {
			second = taking;
		}

		last.push(first);
		nextToLast.push(second);
	}

	return { views, starts, last, nextToLast };
};

const derivedOf = (state: CalendarState): Derived => {
	const index = indexOf(state);

	index.derived ??= derive(index, state);

	return index.derived;
};

/**
 * How a listing stands now, which its stored status alone can't say. The slots it reads are `state.slots`. A listing that doesn't count in the state (`counts`) is `notListed`; one the state leaves out, or holds another copy of, is judged as the record at its URI.
 *
 * On an exclusive calendar, if a listed event overlaps the time a listing with a lower record key takes, as two apps writing at once can leave them, the one with the lower key is shown and the other is `overlapsAnother`, by the reasoning `holderOf` uses for slots. A listing takes the time `derive` says, the same time `checkTime` refuses to anyone else: its event's while listed where it fits, the whole time it confirmed while its event is out of it. So an event its host moved onto another's time never hides that one, and the time it was confirmed for stays its own.
 */
export const viewOf = (listing: ListingState, state: CalendarState): ListingView => {
	const known = derivedOf(state).views.get(listing);

	if (known !== undefined) {
		return known;
	}

	return counts(listing, state)
		? viewOf(listing, {
				...state,
				listings: [listing, ...state.listings.filter((other) => other.uri !== listing.uri)]
			})
		: 'notListed';
};

/**
 * Whether a listing's event has changed since the owner listed it: the listing records the CID it approved (`eventCid`) and the event's current CID differs. Without both there is nothing to compare, and it says no. A change alone doesn't hide the event; this is for staff to see that what is shown is not what they approved.
 */
export const changedSinceListed = (listing: ListingState): boolean =>
	listing.value.eventCid !== undefined &&
	listing.event?.cid !== undefined &&
	listing.event.cid !== listing.value.eventCid;

/** Whether the public calendar shows a listing. */
export const isShown = (listing: ListingState, state: CalendarState): boolean =>
	viewOf(listing, state) === 'listed';

/**
 * On an exclusive calendar, whether `event` may be listed at its time: it must say when it starts and ends, and overlap no time another listing takes (`derive`). Its own listing, if it has one, doesn't count, so an event never collides with itself.
 */
const checkTime = (state: CalendarState, event: EventFacts): Refusal | undefined => {
	if (state.calendar.value.exclusive !== true) {
		return undefined;
	}

	const [starts, ends] = timesOf(event);

	if (!(starts < ends)) {
		return deny(
			'needsTimes',
			"Give the event a start and an end time so it can be checked against the calendar's other events."
		);
	}

	// Of the times that start before the event ends, the one that ends last, not counting the event's own: only its own listing takes time for it.
	const { starts: from, last, nextToLast } = derivedOf(state);
	const before = countBelow(from, ends);
	const latest = before === 0 ? undefined : last[before - 1];
	const other = latest?.event === event.uri ? nextToLast[before - 1] : latest;

	return other !== undefined && other.ends > starts
		? deny('timeTaken', 'Another event on this calendar already takes some of that time.')
		: undefined;
};

// The calendar itself.

/** The record key no calendar may have: `access/self` applies to every calendar, so a calendar keyed `self` would make its own access record everyone's. */
export const RESERVED_CALENDAR_KEY = 'self';

const reservedKey = (): Refusal =>
	deny(
		'reservedKey',
		'A calendar can\'t use the key "self": that key means every calendar in the group\'s access settings.'
	);

/** Whether `actor` may create a calendar at record key `key`. */
export const decideCreateCalendar = (group: Group, actor: string, key: string): Decision => {
	if (!holds(group, actor, 'createCalendar')) {
		return deny('cannotCreateCalendar', "You can't create calendars for this group.");
	}

	return key === RESERVED_CALENDAR_KEY ? reservedKey() : allow;
};

/** Whether a calendar's URI has the record key no calendar may have. */
export const hasReservedKey = (calendar: string): boolean =>
	rkeyOf(calendar) === RESERVED_CALENDAR_KEY;

export const decideEditCalendar = (group: Group, actor: string, calendar: string): Decision => {
	if (!ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	return holds(group, actor, 'editCalendar', calendar)
		? allow
		: deny('cannotEditCalendar', "You can't change this calendar's details.");
};

/** Deleting a calendar takes every slot and listing with it, so it's group-wide, like creating one. */
export const decideDeleteCalendar = (group: Group, actor: string, calendar: string): Decision => {
	if (!ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	return holds(group, actor, 'createCalendar')
		? allow
		: deny('cannotDeleteCalendar', "You can't delete this group's calendars.");
};

// Slots.

export type SlotChange =
	| { readonly action: 'create'; readonly next: SlotRecord }
	| { readonly action: 'update'; readonly slot: Ref<SlotRecord>; readonly next: SlotRecord }
	| { readonly action: 'delete'; readonly slot: Ref<SlotRecord> };

/**
 * Whether `actor` may add, change or remove a slot. A new slot must be in the future; no slot may
 * end before it starts or move to another calendar. A slot holding a listed event can't be removed,
 * or changed so the event no longer fits: unlist the event first, so a host never finds their event
 * quietly off the calendar.
 */
export const decideSlotChange = (
	group: Group,
	actor: string,
	calendar: string,
	change: SlotChange,
	state: CalendarState,
	now: Date
): Decision => {
	if (!ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	if (!holds(group, actor, 'manageSlots', calendar)) {
		return deny('cannotManageSlots', "You can't manage this calendar's slots.");
	}

	if (change.action !== 'create' && change.slot.value.calendar !== calendar) {
		return deny('wrongCalendar', "That slot isn't in this calendar.");
	}

	if (change.action !== 'delete') {
		const { next } = change;

		if (next.calendar !== calendar) {
			return deny('wrongCalendar', "A slot can't move to another calendar.");
		}

		if (!(time(next.startsAt) < time(next.endsAt))) {
			return deny('endsBeforeStart', 'A slot has to end after it starts.');
		}

		if (change.action === 'create' && !(time(next.startsAt) > now.getTime())) {
			return deny('slotInPast', 'A new slot has to start in the future.');
		}
	}

	if (change.action === 'create') {
		return allow;
	}

	const holder = holderOf(state, change.slot.uri);

	if (holder?.event && change.action === 'delete') {
		return deny('slotHeld', 'An event is listed in this slot. Unlist it before removing the slot.');
	}

	if (
		holder?.event &&
		change.action === 'update' &&
		fits(holder.event, change.slot.value) &&
		!fits(holder.event, change.next)
	) {
		return deny(
			'heldEventWouldNotFit',
			'The event listed in this slot would no longer fit. Unlist it, or keep its time inside the slot.'
		);
	}

	return allow;
};

// Who may submit.

/** Whether the calendar's owner has given `account` standing on it: a standing record the owner wrote, for this calendar or for all of the owner's calendars. */
const hasStanding = (state: CalendarState, account: string): boolean => {
	const { uri } = state.calendar;

	return (state.standing ?? []).some(
		(given) =>
			authorOf(given.uri) === authorOf(uri) &&
			given.value.subject === account &&
			(given.value.calendar === undefined || given.value.calendar === uri)
	);
};

/**
 * Whether `account`, a person or a group, may submit its own events to the calendar in `state` at all: by the calendar's submissions policy (open to any account, open to accounts with standing, or closed, which is also what an unknown or missing policy means), the owner's standing records, and the owner's block list. The account is never a member of anything for this: membership of the owner's group gives nothing, since staff list events directly (`decideListEvent`).
 *
 * A blocked account is refused in the words given to an account without standing, so the refusal never says "blocked"; on an open calendar it still tells the account it may not submit, which no wording can avoid.
 */
export const decideSubmitter = (account: string | undefined, state: CalendarState): Decision => {
	const policy = state.calendar.value.submissions;

	if (policy !== SUBMISSIONS_OPEN && policy !== SUBMISSIONS_STANDING_ONLY) {
		return deny('submissionsClosed', "This calendar isn't taking submissions.");
	}

	return account === undefined ||
		(state.blocked ?? []).includes(account) ||
		(policy === SUBMISSIONS_STANDING_ONLY && !hasStanding(state, account))
		? deny('cannotSubmit', "You can't submit events to this calendar.")
		: allow;
};

/**
 * Whether `actor` may give an account standing, or withdraw it, which is writing or deleting `standing`: whoever answers the submissions of the calendar it names, and for all of the owner's calendars, only whoever answers submissions on every calendar, since it reaches calendars made later too.
 */
export const decideChangeStanding = (
	group: Group,
	actor: string,
	standing: StandingRecord
): Decision => {
	const { calendar } = standing;

	if (calendar !== undefined && !ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	return holds(group, actor, 'manageListings', calendar)
		? allow
		: deny(
				'cannotManageListings',
				calendar === undefined
					? "You can't say who may submit to every calendar of this group."
					: "You can't say who may submit to this calendar."
			);
};

// Submissions and listings.

export interface SubmissionInput {
	readonly submission: Ref<SubmissionRecord>;
	/** The slot the submission names, as read now: `null` if it names one that can't be found. Ignored when it names none. */
	readonly slot?: Ref<SlotRecord> | null;
	/** The submitted event as it is now, `null` if it can't be found. */
	readonly event: EventFacts | null;
	readonly state: CalendarState;
	readonly now: Date;
}

/** The listing by which `event` is on `calendar` (`Index.current`), if the state is that calendar's. */
const currentListing = (
	state: CalendarState,
	calendar: string,
	event: string
): ListingState | undefined =>
	calendar === state.calendar.uri ? currentOf(indexOf(state), event) : undefined;

/** The slot rules, which apply only when a submission names a slot. */
const checkSlot = (
	group: Group,
	input: SubmissionInput,
	slotUri: string,
	event: EventFacts
): Refusal | undefined => {
	const { submission, slot, state, now } = input;

	if (!slot) {
		return deny('slotMissing', "The slot this asks for can't be found.");
	}

	if (slot.uri !== slotUri) {
		return deny('wrongSlot', 'That submission is for a different slot.');
	}

	if (!ownedBy(group, slot.uri) || slot.value.calendar !== submission.value.calendar) {
		return deny('slotNotInCalendar', "That slot isn't on the calendar this was submitted to.");
	}

	if (slot.value.status === SLOT_CLOSED) {
		return deny('slotClosed', "This slot isn't taking submissions.");
	}

	if (!(time(slot.value.startsAt) > now.getTime())) {
		return deny('slotPast', 'This slot has already started.');
	}

	if (!fits(event, slot.value)) {
		return deny(
			'doesNotFit',
			Number.isFinite(time(event.startsAt)) && Number.isFinite(time(event.endsAt))
				? "The event's time doesn't fit inside the slot."
				: 'Give the event a start and an end time so it can be checked against the slot.'
		);
	}

	const holder = holderOf(state, slot.uri);

	// The event's own listing may hold it: a host who moved out of a slot may ask for it back.
	return holder && holder.value.event !== event.uri
		? deny('slotTaken', 'Another event already holds this slot.')
		: undefined;
};

/**
 * Everything a submission must meet to be accepted, whoever accepts it. With or without a slot: the calendar is this group's, it takes submissions from this account (`decideSubmitter`), the event exists and is theirs and is not cancelled, the submission hasn't been answered, and on an exclusive calendar the event's time is free. With a slot, also the slot rules. An event already listed may be submitted again: that is how its author asks to move it.
 */
const checkSubmission = (group: Group, input: SubmissionInput): Refusal | undefined => {
	const { submission, event, state } = input;
	const { calendar, slot } = submission.value;
	const submitter = authorOf(submission.uri);

	if (!ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	if (state.calendar.uri !== calendar) {
		return deny('wrongCalendar', 'That submission is for a different calendar.');
	}

	const may = decideSubmitter(submitter, state);

	if (!may.ok) {
		return may;
	}

	if (!event || event.uri !== submission.value.event) {
		return deny('eventMissing', "The submitted event can't be found.");
	}

	// No one submits someone else's event: a booking agent authors the event themselves, so the calendar never lists an event on the strength of a record its author didn't write.
	if (authorOf(event.uri) !== submitter) {
		return deny('notYourEvent', 'You can only submit an event you created.');
	}

	if (event.status === EVENT_CANCELLED) {
		return deny('eventCancelled', 'That event is cancelled.');
	}

	if (isAnswered(indexOf(state), submission)) {
		return deny('alreadyAnswered', 'This submission has already been answered.');
	}

	return (
		(slot === undefined ? undefined : checkSlot(group, input, slot, event)) ??
		checkTime(state, event)
	);
};

/**
 * Whether an event may be submitted to a calendar at all now, whatever slot it would ask for: not while another submission of it to that calendar still waits. An event already listed there may be: a new submission is how its author asks to move it. `submitted` is the submitter's own submissions, read from their repository, so one they have just sent or withdrawn counts as it is.
 *
 * One waiting submission per event per calendar, so staff never weigh the same event twice, and a host can't hold two slots' worth of requests for one event. Asking for a different slot means withdrawing the waiting one and asking again: simpler than changing the slot a submission asks for, which would change a request staff may already be weighing, and leave a declined one declined under a new question.
 *
 * A declined submission blocks a new one exactly as a waiting one does, in the same words: the owner may hold its declines in the app and tell nobody, and then the refusal must give nothing away. Its author withdraws it like any waiting one (`decideWithdrawSubmission`), and then may submit again. One that a listing answered and staff took off again no longer waits, so the event may be submitted anew.
 */
export const decideSubmitEvent = (input: {
	readonly calendar: string;
	readonly event: string;
	readonly submitted: readonly Ref<SubmissionRecord>[];
	readonly state: CalendarState;
}): Decision => {
	const { calendar, event, submitted, state } = input;
	const waiting = submitted.some(
		(other) =>
			other.value.calendar === calendar &&
			other.value.event === event &&
			!isListingAnswer(indexOf(state), other)
	);

	return waiting
		? deny(
				'alreadyWaiting',
				'This event is already waiting for an answer from this calendar. To ask again, or for another slot, withdraw that request first.'
			)
		: allow;
};

/** A submission as it arrives, with the submitter's other submissions as `decideSubmitEvent` takes them. */
export interface NewSubmissionInput extends SubmissionInput {
	readonly submitted: readonly Ref<SubmissionRecord>[];
}

/**
 * Whether a submission is taken when it arrives, for staff to decide: nothing is accepted at once, whoever submits. A pending submission has no record of its own beyond the submission: it is pending while no listing answers it and the owner hasn't declined it. Besides everything `decideAcceptSubmission` checks, the event mustn't already wait on this calendar (`decideSubmitEvent`).
 */
export const decideSubmission = (group: Group, input: NewSubmissionInput): Decision => {
	const refusal = checkSubmission(group, input);

	if (refusal) {
		return refusal;
	}

	const { submission } = input;
	const again = decideSubmitEvent({
		calendar: submission.value.calendar,
		event: submission.value.event,
		submitted: input.submitted.filter((other) => other.uri !== submission.uri),
		state: input.state
	});

	return again;
};

export type AcceptDecision = Decision<{
	/** The listing to update, when the event is already listed: accepting a move rewrites that listing's slot and submission, so the event is never listed twice. Without it, write a new listing. */
	readonly updates?: string;
}>;

/** Whether `actor` may accept a pending submission: staff, and the submission still meets every rule, including the calendar's policy and the submitter's standing as they are now. */
export const decideAcceptSubmission = (
	group: Group,
	actor: string,
	input: SubmissionInput
): AcceptDecision => {
	const { submission, state } = input;

	if (!holds(group, actor, 'manageListings', submission.value.calendar)) {
		return deny('cannotManageListings', "You can't answer submissions to this calendar.");
	}

	const refusal = checkSubmission(group, input);

	if (refusal) {
		return refusal;
	}

	const current = currentListing(state, submission.value.calendar, submission.value.event);

	return current ? { ok: true, updates: current.uri } : allow;
};

// Series.

/** A submission in a series, with what `decideAcceptSubmission` reads for it. */
export type SeriesItem = Omit<SubmissionInput, 'state' | 'now'>;

/**
 * Submissions grouped into the series their authors made them in: by author, calendar and `series`, each group in the order it was made (by record key), and the groups in the order they began. A submission without a series is a group of its own. A recurring booking is several real events, each with its own submission, since the event lexicon has no recurrence, and this is how staff see them as one request.
 */
export const groupSeries = (
	submissions: readonly Ref<SubmissionRecord>[]
): Ref<SubmissionRecord>[][] => {
	const groups = new Map<string, Ref<SubmissionRecord>[]>();

	for (const submission of [...submissions].sort((a, b) =>
		rkeyOf(a.uri) < rkeyOf(b.uri) ? -1 : rkeyOf(a.uri) > rkeyOf(b.uri) ? 1 : 0
	)) {
		const { calendar, series } = submission.value;
		const key =
			series === undefined
				? submission.uri
				: JSON.stringify([authorOf(submission.uri), calendar, series]);

		groups.set(key, [...(groups.get(key) ?? []), submission]);
	}

	return [...groups.values()];
};

/** `state` as it will be once `item` is listed: the listing it `updates` rewritten, or a new one, keyed after every TID, so it never takes a slot from one written before it. */
const withListed = (
	group: Group,
	state: CalendarState,
	item: SeriesItem,
	updates: string | undefined,
	index: number,
	now: Date
): CalendarState => {
	const { submission, slot, event } = item;
	// What the application writes: the slot, the submission, and the time it confirms.
	const answer = {
		slot: submission.value.slot,
		submission: submission.uri,
		startsAt: event?.startsAt,
		endsAt: event?.endsAt
	};
	const listings =
		updates === undefined
			? [
					...state.listings,
					{
						uri: `at://${group.did}/${NSID.listing}/~${index}`,
						value: {
							$type: NSID.listing,
							calendar: submission.value.calendar,
							event: submission.value.event,
							status: LISTED,
							...answer,
							createdAt: now.toISOString()
						},
						event
					}
				]
			: state.listings.map((listing) =>
					listing.uri === updates
						? { ...listing, value: { ...listing.value, ...answer }, event }
						: listing
				);
	const known = !slot || (state.slots ?? []).some((other) => other.uri === slot.uri);

	return { ...state, listings, ...(known ? {} : { slots: [...(state.slots ?? []), slot] }) };
};

/**
 * Answers the submissions of a series that staff accept, in order, each against the state as it will be once those before it are listed, so two events in one series are never given one slot, nor overlapping time on an exclusive calendar. Staff pass only the ones they accept and decline the others one by one (`decideDeclineSubmission`); one that is refused takes nothing from those after it. Each answer is what `decideAcceptSubmission` says at that point, `updates` included, and the application writes the listings in the same order.
 */
export const decideAcceptSeries = (
	group: Group,
	actor: string,
	input: {
		readonly items: readonly SeriesItem[];
		readonly state: CalendarState;
		readonly now: Date;
	}
): AcceptDecision[] =>
	input.items.reduce<{ state: CalendarState; answers: AcceptDecision[] }>(
		(done, item, index) => {
			const answer = decideAcceptSubmission(group, actor, {
				...item,
				state: done.state,
				now: input.now
			});

			return {
				state: answer.ok
					? withListed(group, done.state, item, answer.updates, index, input.now)
					: done.state,
				answers: [...done.answers, answer]
			};
		},
		{ state: input.state, answers: [] }
	).answers;

/**
 * Whether `actor` may decline a submission. The decline is never public: the application holds it, or writes it as a `decline` record into the submitter's inbox, and passes it back in as `CalendarState.declined`, so the submission is never answered again.
 */
export const decideDeclineSubmission = (
	group: Group,
	actor: string,
	input: { readonly submission: Ref<SubmissionRecord>; readonly state: CalendarState }
): Decision => {
	const calendar = input.submission.value.calendar;

	if (!ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	if (!holds(group, actor, 'manageListings', calendar)) {
		return deny('cannotManageListings', "You can't answer submissions to this calendar.");
	}

	return isAnswered(indexOf(input.state), input.submission)
		? deny('alreadyAnswered', 'This submission has already been answered.')
		: allow;
};

/**
 * The submissions declined by `decline` records, for `CalendarState.declined`: only those written by the owner of the calendar each names, since anyone may write in an inbox. The owner reads back the declines it wrote into submitters' inboxes; a submitter reads its own inbox, where these are the only declines to believe.
 */
export const declinedSubmissions = (declines: readonly Ref<DeclineRecord>[]): string[] =>
	declines
		.filter((decline) => {
			const author = authorOf(decline.uri);

			return author !== undefined && author === authorOf(decline.value.calendar);
		})
		.map((decline) => decline.value.submission);

/**
 * Whether `actor` may write a private `note` about a submission, and into whose inbox: its author writes into the calendar owner's, and whoever answers the calendar's submissions writes into the author's, as the owner. Nobody else: a note is part of the conversation between the two accounts, never a third's.
 */
export const decideNote = (
	group: Group,
	actor: string,
	input: { readonly submission: Ref<SubmissionRecord> }
): Decision<{ readonly inbox: string }> => {
	const { submission } = input;
	const submitter = authorOf(submission.uri);

	if (!ownedBy(group, submission.value.calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	if (submitter === actor) {
		return { ok: true, inbox: group.did };
	}

	return submitter !== undefined && holds(group, actor, 'manageListings', submission.value.calendar)
		? { ok: true, inbox: submitter }
		: deny(
				'cannotNote',
				'Only the submitter and the staff who answer it can write about this submission.'
			);
};

/**
 * Whether a `decline` or `note` read from a calendar inbox says what it claims about `submission`, the submission it names, read where it is written: written by one side of that submission into the other side's inbox, the owner of the calendar it names and its author. A decline counts only from the owner, in the author's inbox, naming the calendar the submission was made to. Anyone may write in an inbox, so anything else there is ignored, never shown.
 */
export const countsInInbox = (
	record: Ref<DeclineRecord | NoteRecord>,
	submission: Ref<SubmissionRecord>
): boolean => {
	const at = parseAtUri(record.uri);
	const author = authorOf(submission.uri);
	const owner = authorOf(submission.value.calendar);

	if (
		at?.spaceType !== NSID.inbox ||
		at.skey !== 'self' ||
		record.value.submission !== submission.uri ||
		author === undefined ||
		owner === undefined ||
		author === owner
	) {
		return false;
	}

	const inbox = at.authority;
	const writer = at.authorDid;

	if (at.collection === NSID.decline) {
		return (
			inbox === author &&
			writer === owner &&
			'calendar' in record.value &&
			record.value.calendar === submission.value.calendar
		);
	}

	return (
		at.collection === NSID.note &&
		((inbox === owner && writer === author) || (inbox === author && writer === owner))
	);
};

/**
 * The owner's roles that answer submissions on some calendar of its own (`#manageListings` there, or `#administrator`), by key: those that read its calendar inbox, where submitters' notes arrive, since `decideNote` sends them to whoever answers.
 */
export const inboxReaders = (group: Group): string[] => {
	const calendars = [undefined, ...Object.keys(group.access?.calendars ?? {})];

	return Object.keys(group.roles).filter((role) =>
		calendars.some((calendar) =>
			roleCapabilitiesIn(group, role, calendar).includes(tokenOf('manageListings'))
		)
	);
};

/**
 * Whether `actor` may withdraw a submission, which they do by deleting it from their own repository: only its author, and only while no listing names it. A declined submission may be withdrawn like a waiting one, as its author must do to submit that event to that calendar again; refusing would also tell anyone the author shows it to that it was declined. A waiting move may be withdrawn too, which leaves the event out of its slot.
 *
 * Once a listing names the submission, the owner has answered it, and deleting the submission would leave that listing naming nothing: the author takes their event off with `decideUnlist` instead. One a later, accepted move replaced is named by no listing, and may be deleted. After a withdrawal there is nothing to answer, since the server reads a submission where it is written before accepting it, and the same event may be submitted again as a new submission.
 */
export const decideWithdrawSubmission = (
	actor: string,
	input: { readonly submission: Ref<SubmissionRecord>; readonly state: CalendarState }
): Decision => {
	const { submission, state } = input;

	if (authorOf(submission.uri) !== actor) {
		return deny('notYourSubmission', 'Only the person who sent a submission can withdraw it.');
	}

	const answer =
		submission.value.calendar === state.calendar.uri
			? answerOf(indexOf(state), submission.uri)
			: undefined;

	if (!answer) {
		return allow;
	}

	return deny(
		'alreadyAnswered',
		answer.value.status === LISTED
			? 'This event is on the calendar now. Remove it from the calendar instead.'
			: 'The venue has already taken this event off the calendar.'
	);
};

/**
 * Whether `actor` may put an event on the calendar directly, without a submission: staff only. On an exclusive calendar, the event's time must be free. With a slot, the slot must be free, in the future, and fit the event; a closed slot is staff's to fill.
 */
export const decideListEvent = (
	group: Group,
	actor: string,
	input: {
		readonly calendar: string;
		readonly event: EventFacts | null;
		readonly slot?: Ref<SlotRecord>;
		readonly state: CalendarState;
		readonly now: Date;
	}
): Decision => {
	const { calendar, event, slot, state, now } = input;

	if (!ownedBy(group, calendar)) {
		return deny('notThisGroup', "That calendar isn't this group's.");
	}

	if (!holds(group, actor, 'manageListings', calendar)) {
		return deny('cannotManageListings', "You can't list events on this calendar.");
	}

	if (state.calendar.uri !== calendar) {
		return deny('wrongCalendar', 'That is a different calendar.');
	}

	if (!event) {
		return deny('eventMissing', "That event can't be found.");
	}

	if (currentListing(state, calendar, event.uri)) {
		return deny('alreadyListed', 'That event is already on this calendar.');
	}

	const timeRefusal = checkTime(state, event);

	if (timeRefusal) {
		return timeRefusal;
	}

	if (!slot) {
		return allow;
	}

	if (slot.value.calendar !== calendar) {
		return deny('wrongCalendar', "That slot isn't in this calendar.");
	}

	if (!(time(slot.value.startsAt) > now.getTime())) {
		return deny('slotPast', 'This slot has already started.');
	}

	if (!fits(event, slot.value)) {
		return deny('doesNotFit', "The event's time doesn't fit inside the slot.");
	}

	return holderOf(state, slot.uri)
		? deny('slotTaken', 'Another event already holds this slot.')
		: allow;
};

/**
 * Whether `actor` may take a listed event off the calendar: staff, or the event's own author, who
 * may always withdraw their event from a venue. The listing becomes `#unlisted`; the event is never
 * touched.
 */
export const decideUnlist = (group: Group, actor: string, listing: ListingState): Decision => {
	if (!ownedBy(group, listing.uri) || listing.value.status !== LISTED) {
		return deny('notListed', "That event isn't listed on this group's calendar.");
	}

	return holds(group, actor, 'manageListings', listing.value.calendar) ||
		authorOf(listing.value.event) === actor
		? allow
		: deny('cannotManageListings', "You can't take events off this calendar.");
};

/**
 * Whether to offer `actor` "edit" on an event. Only its author: atproto lets nobody else write to
 * their repository, so offering it to staff, or to the venue itself, would promise what can't be done.
 * Staff act on the listing instead.
 */
export const mayOfferEdit = (actor: string, event: string): Decision =>
	authorOf(event) === actor
		? allow
		: deny('notAuthor', 'Only the person who created this event can edit it.');
