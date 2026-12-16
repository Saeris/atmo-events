<script lang="ts">
	import { Button, Checkbox, Icon } from '@atmo-dev/kit';
	import { Lock } from '@sketchyicons/svelte';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { saveAccess } from '../calendars.remote';
	import { accessChanges } from '../roles';
	import type { AccessMatrix } from '../server/views';
	import ConfirmDialog from './ConfirmDialog.svelte';

	// Who can do what: capabilities as verbs down the side, with each one's help from its token's
	// description in the lexicon, and a column per role. One access record, the group-wide one or a
	// calendar's. Offered as editable only to someone who may change it at all; a cell they can't
	// change says why, in the rule's words, on its row. Saving asks first, listing what changes, and
	// each change is decided again by the rule when it is saved. A calendar's grid shows what a role
	// holds there from every calendar as held, ticked, and says so in words beside the tick, since
	// the rules count it here too; it is changed only on the group-wide grid.
	let {
		matrix,
		group,
		calendar = undefined,
		calendarName = undefined,
		heading
	}: {
		matrix: AccessMatrix;
		group: string;
		/** The calendar's record key, for its own record; none for the group-wide one. */
		calendar?: string;
		calendarName?: string;
		heading: string;
	} = $props();

	// The saved grants, edited here until saved; a reload of the page's data starts again from them.
	let grants = $derived<Record<string, string[]>>(structuredClone(matrix.grants));
	let saved: string | null = $state(null);
	let confirming = $state(false);
	const id = $props.id();

	const has = (role: string, token: string) => (grants[role] ?? []).includes(token);
	const lockOf = (role: string, token: string) => matrix.locked[role]?.[token] ?? null;
	const everywhere = (role: string, token: string) =>
		(matrix.inherited[role] ?? []).includes(token);
	let inherits = $derived(Object.values(matrix.inherited).some((tokens) => tokens.length > 0));

	function toggle(role: string, token: string, on: boolean) {
		const current = grants[role] ?? [];
		// A new object, since the saved grants are derived and only reassigning them is seen.
		grants = {
			...grants,
			[role]: on ? [...current, token] : current.filter((held) => held !== token)
		};
		saved = null;
	}

	let where = $derived(calendarName ? `on ${calendarName}` : 'on every calendar');
	let changes = $derived(
		accessChanges(matrix.grants, grants, matrix.roles, matrix.capabilities, where)
	);

	/** A row's locked cells, by reason: "You can't change what the admin role may do." for Admin and
	 *  Staff. */
	function locksOf(token: string) {
		const byReason: Record<string, string[]> = {};
		for (const role of matrix.roles) {
			const reason = lockOf(role.key, token);
			if (reason) byReason[reason] = [...(byReason[reason] ?? []), role.name];
		}
		return Object.entries(byReason);
	}

	async function save() {
		const summary = changes;
		await saveAccess({
			group,
			...(calendar ? { calendar } : {}),
			grants: Object.entries(grants).map(([role, capabilities]) => ({ role, capabilities }))
		});
		await invalidateAll();
		saved = `Saved. ${summary.join(' ')}`;
	}
</script>

<section class="mb-12" aria-label={heading}>
	<h2 class="text-base-900 dark:text-base-50 text-lg font-semibold">{heading}</h2>
	<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
		{#if matrix.editable}
			Tick what each role may do {where}. Nothing changes until you save, and you'll see what
			changes first.
		{:else}
			You can see what each role may do {where}, but not change it: that takes a role that may
			change who can do what.
		{/if}
	</p>
	{#if inherits}
		<p id="{id}-everywhere" class="text-base-600 dark:text-base-400 -mt-2 mb-4 text-sm">
			A tick marked <span class="text-base-800 dark:text-base-200 font-medium">every calendar</span>
			is something the role may do in all of this venue's calendars, so it may do it here too. It can't
			be taken away on this calendar alone: that is set in
			<a
				class="text-accent-700 dark:text-accent-300 font-medium hover:underline"
				href="{resolve('/(app)/calendars/[actor]', { actor: group })}#every-calendar"
				>who can do what in every calendar</a
			>.
		</p>
	{/if}

	<div class="border-base-200 dark:border-base-800 overflow-hidden rounded-2xl border">
		<table class="text-base-700 dark:text-base-300 w-full text-sm">
			<thead class="bg-base-100 dark:bg-base-950/50 hidden sm:table-header-group">
				<tr>
					<th scope="col" class="px-4 py-2.5 text-left font-medium">What they can do</th>
					{#each matrix.roles as role (role.key)}
						<th scope="col" class="px-2 py-2.5 text-center font-medium">{role.name}</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each matrix.capabilities as capability, row (capability.token)}
					{@const locks = matrix.editable ? locksOf(capability.token) : []}
					<tr
						class="border-base-200 dark:border-base-800 block border-t first:border-t-0 sm:table-row sm:first:border-t"
					>
						<th
							scope="row"
							class="block px-4 pt-3 pb-1 text-left font-normal sm:table-cell sm:py-3"
						>
							<span class="text-base-900 dark:text-base-50 block font-medium"
								>{capability.label}</span
							>
							<span class="text-base-600 dark:text-base-400 mt-0.5 block text-xs leading-relaxed"
								>{capability.help}</span
							>
							{#each locks as [reason, roles], n (reason)}
								<span
									id="{id}-{row}-{n}"
									class="text-base-600 dark:text-base-400 mt-1.5 flex items-start gap-1 text-xs"
									><Icon img={Lock} size={12} class="mt-0.5 shrink-0" />{roles.join(', ')}: {reason}</span
								>
							{/each}
						</th>
						{#each matrix.roles as role (role.key)}
							{@const inherited = everywhere(role.key, capability.token)}
							{@const lock = matrix.editable ? lockOf(role.key, capability.token) : null}
							<td
								class="inline-flex px-4 pb-3 align-top sm:table-cell sm:px-2 sm:py-3 sm:text-center"
							>
								<label
									class="inline-flex items-center gap-2 sm:flex-col sm:justify-center sm:gap-1"
								>
									<Checkbox
										aria-label="{role.name}: {capability.label}"
										aria-describedby={inherited
											? `${id}-everywhere`
											: lock
												? `${id}-${row}-${locks.findIndex(([reason]) => reason === lock)}`
												: undefined}
										checked={inherited || has(role.key, capability.token)}
										disabled={!matrix.editable || inherited || lock !== null}
										onchange={(event) =>
											toggle(role.key, capability.token, event.currentTarget.checked)}
									/>
									<span class="text-base-700 dark:text-base-300 text-xs sm:sr-only"
										>{role.name}</span
									>
									{#if inherited}<span
											class="text-base-600 dark:text-base-400 text-[11px] leading-tight whitespace-nowrap"
											><span class="sm:hidden" aria-hidden="true">·&nbsp;</span>every calendar</span
										>{:else if lock}<Icon
											img={Lock}
											size={12}
											class="text-base-500 shrink-0"
										/>{/if}
								</label>
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	{#if matrix.editable}
		<div class="mt-4 flex flex-wrap items-center gap-3">
			<Button
				size="sm"
				variant="secondary"
				disabled={changes.length === 0}
				onclick={() => (confirming = true)}>Save who can do what</Button
			>
			{#if changes.length > 0}<span class="text-base-600 dark:text-base-400 text-sm"
					>{changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}</span
				>{/if}
		</div>
		{#if saved}<p role="status" class="text-base-800 dark:text-base-200 mt-3 text-sm">
				{saved}
			</p>{/if}
		<ConfirmDialog
			bind:open={confirming}
			title="Change who can do what?"
			lead="When you save, for everyone holding these roles:"
			consequences={changes}
			confirm="Save changes"
			cancel="Keep editing"
			onconfirm={save}
		/>
	{/if}
</section>
