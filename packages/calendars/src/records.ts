import { parseAtUri } from '@saeris/valicon';
import type * as v from 'valibot';
import * as access from './lexicons/community.lexicon.calendar.access';
import * as calendar from './lexicons/community.lexicon.calendar.calendar';
import * as decline from './lexicons/community.lexicon.calendar.decline';
import * as inbox from './lexicons/community.lexicon.calendar.inbox';
import * as listing from './lexicons/community.lexicon.calendar.listing';
import * as note from './lexicons/community.lexicon.calendar.note';
import * as slot from './lexicons/community.lexicon.calendar.slot';
import * as standing from './lexicons/community.lexicon.calendar.standing';
import * as submission from './lexicons/community.lexicon.calendar.submission';

/**
 * The records, as Valibot schemas generated from `lexicons/` by Valicon (`pnpm generate`), and
 * their types. The generated modules also export each lexicon's other definitions.
 */
export const schemas = {
	calendar: calendar.main,
	slot: slot.main,
	submission: submission.main,
	listing: listing.main,
	access: access.main,
	standing: standing.main,
	note: note.main,
	decline: decline.main
} as const;

export { access, calendar, decline, inbox, listing, note, slot, standing, submission };

export type CalendarRecord = v.InferOutput<typeof calendar.main>;
export type SlotRecord = v.InferOutput<typeof slot.main>;
export type SubmissionRecord = v.InferOutput<typeof submission.main>;
export type ListingRecord = v.InferOutput<typeof listing.main>;
export type AccessRecord = v.InferOutput<typeof access.main>;
export type AccessGrant = v.InferOutput<typeof access.grant>;
export type StandingRecord = v.InferOutput<typeof standing.main>;
export type NoteRecord = v.InferOutput<typeof note.main>;
export type DeclineRecord = v.InferOutput<typeof decline.main>;

export const NSID = {
	calendar: 'community.lexicon.calendar.calendar',
	slot: 'community.lexicon.calendar.slot',
	submission: 'community.lexicon.calendar.submission',
	listing: 'community.lexicon.calendar.listing',
	access: 'community.lexicon.calendar.access',
	standing: 'community.lexicon.calendar.standing',
	inbox: 'community.lexicon.calendar.inbox',
	note: 'community.lexicon.calendar.note',
	decline: 'community.lexicon.calendar.decline',
	event: 'community.lexicon.calendar.event'
} as const;

/** Who a calendar takes submissions from (`calendar.submissions`): any account, accounts with standing, or nobody. */
export const SUBMISSIONS_OPEN = 'community.lexicon.calendar.calendar#open';
export const SUBMISSIONS_STANDING_ONLY = 'community.lexicon.calendar.calendar#standingOnly';
export const SUBMISSIONS_CLOSED = 'community.lexicon.calendar.calendar#closed';
export const SLOT_OPEN = 'community.lexicon.calendar.slot#open';
export const SLOT_CLOSED = 'community.lexicon.calendar.slot#closed';
export const LISTED = 'community.lexicon.calendar.listing#listed';
export const UNLISTED = 'community.lexicon.calendar.listing#unlisted';
export const EVENT_CANCELLED = 'community.lexicon.calendar.event#cancelled';

/** A record with its address, as read from a repository or a space. */
export interface Ref<T> {
	readonly uri: string;
	readonly value: T;
}

/**
 * What the rules need of a `community.lexicon.calendar.event`, which belongs to its author and is
 * not changed or redefined here. `startsAt` and `endsAt` are the event's current times.
 */
export interface EventFacts {
	readonly uri: string;
	/** The CID of the event record as it is now, when known, to compare with the one a listing approved. */
	readonly cid?: string;
	readonly startsAt?: string;
	readonly endsAt?: string;
	readonly status?: string;
}

/**
 * The DID that wrote a record: the repository of an `at://` URI, or the author segment of an
 * `at:space/` URI. `undefined` for anything else, including an `at://` URI naming a handle, which
 * could change hands and so never proves authorship.
 */
export const authorOf = (uri: string): string | undefined => {
	const parts = parseAtUri(uri);
	const author = parts?.authorDid ?? (parts?.spaceType ? undefined : parts?.authority);

	return author?.startsWith('did:') ? author : undefined;
};
