import { error } from '@sveltejs/kit';
import { requireVenue } from '#lib/calendars/server/context.js';
import { liveDeps } from '#lib/calendars/server/live.js';
import { venueView } from '#lib/calendars/server/views.js';
import { sharedSessionAvailable } from '#lib/calendars/server/shared-session.js';
import { errorKind } from '#lib/groups/server/xrpc.js';

/** Back from approving atmo at the group host: what happened, in words. A made-up `?setup=` is
 *  none. */
const SETUP_NOTICES: Record<string, string> = {
	ready: 'Approved. atmo now runs these calendars for the people your roles allow.',
	'no-members':
		"Approved, but without managing members, so invite links won't work. An administrator whose role manages members can approve again.",
	scope:
		"The group host didn't let atmo write this group's calendars for your role, so nothing changed. Your role there needs to allow writing calendar records as the group.",
	refused:
		"Only an administrator of this group's calendars can let an app run them, so nothing changed.",
	'other-account':
		'That approval was made as someone else than you, or for another account, so nothing changed.',
	expired: 'That approval took too long, so nothing changed. Try again.',
	host: "The group host turned that down or couldn't be reached, so nothing changed.",
	unreachable: "The group host couldn't be reached, so nothing changed. Try again shortly."
};

export async function load({ params, locals, url, setHeaders }) {
	// What's on it depends on who's asking.
	setHeaders({ 'cache-control': 'no-store' });
	const venue = await requireVenue(params.actor);
	const deps = liveDeps();
	const view = await venueView(deps, venue.did, locals.did ?? null).catch((e) => {
		console.error(`[calendars] ${venue.did}: its calendars could not be read: ${errorKind(e)}`);
		error(502, "This venue's calendars couldn't be read just now. Try again shortly.");
	});
	const names = Object.fromEntries(
		await deps.index.names([
			...view.members.map((m) => m.did),
			...(locals.did ? [locals.did] : []),
			...(view.approved ? [view.approved.by] : [])
		])
	);
	const setup = url.searchParams.get('setup');
	return {
		pageTitle: `${venue.name}: calendars`,
		pageDescription: `Event calendars of ${venue.name}.`,
		venue,
		view,
		names,
		signedIn: Boolean(locals.did),
		viewer: locals.did ?? null,
		canApprove: sharedSessionAvailable(),
		notice: setup && Object.hasOwn(SETUP_NOTICES, setup) ? SETUP_NOTICES[setup] : null,
		/** Whether the notice is of atmo now running the calendars, rather than of nothing changing. */
		noticeDone: setup === 'ready'
	};
}
