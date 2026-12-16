import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../app.css';

const remote = vi.hoisted(() => ({ saveAccess: vi.fn(async () => ({})) }));
// The grid's save goes through a SvelteKit remote function, which a browser test has no server for.
vi.mock('../calendars.remote', () => remote);

import AccessMatrix from './AccessMatrix.svelte';

const VENUE = 'did:plc:hopyard';
const token = (id: string) => `community.lexicon.calendar.access#${id}`;

/** The group-wide grid for someone who may change it, but not what the admin role may do. */
const MATRIX = {
	roles: [
		{ key: 'admin', name: 'Admin' },
		{ key: 'staff', name: 'Staff' }
	],
	capabilities: [
		{ token: token('manageSlots'), label: 'Add and change slots', help: '' },
		{ token: token('editCalendar'), label: "Edit a calendar's details", help: '' }
	],
	grants: { admin: [token('manageSlots')], staff: [] },
	inherited: {},
	editable: true,
	locked: {
		admin: {
			[token('manageSlots')]: "You can't change what the admin role may do.",
			[token('editCalendar')]: "You can't change what the admin role may do."
		}
	}
};

beforeEach(() => remote.saveAccess.mockClear());

describe('who can do what, changed on the grid', () => {
	// Each saved change reaches every holder of the role at once, so nothing is written until the
	// person has seen, in words, what will change, and a cell the rules won't let them change is not
	// offered to them at all.
	it('asks first, saying what changes, and saves only what was ticked', async () => {
		render(AccessMatrix, { matrix: MATRIX, group: VENUE, heading: 'Every calendar' });
		const save = page.getByRole('button', { name: 'Save who can do what' });
		await expect.element(save).toBeDisabled();
		await expect
			.element(page.getByRole('checkbox', { name: 'Admin: Add and change slots' }))
			.toBeDisabled();

		await page.getByRole('checkbox', { name: "Staff: Edit a calendar's details" }).click();
		await expect.element(page.getByText('1 unsaved change')).toBeVisible();
		await save.click();
		const dialog = page.getByRole('dialog');
		await expect
			.element(
				dialog.getByText("Staff will be able to edit a calendar's details on every calendar.")
			)
			.toBeInTheDocument();
		expect(remote.saveAccess).not.toHaveBeenCalled();

		await dialog.getByRole('button', { name: 'Save changes' }).click();
		expect(remote.saveAccess).toHaveBeenCalledExactlyOnceWith({
			group: VENUE,
			grants: [
				{ role: 'admin', capabilities: [token('manageSlots')] },
				{ role: 'staff', capabilities: [token('editCalendar')] }
			]
		});
		await vi.waitFor(() =>
			expect(document.body.textContent).toContain(
				"Saved. Staff will be able to edit a calendar's details"
			)
		);
	});

	it('saves nothing when the person backs out, and keeps their edit to go on with', async () => {
		render(AccessMatrix, { matrix: MATRIX, group: VENUE, heading: 'Every calendar' });
		await page.getByRole('checkbox', { name: "Staff: Edit a calendar's details" }).click();
		await page.getByRole('button', { name: 'Save who can do what' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Keep editing' }).click();
		expect(remote.saveAccess).not.toHaveBeenCalled();
		await expect.element(page.getByText('1 unsaved change')).toBeVisible();
	});
});
