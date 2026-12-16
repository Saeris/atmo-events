import type { Reroute } from '@sveltejs/kit/hooks';
import { rerouteGroups } from '#lib/groups/reroute.js';
import { rerouteCalendars } from '#lib/calendars/reroute.js';

// With groups off, their addresses match no route (see lib/groups/reroute.ts); likewise shared
// calendars with them off (lib/calendars/reroute.ts).
export const reroute: Reroute = ({ url }) =>
	rerouteGroups(url.pathname) ?? rerouteCalendars(url.pathname);
