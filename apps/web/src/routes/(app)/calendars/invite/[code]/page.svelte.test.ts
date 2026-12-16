import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { PRESETS } from 'calendars/presets';
import InvitePage from './+page.svelte';

// An invite's page says, before anyone joins, which venue it is, which role it gives and what that
// role may do there, and then the one thing to do next, or plainly why there is nothing to do.

function page(view: Record<string, unknown>, opts: { signedIn?: boolean } = {}) {
	return render(InvitePage, {
		props: {
			data: {
				code: 'abcdefghij',
				found: true,
				venue: { did: 'did:plc:venue', handle: null, name: 'The Hop Yard' },
				signedIn: opts.signedIn ?? true,
				you: opts.signedIn === false ? null : 'did:plc:newcomer',
				access: null,
				spacesServer: null,
				view: {
					group: 'did:plc:venue',
					calendar: { uri: '', name: 'Main stage', rkey: 'main' },
					roles: [
						{
							key: 'staff',
							name: 'Staff',
							grants: { everywhere: [...PRESETS.staff], calendars: [] }
						}
					],
					expiresAt: '2030-01-02T12:00:00.000Z',
					live: true,
					ended: null,
					you: { ok: true },
					joinPolicy: 'approval',
					...view
				}
			} as never
		}
	}).body;
}

describe("an invite's page", () => {
	it('names the venue and role, says what the role allows, and offers one way in', () => {
		const html = page({});
		expect(html).toContain('Join as Staff');
		expect(html).toContain(
			'Answers submissions, manages slots and edits details on every calendar.'
		);
		expect(html).toContain('Join The Hop Yard');
		expect(html.match(/<button/g)).toHaveLength(1);
	});

	it('asks someone signed out to sign in, without anything from the venue first', () => {
		const html = page({ you: null }, { signedIn: false });
		expect(html).toContain('Sign in to join');
		expect(html).toContain("You don't need anything from The Hop Yard first");
	});

	it('says why a link no longer works, even to someone signed out', () => {
		const html = page({ live: false, ended: 'expired', you: null }, { signedIn: false });
		expect(html).toContain('This link has expired.');
		expect(html).not.toContain('Sign in to join');
	});

	it('tells a member who already holds the role so, and leads them to the calendar', () => {
		const html = page({
			you: {
				ok: false,
				code: 'alreadyMember',
				reason: 'You already have everything this invite gives.'
			}
		});
		expect(html).toContain('You already have everything this invite gives.');
		expect(html).toContain('Go to Main stage');
		expect(html).not.toContain('Join The Hop Yard');
	});

	it('warns before joining an invite-only group that a link alone may not be enough', () => {
		expect(page({ joinPolicy: 'invite' })).toMatch(/takes members by invitation only/);
	});
});
