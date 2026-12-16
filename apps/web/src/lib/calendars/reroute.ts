// With calendars off, their addresses match no route, as groups' do with groups off
// (lib/groups/reroute.ts): the server hooks hand the switch over with `gateCalendarRoutes`, and in
// the browser nothing is handed over and nothing is rerouted.

/** Every address of `routes/(app)/calendars/**` and `routes/oauth/calendars/**`. */
const CALENDAR_ADDRESS = /^\/(?:calendars|oauth\/calendars)(?:\/|$)/;

/** A path no route matches: a route folder in parentheses never becomes part of an address. */
export const NO_ROUTE = '/(calendars-off)';

let calendarsEnabled = (): boolean => true;

export function gateCalendarRoutes(enabled: () => boolean): void {
	calendarsEnabled = enabled;
}

export function rerouteCalendars(pathname: string): string | undefined {
	let path: string;
	try {
		path = pathname.split('%25').map(decodeURI).join('%25');
	} catch {
		return undefined;
	}
	if (!CALENDAR_ADDRESS.test(path)) return undefined;
	return calendarsEnabled() ? undefined : NO_ROUTE;
}
