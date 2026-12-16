import { error, redirect } from '@sveltejs/kit';
import { venuePath } from '#lib/calendars/ids.js';
import { finishAuthorise, sharedSessionAvailable } from '#lib/calendars/server/shared-session.js';

// Where the group host returns after an administrator approves atmo to run the venue's calendars.
// It sets no cookie: the browser stays signed in as that person. The venue's page says what
// happened.
export async function GET({ url, locals }) {
	if (!sharedSessionAvailable()) error(404, 'Not found');
	const result = await finishAuthorise(url.searchParams, locals.did);
	if (!result.ok) {
		console.warn(`[calendars] an approval was not kept: ${result.cause}`);
		if (!result.group) redirect(303, '/groups');
		redirect(303, `${venuePath(result.group)}?setup=${result.cause}`);
	}
	console.info(`[calendars] ${result.group}'s shared session approved by ${locals.did}`);
	redirect(
		303,
		`${venuePath(result.group)}?setup=${result.manageMembers ? 'ready' : 'no-members'}`
	);
}
