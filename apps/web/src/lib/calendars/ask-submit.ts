// Sends the person to their own server to let atmo save submissions to their account, and back to
// the page they are on. Asked for at their first submission, never at sign-in. Their own calendar
// inbox, where owners' answers go, is asked for beside it, and not required: a server without
// spaces drops it, and answers are then held by atmo.
import { requestPermissions } from '@svelte-atproto/oauth/client';
import { SUBMIT_SCOPES } from './ids';

export async function askSubmitPermission(): Promise<void> {
	await requestPermissions([...SUBMIT_SCOPES], {
		requirements: [
			{ type: 'repo', collection: 'community.lexicon.calendar.submission', action: 'create' }
		],
		saveReturnTo: true
	});
}
