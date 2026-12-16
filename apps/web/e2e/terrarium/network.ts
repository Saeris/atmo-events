// What the Terrarium tests read and write without a browser: repos at each person's PDS, and what
// atmo serves. The test process is pointed at the sandbox (intercept.ts), so it reaches each PDS
// with atcute's clients at the address its DID document names, and atmo at its dev server's own
// port.
import { Client, ok, simpleFetchHandler } from '@atcute/client';
import { PasswordSession } from '@atcute/password-session';
import type { ActorIdentifier, Nsid } from '@atcute/lexicons';
import type {} from '@atcute/atproto';
import type { Account } from '@saeris/terrarium';
import { CONTROL, PORTS, type PersonName } from './sandbox.ts';

export const EVENT = 'community.lexicon.calendar.event';
export const RSVP = 'community.lexicon.calendar.rsvp';

/** atmo's dev server at its own address, for reads that need no sign-in. */
export const ATMO_LOCAL = `http://127.0.0.1:${PORTS.atmo}`;

/** The secret vite.terrarium.config.ts gives atmo's cron. */
export const CRON_SECRET = 'terrarium';

/** What the sandbox's control API answers at `path`, or to `body` posted there. */
export async function control<T>(path: string, body?: unknown): Promise<T> {
	const response = await fetch(`${CONTROL}${path}`, {
		method: body === undefined ? 'GET' : 'POST',
		headers: body === undefined ? {} : { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	if (!response.ok) {
		throw new Error(`Terrarium's ${path}: ${response.status} ${await response.text()}`);
	}
	return (await response.json()) as T;
}

/** A person in the sandbox, with their handle, PDS and password. */
export const person = (name: PersonName) => control<Account>(`/accounts/${name}`);

/** A client for anyone's reads at a PDS or group host, signed in as nobody. */
export const reader = (service: string) => new Client({ handler: simpleFetchHandler({ service }) });

/** A session at the person's own PDS, signed in with their password, as a script of theirs would
 *  be. Its `handle` calls what no atcute lexicon types yet, such as the spaces beta's methods. */
export const session = (who: Account) =>
	PasswordSession.login({ service: who.endpoint, identifier: who.handle, password: who.password });

/** A client signed in as the person at their own PDS. */
export const signedIn = async (who: Account) => new Client({ handler: await session(who) });

export interface RepoRecord<T = Record<string, unknown>> {
	uri: string;
	cid: string;
	value: T;
}

/** A collection in a repo, as its PDS (or group host) gives it to anyone. */
export async function records<T = Record<string, unknown>>(
	service: string,
	repo: string,
	collection: string
) {
	const { records } = await ok(
		reader(service).get('com.atproto.repo.listRecords', {
			params: { repo: repo as ActorIdentifier, collection: collection as Nsid, limit: 100 }
		})
	);
	return records as unknown as RepoRecord<T>[];
}

/** Writes a record to the person's repo without atmo, so atmo can learn of it only from Jetstream. */
export async function createRecord(who: Account, collection: string, record: object) {
	const client = await signedIn(who);
	return ok(
		client.post('com.atproto.repo.createRecord', {
			input: {
				repo: who.did as ActorIdentifier,
				collection: collection as Nsid,
				record: { $type: collection, ...record }
			}
		})
	);
}

/** One run of atmo's cron, which reads Jetstream from where the last run left off, for
 *  CRON_DRAIN_MS (vite.terrarium.config.ts). */
export async function runCron() {
	const response = await fetch(`${ATMO_LOCAL}/api/cron`, {
		method: 'POST',
		headers: { 'X-Cron-Secret': CRON_SECRET }
	});
	if (!response.ok) throw new Error(`atmo's cron: ${response.status}`);
}

/** An event as atmo has it indexed, or undefined while atmo does not. */
export async function atmoEvent(actor: string, rkey: string) {
	const response = await fetch(`${ATMO_LOCAL}/p/${actor}/e/${rkey}/data.json`);
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`atmo's event data: ${response.status}`);
	return (await response.json()) as {
		value?: { name?: string };
		rsvps?: { going?: { did: string }[] };
	};
}

export const rkeyOf = (uri: string) => uri.split('/').pop() ?? '';
