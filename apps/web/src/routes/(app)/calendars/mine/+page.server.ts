import { error, redirect } from '@sveltejs/kit';
import { requireCalendarsEnabled } from '#lib/calendars/server/enabled.js';
import { groupInboxReader, inboxReader, liveDeps } from '#lib/calendars/server/live.js';
import { mineView } from '#lib/calendars/server/views.js';
import { requireGroupWriter } from '#lib/groups/server/context.js';
import { groupHostName } from '#lib/groups/server/known-group.js';
import { linkedGroups } from '#lib/groups/server/sign-in.js';
import { errorKind } from '#lib/groups/server/xrpc.js';
import { callerSession } from '#lib/private-events/server/caller.js';

/** The person's own submissions, or, `as` a group they post as, the group's, through the session
 *  they approved for it: the same 404 as the group's own pages when they hold no working link to
 *  it. Owners' answers are read from the account's calendar inbox: a person's with their own
 *  access, a group's as the group, through its shared session, for whoever passed that check, as
 *  the answers atmo holds for the group are shown to them. */
export async function load({ url, locals, setHeaders }) {
	requireCalendarsEnabled();
	setHeaders({ 'cache-control': 'no-store' });
	if (!locals.did) redirect(303, '/login');
	const linked = await linkedGroups(locals.did);
	const asked = url.searchParams.get('as');
	const as = asked && linked.includes(asked) ? asked : null;
	if (as) await requireGroupWriter(as, locals.did);
	const account = as ?? locals.did;
	const caller = await callerSession(locals.session ?? null);
	const reader = as ? await groupInboxReader(as) : caller ? inboxReader(caller) : null;
	const view = await mineView(liveDeps(), account, reader).catch((e) => {
		console.error(`[calendars] ${account}'s submissions could not be read: ${errorKind(e)}`);
		error(502, "Your submissions couldn't be read just now. Try again shortly.");
	});
	const nameOf = async (did: string) => (await groupHostName(did).catch(() => null)) ?? null;
	// Each venue by its name, for "Waiting at The Hop Yard".
	const groups = [...new Set(view.submissions.map((s) => s.to.split('/')[2] ?? ''))];
	const venues = Object.fromEntries(
		await Promise.all(groups.map(async (did) => [did, await nameOf(did)] as const))
	);
	return {
		pageTitle: 'Your calendar submissions',
		view,
		venues,
		as,
		/** The groups they post as, whose submissions they may see too. */
		groups: await Promise.all(
			linked.map(async (did) => ({ did, name: (await nameOf(did)) ?? did }))
		)
	};
}
