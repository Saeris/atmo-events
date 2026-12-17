// Shared calendars: addresses and permissions, as values only, so the OAuth config, pages and
// tests can import them. The records, their schemas and every rule about who may do what are the
// `calendars` package's (packages/calendars); nothing here decides access. Reading a granted
// scope is @atmo-dev/groups', as it is for groups.
import {
	GROUP_MANAGE_MEMBERS_SCOPE,
	GROUP_MEMBERS_READ_SCOPE,
	GROUP_META_READ_SCOPE,
	groupAbilities as groupSessionAbilities,
	holdsSpace
} from '@atmo-dev/groups';
import { SELF_KEY, spaceUri } from '@atmo-dev/groups/ids';
import { NSID } from 'calendars/records';

/** What a person's own sign-in needs to submit their events: writing their own submissions.
 *  Declared in the person's client metadata while calendars are on, and asked for only when they
 *  first submit, never at sign-in. */
export const SUBMIT_SCOPE = `repo:${NSID.submission}`;

/** What the app does with a submission as its author: makes it, and deletes it to withdraw it.
 *  It never changes one: a submission is withdrawn and made anew. */
const SUBMISSION_WRITES = ['create', 'delete'] as const;

/** What a member's link to post as a group also asks for while calendars are on, so the group may
 *  submit its own events: making and withdrawing its submissions, in its own repo. The plain
 *  `repo:` permission, not `authSubmitToCalendars`, which is an unpublished draft a host can't
 *  resolve. The host gives it only where the approving member's roles allow it. */
export const GROUP_SUBMIT_SCOPE = `repo:${NSID.submission}?action=create&action=delete`;

/** An account's calendar inbox: the one space of the package's inbox type under its own
 *  authority, keyed `self`, where owners' declines and notes go. */
export function calendarInbox(did: string): string {
	return spaceUri(did, NSID.inbox, SELF_KEY);
}

/** A person's own calendar inbox: making it, under the baseline policy that lets anyone write in
 *  it and only them read it, and reading it whole. Asked for beside submitting, so owners' answers
 *  can go there; a server without spaces drops it, and answers are then held by the app. */
export const OWN_INBOX_SCOPE = `space:${NSID.inbox}?authority=self&skey=self&action=read&manage=create`;

/** A submitter's notes to the owners of the calendars it submits to, written into each owner's
 *  calendar inbox, in its own repo there: the note write of
 *  `community.lexicon.calendar.authSubmitToCalendars`, asked for by its collection as the
 *  venue's are. Without it, notes are held by the app. */
export const NOTE_TO_OWNER_SCOPE = `space:${NSID.inbox}?authority=*&collection=${NSID.note}&action=create`;

/** What a person is asked for at their first submission: writing their submissions, which is all
 *  that is required, their own inbox, and their notes into owners' inboxes beside it. */
export const SUBMIT_SCOPES: readonly string[] = [
	SUBMIT_SCOPE,
	OWN_INBOX_SCOPE,
	NOTE_TO_OWNER_SCOPE
];

/** The shared session's declines and notes into other accounts' calendar inboxes, and reading
 *  back its own there: the inbox writes of `community.lexicon.calendar.authManageCalendars`,
 *  asked for one by one as its collections are. A host that lets no group write in another
 *  account's space grants none of it, and answers are then held by the app. */
export const VENUE_INBOX_SCOPE = `space:${NSID.inbox}?authority=*&collection=${NSID.decline}&collection=${NSID.note}&action=read_self&action=create`;

/** Every account's calendar inbox, as a grant to write into any of them must cover it. */
const ANY_INBOX = { authority: '*', type: NSID.inbox, key: SELF_KEY };

/** Whether `scope` lets a session write each of `collections` into any account's calendar inbox,
 *  and, with `readBack`, read its own records there back. */
export function grantsInboxWrites(
	scope: string,
	collections: readonly string[],
	readBack = false
): boolean {
	return collections.every(
		(collection) =>
			holdsSpace(scope, { space: ANY_INBOX, action: 'create', collection }) &&
			(!readBack || holdsSpace(scope, { space: ANY_INBOX, action: 'read_self' }))
	);
}

/** Whether a session on `self` may read `account`'s calendar inbox whole. */
export function grantsInboxRead(scope: string, account: string, self: string): boolean {
	return holdsSpace(scope, {
		space: { authority: account, type: NSID.inbox, key: SELF_KEY },
		self,
		action: 'read'
	});
}

/** Whether a session on `self` may do each of `manage` to its own calendar inbox. */
export function grantsOwnInbox(
	scope: string,
	self: string,
	manage: readonly ('create' | 'update')[]
): boolean {
	const space = { authority: self, type: NSID.inbox, key: SELF_KEY };
	return manage.every((op) => holdsSpace(scope, { space, self, manage: op }));
}

/** `repo:<collection>` or `repo?collection=…`, with the actions it names: all, when it names none.
 *  A token that can't be decoded grants nothing. */
function repoGrants(scope: string): { collections: string[]; actions: string[] }[] {
	return scope.split(' ').flatMap((token) => {
		if (!/^repo[:?]/.test(token)) return [];
		try {
			const at = token.indexOf('?');
			const params = new URLSearchParams(at === -1 ? '' : token.slice(at + 1));
			const named = token.startsWith('repo:')
				? decodeURIComponent(token.slice('repo:'.length, at === -1 ? undefined : at))
				: null;
			const collections = named === null ? params.getAll('collection') : [named];
			return [{ collections, actions: params.getAll('action') }];
		} catch {
			return [];
		}
	});
}

/** Whether `scope` lets a session make and delete submissions in its own repo: a grant of those
 *  two alone is enough, since that is all the app does with one. @atmo-dev/groups' check asks for
 *  every write, which would refuse a group whose host granted exactly what it was asked. */
export function grantsSubmissionWrites(scope: string): boolean {
	const grants = repoGrants(scope).filter(
		(grant) => grant.collections.includes('*') || grant.collections.includes(NSID.submission)
	);
	return SUBMISSION_WRITES.every((action) =>
		grants.some((grant) => grant.actions.length === 0 || grant.actions.includes(action))
	);
}

/** The calendar collections the shared session writes as the group: calendars, slots, listings,
 *  the standing that says who may submit, and access records, which is what
 *  `community.lexicon.calendar.authManageCalendars` and `.authManageCalendarAccess` grant for the
 *  public repo. They are asked for one by one, not by `include:`: a PDS resolves a permission set
 *  from its published lexicon and turns the whole request away when it can't, and these lexicons
 *  are unpublished drafts. Once they are published, asking for the two sets is the same grant. */
export const VENUE_COLLECTIONS = [
	NSID.calendar,
	NSID.slot,
	NSID.listing,
	NSID.standing,
	NSID.access
] as const;

/** What the shared session asks for: the venue's records, the group's meta and members spaces read
 *  as the group (its join policy, roles and memberships), writing memberships, which redeeming an
 *  invite needs, the inbox writes, and making and reading the group's own calendar inbox, as a
 *  person's own sign-in is asked for theirs. The group host narrows it to what the approving
 *  administrator's roles allow, so their role must carry these writes for the session to make
 *  them. */
export const SHARED_SESSION_SCOPE = [
	'atproto',
	...VENUE_COLLECTIONS.map((collection) => `repo:${collection}`),
	GROUP_META_READ_SCOPE,
	GROUP_MEMBERS_READ_SCOPE,
	GROUP_MANAGE_MEMBERS_SCOPE,
	VENUE_INBOX_SCOPE,
	OWN_INBOX_SCOPE
].join(' ');

/** Whether a scope granted to `group`'s session lets it let people in and change their roles, as
 *  a host hands `authManageMembers` back expanded. */
export function grantsMembershipWrites(scope: string, group: string): boolean {
	const can = groupSessionAbilities(scope, group);
	return can.admit && can.assignRoles;
}

export const SHARED_CLIENT_METADATA_PATH = '/oauth/calendars/client-metadata.json';
export const SHARED_CALLBACK_PATH = '/oauth/calendars/callback';

/** A venue's calendars, and what its staff run across them, by the group's DID, which a group
 *  can't change as it can its handle. */
export function venuePath(groupDid: string): string {
	return `/calendars/${groupDid}`;
}
