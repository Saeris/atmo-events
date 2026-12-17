import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import type { AtprotoAuthConfig } from '@svelte-atproto/oauth/server';
import { servedConfig } from '../contrail.config';
import { NSID } from 'calendars/records';
import { GROUP_SESSION_SCOPES } from '../groups/server/link-client';
import {
	GROUP_SUBMIT_SCOPE,
	grantsInboxRead,
	grantsInboxWrites,
	grantsMembershipWrites,
	grantsOwnInbox,
	grantsSubmissionWrites,
	NOTE_TO_OWNER_SCOPE,
	OWN_INBOX_SCOPE,
	SHARED_SESSION_SCOPE,
	SUBMIT_SCOPE,
	SUBMIT_SCOPES,
	VENUE_INBOX_SCOPE
} from './ids';
import { gateCalendarRoutes, NO_ROUTE, rerouteCalendars } from './reroute';
import { calendarsDb } from './server/calendars-db';
import { calendarsEnabled } from './server/enabled';
import { d1AppState, d1Inboxes, d1Locks } from './server/state';

// With calendars off the app must be exactly as it was: no route, no index collection, no
// permission, and nothing read or written in their database. And on, they need groups, since every
// calendar belongs to a group.

const created = vi.hoisted(() => ({ config: null as AtprotoAuthConfig | null }));
vi.mock('@svelte-atproto/oauth/server', () => ({
	createAtprotoAuth: (config: AtprotoAuthConfig) => {
		created.config = config;
		return {};
	}
}));

beforeEach(() => {
	for (const name of ['CALENDARS', 'GROUPS', 'GROUP_HOST_URL']) Reflect.deleteProperty(env, name);
});
afterEach(() => gateCalendarRoutes(() => true));

/** The sign-in library's configuration, as this build makes it with these settings and no others,
 *  in modules of its own, as a new isolate would. */
async function authConfig(settings: Record<string, string>): Promise<AtprotoAuthConfig> {
	vi.resetModules();
	const fresh = await import('cloudflare:workers');
	Object.assign(fresh.env, settings);
	const { getAuth } = await import('../atproto/server/oauth');
	getAuth();
	return created.config!;
}

const scopesOf = (scope: string | readonly string[] | undefined) => [scope ?? []].flat();

describe('the switch', () => {
	it('is on only with groups on and CALENDARS set to true', () => {
		expect(calendarsEnabled()).toBe(false);
		Object.assign(env, { CALENDARS: 'true' });
		expect(calendarsEnabled()).toBe(false);
		Object.assign(env, { GROUP_HOST_URL: 'https://host.example' });
		expect(calendarsEnabled()).toBe(true);
		Object.assign(env, { CALENDARS: 'yes' });
		expect(calendarsEnabled()).toBe(false);
		// Groups on at any host, with none preferred, are groups on.
		Object.assign(env, { CALENDARS: 'true', GROUPS: 'true' });
		Reflect.deleteProperty(env, 'GROUP_HOST_URL');
		expect(calendarsEnabled()).toBe(true);
	});
});

describe('with calendars off', () => {
	it('their addresses match no route, and no other address changes', () => {
		gateCalendarRoutes(() => false);

		for (const path of [
			'/calendars/did:plc:venue',
			'/calendars/mine',
			'/%63alendars/submit',
			'/oauth/calendars/callback'
		]) {
			expect(rerouteCalendars(path)).toBe(NO_ROUTE);
		}
		for (const path of ['/', '/groups/did:plc:venue', '/calendarsx', '/p/x/e/y']) {
			expect(rerouteCalendars(path)).toBeUndefined();
		}
	});

	it('their addresses are routed as usual with them on', () => {
		gateCalendarRoutes(() => true);
		expect(rerouteCalendars('/calendars/mine')).toBeUndefined();
	});

	it('the index serves no submissions, with groups on or off', () => {
		for (const groups of [false, true]) {
			expect(Object.keys(servedConfig(groups).collections)).not.toContain('calendarSubmission');
		}
		expect(Object.keys(servedConfig(true, true).collections)).toContain('calendarSubmission');
		// Calendars need groups: on without them, nothing of either is served.
		expect(Object.keys(servedConfig(false, true).collections)).not.toContain('calendarSubmission');
		expect(Object.keys(servedConfig(false, true).collections)).not.toContain('declaration');
	});

	// Lexicon generation reads `config`: with submissions in it, the next `pnpm generate` would
	// publish an unpublished draft's queries as this site's own.
	it('the config lexicons are generated from has no submissions, on or off', async () => {
		const { config } = await import('../contrail.config');
		expect(Object.keys(config.collections)).not.toContain('calendarSubmission');
	});

	// Their database is bound in every deployment, migrated or not: off, every store that holds
	// calendars' state refuses before it touches it, so nothing is read, written or made there.
	it('nothing reads or writes their database', async () => {
		const prepare = vi.fn();
		const batch = vi.fn();
		Object.assign(env, {
			GROUP_HOST_URL: 'https://host.example',
			CALENDARS_DB: { prepare, batch }
		});
		const state = d1AppState(calendarsDb);
		const held = d1Inboxes(calendarsDb);
		const attempts = [
			state.blocked('did:plc:venue'),
			state.inviteByHash('h'),
			held.declined('at://did:plc:venue/community.lexicon.calendar.calendar/main'),
			held.saveMessage({ submission: 's', calendar: 'c', author: 'a', body: 'b', at: 't' }),
			d1Locks(calendarsDb).run('k', async () => 'ran')
		];
		for (const attempt of attempts)
			await expect(attempt).rejects.toThrow('shared calendars are off');
		expect(prepare).not.toHaveBeenCalled();
		expect(batch).not.toHaveBeenCalled();
	});

	// Whether a group keeps a calendar inbox is asked as the group, through its shared session: off,
	// there is none, so no group host is asked and nothing is read to find one.
	it('no group is asked whether it keeps a calendar inbox', async () => {
		const prepare = vi.fn();
		Object.assign(env, { GROUP_HOST_URL: 'https://host.example', CALENDARS_DB: { prepare } });
		const { sharedSession } = await import('./server/shared-session');
		expect(await sharedSession('did:plc:venue')).toBeNull();
		expect(prepare).not.toHaveBeenCalled();
	});

	it('a person is asked for nothing of calendars, and a group link for what it was', async () => {
		const config = await authConfig({ GROUP_HOST_URL: 'https://host.example' });
		expect(scopesOf(config.scope).filter((scope) => scope.includes('calendar.submission'))).toEqual(
			[]
		);
		expect(scopesOf(config.scope)).not.toContain(OWN_INBOX_SCOPE);
		expect(scopesOf(config.scope)).not.toContain(NOTE_TO_OWNER_SCOPE);
		expect(scopesOf(config.scope).filter((scope) => scope.includes('calendar.inbox'))).toEqual([]);
		expect(config.delegated?.scope).toEqual(GROUP_SESSION_SCOPES);
	});
});

describe('with calendars on', () => {
	const on = { GROUP_HOST_URL: 'https://host.example', CALENDARS: 'true' };

	it("declares a person's submitting and own inbox, asked for at their first submission", async () => {
		const config = await authConfig(on);
		for (const scope of SUBMIT_SCOPES) expect(scopesOf(config.scope)).toContain(scope);
	});

	// A group submits its events as the group, so its link must be able to make and withdraw the
	// group's submissions. Posting is what a link is for: a host or a role that gives no submission
	// write must cost a group only its submitting, never its link, which the group code decides by
	// posting alone (lib/groups/server/link-client.ts `keepsApproval`).
	it("asks a group link to submit the group's events too, and nothing else more", async () => {
		const config = await authConfig(on);
		expect(config.delegated?.scope).toEqual([...GROUP_SESSION_SCOPES, GROUP_SUBMIT_SCOPE]);
		expect(config.delegated?.accept).toBeDefined();
	});
});

describe('the permissions', () => {
	it("ask a person only to write their own submissions, nothing of a venue's", () => {
		expect(SUBMIT_SCOPE).toBe('repo:community.lexicon.calendar.submission');
	});

	// An owner's answer can go into a person's inbox only once the person has one, and only the
	// person may make it, so it is asked for when they first submit, beside the one write
	// submitting needs; and their notes go into an owner's inbox, which they may write in and never
	// read, so nothing more of anyone else's inbox is asked.
	it("ask a submitter, beside that, to make and read their own calendar inbox and write notes into owners', and nothing else of anyone's inbox", () => {
		expect(SUBMIT_SCOPES).toEqual([
			SUBMIT_SCOPE,
			'space:community.lexicon.calendar.inbox?authority=self&skey=self&action=read&manage=create',
			'space:community.lexicon.calendar.inbox?authority=*&collection=community.lexicon.calendar.note&action=create'
		]);
		expect(grantsInboxWrites(NOTE_TO_OWNER_SCOPE, [NSID.note])).toBe(true);
		expect(grantsInboxWrites(NOTE_TO_OWNER_SCOPE, [NSID.decline])).toBe(false);
		expect(grantsInboxRead(NOTE_TO_OWNER_SCOPE, 'did:plc:venue', 'did:plc:me')).toBe(false);
	});

	it("ask the shared session for the venue's records, the standing that says who may submit among them, and members, never a submitter's submissions or events", () => {
		const scopes = SHARED_SESSION_SCOPE.split(' ');
		for (const collection of ['calendar', 'slot', 'listing', 'standing', 'access']) {
			expect(scopes).toContain(`repo:community.lexicon.calendar.${collection}`);
		}
		expect(scopes).toContain('include:org.atgrp.authManageMembers');
		expect(scopes.some((scope) => scope.includes('submission') || scope.includes('.event'))).toBe(
			false
		);
	});

	// Upstream's members-only events live in a space of this type: a calendars session that
	// claimed it would be handed someone's private events.
	it("never asks for the space type a group's members-only events live in", () => {
		expect(SHARED_SESSION_SCOPE).not.toContain('community.lexicon.calendar.collection');
		expect(SUBMIT_SCOPES.join(' ')).not.toContain('community.lexicon.calendar.collection');
		expect(GROUP_SUBMIT_SCOPE).not.toContain('community.lexicon.calendar.collection');
	});

	// The venue's answers go into submitters' inboxes as the venue, and it must read back its own
	// declines there, or it would answer a submission twice. It never reads anyone else's inbox
	// whole, nor writes anything else there; it makes and reads only its own, where notes to it go.
	it("ask the shared session to write declines and notes into others' calendar inboxes and read back its own, to make and read the group's own, and nothing more of any inbox", () => {
		const inboxes = SHARED_SESSION_SCOPE.split(' ').filter((scope) => scope.includes('.inbox'));
		expect(inboxes).toEqual([
			'space:community.lexicon.calendar.inbox?authority=*&collection=community.lexicon.calendar.decline&collection=community.lexicon.calendar.note&action=read_self&action=create',
			'space:community.lexicon.calendar.inbox?authority=self&skey=self&action=read&manage=create'
		]);
		// As both group hosts in the sandbox hand it back, with the group's DID for `self`.
		const venue = 'did:plc:venue';
		const granted = OWN_INBOX_SCOPE.replace('authority=self', `authority=${venue}`);
		expect(grantsOwnInbox(granted, venue, ['create'])).toBe(true);
		expect(grantsInboxRead(granted, venue, venue)).toBe(true);
		expect(grantsInboxRead(granted, 'did:plc:other', venue)).toBe(false);
	});

	it('read a granted inbox write only with every collection and action the app needs, as a host may grant a part', () => {
		const answers = [NSID.decline, NSID.note];
		expect(grantsInboxWrites(VENUE_INBOX_SCOPE, answers, true)).toBe(true);
		// Writing without reading back: a decline the venue couldn't read back would be answered
		// again.
		const writeOnly = VENUE_INBOX_SCOPE.replace('action=read_self&', '');
		expect(grantsInboxWrites(writeOnly, answers)).toBe(true);
		expect(grantsInboxWrites(writeOnly, answers, true)).toBe(false);
		// Declines alone, or a host that granted nothing.
		const declinesOnly = VENUE_INBOX_SCOPE.replace(`&collection=${NSID.note}`, '');
		expect(grantsInboxWrites(declinesOnly, answers, true)).toBe(false);
		expect(grantsInboxWrites('atproto', answers, true)).toBe(false);
		// One owner's inbox is not every owner's.
		const notes = `space:${NSID.inbox}?authority=*&collection=${NSID.note}&action=create`;
		const oneOwner = notes.replace('authority=*', 'authority=did:plc:venue');
		expect(grantsInboxWrites(oneOwner, [NSID.note])).toBe(false);
		expect(grantsInboxWrites(notes, [NSID.note])).toBe(true);
	});

	it("tell a person's own inbox from others', as a server hands `self` back as their DID", () => {
		const me = 'did:plc:me';
		const own = OWN_INBOX_SCOPE.replace('authority=self', `authority=${me}`);
		expect(grantsOwnInbox(own, me, ['create'])).toBe(true);
		expect(grantsInboxRead(own, me, me)).toBe(true);
		expect(grantsInboxRead(own, 'did:plc:venue', me)).toBe(false);
		const anyRead = `space:${NSID.inbox}?authority=*&action=read`;
		expect(grantsInboxRead(anyRead, 'did:plc:venue', me)).toBe(true);
		expect(grantsOwnInbox(anyRead, me, ['create'])).toBe(false);
		const manage = `space:${NSID.inbox}?authority=self&skey=self&manage=create&manage=update`;
		expect(grantsOwnInbox(manage, me, ['create', 'update'])).toBe(true);
		expect(grantsOwnInbox(own, me, ['create', 'update'])).toBe(false);
	});

	it('tell a granted membership write from a read alone, as a host hands the set back expanded', () => {
		const venue = 'did:plc:venue';
		const members = `space:org.atgrp.members?authority=${venue}&skey=self`;
		expect(
			grantsMembershipWrites(
				`${members}&collection=org.atgrp.membership&action=read&action=create&action=update&action=delete`,
				venue
			)
		).toBe(true);
		expect(grantsMembershipWrites('include:org.atgrp.authManageMembers', venue)).toBe(true);
		expect(grantsMembershipWrites(`${members}&action=read`, venue)).toBe(false);
		expect(
			grantsMembershipWrites(
				`${members}&collection=org.atgrp.role&action=create&action=update`,
				venue
			)
		).toBe(false);
	});

	// A group submits through a grant of making and deleting submissions alone, which is all the
	// app does with one: read as needing every write, that grant would never let it submit.
	it('take a submission grant of the two writes the app makes, and no less', () => {
		expect(grantsSubmissionWrites(GROUP_SUBMIT_SCOPE)).toBe(true);
		expect(grantsSubmissionWrites(SUBMIT_SCOPE)).toBe(true);
		expect(grantsSubmissionWrites(`repo:${NSID.submission}?action=create`)).toBe(false);
		expect(
			grantsSubmissionWrites(`repo?collection=${NSID.submission}&action=create&action=delete`)
		).toBe(true);
		expect(grantsSubmissionWrites(`repo:${NSID.event}`)).toBe(false);
		expect(grantsSubmissionWrites('repo:%E0%A4%A')).toBe(false);
	});
});
