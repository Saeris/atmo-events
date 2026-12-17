// A calendar inbox as a space: whether a space is one, as the inbox lexicon says, and reading the
// declines and notes some of its writers wrote there with a holder's own space credential. A
// person's inbox is read with their own access (./live.ts), a group's as the group
// (./shared-session.ts).
import { NSID, type Ref } from 'calendars/records';
import {
	credentialSpaceReader,
	isSpaceAccessDenied,
	type SpaceHolder
} from '#lib/spaces/server/space-read.js';

/** Whether `policy`, a space's as its authority answers it, is a calendar inbox's: anyone may write
 *  in it and nobody but its owner reads it. One made before by something else under the same type
 *  is used only then. */
export function isInboxPolicy(policy: unknown): boolean {
	const found = policy as { $type?: unknown; publicRead?: unknown; publicWrite?: unknown } | null;
	return (
		found?.$type === 'com.atproto.memberspace.policy' &&
		found.publicWrite === true &&
		found.publicRead !== true
	);
}

/** Every decline and note in `space` written by one of `from`, read as `holder`, by their URIs in
 *  the space: what anyone else wrote is never read. Empty when the holder may not read it, or it
 *  isn't there; throws when it can't be read. */
export async function inboxRecordsFrom(
	holder: SpaceHolder,
	space: string,
	from: readonly string[]
): Promise<Ref<unknown>[]> {
	if (from.length === 0) return [];
	const reader = credentialSpaceReader(holder);
	try {
		const writers = (await reader.writers(space)).filter(
			(writer) => !writer.empty && from.includes(writer.did)
		);
		const lists = await Promise.all(
			writers.flatMap(({ did: repo }) =>
				[NSID.decline, NSID.note].map((collection) => reader.list({ space, repo, collection }))
			)
		);
		return lists.flatMap(({ records }) => records.map(({ uri, value }) => ({ uri, value })));
	} catch (e) {
		// Not theirs to read, or not there.
		if (isSpaceAccessDenied(e)) {
			console.warn(`[calendars] ${space} was not let read, so nothing in it is shown`);
			return [];
		}
		throw e;
	}
}
