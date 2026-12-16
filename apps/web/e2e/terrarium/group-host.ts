// What the group tests read and do at a group host without a browser: the sandbox's groups, as
// its control API gives them, an admin letting someone in, and what the host and each person's own
// PDS hold. Each is asked as an app would ask it, at the network's addresses (intercept.ts).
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
