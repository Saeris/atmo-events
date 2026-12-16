import { error, redirect } from '@sveltejs/kit';
import { venuePath } from '#lib/calendars/ids.js';
import { requireVenue } from '#lib/calendars/server/context.js';
import { sharedSessionAvailable, startAuthorise } from '#lib/calendars/server/shared-session.js';
import { errorKind } from '#lib/groups/server/xrpc.js';

// Starts an administrator's approval of the shared session. The group host decides who may approve
// what, and the calendar rules decide, once it is approved, whether this person may run the
// venue's calendars at all (lib/calendars/server/shared-session.ts).
export async function POST({ request, locals }) {
	if (!sharedSessionAvailable()) error(404, 'Not found');
	if (!locals.did) redirect(303, '/login');
	const form = await request.formData();
	const value = form.get('group');
	const actor = typeof value === 'string' ? value.trim() : '';
	if (!actor) error(404, 'Venue not found');
	const venue = await requireVenue(actor);
	let url: URL;
	try {
		url = await startAuthorise(venue.did, locals.did);
	} catch (e) {
		console.error(`[calendars] starting the approval for ${venue.did} failed: ${errorKind(e)}`);
		redirect(303, `${venuePath(venue.did)}?setup=unreachable`);
	}
	// Built by the OAuth client from the group's authorization server, not from input.
	redirect(303, url.toString(), { external: true });
}
