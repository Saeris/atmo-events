import { error, json } from '@sveltejs/kit';
import {
	sharedClientMetadata,
	sharedSessionAvailable
} from '#lib/calendars/server/shared-session.js';

// The client a venue's administrator approves once at the group host, so atmo can run the venue's
// calendars as the group. Its own client_id, sharing the library's key.
export function GET() {
	if (!sharedSessionAvailable()) error(404, 'Not found');
	return json(sharedClientMetadata());
}
