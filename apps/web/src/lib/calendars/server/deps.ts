// The seams between the calendar logic and everything it talks to, so tests can fake the group
// host, PDSs, the index and the database. The live versions are in ./live.ts.
import type { RoleRecord } from 'calendars/group';
import type { Invite, JoinPolicy } from 'calendars/invites';
import type { EventFacts, Ref, SubmissionRecord } from 'calendars/records';
import type { FlatEventRecord } from '#lib/contrail.js';

/** Public records, read from their authors' repositories without signing in. */
export interface PublicRepos {
	/** Every record of `collection` in `did`'s repository, as stored. Throws when the
	 *  repository's host can't be read, so an outage never reads as "no records". */
	list(did: string, collection: string): Promise<Ref<unknown>[]>;
	/** One record, with its CID when the repository gives it, `null` when its repository says it
	 *  isn't there. */
	get(uri: string): Promise<(Ref<unknown> & { readonly cid?: string }) | null>;
}

/** What the index knows. */
export interface Index {
	/** Events as they are now, by URI, with their CIDs: from the index, and from the author's
	 *  repository for any it hasn't seen. `null` for one that is gone. */
	events(uris: readonly string[]): Promise<Map<string, EventFacts | null>>;
	/** Submissions naming a calendar, from every repository the index follows. */
	submissionsTo(calendar: string): Promise<Ref<SubmissionRecord>[]>;
	/** Tells the index a record changed, so it reads it now rather than when the firehose brings
	 *  it. Never throws. */
	notify(uri: string): Promise<void>;
	/** Event cards for a page, as the event pages show them: only those the index holds and
	 *  moderation leaves visible. */
	cards(uris: readonly string[]): Promise<Map<string, FlatEventRecord>>;
	/** A person's own events from `from` on, soonest first. */
	upcomingBy(did: string, from: string): Promise<FlatEventRecord[]>;
	/** People's handles and names, as far as the index knows them. */
	names(dids: readonly string[]): Promise<Map<string, { handle?: string; name?: string }>>;
}

/** A group's own roles, members and join policy, read as the group. */
export interface GroupDirectory {
	/** `org.atgrp.role` records by key. */
	roles: Record<string, RoleRecord>;
	/** Each member's roles, from their `org.atgrp.membership`, by DID. */
	members: Record<string, string[]>;
	joinPolicy: JoinPolicy;
}

/** Writes as the group, through its shared session. Only `act` (./act.ts) uses one, after the
 *  package's rules have allowed the write. */
export interface VenueWriter {
	/** Fails if a record already has that key. Returns its URI. */
	create(collection: string, rkey: string, record: Record<string, unknown>): Promise<string>;
	put(collection: string, rkey: string, record: Record<string, unknown>): Promise<string>;
	remove(collection: string, rkey: string): Promise<void>;
	/** The member's `org.atgrp.membership`, with `roles`: `create` admits a waiting request,
	 *  `update` changes a member's roles. */
	membership(member: string, roles: readonly string[], mode: 'create' | 'update'): Promise<void>;
}

/** The group writing declines and notes into other accounts' calendar inboxes, in its own repo
 *  there, and reading back what it wrote. */
export interface VenueInbox {
	/** Returns the record's URI. */
	create(inbox: string, collection: string, record: Record<string, unknown>): Promise<string>;
	/** The group's own records of `collection` in `inbox`'s calendar inbox: none where it wrote
	 *  nothing there. Throws when they can't be read, so an outage never reads as "none". */
	list(inbox: string, collection: string): Promise<Ref<unknown>[]>;
}

/** The group's own calendar inbox, made and read as the group, where submitters' notes to it and
 *  owners' declines of its own submissions arrive. Read only after the app's own rule check: the
 *  host lets the group read all of it. */
export interface OwnInbox {
	/** Makes it if it isn't there, and says whether one is there that anyone may write in and only
	 *  the group reads, as the inbox lexicon says. */
	open(): Promise<boolean>;
	/** The collections it takes, a decline and a note, when it is such an inbox; `null` when there is
	 *  none, or it is of another kind. Throws when it can't be asked. */
	takes(): Promise<string[] | null>;
	/** Every decline and note in it written by one of `writers`, by their URIs in the space. Throws
	 *  when it can't be read. */
	records(writers: readonly string[]): Promise<Ref<unknown>[]>;
}

/** A group's shared session, as the calendar code sees it: never the session itself. */
export interface VenueSession {
	/** Who approved it, and when. */
	readonly authorisedBy: string;
	readonly authorisedAt: string;
	/** Whether its granted scope writes memberships, which redeeming an invite needs. */
	readonly manageMembers: boolean;
	directory(): Promise<GroupDirectory>;
	readonly writer: VenueWriter;
	/** Present when its host granted writing declines and notes into other accounts' calendar
	 *  inboxes and reading them back, which only a host that lets a group write elsewhere does. */
	readonly inbox: VenueInbox | null;
	/** Present when its host granted making the group's own calendar inbox and reading it. */
	readonly ownInbox: OwnInbox | null;
	/** Revokes it at the group's host and forgets it here. */
	end(): Promise<void>;
}

/** What an account does as itself in its own repository, through a sign-in the app holds for it:
 *  the person's own, or a group's that a member approved for posting as it. */
export interface AccountActs {
	readonly did: string;
	/** Whether the sign-in lets the app make and delete the account's records of `collection`, as
	 *  it does a submission, which it never changes. */
	mayWrite(collection: string): boolean;
	put(collection: string, rkey: string, record: Record<string, unknown>): Promise<string>;
	/** Deletes one of the account's own records. */
	remove(collection: string, rkey: string): Promise<void>;
	/** What the sign-in lets the app do with calendar inboxes: make the account's own, which only
	 *  a person's sign-in is asked for, and write notes into others'. */
	readonly inbox: { readonly make: boolean; readonly note: boolean };
	/** Makes the account's own calendar inbox if it has none, and says whether one is there that
	 *  anyone may write in and only the account reads. */
	makeInbox(): Promise<boolean>;
	/** Writes a record into another account's calendar inbox, in this account's own repo there.
	 *  Returns its URI. */
	writeInbox(inbox: string, collection: string, record: Record<string, unknown>): Promise<string>;
}

/** Reads calendar inboxes with the access of the person asking: their own, or a group's whose
 *  roles at its host let them. */
export interface InboxReader {
	/** Every decline and note in `account`'s calendar inbox written by one of `writers`, the only
	 *  accounts whose word there can count, by their URIs in the space: what anyone else wrote is
	 *  never read. Empty when the reader may not read it, or it isn't there; throws when it can't
	 *  be read. */
	records(account: string, writers: readonly string[]): Promise<Ref<unknown>[]>;
}

/** What the person asking does as themselves, through their own sign-in. */
export interface PersonActs extends AccountActs {
	/** Asks the group host to let them in: `joined` under an open policy or with an addressed
	 *  invite, `pending` when the group's admins decide. */
	requestJoin(group: string): Promise<'joined' | 'pending'>;
	/** Whether a request of theirs waits at the host; `null` when their sign-in can't ask. */
	joinWaiting(group: string): Promise<boolean | null>;
	/** Writes their own half of a membership. Never throws: a page offers it again. */
	confirm(group: string): Promise<void>;
}

/** An invite as the app keeps it: the package's `Invite`, without its code, which is never
 *  stored, and with the id its managers know it by. */
export interface StoredInvite {
	readonly id: string;
	readonly group: string;
	readonly invite: Invite;
}

/** Who can read a private answer besides the two sides: nobody, when it is in an inbox, or atmo's
 *  operator too, when atmo holds it. A page says so, never more than is true. */
export interface Kept {
	readonly keptByAtmo: boolean;
}

/** An owner's decline as its submitter reads it, with the note staff wrote beside it, if any. */
export interface Declined extends Kept {
	readonly note: string | null;
}

/** A submitter's note to staff. */
export interface Note extends Kept {
	readonly text: string;
}

/** The private side of submissions: the owner's declines, with a note from staff beside one,
 *  which only the owner and the submitter see, and the notes submitters send staff. Each goes into
 *  the other side's typed inbox (`community.lexicon.calendar.decline` and `.note` in its
 *  `community.lexicon.calendar.inbox`) when both sides can, and is held by the app otherwise; each
 *  read merges the two. */
export interface Inboxes {
	/** The submissions to `calendar` its owner has declined, of `submissions`, those made to it:
	 *  what the owner reads back of what it wrote into their authors' inboxes, and what the app
	 *  holds. */
	declined(
		calendar: string,
		submissions: readonly Ref<SubmissionRecord>[]
	): Promise<(Kept & { submission: string })[]>;
	/** Of one account's own `submissions`, those an owner declined, by submission: what `reader`
	 *  reads in that account's inbox, and what the app holds. */
	declinedOf(
		submissions: readonly Ref<SubmissionRecord>[],
		reader: InboxReader | null
	): Promise<Map<string, Declined>>;
	/** False when it was declined already. `note` is staff's to its submitter, sent beside it. */
	decline(row: {
		submission: string;
		calendar: string;
		group: string;
		by: string;
		at: string;
		note?: string;
	}): Promise<boolean>;
	/** Submitters' notes to the owner of the calendar `submissions` were made to, by submission:
	 *  what the owner's own inbox holds, read as the owner, and what the app holds. Only for someone
	 *  the rules let answer those submissions, which the caller decides first. */
	messages(submissions: readonly Ref<SubmissionRecord>[]): Promise<Map<string, Note>>;
	/** Sends `account`'s note about its submission to the calendar's owner. */
	saveMessage(row: {
		submission: string;
		calendar: string;
		author: string;
		body: string;
		at: string;
		account: AccountActs;
	}): Promise<void>;
	/** Forgets the message sent with a submission, once its author has withdrawn it. */
	forgetMessage(submission: string): Promise<void>;
	/** Whether the owner's declines and notes to `account` would go into its inbox now. */
	reachesSubmitter(owner: string, account: string): Promise<boolean>;
	/** Whether `account`'s notes to the owner would go into the owner's inbox now. */
	reachesOwner(owner: string, account: AccountActs): Promise<boolean>;
	/** Makes the account's own calendar inbox, when its sign-in lets the app, the first time it
	 *  submits, so owners' answers can go there. Never throws: without one, answers are held by
	 *  the app. */
	open(account: AccountActs): Promise<void>;
}

/** State the app holds instead of records. */
export interface AppState {
	/** The accounts an owner has blocked from submitting to its calendars. Never a record: a
	 *  public block list would announce who was turned away. */
	blocked(group: string): Promise<string[]>;
	block(row: { group: string; subject: string; by: string; at: string }): Promise<void>;
	unblock(group: string, subject: string): Promise<void>;
	addInvite(row: { id: string; codeHash: string; group: string; invite: Invite }): Promise<void>;
	inviteByHash(codeHash: string): Promise<StoredInvite | null>;
	inviteById(id: string): Promise<StoredInvite | null>;
	invites(group: string): Promise<StoredInvite[]>;
	revokeInvite(id: string, by: string, at: string): Promise<void>;
	/** Counts one use, unless it is used up or revoked meanwhile. False then. */
	useInvite(id: string): Promise<boolean>;
}

/** Runs `run` alone for `key`, across every isolate: writes to one calendar, or redeeming one
 *  invite. */
export interface Locks {
	run<T>(key: string, run: () => Promise<T>): Promise<T>;
}

export interface CalendarDeps {
	now(): Date;
	repos: PublicRepos;
	index: Index;
	state: AppState;
	inboxes: Inboxes;
	locks: Locks;
	/** The group's shared session, or `null` when no administrator has approved one, or it no
	 *  longer works. */
	venue(group: string): Promise<VenueSession | null>;
	/** A new record key. */
	tid(): string;
}
