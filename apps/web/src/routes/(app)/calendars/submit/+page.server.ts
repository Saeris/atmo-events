import { error } from '@sveltejs/kit';
import { NSID } from 'calendars/records';
import { grantsSubmissionWrites } from '#lib/calendars/ids.js';
import { requireVenue } from '#lib/calendars/server/context.js';
import { requireCalendarsEnabled } from '#lib/calendars/server/enabled.js';
import { groupActs, liveDeps, personActs } from '#lib/calendars/server/live.js';
import { submitView } from '#lib/calendars/server/views.js';
import { groupHostName } from '#lib/groups/server/known-group.js';
import { linkedGroups } from '#lib/groups/server/sign-in.js';
import { errorKind } from '#lib/groups/server/xrpc.js';
import { callerSession } from '#lib/private-events/server/caller.js';

const atUri = (value: string | null) => (value?.startsWith('at://') ? value : null);

/** Submitting: to one calendar, perhaps for one of its slots, choosing one or more of their events,
 *  as themselves or as a group they post as. There is no list of calendars to choose from:
 *  calendars and standing are read from each owner's own repository, which nothing here indexes,
 *  so a submitter starts from a calendar's own page. */
export async function load({ url, locals, setHeaders }) {
	requireCalendarsEnabled();
	setHeaders({ 'cache-control': 'no-store' });
	const calendar = atUri(url.searchParams.get('calendar'));
	const slot = atUri(url.searchParams.get('slot'));
	const event = atUri(url.searchParams.get('event'));
	const base = { pageTitle: 'Submit an event', calendar, slot, event };
	if (!locals.did) return { ...base, signedIn: false as const };
	const caller = await callerSession(locals.session ?? null);
	if (!caller) return { ...base, signedIn: false as const };
	const deps = liveDeps();

	if (calendar || slot) {
		// Who submits: the person, or a group they post as, through the session they approved for
		// it. A group they hold no link to is the same 404 as the group's own pages.
		const linked = await linkedGroups(caller.did);
		const asked = url.searchParams.get('as');
		const as = asked && linked.includes(asked) ? asked : null;
		const account = as ? await groupActs(as, caller.did) : null;
		const canSubmit = account
			? account.mayWrite(NSID.submission)
			: grantsSubmissionWrites(caller.scope);
		const view = await submitView(
			deps,
			account?.did ?? caller.did,
			{
				...(calendar ? { calendar } : {}),
				...(slot ? { slot } : {})
			},
			account ?? personActs(caller)
		).catch((e) => {
			console.error(`[calendars] a calendar to submit to could not be read: ${errorKind(e)}`);
			error(502, "That calendar couldn't be read just now. Try again shortly.");
		});
		if (!view) error(404, 'Calendar not found');
		const venue = await requireVenue(view.calendar.group);
		const groups = await Promise.all(
			linked.map(async (did) => ({
				did,
				name: (await groupHostName(did).catch(() => null)) ?? did
			}))
		);
		return {
			...base,
			signedIn: true as const,
			canSubmit,
			as,
			groups,
			venue,
			view
		};
	}
	return {
		...base,
		signedIn: true as const,
		canSubmit: grantsSubmissionWrites(caller.scope),
		as: null,
		groups: [],
		venue: null,
		view: null
	};
}
