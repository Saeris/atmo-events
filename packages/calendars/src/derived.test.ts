import { datetime, parseAtUri } from '@saeris/valicon';
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import {
	decideAcceptSubmission,
	decideDeclineSubmission,
	decideListEvent,
	decideWithdrawSubmission,
	holderOf,
	viewOf,
	type CalendarState,
	type ListingState,
	type ListingView
} from './calendars';
import {
	authorOf,
	LISTED,
	NSID,
	SLOT_OPEN,
	SUBMISSIONS_OPEN,
	UNLISTED,
	type EventFacts,
	type Ref,
	type SlotRecord,
	type SubmissionRecord
} from './records';
import { calendar, GROUP, MAIN, NOW, PATIO, STAFF, uri, VENUE } from './testing';

/**
 * The rules answer every question from an index derived once per state, so a calendar of thousands of listings is answered in time. The index must never drift from the rules it stands for: here the rules' answers for large generated states, holding every kind of listing the rules treat specially, are checked against the straightforward definition, which answers each question by reading every listing again.
 */

// The straightforward definition, as the README states it.

const DATETIME = v.pipe(v.string(), datetime());
const ms = (value: string | undefined) => (v.is(DATETIME, value) ? Date.parse(value) : Number.NaN);
const rkey = (at: string) => parseAtUri(at)?.rkey ?? '';
const counts = (listing: ListingState, state: CalendarState) =>
	listing.value.calendar === state.calendar.uri &&
	parseAtUri(listing.uri)?.rkey !== undefined &&
	authorOf(listing.uri) !== undefined &&
	authorOf(listing.uri) === authorOf(listing.value.calendar);
const before = (a: ListingState, b: ListingState) =>
	rkey(a.uri) < rkey(b.uri) || (rkey(a.uri) === rkey(b.uri) && a.uri < b.uri);
const first = (listings: ListingState[]) =>
	listings.reduce<ListingState | undefined>(
		(found, listing) => (found === undefined || before(listing, found) ? listing : found),
		undefined
	);
const fitsIn = (event: EventFacts, span: { startsAt?: string; endsAt?: string }) =>
	ms(event.startsAt) < ms(event.endsAt) &&
	ms(event.startsAt) >= ms(span.startsAt) &&
	ms(event.endsAt) <= ms(span.endsAt);
const overlaps = (a: { startsAt?: string; endsAt?: string }, b: EventFacts) =>
	ms(a.startsAt) < ms(b.endsAt) && ms(b.startsAt) < ms(a.endsAt);

const straightforward = (state: CalendarState) => {
	const counting = state.listings.filter((listing) => counts(listing, state));
	const current = (event: string) =>
		first(counting.filter((l) => l.value.event === event && l.value.status === LISTED));
	const holder = (slot: string) =>
		first(
			counting.filter(
				(l) =>
					l.value.slot === slot &&
					l.value.status === LISTED &&
					l.event !== null &&
					current(l.value.event) === l
			)
		);
	const answered = (submission: Ref<SubmissionRecord>) =>
		(state.declined ?? []).includes(submission.uri) ||
		(submission.value.calendar === state.calendar.uri &&
			counting.some(
				({ value }) =>
					value.submission === submission.uri ||
					(value.event === submission.value.event &&
						value.submission !== undefined &&
						authorOf(value.submission) === authorOf(submission.uri) &&
						rkey(value.submission) > rkey(submission.uri))
			));
	const confirmed = (listing: ListingState) =>
		listing.value.slot !== undefined
			? state.slots?.find((slot) => slot.uri === listing.value.slot)?.value
			: listing.value.startsAt !== undefined && listing.value.endsAt !== undefined
				? { startsAt: listing.value.startsAt, endsAt: listing.value.endsAt }
				: undefined;
	const placed = (listing: ListingState): ListingView => {
		if (!counts(listing, state) || listing.value.status !== LISTED) return 'notListed';
		if (listing.event === null) return 'eventGone';
		if (current(listing.value.event) !== listing) return 'listedTwice';
		if (listing.value.slot !== undefined && holder(listing.value.slot) !== listing)
			return 'slotHeldByAnother';
		const span = confirmed(listing);
		if (
			(listing.value.slot === undefined && span === undefined) ||
			(span && fitsIn(listing.event, span))
		)
			return 'listed';
		const moving = (state.submissions ?? []).some(
			(submission) =>
				submission.value.calendar === state.calendar.uri &&
				submission.value.event === listing.value.event &&
				authorOf(submission.uri) === authorOf(submission.value.event) &&
				!answered(submission)
		);
		return moving ? 'moveRequested' : listing.value.slot === undefined ? 'outOfTime' : 'outOfSlot';
	};
	const placedOf = new Map(counting.map((listing) => [listing, placed(listing)]));
	const occupied = (listing: ListingState) => {
		const view = placedOf.get(listing);
		return view === 'listed'
			? (listing.event ?? undefined)
			: view === 'outOfSlot' || view === 'outOfTime' || view === 'moveRequested'
				? confirmed(listing)
				: undefined;
	};
	const view = (listing: ListingState): ListingView => {
		const at = placedOf.get(listing) ?? 'notListed';
		if (at !== 'listed' || state.calendar.value.exclusive !== true) return at;
		return counting.some((other) => {
			const span = other !== listing && before(other, listing) ? occupied(other) : undefined;
			return span !== undefined && overlaps(span, listing.event!);
		})
			? 'overlapsAnother'
			: 'listed';
	};
	const taken = (event: EventFacts) =>
		counting.some((other) => {
			const span = other.value.event === event.uri ? undefined : occupied(other);
			return span !== undefined && overlaps(span, event);
		});

	return { current, holder, answered, view, taken };
};

// A large state, generated with every kind of listing the rules treat specially.

const random = (seed: number) => () => {
	seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
	return seed / 2_147_483_648;
};
const HOUR = 3_600_000;
const BASE = Date.parse('2027-01-01T00:00:00.000Z');
const AUTHORS = Array.from({ length: 12 }, (_, i) => `did:plc:author${i}`);

const generate = (size: number, exclusive: boolean, seed: number): CalendarState => {
	const next = random(seed);
	const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
	const chance = (p: number) => next() < p;
	// Mostly Lexicon datetimes; some without an offset, some missing.
	const at = (hours: number) =>
		chance(0.04)
			? new Date(BASE + hours * HOUR).toISOString().replace('.000Z', '')
			: chance(0.02)
				? undefined
				: new Date(BASE + hours * HOUR).toISOString();
	const slots: Ref<SlotRecord>[] = Array.from({ length: Math.ceil(size / 2) }, (_, i) => {
		const starts = Math.floor(next() * size * 4);
		return {
			uri: uri(VENUE, NSID.slot, `slot${i}`),
			value: {
				$type: NSID.slot,
				calendar: MAIN,
				startsAt: new Date(BASE + starts * HOUR).toISOString(),
				endsAt: new Date(BASE + (starts + 1 + Math.floor(next() * 5)) * HOUR).toISOString(),
				status: SLOT_OPEN,
				createdAt: '2026-11-01T00:00:00.000Z'
			}
		};
	});
	const events: EventFacts[] = [];
	const submissions: Ref<SubmissionRecord>[] = [];
	const declined: string[] = [];
	const listings: ListingState[] = [];

	for (let i = 0; i < size; i++) {
		const author = pick(AUTHORS);
		// Some events are listed again.
		const reused = events.length > 0 && chance(0.08);
		const starts = Math.floor(next() * size * 4);
		const facts: EventFacts = reused
			? pick(events)
			: {
					uri: uri(author, NSID.event, `event${i}`),
					startsAt: at(starts),
					endsAt: at(starts + 1 + Math.floor(next() * 3))
				};
		if (!reused) events.push(facts);
		const slot = chance(0.55)
			? chance(0.05)
				? uri(VENUE, NSID.slot, 'missing')
				: pick(slots).uri
			: undefined;
		const confirmedAt = Math.floor(next() * size * 4);
		const submission = uri(authorOf(facts.uri)!, NSID.submission, `s${String(i).padStart(5, '0')}`);
		const key = `3k${String(i).padStart(6, '0')}`;
		const where = next();
		const listingUri =
			where < 0.05
				? uri(pick(AUTHORS), NSID.listing, key)
				: where < 0.07
					? uri(VENUE, NSID.listing, 'bad key')
					: where < 0.09
						? `at://${VENUE}/${NSID.listing}`
						: uri(VENUE, NSID.listing, key);
		listings.push({
			uri: listingUri,
			value: {
				$type: NSID.listing,
				calendar: chance(0.04) ? PATIO : MAIN,
				event: facts.uri,
				status: chance(0.1) ? UNLISTED : LISTED,
				...(slot === undefined ? {} : { slot }),
				...(slot === undefined && chance(0.7)
					? { startsAt: at(confirmedAt), endsAt: at(confirmedAt + 2) }
					: {}),
				...(chance(0.8) ? { submission } : {}),
				createdAt: '2026-11-01T00:00:00.000Z'
			},
			event: chance(0.05) ? null : facts
		});
		// Two listings with one record key, told apart by their whole URI.
		if (chance(0.03)) {
			listings.push({
				...listings.at(-1)!,
				uri: uri(VENUE, `${NSID.listing}s`, key),
				event: pick(events)
			});
		}
		// Moves asked for, some declined, and earlier submissions a later one replaced.
		if (chance(0.15)) {
			const move = {
				uri: uri(
					authorOf(facts.uri)!,
					NSID.submission,
					chance(0.5) ? `s${String(i).padStart(5, '0')}z` : `r${i}`
				),
				value: {
					$type: NSID.submission,
					calendar: MAIN,
					event: facts.uri,
					createdAt: '2026-11-01T00:00:00.000Z'
				}
			};
			submissions.push(move);
			if (chance(0.3)) declined.push(move.uri);
		}
	}

	const shuffled = listings
		.map((listing) => ({ listing, order: next() }))
		.sort((a, b) => a.order - b.order)
		.map(({ listing }) => listing);
	// Each URI once, as the rules assume of the caller.
	const once = [...new Map(shuffled.map((listing) => [listing.uri, listing])).values()];

	return {
		calendar: calendar({ submissions: SUBMISSIONS_OPEN, exclusive }),
		listings: once,
		slots,
		submissions,
		declined,
		standing: []
	};
};

const codeOf = (decision: { ok: boolean; code?: string }) => (decision.ok ? 'ok' : decision.code);

describe('the rules, answered from the index they derive once per state', () => {
	for (const exclusive of [true, false]) {
		describe(exclusive ? 'on an exclusive calendar' : 'on a calendar that is not exclusive', () => {
			const state = generate(400, exclusive, exclusive ? 7 : 11);
			const expected = straightforward(state);

			it('show every listing as the straightforward definition does, whether or not the listing passed is the object the state holds', () => {
				const views = state.listings.map((listing) => viewOf(listing, state));

				expect(views).toEqual(state.listings.map(expected.view));
				expect(new Set(views).size).toBeGreaterThanOrEqual(exclusive ? 8 : 7);
				expect(state.listings.slice(0, 40).map((listing) => viewOf({ ...listing }, state))).toEqual(
					views.slice(0, 40)
				);
			});

			it('give every slot the holder the straightforward definition does', () => {
				const slots = [
					...(state.slots ?? []).map((slot) => slot.uri),
					uri(VENUE, NSID.slot, 'missing')
				];

				expect(slots.map((slot) => holderOf(state, slot)?.uri)).toEqual(
					slots.map((slot) => expected.holder(slot)?.uri)
				);
			});

			it('count the submissions answered that the straightforward definition does', () => {
				for (const submission of state.submissions ?? []) {
					expect(codeOf(decideDeclineSubmission(GROUP, STAFF, { submission, state }))).toBe(
						expected.answered(submission) ? 'alreadyAnswered' : 'ok'
					);
					expect(
						codeOf(decideWithdrawSubmission(authorOf(submission.uri)!, { submission, state }))
					).toBe(
						state.listings.some(
							(listing) => counts(listing, state) && listing.value.submission === submission.uri
						)
							? 'alreadyAnswered'
							: 'ok'
					);
				}
			});

			it('refuse and update for each event what the straightforward definition does, its own listing never in its way', () => {
				const next = random(3);
				const candidates = [
					...new Map(
						state.listings.flatMap((listing) =>
							listing.event ? [[listing.event.uri, listing.event]] : []
						)
					).values()
				].map((facts, i) => {
					const starts = Math.floor(next() * 1600);
					return {
						...facts,
						startsAt: new Date(BASE + starts * HOUR).toISOString(),
						endsAt: new Date(BASE + (starts + 1 + (i % 4)) * HOUR).toISOString()
					};
				});

				for (const facts of candidates) {
					const submission: Ref<SubmissionRecord> = {
						uri: uri(authorOf(facts.uri)!, NSID.submission, 'zzzzzzzz'),
						value: {
							$type: NSID.submission,
							calendar: MAIN,
							event: facts.uri,
							createdAt: '2026-12-01T00:00:00.000Z'
						}
					};
					const current = expected.current(facts.uri);

					expect(
						decideAcceptSubmission(GROUP, STAFF, { submission, event: facts, state, now: NOW })
					).toEqual(
						exclusive && expected.taken(facts)
							? expect.objectContaining({ code: 'timeTaken' })
							: current
								? { ok: true, updates: current.uri }
								: { ok: true }
					);
					expect(
						codeOf(decideListEvent(GROUP, STAFF, { calendar: MAIN, event: facts, state, now: NOW }))
					).toBe(
						current ? 'alreadyListed' : exclusive && expected.taken(facts) ? 'timeTaken' : 'ok'
					);
				}
			});
		});
	}
});
