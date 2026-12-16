import { describe, expect, it } from 'vitest';
import { tokenOf } from 'calendars/capabilities';
import { PRESETS } from 'calendars/presets';
import { accessChanges, roleSentence } from './roles';

// Every page that names a role says in one sentence what it may do, so someone reading "Bar" on an
// invite or a member list knows what that means here. Roles are the venue's own people's:
// submitting is never a role, so no sentence offers it. The sentence is made from the grants atmo
// enforces, so it can't promise what the grid doesn't give, nor hide what a calendar's own record
// adds.
describe('a role in one sentence', () => {
	const two = (main: string[], late: string[] = []) => [
		{ name: 'Main stage', grants: main },
		{ name: 'Late bar', grants: late }
	];

	it('says an administrator runs everything, whatever else it holds', () => {
		expect(roleSentence({ everywhere: [...PRESETS.admin], calendars: two([]) })).toBe(
			"Runs everything: every calendar, who can do what, and atmo's approval."
		);
	});

	it('names what staff do, without repeating where', () => {
		expect(roleSentence({ everywhere: [...PRESETS.staff], calendars: two([]) })).toBe(
			'Answers submissions, manages slots and edits details on every calendar.'
		);
	});

	it('names the calendars a role holds something in by that calendar’s own record', () => {
		expect(roleSentence({ everywhere: [], calendars: two([...PRESETS.staff]) })).toBe(
			'Answers submissions, manages slots and edits details on Main stage.'
		);
		// A calendar's record can add a duty there, and only there.
		expect(
			roleSentence({
				everywhere: [tokenOf('manageSlots')],
				calendars: two([], [tokenOf('manageListings')])
			})
		).toBe('Answers submissions on Late bar; manages slots on every calendar.');
	});

	it('counts a duty every calendar gives as every calendar', () => {
		const slots = [tokenOf('manageSlots')];
		expect(roleSentence({ everywhere: [], calendars: two(slots, slots) })).toBe(
			'Manages slots on every calendar.'
		);
	});

	it('says so when a role gives nothing on the calendars, rather than leaving it blank', () => {
		expect(roleSentence({ everywhere: [], calendars: two([]) })).toBe(
			'Belongs to the group, with nothing to do on its calendars yet.'
		);
		// The #submit and #autoAccept tokens an earlier draft defined give nothing, as the package
		// counts them.
		expect(
			roleSentence({
				everywhere: [
					'community.lexicon.calendar.access#submit',
					'community.lexicon.calendar.access#autoAccept'
				],
				calendars: []
			})
		).toBe('Belongs to the group, with nothing to do on its calendars yet.');
	});
});

// Changing what a role may do changes it for everyone holding that role at once, so the save asks
// first and says exactly what will change, in the grid's own words.
describe('what saving the grid changes', () => {
	const capabilities = [
		{ token: tokenOf('manageSlots'), label: 'Add and change slots' },
		{ token: tokenOf('editCalendar'), label: "Edit a calendar's details" }
	];
	const roles = [
		{ key: 'staff', name: 'Staff' },
		{ key: 'bar', name: 'Bar' }
	];

	it('names each role that gains or loses something, and where', () => {
		expect(
			accessChanges(
				{ staff: [tokenOf('manageSlots')], bar: [] },
				{ staff: [], bar: [tokenOf('editCalendar'), tokenOf('manageSlots')] },
				roles,
				capabilities,
				'on Main stage'
			)
		).toEqual([
			'Staff will no longer be able to add and change slots on Main stage.',
			"Bar will be able to add and change slots and edit a calendar's details on Main stage."
		]);
	});

	it('says nothing of a role left as it was', () => {
		const same = { staff: [tokenOf('manageSlots')] };
		expect(accessChanges(same, same, roles, capabilities, 'on every calendar')).toEqual([]);
	});
});
