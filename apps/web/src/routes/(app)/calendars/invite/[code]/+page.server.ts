import { error } from '@sveltejs/kit';
import { hashCode } from '#lib/calendars/server/act.js';
import { requireVenue } from '#lib/calendars/server/context.js';
import { requireCalendarsEnabled } from '#lib/calendars/server/enabled.js';
import { liveDeps } from '#lib/calendars/server/live.js';
import { inviteView } from '#lib/calendars/server/views.js';
import { groupAccess } from '#lib/groups/permissions-asked.js';
import { holdsParticipate } from '#lib/groups/scopes.js';
import { errorKind } from '#lib/groups/server/xrpc.js';
import { callerSession } from '#lib/private-events/server/caller.js';
import { spacesServer } from '#lib/private-events/server/spaces-server.js';

const CODE = /^[a-zA-Z0-9]{10}$/;

/** What the person is being invited to, whether they can use it now, and what they need first. */
export async function load({ params, locals, url, setHeaders }) {
	requireCalendarsEnabled();
	// The address holds a bearer secret: never kept by a cache.
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
	const base = { pageTitle: 'An invitation', code: params.code };
	if (!CODE.test(params.code)) return { ...base, found: false as const };
	const view = await inviteView(liveDeps(), await hashCode(params.code), locals.did ?? null).catch(
		(e) => {
			console.error(`[calendars] an invite could not be read: ${errorKind(e)}`);
			error(502, "This invite couldn't be read just now. Try again shortly.");
		}
	);
	if (!view) return { ...base, found: false as const };
	const venue = await requireVenue(view.group);
	const person = locals.did ? await callerSession(locals.session ?? null) : null;
	// Joining a group needs the person's own group permissions, as the group's own page asks for
	// them.
	const askAccess = person !== null && !holdsParticipate(person.scope);
	const access = askAccess && person ? groupAccess(url, person.did) : null;
	return {
		...base,
		found: true as const,
		venue,
		view,
		signedIn: Boolean(locals.did),
		you: locals.did,
		access,
		spacesServer: access === 'refused' ? spacesServer() : null
	};
}
