import { env } from 'cloudflare:workers';
import { error } from '@sveltejs/kit';
import { groupsEnabled } from '#lib/groups/server/enabled.js';

/** Shared calendars sit on groups, so they are on only where groups are, and only when a
 *  deployment also sets CALENDARS to `true`. Off, the app is as it was: no route, nothing read or
 *  written in their database, no index, no permission asked for. Their lexicons are unpublished drafts, so turn them on only
 *  inside a local sandbox. */
export function calendarsEnabled(): boolean {
	return groupsEnabled() && env.CALENDARS?.trim() === 'true';
}

/** A calendars address with them off answers as one this site never had, as a groups address
 *  does with groups off. */
export function requireCalendarsEnabled(): void {
	if (!calendarsEnabled()) error(404, 'Not Found');
}
