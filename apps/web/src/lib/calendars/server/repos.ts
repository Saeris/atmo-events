// Public records read from their authors' repositories, without signing in: a venue's calendars,
// slots, listings and access records from the group's repo, and a submission or an event from its
// author's. Read where they are written, so a decision judges what is there now, not what the index
// last saw.
import { resolveGroup } from '#lib/groups/server/group.js';
import { fetchOtherServer } from '#lib/spaces/server/other-servers.js';
import { answerError, isRecordNotFound, readXrpc } from '#lib/groups/server/xrpc.js';
import type { Ref } from 'calendars/records';
import type { PublicRepos } from './deps';

const LIST_PAGE = 100;
/** A venue's records of one kind read at most: past this, the oldest are not seen. */
const MAX_PAGES = 10;

async function pdsOf(did: string): Promise<string> {
	const resolved = await resolveGroup(did);
	if (!resolved) throw new Error(`${did} could not be resolved`);
	return resolved.pds;
}

/** `at://did/collection/rkey`, or null for anything else, including a handle. */
export function parseRecordUri(
	uri: string
): { did: string; collection: string; rkey: string } | null {
	const match =
		/^at:\/\/(did:[a-z]+:[a-zA-Z0-9._:%-]+)\/([a-zA-Z0-9.-]+)\/([a-zA-Z0-9._:~-]+)$/.exec(uri);
	return match ? { did: match[1]!, collection: match[2]!, rkey: match[3]! } : null;
}

export function publicRepos(): PublicRepos {
	return {
		async list(did, collection) {
			const pds = await pdsOf(did);
			const found: Ref<unknown>[] = [];
			let cursor: string | undefined;
			for (let page = 0; page < MAX_PAGES; page++) {
				const url = new URL('/xrpc/com.atproto.repo.listRecords', pds);
				url.searchParams.set('repo', did);
				url.searchParams.set('collection', collection);
				url.searchParams.set('limit', String(LIST_PAGE));
				if (cursor) url.searchParams.set('cursor', cursor);
				const answer = await readXrpc(await fetchOtherServer(url, { method: 'GET' }));
				if (!answer.ok) throw answerError('com.atproto.repo.listRecords', answer);
				const records = Array.isArray(answer.data.records) ? answer.data.records : [];
				for (const entry of records) {
					const { uri, value } = (entry ?? {}) as Record<string, unknown>;
					if (typeof uri === 'string' && value && typeof value === 'object') {
						found.push({ uri, value });
					}
				}
				const next = typeof answer.data.cursor === 'string' ? answer.data.cursor : '';
				if (!next || records.length === 0) break;
				cursor = next;
			}
			return found;
		},
		async get(uri) {
			const parts = parseRecordUri(uri);
			if (!parts) return null;
			const url = new URL('/xrpc/com.atproto.repo.getRecord', await pdsOf(parts.did));
			url.searchParams.set('repo', parts.did);
			url.searchParams.set('collection', parts.collection);
			url.searchParams.set('rkey', parts.rkey);
			const answer = await readXrpc(await fetchOtherServer(url, { method: 'GET' }));
			if (!answer.ok) {
				const failed = answerError('com.atproto.repo.getRecord', answer);
				if (isRecordNotFound(failed)) return null;
				throw failed;
			}
			const { value, cid } = answer.data;
			return value && typeof value === 'object'
				? { uri, value, ...(typeof cid === 'string' ? { cid } : {}) }
				: null;
		}
	};
}
