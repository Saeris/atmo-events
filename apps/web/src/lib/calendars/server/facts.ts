import type { EventFacts } from 'calendars/records';

/** What the rules need of an event record: its times and status, as its author has them now, and
 *  its CID when known, to tell whether it has changed since it was listed. Nothing else of the
 *  event is read or changed. */
export function factsOf(uri: string, value: unknown, cid?: string | null): EventFacts {
	const body = (value ?? {}) as Record<string, unknown>;
	const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : undefined);
	const startsAt = text('startsAt');
	const endsAt = text('endsAt');
	const status = text('status');
	return {
		uri,
		...(cid ? { cid } : {}),
		...(startsAt ? { startsAt } : {}),
		...(endsAt ? { endsAt } : {}),
		...(status ? { status } : {})
	};
}
