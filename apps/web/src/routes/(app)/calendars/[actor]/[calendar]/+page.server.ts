import { error } from '@sveltejs/kit';
import { requireVenue } from '#lib/calendars/server/context.js';
import { inboxReader, liveDeps } from '#lib/calendars/server/live.js';
import { calendarView } from '#lib/calendars/server/views.js';
import { groupHostName } from '#lib/groups/server/known-group.js';
import { linkedGroups } from '#lib/groups/server/sign-in.js';
import { errorKind } from '#lib/groups/server/xrpc.js';
import { callerSession } from '#lib/private-events/server/caller.js';

export async function load({ params, locals, setHeaders }) {
	// What it offers depends on who's asking.
	setHeaders({ 'cache-control': 'no-store' });
	const venue = await requireVenue(params.actor);
	const deps = liveDeps();
	// The groups they post as, each of which may be let submit here when they aren't. A list that
	// can't be read offers only themselves.
	const groups = locals.did ? await linkedGroups(locals.did).catch(() => []) : [];
	// Their own answers from venues, read from their own calendar inbox with their own access.
	const caller = locals.did ? await callerSession(locals.session ?? null) : null;
	const view = await calendarView(
		deps,
		venue.did,
		params.calendar,
		locals.did ?? null,
		groups,
		caller ? inboxReader(caller) : null
	).catch((e) => {
		console.error(`[calendars] ${venue.did}: a calendar could not be read: ${errorKind(e)}`);
		error(502, "This calendar couldn't be read just now. Try again shortly.");
	});
	if (!view) error(404, 'Calendar not found');
	// Each event's host, named on its card, and each group they may submit as.
	const [names, groupNames] = await Promise.all([
		deps.index.names(view.events.map((event) => event.did)),
		Promise.all(
			(view.you?.groups ?? []).map(
				async (did) => [did, (await groupHostName(did).catch(() => null)) ?? did] as const
			)
		)
	]);
	return {
		pageTitle: view.calendar.name,
		pageDescription:
			view.calendar.description ?? `Events on ${view.calendar.name}, at ${venue.name}.`,
		venue,
		view,
		names: Object.fromEntries(names),
		groupNames: Object.fromEntries(groupNames),
		signedIn: Boolean(locals.did)
	};
}
