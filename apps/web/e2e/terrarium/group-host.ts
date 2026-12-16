// What the group tests read and do at a group host without a browser: the sandbox's groups, as
// its control API gives them, an admin letting someone in, and what the host and each person's own
// PDS hold. Each is asked as an app would ask it, at the network's addresses (intercept.ts).
import { createHash, createPrivateKey, randomBytes, sign, type JsonWebKey } from 'node:crypto';
import { P256Keypair } from '@atproto/crypto';
import { createSpaceSigHeaders } from '@atproto/space';
import { serviceAuth, type Account, type Group } from '@saeris/terrarium';
import { EVENT, control, records, session } from './network.ts';

export type { Group };

/** A group, by its name in the sandbox (sandbox.ts). */
export const group = (name: string) => control<Group>(`/groups/${name}`);

/** The group's founder lets `who` in, as an admin does at the group host: their membership,
 *  written as the group. Their own side of it, their `org.atgrp.confirmation`, is left to their
 *  app. */
export async function admit(name: string, who: Account) {
	await control(`/groups/${name}/admit`, { account: who.name });
}

/** The group's host, as Terrarium's group helpers call it. */
function hostOf(at: Group) {
	const host = new URL(at.endpoint);
	return { fetch, host: host.origin, did: `did:web:${host.hostname}` };
}

/** Whether the person's own repo holds their side of a membership in the group: written by their
 *  app, never by the group. Read from their own PDS, signed in as them. */
export async function confirmed(who: Account, at: Group): Promise<boolean> {
	const params = new URLSearchParams({
		space: `at:space/${at.did}/org.atgrp.members/self`,
		repo: who.did,
		collection: 'org.atgrp.confirmation',
		rkey: 'self'
	});
	const response = await (
		await session(who)
	).handle(`/xrpc/com.atproto.space.getRecord?${params}`, { method: 'GET' });
	if (response.ok) return true;
	const { error } = (await response.json()) as { error?: string };
	// Cirrus says RepoNotFound while the person has nothing at all in the space, the reference PDS
	// RecordNotFound.
	if (error === 'RecordNotFound' || error === 'RepoNotFound') return false;
	throw new Error(`${who.handle}'s confirmation in ${at.handle}: ${response.status} ${error}`);
}

/** The DIDs of the groups the host counts the person a member of, as it tells them, by service
 *  auth from their own PDS. */
export async function groupsOf(who: Account, at: Group): Promise<string[]> {
	const host = hostOf(at);
	const lxm = 'org.atgrp.internal.getActorGroups';
	const token = await serviceAuth(host, who, lxm);
	const url = new URL(`/xrpc/${lxm}`, host.host);
	url.searchParams.set('actor', who.did);
	const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
	if (!response.ok) throw new Error(`${lxm} for ${who.handle}: ${response.status}`);
	return ((await response.json()) as { groups: { did: string }[] }).groups.map(({ did }) => did);
}

/** The group's public events, from its repo at its host. */
export const groupEvents = (at: Group) => records<{ name?: string }>(at.endpoint, at.did, EVENT);

/** A collection in the group's public repo at its host, as anyone reads it. */
export const groupRecords = <T = Record<string, unknown>>(at: Group, collection: string) =>
	records<T>(at.endpoint, at.did, collection);

/**
 * The records of `collection` that `writer` wrote in `owner`'s calendar inbox, as `reader` reads
 * them: with a space credential `owner`'s PDS, the inbox's authority, gives `reader` on a
 * delegation from their own PDS, at the host of the writer's repo. Throws with the authority's
 * answer when it refuses.
 */
export async function inboxRecords<T = Record<string, unknown>>(
	reader: Account,
	owner: Account,
	writer: Group,
	collection: string
): Promise<T[]> {
	const space = `at:space/${owner.did}/community.lexicon.calendar.inbox/self`;
	const delegated = await (
		await session(reader)
	).handle(`/xrpc/com.atproto.space.getDelegationToken?${new URLSearchParams({ space })}`, {
		method: 'GET'
	});
	if (!delegated.ok)
		throw new Error(`${reader.handle}'s PDS gave no delegation: ${delegated.status}`);
	const { token } = (await delegated.json()) as { token: string };
	const keypair = await P256Keypair.create();
	const issued = await fetch(
		new URL('/xrpc/com.atproto.space.authorizeSpaceSync', owner.endpoint),
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ space, credentialKey: keypair.did(), delegationToken: token })
		}
	);
	const granted = (await issued.json()) as { credential?: string; error?: string };
	if (!issued.ok || !granted.credential) throw new Error(granted.error ?? String(issued.status));
	const url = new URL('/xrpc/com.atproto.space.listRecords', writer.endpoint);
	url.search = new URLSearchParams({
		space,
		repo: writer.did,
		collection,
		limit: '100'
	}).toString();
	const { headers } = await createSpaceSigHeaders({
		authorization: `Atproto-Space-Credential ${granted.credential}`,
		audience: writer.did as `did:${string}:${string}`,
		keypair
	});
	const response = await fetch(url, { headers });
	const answer = (await response.json()) as { records?: { value: T }[]; error?: string };
	// A writer with nothing there yet.
	if (answer.error === 'RepoNotFound') return [];
	if (!response.ok) throw new Error(`${writer.did}'s ${collection} in ${space}: ${answer.error}`);
	return (answer.records ?? []).map((record) => record.value);
}

/** An OAuth session's access token and the DPoP key it is bound to, as a client stores them. */
export interface HeldTokens {
	dpopKey: JsonWebKey;
	tokenSet: { access_token: string };
}

/**
 * The status the group's host answers a read as the group with `held`, a session someone approved:
 * its roles, from its members space, which only the group reads. DPoP-bound, as the OAuth client
 * that holds the session sends it, with a fresh proof, once more with the nonce the host asks for.
 */
export async function readAsGroup(held: HeldTokens, at: Group): Promise<number> {
	const key = createPrivateKey({ key: held.dpopKey, format: 'jwk' });
	const { kty, crv, x, y } = held.dpopKey;
	const b64 = (bytes: Buffer | string) => Buffer.from(bytes).toString('base64url');
	const token = held.tokenSet.access_token;
	const htu = `${at.endpoint}/xrpc/com.atproto.space.listRecords`;
	const url = new URL(htu);
	url.search = new URLSearchParams({
		space: `at:space/${at.did}/org.atgrp.members/self`,
		repo: at.did,
		collection: 'org.atgrp.role'
	}).toString();
	let nonce: string | undefined;
	for (let tries = 0; ; tries++) {
		const header = b64(JSON.stringify({ typ: 'dpop+jwt', alg: 'ES256', jwk: { kty, crv, x, y } }));
		const body = b64(
			JSON.stringify({
				jti: b64(randomBytes(12)),
				htm: 'GET',
				htu,
				iat: Math.floor(Date.now() / 1000),
				ath: b64(createHash('sha256').update(token).digest()),
				...(nonce ? { nonce } : {})
			})
		);
		const signature = sign('sha256', Buffer.from(`${header}.${body}`), {
			key,
			dsaEncoding: 'ieee-p1363'
		});
		const response = await fetch(url, {
			headers: { authorization: `DPoP ${token}`, dpop: `${header}.${body}.${b64(signature)}` }
		});
		const asked = response.headers.get('dpop-nonce');
		if (tries > 0 || !asked || asked === nonce || response.status !== 401) return response.status;
		nonce = asked;
	}
}
