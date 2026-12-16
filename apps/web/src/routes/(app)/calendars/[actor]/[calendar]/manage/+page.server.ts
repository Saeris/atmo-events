import { error, redirect } from '@sveltejs/kit';
import { requireVenue } from '#lib/calendars/server/context.js';
import { inboxReader, liveDeps } from '#lib/calendars/server/live.js';
import { manageView } from '#lib/calendars/server/views.js';
import { errorKind } from '#lib/groups/server/xrpc.js';
import { callerSession } from '#lib/private-events/server/caller.js';

export async function load({ params, locals, setHeaders }) {
	setHeaders({ 'cache-control': 'no-store' });
	const venue = await requireVenue(params.actor);
	if (!locals.did) redirect(303, `/calendars/${venue.did}/${params.calendar}`);
	const deps = liveDeps();
	// Submitters' notes, read from the venue's calendar inbox with the person's own access.
	const caller = await callerSession(locals.session ?? null);
	const view = await manageView(
		deps,
		venue.did,
		params.calendar,
		locals.did,
		caller ? inboxReader(caller) : null
	).catch((e) => {
		console.error(`[calendars] ${venue.did}: a calendar could not be read: ${errorKind(e)}`);
		error(502, "This calendar couldn't be read just now. Try again shortly.");
	});
	if (view === null) error(404, 'Calendar not found');
	// The same 404 for someone who may run no part of it, so the page reveals nothing more than the
	// public one does.
	if (view === 'forbidden') error(404, 'Calendar not found');
	if (view === 'notSetUp') redirect(303, `/calendars/${venue.did}`);
	// Who sent each waiting submission, who made each listed event, and who has standing or is
	// blocked.
	const names = Object.fromEntries(
		await deps.index.names([
			...view.queue.flat().map((entry) => entry.author),
			...view.declined.map((entry) => entry.author),
			...view.listed.map((entry) => entry.event.split('/')[2] ?? ''),
			...view.standing.map((entry) => entry.subject),
			...view.blocked
		])
	);
	return {
		pageTitle: `Manage ${view.calendar.name}`,
		venue,
		view,
		names
	};
}
