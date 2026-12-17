// A venue, its people and every seam the calendar server talks through, in memory: repositories,
// the index, the app's state, the group host's directory and its join flow. Tests drive `act`
// against it exactly as the live wiring does. The venue's group holds only its staff; everyone who
// submits is an outside account and a member of nothing here.
import { tokenOf } from 'calendars/capabilities';
import type { RoleRecord } from 'calendars/group';
import type { JoinPolicy } from 'calendars/invites';
import { PRESETS, startingAccess } from 'calendars/presets';
import {
	NSID,
	SLOT_OPEN,
	SUBMISSIONS_OPEN,
	type AccessRecord,
	type Ref,
	type SubmissionRecord
} from 'calendars/records';
import type {
	AppState,
	CalendarDeps,
	GroupDirectory,
	InboxReader,
	Locks,
	PersonActs,
	StoredInvite,
	VenueSession
} from '../deps';
import type { FlatEventRecord } from '#lib/contrail.js';
import { calendarInbox } from '../../ids';
import { factsOf } from '../facts';
import { inboxBacked } from '../inboxes';
import { memoryLocks, type HeldInboxes } from '../state';

export const VENUE = 'did:plc:hopyard';
// The venue's own people.
export const OWNER = 'did:plc:owner';
export const STAFF = 'did:plc:staff';
/** Bar staff: a member who runs no calendar. */
export const BAR = 'did:plc:bar';
// Outside accounts, members of nothing here: two promoters who submit their own events, and two
// more.
export const HOST = 'did:plc:host';
export const HOST_2 = 'did:plc:host2';
export const OUTSIDER = 'did:plc:outsider';
export const NEWCOMER = 'did:plc:newcomer';

export const uri = (did: string, collection: string, rkey: string) =>
	`at://${did}/${collection}/${rkey}`;

export const MAIN = uri(VENUE, NSID.calendar, 'main');
export const FRIDAY = uri(VENUE, NSID.slot, 'friday');

export const NOW = new Date('2026-12-01T12:00:00.000Z');

const ROLES: Record<string, RoleRecord> = {
	member: {},
	admin: { permissions: ['include:org.atgrp.authManageAdmin'], canAssign: ['*'] },
	staff: {
		permissions: ['include:org.atgrp.authManageMembers'],
		canAssign: ['member', 'bar']
	},
	bar: {}
};

const MEMBERS: Record<string, string[]> = {
	[OWNER]: ['member', 'admin'],
	[STAFF]: ['member', 'staff'],
	[BAR]: ['member', 'bar']
};

const MAIN_ACCESS: AccessRecord = {
	$type: NSID.access,
	grants: [{ role: 'staff', capabilities: [...PRESETS.staff, tokenOf('manageAccess')] }]
};

/** The base32 alphabet TIDs are written in, in order. */
const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

/** A stand-in for a record's CID, in the form a listing's `eventCid` takes, which changes whenever
 *  the record does. */
const cidOf = (value: unknown) => {
	let hash = [...JSON.stringify(value)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
	const chars = Array.from({ length: 52 }, () => {
		hash = (hash * 1_103_515_245 + 12_345) >>> 0;
		return 'abcdefghijklmnopqrstuvwxyz234567'[hash % 32];
	});
	return `bafyrei${chars.join('')}`;
};

/** An event by `author`, 19:00 to 22:00 on Friday the 4th. */
export const eventUri = (author: string, rkey = 'gig') => uri(author, NSID.event, rkey);

export interface Fake {
	deps: CalendarDeps;
	/** Every record in every repository, by URI. */
	records: Map<string, Record<string, unknown>>;
	directory: GroupDirectory;
	invites: Map<
		string,
		{ -readonly [K in keyof StoredInvite]: StoredInvite[K] } & { codeHash: string }
	>;
	/** What the app holds: declines, by submission, with their calendar; staff's notes beside them;
	 *  submitters' notes to staff; and the people whose calendar inbox it made. */
	declines: Map<string, string>;
	declineNotes: Map<string, string>;
	messages: Map<string, string>;
	madeInboxes: Set<string>;
	/** Every record written into a calendar inbox, by its URI in the space:
	 *  `at:space/<account>/<inbox type>/self/<writer>/<collection>/<rkey>`. */
	inboxRecords: Map<string, Record<string, unknown>>;
	/** What each group's calendar inbox takes (`groupInbox`); `null` for every group while `host`
	 *  is false, the default, as for a group with no shared session. While it is true the venue's
	 *  session may make and read its own inbox (`ownInbox`). */
	advertising: { host: boolean; accounts: Map<string, string[]> };
	/** Reads calendar inboxes as the host would let `did`: here, every record in them. */
	reader(did: string): InboxReader;
	/** The venue's block list. */
	blocked: Set<string>;
	/** Each write made as the group, in order. */
	venueWrites: string[];
	/** Requests to join waiting at the host, by DID. */
	waiting: Set<string>;
	confirmed: Set<string>;
	/** Whether the shared session is there at all, whether it may write memberships, and whether its
	 *  host granted it declines and notes into others' calendar inboxes. */
	session: { present: boolean; manageMembers: boolean; inboxes: boolean };
	/** `inbox`: what the person's sign-in lets the app do with calendar inboxes; nothing, by
	 *  default. */
	person(
		did: string,
		opts?: { mayWrite?: boolean; inbox?: { make: boolean; note: boolean } }
	): PersonActs;
	listings(): Ref<Record<string, unknown>>[];
}

export function fakeVenue(
	opts: { locks?: Locks; joinPolicy?: JoinPolicy; defaultRoles?: string[] } = {}
): Fake {
	const records = new Map<string, Record<string, unknown>>();
	const directory: GroupDirectory = {
		roles: structuredClone(ROLES),
		members: structuredClone(MEMBERS),
		joinPolicy: opts.joinPolicy ?? 'approval'
	};
	const invites = new Map<
		string,
		{ -readonly [K in keyof StoredInvite]: StoredInvite[K] } & { codeHash: string }
	>();
	const declines = new Map<string, string>();
	const declineNotes = new Map<string, string>();
	const messages = new Map<string, string>();
	const madeInboxes = new Set<string>();
	const inboxRecords = new Map<string, Record<string, unknown>>();
	const advertising = { host: false, accounts: new Map<string, string[]>() };
	const blocked = new Set<string>();
	const venueWrites: string[] = [];
	const waiting = new Set<string>();
	const confirmed = new Set<string>();
	const session = { present: true, manageMembers: true, inboxes: false };
	let clock = 0;

	records.set(MAIN, {
		$type: NSID.calendar,
		name: 'Live at the Hop Yard',
		submissions: SUBMISSIONS_OPEN,
		createdAt: NOW.toISOString()
	});
	records.set(uri(VENUE, NSID.access, 'self'), { ...startingAccess() });
	records.set(uri(VENUE, NSID.access, 'main'), { ...MAIN_ACCESS });
	records.set(FRIDAY, {
		$type: NSID.slot,
		calendar: MAIN,
		startsAt: '2026-12-04T18:00:00.000Z',
		endsAt: '2026-12-04T23:00:00.000Z',
		status: SLOT_OPEN,
		createdAt: '2026-11-20T00:00:00.000Z'
	});
	for (const author of [HOST, HOST_2, OUTSIDER, NEWCOMER]) {
		records.set(eventUri(author), {
			$type: NSID.event,
			name: `${author}'s gig`,
			startsAt: '2026-12-04T19:00:00.000Z',
			endsAt: '2026-12-04T22:00:00.000Z',
			createdAt: NOW.toISOString()
		});
	}

	/** Lets another request in between reads and writes, as the network would. */
	const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

	const list = (did: string, collection: string) =>
		[...records.entries()]
			.filter(([key]) => key.startsWith(`at://${did}/${collection}/`))
			.map(([key, value]) => ({ uri: key, value: structuredClone(value) as unknown }));

	const writeAs = async (did: string, collection: string, rkey: string, value: unknown) => {
		await tick();
		const key = uri(did, collection, rkey);
		records.set(key, structuredClone(value) as Record<string, unknown>);
		return key;
	};

	/** Writes `record` as `writer` into `account`'s calendar inbox. */
	const writeInbox = async (
		writer: string,
		account: string,
		collection: string,
		record: Record<string, unknown>
	) => {
		await tick();
		const key = `${calendarInbox(account)}/${writer}/${collection}/${(++clock).toString().padStart(4, '0')}`;
		inboxRecords.set(key, structuredClone(record));
		return key;
	};
	/** Every record in `account`'s calendar inbox, of `writer` alone when named. */
	const inInbox = (account: string, writer?: string) =>
		[...inboxRecords.entries()]
			.filter(([key]) => key.startsWith(`${calendarInbox(account)}/${writer ? `${writer}/` : ''}`))
			.map(([key, value]) => ({ uri: key, value: structuredClone(value) as unknown }));

	const venue: VenueSession = {
		authorisedBy: OWNER,
		authorisedAt: NOW.toISOString(),
		get manageMembers() {
			return session.manageMembers;
		},
		get inbox() {
			return session.inboxes
				? {
						create: (account: string, collection: string, record: Record<string, unknown>) =>
							writeInbox(VENUE, account, collection, record),
						list: async (account: string, collection: string) =>
							inInbox(account, VENUE).filter((ref) => ref.uri.includes(`/${collection}/`))
					}
				: null;
		},
		// The venue's own inbox, at a host that keeps one: turning it on makes it take declines and
		// notes, and reading it reads every record there.
		get ownInbox() {
			return advertising.host
				? {
						open: async () => {
							advertising.accounts.set(VENUE, [NSID.decline, NSID.note]);
							return true;
						},
						takes: async () => advertising.accounts.get(VENUE) ?? null,
						records: async (writers: readonly string[]) =>
							writers.flatMap((writer) => inInbox(VENUE, writer))
					}
				: null;
		},
		directory: async () => {
			await tick();
			return structuredClone(directory);
		},
		end: async () => {
			session.present = false;
		},
		writer: {
			async create(collection, rkey, record) {
				if (records.has(uri(VENUE, collection, rkey))) throw new Error('RecordAlreadyExists');
				venueWrites.push(`create ${collection}`);
				return writeAs(VENUE, collection, rkey, record);
			},
			async put(collection, rkey, record) {
				venueWrites.push(`put ${collection}`);
				return writeAs(VENUE, collection, rkey, record);
			},
			async remove(collection, rkey) {
				venueWrites.push(`delete ${collection}`);
				records.delete(uri(VENUE, collection, rkey));
			},
			async membership(member, roles, mode) {
				await tick();
				// As the reference host: a new membership only for a waiting request, always with `member`.
				if (!roles.includes('member')) throw new Error('MemberRole');
				if (mode === 'create' && !waiting.has(member)) throw new Error('JoinRequestNotFound');
				venueWrites.push(`${mode} membership`);
				waiting.delete(member);
				directory.members[member] = [...roles];
			}
		}
	};

	const kept = (from: Map<string, string>, subs: readonly string[]) =>
		new Map(subs.flatMap((s) => (from.has(s) ? [[s, from.get(s)!] as const] : [])));
	const held: HeldInboxes = {
		declined: async (calendar) =>
			[...declines.entries()].filter(([, c]) => c === calendar).map(([s]) => s),
		declinedOf: async (submissions) => submissions.filter((s) => declines.has(s)),
		declineNotes: async (subs) => kept(declineNotes, subs),
		async decline({ submission, calendar, note }) {
			if (declines.has(submission)) return false;
			declines.set(submission, calendar);
			if (note) declineNotes.set(submission, note);
			return true;
		},
		messages: async (subs) => kept(messages, subs),
		async saveMessage({ submission, body }) {
			messages.set(submission, body);
		},
		async forgetMessage(submission) {
			messages.delete(submission);
		},
		hasInbox: async (account) => madeInboxes.has(account),
		async keepInbox(account) {
			madeInboxes.add(account);
		}
	};

	const state: AppState = {
		blocked: async (group) => (group === VENUE ? [...blocked] : []),
		async block({ subject }) {
			blocked.add(subject);
		},
		async unblock(_group, subject) {
			blocked.delete(subject);
		},
		async addInvite({ id, codeHash, group, invite }) {
			invites.set(id, { id, codeHash, group, invite: { ...invite, code: '' } });
		},
		inviteByHash: async (hash) =>
			[...invites.values()].find((stored) => stored.codeHash === hash) ?? null,
		inviteById: async (id) => {
			const found = invites.get(id);
			return found ? structuredClone(found) : null;
		},
		invites: async (group) => [...invites.values()].filter((stored) => stored.group === group),
		async revokeInvite(id, by, at) {
			const found = invites.get(id);
			if (found) found.invite = { ...found.invite, revokedAt: at, revokedBy: by };
		},
		async useInvite(id) {
			const found = invites.get(id);
			if (!found) return false;
			const { invite } = found;
			if (invite.revokedAt || (invite.maxUses > 0 && invite.uses >= invite.maxUses)) return false;
			found.invite = { ...invite, uses: invite.uses + 1 };
			return true;
		}
	};

	const deps: CalendarDeps = {
		now: () => NOW,
		repos: {
			list: async (did, collection) => {
				await tick();
				return list(did, collection);
			},
			get: async (key) => {
				await tick();
				const value = records.get(key);
				return value ? { uri: key, value: structuredClone(value), cid: cidOf(value) } : null;
			}
		},
		index: {
			events: async (uris) =>
				new Map(
					uris.map((key) => {
						const value = records.get(key);
						return [key, value ? factsOf(key, value, cidOf(value)) : null];
					})
				),
			submissionsTo: async (calendar) =>
				[...records.entries()]
					.filter(
						([key, value]) => key.includes(`/${NSID.submission}/`) && value.calendar === calendar
					)
					.map(([key, value]) => ({ uri: key, value: value as SubmissionRecord })),
			notify: async () => {},
			cards: async (uris) =>
				new Map(
					uris.flatMap((key) => {
						const value = records.get(key);
						if (!value) return [];
						const [, , did = '', , rkey = ''] = key.split('/');
						const card = { ...value, uri: key, did, rkey, cid: null } as unknown as FlatEventRecord;
						return [[key, card] as const];
					})
				),
			upcomingBy: async (did) =>
				list(did, NSID.event).map(
					(ref) =>
						({
							...(ref.value as object),
							uri: ref.uri,
							did,
							rkey: ref.uri.split('/').at(-1),
							cid: null
						}) as unknown as FlatEventRecord
				),
			names: async () => new Map()
		},
		state,
		// The app's own inbox-backed implementation, over what this fake holds and its host.
		inboxes: inboxBacked({
			held,
			venue: async () => (session.present ? venue : null),
			groupInbox: async (account) =>
				advertising.host ? (advertising.accounts.get(account) ?? []) : null,
			now: () => NOW
		}),
		locks: opts.locks ?? memoryLocks(),
		venue: async () => (session.present ? venue : null),
		// Valid TIDs, in order: a submission's `series` must be one, or the lexicon refuses the record.
		tid: () =>
			`3m${[...(++clock).toString(32).padStart(11, '0')].map((c) => TID_ALPHABET[parseInt(c, 32)]).join('')}`
	};

	const person = (
		did: string,
		{ mayWrite = true, inbox = { make: false, note: false } } = {}
	): PersonActs => ({
		did,
		mayWrite: () => mayWrite,
		put: (collection, rkey, record) => writeAs(did, collection, rkey, record),
		async remove(collection, rkey) {
			await tick();
			records.delete(uri(did, collection, rkey));
		},
		inbox,
		makeInbox: async () => true,
		writeInbox: (account, collection, record) => writeInbox(did, account, collection, record),
		async requestJoin() {
			await tick();
			if (directory.joinPolicy === 'open') {
				directory.members[did] = ['member', ...(opts.defaultRoles ?? [])];
				return 'joined';
			}
			if (directory.joinPolicy === 'invite') throw new Error('JoinClosed');
			waiting.add(did);
			return 'pending';
		},
		joinWaiting: async () => waiting.has(did),
		async confirm() {
			confirmed.add(did);
		}
	});

	return {
		deps,
		records,
		directory,
		invites,
		declines,
		declineNotes,
		messages,
		madeInboxes,
		inboxRecords,
		advertising,
		reader: () => ({
			records: async (account, writers) => writers.flatMap((writer) => inInbox(account, writer))
		}),
		blocked,
		venueWrites,
		waiting,
		confirmed,
		session,
		person,
		listings: () => list(VENUE, NSID.listing) as Ref<Record<string, unknown>>[]
	};
}
