// The private side of submissions (./deps.ts `Inboxes`), in the parties' own calendar inboxes when
// both sides can, and held by the app when they can't, chosen for each message:
//
// - A decline, and staff's note beside it, goes into the submitter's inbox, written as the owner
//   through its shared session, when the session may write there and read back its own, and the
//   submitter has an inbox: a person's the app made through their own sign-in (./state.ts), or a
//   group's that takes them (`groupInbox`).
// - A submitter's note goes into the owner's inbox when its sign-in may write notes and the
//   owner's inbox takes them. Staff read it there as the owner, through its shared session, once
//   the rules have let them answer the submission: the host lets the owner read its whole inbox,
//   and its member list is never kept in step with staff.
//
// Every read merges both. What is read from an inbox counts only from the side the package's rules
// believe (`countsInInbox`), since anyone may write there: anything else is ignored, never shown.
import { parseAtUri } from '@saeris/valicon';
import * as v from 'valibot';
import { countsInInbox } from 'calendars/calendars';
import {
	authorOf,
	NSID,
	schemas,
	type DeclineRecord,
	type NoteRecord,
	type Ref,
	type SubmissionRecord
} from 'calendars/records';
import { errorKind } from '#lib/spaces/server/xrpc.js';
import type { AccountActs, Declined, Inboxes, Note, VenueSession } from './deps';
import type { HeldInboxes } from './state';

export interface InboxSeams {
	held: HeldInboxes;
	/** The owner's shared session. */
	venue(group: string): Promise<VenueSession | null>;
	/** The collections a group's calendar inbox takes, read as the group through its shared session;
	 *  null where it keeps none, it has no shared session, or it isn't a group. A person's inbox is
	 *  the one the app made for them (`held`). */
	groupInbox(account: string): Promise<string[] | null>;
	now(): Date;
}

/** What an owner writes into a submitter's inbox. */
const ANSWERS = [NSID.decline, NSID.note];

/** A decline or note as its lexicon takes it, or `null`. */
function parsed(record: Ref<unknown>): Ref<DeclineRecord | NoteRecord> | null {
	const collection = parseAtUri(record.uri)?.collection;
	const schema =
		collection === NSID.decline ? schemas.decline : collection === NSID.note ? schemas.note : null;
	const value = schema ? v.safeParse(schema, record.value) : null;
	return value?.success ? { uri: record.uri, value: value.output } : null;
}

/** The records read from an inbox that the rules believe, each with the submission it names: one of
 *  `submissions`, read where it is written. */
function believed(records: readonly Ref<unknown>[], submissions: readonly Ref<SubmissionRecord>[]) {
	const named = new Map(submissions.map((submission) => [submission.uri, submission]));
	return records.flatMap((record) => {
		const found = parsed(record);
		const submission = found ? named.get(found.value.submission) : undefined;
		return found && submission && countsInInbox(found, submission)
			? [{ record: found, submission, decline: 'calendar' in found.value }]
			: [];
	});
}

/** The latest note about each submission among those believed, by when each says it was written. */
function latestNotes(found: ReturnType<typeof believed>): Map<string, string> {
	const notes = new Map<string, { text: string; at: string }>();
	for (const { record, submission, decline } of found) {
		if (decline) continue;
		const { text, createdAt } = record.value as NoteRecord;
		const before = notes.get(submission.uri);
		if (!before || before.at < createdAt) notes.set(submission.uri, { text, at: createdAt });
	}
	return new Map([...notes].map(([uri, note]) => [uri, note.text]));
}

export function inboxBacked(seams: InboxSeams): Inboxes {
	const { held } = seams;

	/** Whether `account` keeps a calendar inbox taking each of `collections`; not when it can't be
	 *  asked. */
	const takes = async (account: string, collections: readonly string[]) => {
		const found = await seams.groupInbox(account).catch((e) => {
			console.warn(`[calendars] a group's calendar inbox could not be read: ${errorKind(e)}`);
			return null;
		});
		return found !== null && collections.every((collection) => found.includes(collection));
	};

	/** Whether the owner, through `session`, may write its answers into `account`'s inbox, and it has
	 *  one. */
	const reaches = async (session: VenueSession | null, account: string) =>
		Boolean(session?.inbox) && ((await held.hasInbox(account)) || (await takes(account, ANSWERS)));

	const reachesOwner = async (owner: string, account: AccountActs) =>
		account.inbox.note && (await takes(owner, [NSID.note]));

	return {
		async declined(calendar, submissions) {
			const kept = (await held.declined(calendar)).map((submission) => ({
				submission,
				keptByAtmo: true
			}));
			const owner = authorOf(calendar);
			const inbox = owner ? (await seams.venue(owner))?.inbox : null;
			if (!inbox) return kept;
			const toThis = submissions.filter((submission) => submission.value.calendar === calendar);
			const authors = [...new Set(toThis.flatMap((submission) => authorOf(submission.uri) ?? []))];
			// Its own declines, read back from each submitter's inbox: where none was written, none.
			const read = await Promise.all(authors.map((author) => inbox.list(author, NSID.decline)));
			const keptUris = new Set(kept.map(({ submission }) => submission));
			const inInbox = new Set(
				believed(read.flat(), toThis).map(({ submission }) => submission.uri)
			);
			return [
				...kept,
				...[...inInbox]
					.filter((uri) => !keptUris.has(uri))
					.map((submission) => ({ submission, keptByAtmo: false }))
			];
		},

		async declinedOf(submissions, reader) {
			const uris = submissions.map((submission) => submission.uri);
			const [kept, keptNotes] = await Promise.all([held.declinedOf(uris), held.declineNotes(uris)]);
			const found = new Map<string, Declined>(
				kept.map((uri) => [uri, { keptByAtmo: true, note: keptNotes.get(uri) ?? null }])
			);
			const account = submissions[0] ? authorOf(submissions[0].uri) : undefined;
			if (!reader || !account) return found;
			// Only the owners of the calendars they were made to can answer them.
			const owners = [...new Set(submissions.flatMap((s) => authorOf(s.value.calendar) ?? []))];
			const read = believed(await reader.records(account, owners), submissions);
			const notes = latestNotes(read);
			for (const { submission, decline } of read) {
				if (decline && !found.has(submission.uri)) {
					found.set(submission.uri, { keptByAtmo: false, note: notes.get(submission.uri) ?? null });
				}
			}
			return found;
		},

		async decline(row) {
			const author = authorOf(row.submission);
			const session = await seams.venue(row.group);
			let noted = false;
			if (author && session?.inbox && (await reaches(session, author))) {
				try {
					if (row.note) {
						await session.inbox.create(author, NSID.note, {
							$type: NSID.note,
							submission: row.submission,
							text: row.note,
							createdAt: row.at
						});
						noted = true;
					}
					await session.inbox.create(author, NSID.decline, {
						$type: NSID.decline,
						submission: row.submission,
						calendar: row.calendar,
						createdAt: row.at
					});
					return true;
				} catch (e) {
					console.warn(
						`[calendars] ${row.group}: a decline did not go into its submitter's inbox, so the app holds it: ${errorKind(e)}`
					);
				}
			}
			return held.decline({ ...row, ...(noted ? { note: undefined } : {}) });
		},

		async messages(submissions) {
			const kept = await held.messages(submissions.map((submission) => submission.uri));
			const found = new Map<string, Note>(
				[...kept].map(([uri, text]) => [uri, { text, keptByAtmo: true }])
			);
			const owner = submissions[0] ? authorOf(submissions[0].value.calendar) : undefined;
			const inbox = owner ? (await seams.venue(owner))?.ownInbox : null;
			if (!inbox) return found;
			// Only the authors of the submissions can write about them to the owner.
			const authors = [...new Set(submissions.flatMap((s) => authorOf(s.uri) ?? []))];
			const read = believed(await inbox.records(authors), submissions);
			for (const [uri, text] of latestNotes(read)) {
				if (!found.has(uri)) found.set(uri, { text, keptByAtmo: false });
			}
			return found;
		},

		async saveMessage({ account, ...row }) {
			const owner = authorOf(row.calendar);
			if (owner && (await reachesOwner(owner, account))) {
				try {
					await account.writeInbox(owner, NSID.note, {
						$type: NSID.note,
						submission: row.submission,
						text: row.body,
						createdAt: row.at
					});
					return;
				} catch (e) {
					console.warn(
						`[calendars] ${owner}: a note did not go into its inbox, so the app holds it: ${errorKind(e)}`
					);
				}
			}
			await held.saveMessage(row);
		},

		forgetMessage: (submission) => held.forgetMessage(submission),

		reachesSubmitter: async (owner, account) => reaches(await seams.venue(owner), account),

		reachesOwner,

		async open(account) {
			if (!account.inbox.make) return;
			try {
				if (await held.hasInbox(account.did)) return;
				if (await account.makeInbox()) {
					await held.keepInbox(account.did, seams.now().toISOString());
				}
			} catch (e) {
				console.warn(
					`[calendars] a calendar inbox was not made, so answers to it are held by the app: ${errorKind(e)}`
				);
			}
		}
	};
}
