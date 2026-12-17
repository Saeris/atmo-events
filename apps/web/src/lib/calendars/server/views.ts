// What each calendar page shows, and to whom, read through the same seams `act` uses. Controls are
// offered from the same capabilities the rules check, but offering is never enforcement: every
// write is decided again by `act`.
import {
	changedSinceListed,
	decideAcceptSubmission,
	decideChangeStanding,
	decideSubmitEvent,
	decideSubmitter,
	fits,
	groupSeries,
	holderOf,
	isShown,
	viewOf,
	type CalendarState,
	type ListingView
} from 'calendars/calendars';
import { allCapabilities } from 'calendars/capabilities';
import {
	assignable,
	capabilitiesIn,
	holds,
	isAdministrator,
	isMember,
	mayWriteMemberships,
	roleCapabilitiesIn,
	type Group
} from 'calendars/group';
import {
	checkInvite,
	decideRevokeInvite,
	INVITE_LIFETIMES,
	INVITE_USES,
	isLive
} from 'calendars/invites';
import { decideChangeAccess } from 'calendars/members';
import {
	LISTED,
	NSID,
	SLOT_CLOSED,
	SUBMISSIONS_OPEN,
	SUBMISSIONS_STANDING_ONLY,
	type AccessRecord,
	type CalendarRecord,
	type Ref,
	type SlotRecord,
	type SubmissionRecord
} from 'calendars/records';
import type { FlatEventRecord } from '#lib/contrail.js';
import type {
	AccountActs,
	CalendarDeps,
	Declined,
	GroupDirectory,
	InboxReader,
	Kept,
	Note,
	OwnInbox
} from './deps';
import { factsOf } from './facts';
import {
	calendarsOf,
	calendarUri,
	listingsOf,
	loadCalendar,
	loadGroup,
	parseCalendar,
	parseSlot,
	rkeyOf,
	slotsOf,
	submissionsOf,
	waits,
	type LoadedCalendar
} from './venue';

export interface CalendarSummary {
	uri: string;
	rkey: string;
	name: string;
	description: string | null;
	timezone: string | null;
	place: string | null;
	/** Its first address, for the form that edits it. */
	address: { name: string; street: string; locality: string; country: string } | null;
	/** Who it takes submissions from; an unknown or missing policy is `closed`, as the lexicon
	 *  says. */
	submissions: 'open' | 'standingOnly' | 'closed';
	/** Whether it holds one event at a time. */
	exclusive: boolean;
}

/** Where a calendar's events usually happen, in words: its first address, or a place it names by
 *  URI. */
function placeOf(record: CalendarRecord): string | null {
	for (const location of record.locations ?? []) {
		const value = location as Record<string, unknown>;
		const parts = ['name', 'street', 'locality', 'region', 'country']
			.map((key) => value[key])
			.filter((part): part is string => typeof part === 'string' && part.trim() !== '');
		if (parts.length > 0) return parts.join(', ');
		if (typeof value.uri === 'string') return value.uri;
	}
	return null;
}

function addressOf(record: CalendarRecord): CalendarSummary['address'] {
	const found = (record.locations ?? []).find(
		(location) => (location as { $type?: string }).$type === 'community.lexicon.location.address'
	) as Record<string, unknown> | undefined;
	if (!found) return null;
	const field = (key: string) => (typeof found[key] === 'string' ? (found[key] as string) : '');
	return {
		name: field('name'),
		street: field('street'),
		locality: field('locality'),
		country: field('country')
	};
}

export function summaryOf(ref: Ref<CalendarRecord>): CalendarSummary {
	return {
		uri: ref.uri,
		rkey: rkeyOf(ref.uri),
		name: ref.value.name,
		description: ref.value.description ?? null,
		timezone: ref.value.timezone ?? null,
		place: placeOf(ref.value),
		address: addressOf(ref.value),
		submissions:
			ref.value.submissions === SUBMISSIONS_OPEN
				? 'open'
				: ref.value.submissions === SUBMISSIONS_STANDING_ONLY
					? 'standingOnly'
					: 'closed',
		exclusive: ref.value.exclusive === true
	};
}

export interface SlotSummary {
	uri: string;
	startsAt: string;
	endsAt: string;
	name: string | null;
	description: string | null;
	open: boolean;
}

function slotSummary(ref: Ref<SlotRecord>): SlotSummary {
	return {
		uri: ref.uri,
		startsAt: ref.value.startsAt,
		endsAt: ref.value.endsAt,
		name: ref.value.name ?? null,
		description: ref.value.description ?? null,
		open: ref.value.status !== SLOT_CLOSED
	};
}

/** The group as the rules see it, or why it can't be read: no shared session, or one that didn't
 *  answer. */
export type VenueAccess =
	| {
			state: 'ready';
			group: Group;
			directory: GroupDirectory;
			manageMembers: boolean;
			/** Who approved the shared session, and when. */
			approved: { by: string; at: string };
			/** The group's own calendar inbox, where the approval lets atmo make and read it. */
			ownInbox: OwnInbox | null;
	  }
	| { state: 'notSetUp' }
	| { state: 'unavailable' };

export async function venueAccess(deps: CalendarDeps, did: string): Promise<VenueAccess> {
	const session = await deps.venue(did);
	if (!session) return { state: 'notSetUp' };
	try {
		const { group, directory } = await loadGroup(deps, did, session);
		return {
			state: 'ready',
			group,
			directory,
			manageMembers: session.manageMembers,
			approved: { by: session.authorisedBy, at: session.authorisedAt },
			ownInbox: session.ownInbox
		};
	} catch (e) {
		console.warn(`[calendars] ${did}: the group could not be read through its shared session:`, e);
		return { state: 'unavailable' };
	}
}

// ---- who may do what, as a roles screen shows it ----

export interface CapabilityColumn {
	token: string;
	label: string;
	/** The token's description in the lexicon. */
	help: string;
}

export interface AccessMatrix {
	/** `undefined` for the group-wide record. */
	calendar?: string;
	roles: { key: string; name: string }[];
	capabilities: CapabilityColumn[];
	/** Each role's stored capabilities. */
	grants: Record<string, string[]>;
	/** For a calendar's grid, what each role already holds there through the group-wide record, by
	 *  role: the rules count it here too, so the grid shows it held, and it is changed only on the
	 *  group-wide grid. Empty for the group-wide grid. */
	inherited: Record<string, string[]>;
	/** Whether the viewer may change it at all; each change is still decided by the rule. */
	editable: boolean;
	/** For an editable matrix, why the viewer can't change a cell, by role and token: the rule's
	 *  reason for changing that cell alone. Cells they can change are left out. */
	locked: Record<string, Record<string, string>>;
}

/** The group's roles, the host's own `admin` first and `member` last, the rest by name, so a matrix
 *  reads from who runs the group to who merely belongs. */
function roleList(directory: GroupDirectory) {
	const rank = (key: string) => (key === 'admin' ? 0 : key === 'member' ? 2 : 1);
	return Object.entries(directory.roles)
		.map(([key, role]) => ({ key, name: role.displayName || key }))
		.sort((a, b) => rank(a.key) - rank(b.key) || a.name.localeCompare(b.name));
}

function matrixOf(group: Group, directory: GroupDirectory, viewer: string, calendar?: string) {
	const record: AccessRecord | undefined =
		calendar === undefined ? group.access?.group : group.access?.calendars?.[calendar];
	const roles = roleList(directory);
	const capabilities = allCapabilities()
		.filter((found) => calendar === undefined || found.scope === 'calendar')
		.map(({ token, label, help }) => ({ token, label, help }));
	const grants = Object.fromEntries(
		(record?.grants ?? []).map((grant) => [grant.role, [...grant.capabilities]])
	);
	const shown = new Set(capabilities.map(({ token }) => token));
	const inherited: AccessMatrix['inherited'] =
		calendar === undefined
			? {}
			: Object.fromEntries(
					roles.map((role) => [
						role.key,
						roleCapabilitiesIn(group, role.key).filter((token) => shown.has(token))
					])
				);
	const editable = holds(group, viewer, 'manageAccess', calendar);
	// Each cell asked of the rule on its own: the record with only that cell changed. A cell held
	// from every calendar isn't changed here at all.
	const locked: AccessMatrix['locked'] = {};
	if (editable) {
		const before: AccessRecord = record ?? { $type: NSID.access, grants: [] };
		for (const role of roles) {
			for (const { token } of capabilities) {
				if (inherited[role.key]?.includes(token)) continue;
				const held = grants[role.key] ?? [];
				const toggled = held.includes(token)
					? held.filter((stored) => stored !== token)
					: [...held, token];
				const after: AccessRecord = {
					...before,
					grants: [
						...before.grants.filter((grant) => grant.role !== role.key),
						...(toggled.length > 0 ? [{ role: role.key, capabilities: toggled }] : [])
					]
				};
				const decision = decideChangeAccess(group, viewer, {
					...(calendar !== undefined ? { calendar } : {}),
					before,
					after
				});
				if (!decision.ok) (locked[role.key] ??= {})[token] = decision.reason;
			}
		}
	}
	return {
		...(calendar !== undefined ? { calendar } : {}),
		roles,
		capabilities,
		grants,
		inherited,
		editable,
		locked
	} satisfies AccessMatrix;
}

// ---- a venue's own page ----

export interface InviteSummary {
	id: string;
	roles: string[];
	calendar: string | null;
	createdBy: string;
	expiresAt: string;
	uses: number;
	maxUses: number;
	for: string[];
}

export interface VenueView {
	calendars: CalendarSummary[];
	setUp: 'ready' | 'notSetUp' | 'unavailable';
	/** For a signed-in member; `null` for anyone else, or while the group can't be read. */
	you: {
		member: true;
		/** Their roles, by key. */
		roles: string[];
		administrator: boolean;
		createCalendar: boolean;
		/** Capability tokens, per calendar URI. */
		perCalendar: Record<string, string[]>;
		/** Roles they may put on an invite: `*` for every one. */
		inviteRoles: string[];
	} | null;
	/** Members only. */
	members: { did: string; roles: string[] }[];
	roles: { key: string; name: string }[];
	access: AccessMatrix | null;
	/** Live invites the viewer may revoke. */
	invites: InviteSummary[];
	invitesAvailable: boolean;
	lifetimes: { label: string; ms: number }[];
	uses: number[];
	/** Members only: what each calendar's own access record gives each role, by calendar URI, then
	 *  role. */
	calendarGrants: Record<string, Record<string, string[]>>;
	/** Each calendar's open, free, future slots, for anyone; and its submissions waiting for staff,
	 *  only for a viewer who answers them there. */
	counts: Record<string, { openSlots: number; waiting: number | null }>;
	/** Members only: how the group takes new members, which decides whether an invite link alone lets
	 *  someone in. */
	joinPolicy: string | null;
	/** Administrators only: who approved atmo running these calendars, and when. */
	approved: { by: string; at: string } | null;
	/** Administrators only: the group's own calendar inbox, `on` when it keeps one that anyone may
	 *  write in and only it reads; `approveAgain` when the approval doesn't let atmo make or read
	 *  one; `unknown` when its host couldn't be asked. */
	inbox: 'on' | 'off' | 'approveAgain' | 'unknown' | null;
}

/** Where the group's own calendar inbox stands, asked of its host as the group. */
async function inboxState(inbox: OwnInbox | null): Promise<NonNullable<VenueView['inbox']>> {
	if (!inbox) return 'approveAgain';
	try {
		return (await inbox.takes()) ? 'on' : 'off';
	} catch (e) {
		console.warn(`[calendars] a group's calendar inbox could not be asked about:`, e);
		return 'unknown';
	}
}

export async function venueView(
	deps: CalendarDeps,
	did: string,
	viewer: string | null
): Promise<VenueView> {
	const [calendars, access] = await Promise.all([calendarsOf(deps, did), venueAccess(deps, did)]);
	const now = deps.now();
	const counts = Object.fromEntries(
		await Promise.all(
			calendars.map(async (calendar) => {
				const loaded = await loadCalendar(deps, did, calendar);
				const answers =
					access.state === 'ready' &&
					viewer !== null &&
					holds(access.group, viewer, 'manageListings', calendar.uri);
				return [
					calendar.uri,
					{
						openSlots: openSlotsOf(loaded, now).length,
						waiting: answers ? waitingFor(loaded).length : null
					}
				] as const;
			})
		)
	);
	const base: VenueView = {
		calendars: calendars.map(summaryOf),
		setUp: access.state,
		you: null,
		members: [],
		roles: [],
		access: null,
		invites: [],
		invitesAvailable: access.state === 'ready' && access.manageMembers,
		lifetimes: INVITE_LIFETIMES.map(({ label, ms }) => ({ label, ms })),
		uses: [...INVITE_USES],
		calendarGrants: {},
		counts,
		joinPolicy: null,
		approved: null,
		inbox: null
	};
	if (access.state !== 'ready' || !viewer || !isMember(access.group, viewer)) return base;
	const { group, directory } = access;
	const union = assignable(group, viewer);
	const invites = mayWriteMemberships(group, viewer)
		? (await deps.state.invites(did)).filter(
				(stored) =>
					isLive(stored.invite, now) && decideRevokeInvite(group, viewer, stored.invite).ok
			)
		: [];
	return {
		...base,
		you: {
			member: true,
			roles: [...(group.members[viewer] ?? [])],
			administrator: isAdministrator(group, viewer),
			createCalendar: holds(group, viewer, 'createCalendar'),
			perCalendar: Object.fromEntries(
				calendars.map((calendar) => [calendar.uri, capabilitiesIn(group, viewer, calendar.uri)])
			),
			inviteRoles: !mayWriteMemberships(group, viewer)
				? []
				: union === '*'
					? Object.keys(directory.roles)
					: [...union].filter((role) => Object.hasOwn(directory.roles, role))
		},
		members: Object.entries(directory.members).map(([member, roles]) => ({
			did: member,
			roles
		})),
		roles: roleList(directory),
		access: matrixOf(group, directory, viewer),
		calendarGrants: Object.fromEntries(
			calendars.map((calendar) => [
				calendar.uri,
				Object.fromEntries(
					(group.access?.calendars?.[calendar.uri]?.grants ?? []).map((grant) => [
						grant.role,
						[...grant.capabilities]
					])
				)
			])
		),
		joinPolicy: directory.joinPolicy,
		approved: isAdministrator(group, viewer) ? access.approved : null,
		inbox: isAdministrator(group, viewer) ? await inboxState(access.ownInbox) : null,
		invites: invites.map(({ id, invite }) => ({
			id,
			roles: invite.roles,
			calendar: invite.calendar ?? null,
			createdBy: invite.createdBy,
			expiresAt: invite.expiresAt,
			uses: invite.uses,
			maxUses: invite.maxUses,
			for: invite.for ?? []
		}))
	};
}

// ---- a calendar's public page ----

export interface CalendarView {
	calendar: CalendarSummary;
	/** Listed and shown, from now on, soonest first. */
	events: FlatEventRecord[];
	/** Open, in the future and free. */
	slots: SlotSummary[];
	setUp: 'ready' | 'notSetUp' | 'unavailable';
	you: {
		/** Why they may not submit their own events here, in the rule's words, or `null` when they may:
		 *  the calendar's policy, the owner's standing and its block list decide, never membership. */
		refused: string | null;
		/** Of the groups they post as, those the same rule lets submit here. */
		groups: string[];
		/** Any part of managing it: details, slots, listings or access. */
		manage: boolean;
		/** Their own submissions here that nothing has answered yet. */
		waiting: number;
		/** Submissions waiting for staff, for a viewer who answers them; `null` for anyone else. */
		queue: number | null;
		/** The slots their waiting submissions ask for, so the page can say they asked. */
		asked: string[];
	} | null;
}

/** An event is upcoming until it ends, or, without an end, until it starts. */
const upcoming = (event: { startsAt?: string; endsAt?: string }, now: Date) =>
	Date.parse(event.endsAt ?? event.startsAt ?? '') >= now.getTime();

/** `groups`: the groups the viewer posts as, each of which may submit as itself. `reader`: the
 *  viewer's own access to their calendar inbox, for the declines sent to them there. */
export async function calendarView(
	deps: CalendarDeps,
	did: string,
	rkey: string,
	viewer: string | null,
	groups: readonly string[] = [],
	reader: InboxReader | null = null
): Promise<CalendarView | null> {
	const uri = calendarUri(did, rkey);
	const found = (await calendarsOf(deps, did)).find((calendar) => calendar.uri === uri);
	if (!found) return null;
	const [loaded, access] = await Promise.all([
		loadCalendar(deps, did, found),
		venueAccess(deps, did)
	]);
	const now = deps.now();
	const shown = loaded.listings.filter(
		(listing) =>
			listing.event !== null && upcoming(listing.event, now) && isShown(listing, loaded.state)
	);
	const cards = await deps.index.cards(shown.map((listing) => listing.value.event));
	const events = shown
		.flatMap((listing) => cards.get(listing.value.event) ?? [])
		.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
	const slots = openSlotsOf(loaded, now).map(slotSummary);
	const group = access.state === 'ready' ? access.group : null;
	let you: CalendarView['you'] = null;
	if (group && viewer) {
		const answers = holds(group, viewer, 'manageListings', uri);
		// Their own, read where they wrote them, with what they were told of each.
		const own = (await submissionsOf(deps, viewer)).filter((s) => s.value.calendar === uri);
		const told =
			own.length > 0 ? await deps.inboxes.declinedOf(own, reader) : new Map<string, Declined>();
		const state = { ...loaded.state, submissions: own, declined: [...told.keys()] };
		const waiting = own.filter((submission) => waits(submission, state));
		const may = decideSubmitter(viewer, loaded.state);
		you = {
			refused: may.ok ? null : may.reason,
			groups: groups.filter((account) => decideSubmitter(account, loaded.state).ok),
			manage: (['editCalendar', 'manageSlots', 'manageListings', 'manageAccess'] as const).some(
				(id) => holds(group, viewer, id, uri)
			),
			waiting: waiting.length,
			queue: answers ? waitingFor(loaded).length : null,
			asked: waiting.flatMap((s) => s.value.slot ?? [])
		};
	}
	return { calendar: summaryOf(found), events, slots, setUp: access.state, you };
}

/** A calendar's slots that can be asked for: open, in the future and free, soonest first. */
function openSlotsOf(loaded: LoadedCalendar, now: Date): Ref<SlotRecord>[] {
	return loaded.slots
		.filter(
			(slot) =>
				slot.value.status !== SLOT_CLOSED &&
				Date.parse(slot.value.startsAt) > now.getTime() &&
				!holderOf(loaded.state, slot.uri)
		)
		.sort((a, b) => Date.parse(a.value.startsAt) - Date.parse(b.value.startsAt));
}

/** Submissions to a calendar that wait for staff: those the index knows of that nothing has
 *  answered. */
function waitingFor(loaded: LoadedCalendar): Ref<SubmissionRecord>[] {
	return (loaded.state.submissions ?? []).filter((submission) => waits(submission, loaded.state));
}

// ---- running one calendar ----

export interface QueueEntry {
	submission: string;
	author: string;
	event: string;
	card: FlatEventRecord | null;
	slot: SlotSummary | null;
	/** Its submitter's note to staff. */
	message: Note | null;
	/** Whether declining it now would leave the decline, and a note beside it, with atmo, which can
	 *  read them, rather than in its submitter's inbox. */
	declineKeptByAtmo: boolean;
	createdAt: string;
	/** Why accepting it now would be refused, if it would: the rule's own reason. */
	blocked: string | null;
	/** Whether its event is listed here already, so it asks to move that listing, which accepting
	 *  updates. */
	move: boolean;
}

export interface ListedEntry {
	listing: string;
	event: string;
	card: FlatEventRecord | null;
	slot: SlotSummary | null;
	view: ListingView;
	/** Whether the event has changed since staff listed it, so what is shown is not what they
	 *  approved. */
	changed: boolean;
}

export interface StandingEntry {
	uri: string;
	subject: string;
	/** Given on every calendar of the owner's, not this one alone. */
	everywhere: boolean;
}

export interface ManageView {
	calendar: CalendarSummary;
	can: {
		editCalendar: boolean;
		manageSlots: boolean;
		manageListings: boolean;
		manageAccess: boolean;
		/** Give and withdraw standing on this calendar. */
		standingHere: boolean;
		/** Give and withdraw standing on every calendar, and block and unblock accounts, since a block
		 *  reaches every calendar. */
		standingEverywhere: boolean;
	};
	slots: (SlotSummary & { heldBy: string | null })[];
	/** Waiting submissions, each series made together as one group, in the order they were made. */
	queue: QueueEntry[][];
	/** Where submitters' notes to the owner go now, for those who answer submissions here: its own
	 *  calendar inbox, or atmo. */
	notesTo: 'inbox' | 'atmo';
	/** Submissions staff declined, which only they and each submitter see, and atmo for those it
	 *  holds. */
	declined: ({
		submission: string;
		author: string;
		event: string;
		card: FlatEventRecord | null;
	} & Kept)[];
	listed: ListedEntry[];
	/** Who has standing here, for those who answer submissions here. */
	standing: StandingEntry[];
	/** Who the owner has blocked, for those who may block. */
	blocked: string[];
	access: AccessMatrix | null;
	/** The group-wide grants, read only here, so staff see what a role holds everywhere. */
	groupAccess: AccessMatrix | null;
}

/** `null` when the calendar isn't there, `'forbidden'` for someone who may run no part of it.
 *  Submitters' notes, from the venue's own calendar inbox or held by the app, only for a viewer who
 *  answers submissions here. */
export async function manageView(
	deps: CalendarDeps,
	did: string,
	rkey: string,
	viewer: string
): Promise<ManageView | 'forbidden' | 'notSetUp' | null> {
	const uri = calendarUri(did, rkey);
	const found = (await calendarsOf(deps, did)).find((calendar) => calendar.uri === uri);
	if (!found) return null;
	const access = await venueAccess(deps, did);
	if (access.state !== 'ready') return 'notSetUp';
	const { group, directory } = access;
	const standingFor = (calendar?: string) =>
		decideChangeStanding(group, viewer, {
			$type: NSID.standing,
			subject: did,
			...(calendar ? { calendar } : {}),
			createdAt: deps.now().toISOString()
		}).ok;
	const can = {
		editCalendar: holds(group, viewer, 'editCalendar', uri),
		manageSlots: holds(group, viewer, 'manageSlots', uri),
		manageListings: holds(group, viewer, 'manageListings', uri),
		manageAccess: holds(group, viewer, 'manageAccess', uri),
		standingHere: standingFor(uri),
		standingEverywhere: standingFor()
	};
	if (!Object.values(can).some(Boolean)) return 'forbidden';

	const loaded = await loadCalendar(deps, did, found);
	const now = deps.now();
	const slotByUri = new Map(loaded.slots.map((slot) => [slot.uri, slot]));
	const slotOf = (slot?: string) => {
		const found = slot ? slotByUri.get(slot) : undefined;
		return found ? slotSummary(found) : null;
	};

	let queue: QueueEntry[][] = [];
	let listed: ListedEntry[] = [];
	let declined: ManageView['declined'] = [];
	let notesTo: ManageView['notesTo'] = 'atmo';
	if (can.manageListings) {
		const waiting = waitingFor(loaded);
		const told = (loaded.state.submissions ?? []).filter((s) =>
			(loaded.state.declined ?? []).includes(s.uri)
		);
		const authors = [...new Set(waiting.map((s) => s.uri.split('/')[2] ?? ''))];
		const [events, messages, cards, reaching, inbox] = await Promise.all([
			deps.index.events(waiting.map((s) => s.value.event)),
			deps.inboxes.messages(waiting),
			deps.index.cards([
				...waiting.map((s) => s.value.event),
				...told.map((s) => s.value.event),
				...loaded.listings.map((l) => l.value.event)
			]),
			Promise.all(
				authors.map(
					async (author) => [author, await deps.inboxes.reachesSubmitter(did, author)] as const
				)
			).then((each) => new Map(each)),
			inboxState(access.ownInbox)
		]);
		notesTo = inbox === 'on' ? 'inbox' : 'atmo';
		const kept = new Map(loaded.declines.map((d) => [d.submission, d.keptByAtmo]));
		declined = told.map((submission) => ({
			submission: submission.uri,
			author: submission.uri.split('/')[2] ?? '',
			event: submission.value.event,
			card: cards.get(submission.value.event) ?? null,
			keptByAtmo: kept.get(submission.uri) ?? true
		}));
		const listedEvents = new Set(
			loaded.listings.filter((l) => l.value.status === LISTED).map((l) => l.value.event)
		);
		queue = groupSeries(waiting).map((series) =>
			series.map((submission) => {
				const decision = decideAcceptSubmission(group, viewer, {
					submission,
					slot: submission.value.slot ? (slotByUri.get(submission.value.slot) ?? null) : undefined,
					event: events.get(submission.value.event) ?? null,
					state: loaded.state,
					now
				});
				return {
					submission: submission.uri,
					author: submission.uri.split('/')[2] ?? '',
					event: submission.value.event,
					card: cards.get(submission.value.event) ?? null,
					slot: slotOf(submission.value.slot),
					message: messages.get(submission.uri) ?? null,
					declineKeptByAtmo: !reaching.get(submission.uri.split('/')[2] ?? ''),
					createdAt: submission.value.createdAt,
					blocked: decision.ok ? null : decision.reason,
					move: listedEvents.has(submission.value.event)
				};
			})
		);
		listed = loaded.listings
			.filter((listing) => listing.value.status === LISTED)
			.map((listing) => ({
				listing: listing.uri,
				event: listing.value.event,
				card: cards.get(listing.value.event) ?? null,
				slot: slotOf(listing.value.slot),
				view: viewOf(listing, loaded.state),
				changed: changedSinceListed(listing)
			}));
	}

	return {
		calendar: summaryOf(found),
		can,
		slots: loaded.slots
			.sort((a, b) => Date.parse(a.value.startsAt) - Date.parse(b.value.startsAt))
			.map((slot) => ({
				...slotSummary(slot),
				heldBy: holderOf(loaded.state, slot.uri)?.value.event ?? null
			})),
		queue,
		notesTo,
		declined,
		listed,
		standing: can.manageListings
			? (loaded.state.standing ?? [])
					.filter((given) => given.value.calendar === undefined || given.value.calendar === uri)
					.map((given) => ({
						uri: given.uri,
						subject: given.value.subject,
						everywhere: given.value.calendar === undefined
					}))
			: [],
		blocked: can.standingEverywhere ? [...(loaded.state.blocked ?? [])] : [],
		access:
			can.manageAccess || isMember(group, viewer) ? matrixOf(group, directory, viewer, uri) : null,
		groupAccess: isMember(group, viewer)
			? { ...matrixOf(group, directory, viewer), editable: false }
			: null
	};
}

// ---- a submitter's own submissions ----

/** How a submission stands to its author: its listing's view once a listing answers it, `declined`
 *  once the owner declined it, which only the owner and the author see, and otherwise `waiting`. */
export type SubmissionState = ListingView | 'waiting' | 'declined';

export interface MySubmission {
	uri: string;
	/** The calendar it names, by URI, whether or not that calendar can be read now. */
	to: string;
	calendar: {
		uri: string;
		name: string;
		group: string;
		rkey: string;
		timezone: string | null;
	} | null;
	event: string;
	card: FlatEventRecord | null;
	slot: SlotSummary | null;
	createdAt: string;
	state: SubmissionState;
	listing: string | null;
	/** The owner's decline, with staff's note beside it, while `state` is `declined`. */
	declined: Declined | null;
}

export interface MineView {
	submissions: MySubmission[];
	events: FlatEventRecord[];
}

/** An account's own submissions and upcoming events: a person's, or a group's they post as.
 *  `reader`: the person's own access to the account's calendar inbox, where owners' answers go. */
export async function mineView(
	deps: CalendarDeps,
	viewer: string,
	reader: InboxReader | null = null
): Promise<MineView> {
	const now = deps.now();
	const [submissions, events] = await Promise.all([
		submissionsOf(deps, viewer),
		deps.index.upcomingBy(viewer, now.toISOString())
	]);
	const groups = [...new Set(submissions.map((s) => s.value.calendar.split('/')[2] ?? ''))];
	const venues = new Map(
		await Promise.all(
			groups.map(async (group) => {
				try {
					const [calendars, listings, slots] = await Promise.all([
						calendarsOf(deps, group),
						listingsOf(deps, group),
						slotsOf(deps, group)
					]);
					return [group, { calendars, listings, slots }] as const;
				} catch (e) {
					console.warn(`[calendars] ${group}: its calendars could not be read:`, e);
					return [group, null] as const;
				}
			})
		)
	);
	const [facts, cards, answers] = await Promise.all([
		deps.index.events([
			...new Set(
				[...venues.values()].flatMap((venue) => venue?.listings.map((l) => l.value.event) ?? [])
			)
		]),
		deps.index.cards(submissions.map((s) => s.value.event)),
		submissions.length > 0
			? deps.inboxes.declinedOf(submissions, reader)
			: new Map<string, Declined>()
	]);
	const declined = [...answers.keys()];
	return {
		events,
		submissions: submissions.flatMap((submission): MySubmission[] => {
			const group = submission.value.calendar.split('/')[2] ?? '';
			const venue = venues.get(group) ?? null;
			const calendar = venue?.calendars.find((c) => c.uri === submission.value.calendar);
			const listings = (venue?.listings ?? [])
				.filter((l) => l.value.calendar === submission.value.calendar)
				.map((l) => ({ ...l, event: facts.get(l.value.event) ?? null }));
			const slot = submission.value.slot
				? venue?.slots.find((s) => s.uri === submission.value.slot)
				: undefined;
			const answer = listings.find((l) => l.value.submission === submission.uri);
			// The calendar as its author can judge it: its own submissions, and what it was told of them.
			const state: CalendarState | null = calendar
				? {
						calendar,
						listings,
						slots: venue?.slots ?? [],
						submissions,
						declined
					}
				: null;
			const told = declined.includes(submission.uri);
			// One a later, accepted move replaced waits for nothing and lists nothing: the move's own
			// submission stands for the event.
			if (!answer && !told && state && !waits(submission, state)) return [];
			return [
				{
					uri: submission.uri,
					to: submission.value.calendar,
					calendar: calendar
						? {
								uri: calendar.uri,
								name: calendar.value.name,
								group,
								rkey: rkeyOf(calendar.uri),
								timezone: calendar.value.timezone ?? null
							}
						: null,
					event: submission.value.event,
					card: cards.get(submission.value.event) ?? null,
					slot: slot ? slotSummary(slot) : null,
					createdAt: submission.value.createdAt,
					state: answer && state ? viewOf(answer, state) : told ? 'declined' : 'waiting',
					listing: answer?.uri ?? null,
					declined: !answer && told ? (answers.get(submission.uri) ?? null) : null
				}
			];
		})
	};
}

// ---- submitting ----

export interface SubmitView {
	calendar: CalendarSummary & { group: string };
	slot: SlotSummary | null;
	/** The account's upcoming events, each with whether it fits the slot, and why it can't go to this
	 *  calendar at all now (the rule's reason: it waits here already), if it can't. */
	events: (FlatEventRecord & { fits: boolean; refused: string | null })[];
	/** Whether the account may submit here at all, by the calendar's policy, the owner's standing and
	 *  its block list, with the rule's reason when not; `null` while the venue doesn't run its
	 *  calendars on atmo. */
	may: { ok: true } | { ok: false; reason: string } | null;
	/** Whether a note sent with the submission would be held by atmo, which can read it, rather than
	 *  go into the owner's inbox. */
	noteKeptByAtmo: boolean;
}

/** For submitting to one calendar, perhaps for one of its slots: the submitting account's events
 *  that could go. The account is the person, or a group they post as, acting through `account`. */
export async function submitView(
	deps: CalendarDeps,
	submitter: string,
	target: { calendar?: string; slot?: string },
	account: AccountActs | null = null
): Promise<SubmitView | null> {
	let slot: Ref<SlotRecord> | null = null;
	let calendarUriWanted = target.calendar;
	if (target.slot) {
		const found = await deps.repos.get(target.slot);
		slot = found ? parseSlot(found) : null;
		if (!slot) return null;
		calendarUriWanted = slot.value.calendar;
	}
	if (!calendarUriWanted) return null;
	const found = await deps.repos.get(calendarUriWanted);
	const calendar = found ? parseCalendar(found) : null;
	if (!calendar) return null;
	const group = calendarUriWanted.split('/')[2] ?? '';
	const [events, access, loaded, submitted, notesReach] = await Promise.all([
		deps.index.upcomingBy(submitter, deps.now().toISOString()),
		venueAccess(deps, group),
		loadCalendar(deps, group, calendar),
		submissionsOf(deps, submitter),
		account ? deps.inboxes.reachesOwner(group, account) : false
	]);
	const may = decideSubmitter(submitter, loaded.state);
	return {
		calendar: { ...summaryOf(calendar), group },
		slot: slot ? slotSummary(slot) : null,
		events: events.map((event) => {
			const decision = decideSubmitEvent({
				calendar: calendar.uri,
				event: event.uri,
				submitted,
				state: loaded.state
			});
			return {
				...event,
				fits: slot ? fits(factsOf(event.uri, event), slot.value) : true,
				refused: decision.ok ? null : decision.reason
			};
		}),
		may:
			access.state !== 'ready' ? null : may.ok ? { ok: true } : { ok: false, reason: may.reason },
		noteKeptByAtmo: !notesReach
	};
}

// ---- an invite's landing page ----

export interface InviteView {
	group: string;
	calendar: { uri: string; name: string; rkey: string } | null;
	/** Each role it gives, with what the role may do, for the page to say in a sentence. */
	roles: {
		key: string;
		name: string;
		grants: { everywhere: string[]; calendars: { name: string; grants: string[] }[] };
	}[];
	expiresAt: string;
	/** Whether it could still be used by someone. */
	live: boolean;
	/** Why it can't be, for anyone: told plainly even to someone signed out. */
	ended: 'revoked' | 'expired' | 'usedUp' | null;
	/** For a signed-in visitor: whether they may use it now, and if not, the rule's reason. */
	you: { ok: true } | { ok: false; code: string; reason: string } | null;
	joinPolicy: string | null;
}

export async function inviteView(
	deps: CalendarDeps,
	codeHash: string,
	viewer: string | null
): Promise<InviteView | null> {
	const stored = await deps.state.inviteByHash(codeHash);
	if (!stored) return null;
	const { invite, group } = stored;
	const now = deps.now();
	const [access, calendar] = await Promise.all([
		venueAccess(deps, group),
		invite.calendar ? deps.repos.get(invite.calendar).catch(() => null) : null
	]);
	const parsed = calendar ? parseCalendar(calendar) : null;
	const directory = access.state === 'ready' ? access.directory : null;
	const records = access.state === 'ready' ? access.group.access : undefined;
	const calendars = records ? await calendarsOf(deps, group).catch(() => []) : [];
	const grantOf = (record: AccessRecord | undefined, role: string) => [
		...(record?.grants.find((grant) => grant.role === role)?.capabilities ?? [])
	];
	return {
		group,
		calendar: parsed
			? { uri: parsed.uri, name: parsed.value.name, rkey: rkeyOf(parsed.uri) }
			: null,
		roles: invite.roles.map((key) => ({
			key,
			name: directory?.roles[key]?.displayName || key,
			grants: {
				everywhere: grantOf(records?.group, key),
				calendars: calendars.map((found) => ({
					name: found.value.name,
					grants: grantOf(records?.calendars?.[found.uri], key)
				}))
			}
		})),
		expiresAt: invite.expiresAt,
		live: isLive(invite, now),
		ended: invite.revokedAt
			? 'revoked'
			: now.getTime() >= Date.parse(invite.expiresAt)
				? 'expired'
				: invite.maxUses > 0 && invite.uses >= invite.maxUses
					? 'usedUp'
					: null,
		you:
			viewer && access.state === 'ready'
				? (() => {
						const decision = checkInvite(invite, { group: access.group, redeemer: viewer, now });
						return decision.ok ? { ok: true as const } : decision;
					})()
				: null,
		joinPolicy: directory?.joinPolicy ?? null
	};
}
