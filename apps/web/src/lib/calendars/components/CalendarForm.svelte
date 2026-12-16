<script lang="ts">
	import { Button, Checkbox, Input, Label, Textarea } from '@atmo-dev/kit';
	import { isHttpError } from '@sveltejs/kit';
	import { createCalendar, editCalendar } from '../calendars.remote';
	import type { CalendarSummary } from '../server/views';

	// A calendar's details: new, with the record key it will have, or changed. The rule decides on
	// save; its reason shows here when it refuses.
	let {
		group,
		calendar = null,
		ondone
	}: {
		group: string;
		calendar?: CalendarSummary | null;
		ondone: (rkey: string) => void | Promise<void>;
	} = $props();

	let key = $state('');
	let name = $state('');
	let description = $state('');
	let timezone = $state('');
	let placeName = $state('');
	let street = $state('');
	let locality = $state('');
	let country = $state('');
	let submissions: CalendarSummary['submissions'] = $state('closed');
	let exclusive = $state(false);
	$effect.pre(() => {
		name = calendar?.name ?? '';
		description = calendar?.description ?? '';
		timezone = calendar?.timezone ?? '';
		placeName = calendar?.address?.name ?? '';
		street = calendar?.address?.street ?? '';
		locality = calendar?.address?.locality ?? '';
		country = calendar?.address?.country ?? '';
		submissions = calendar?.submissions ?? 'closed';
		exclusive = calendar?.exclusive ?? false;
	});
	let busy = $state(false);
	let failure: string | null = $state(null);
	const id = $props.id();

	async function save(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		failure = null;
		const fields = {
			group,
			name,
			...(description.trim() ? { description } : {}),
			...(timezone.trim() ? { timezone } : {}),
			...(placeName.trim() ? { placeName } : {}),
			...(street.trim() ? { street } : {}),
			...(locality.trim() ? { locality } : {}),
			...(country.trim() ? { country } : {}),
			submissions,
			exclusive
		};
		try {
			if (calendar) {
				await editCalendar({ ...fields, calendar: calendar.rkey });
				await ondone(calendar.rkey);
			} else {
				await createCalendar({ ...fields, key });
				await ondone(key);
			}
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}
</script>

<form class="space-y-3" onsubmit={save}>
	{#if !calendar}
		<div class="space-y-1">
			<Label for="{id}-key">Short name for its address</Label>
			<Input id="{id}-key" bind:value={key} required pattern="[a-zA-Z0-9._~\-]+" maxlength={64} />
			<p class="text-base-600 dark:text-base-400 text-xs">
				Letters, digits, and . _ ~ - only. It can't be changed later.
			</p>
		</div>
	{/if}
	<div class="space-y-1">
		<Label for="{id}-name">Name</Label>
		<Input id="{id}-name" bind:value={name} required maxlength={64} />
	</div>
	<div class="space-y-1">
		<Label for="{id}-description">What it's for</Label>
		<Textarea id="{id}-description" bind:value={description} rows={3} maxlength={3000} />
	</div>
	<div class="space-y-1">
		<Label for="{id}-timezone">Time zone (for example Europe/Berlin)</Label>
		<Input id="{id}-timezone" bind:value={timezone} maxlength={64} />
	</div>
	<fieldset class="space-y-2">
		<legend class="text-base-900 dark:text-base-50 text-sm font-medium">
			Where its events usually happen (optional)
		</legend>
		<div class="grid gap-2 sm:grid-cols-2">
			<div class="space-y-1">
				<Label for="{id}-place">Place name</Label>
				<Input id="{id}-place" bind:value={placeName} maxlength={200} />
			</div>
			<div class="space-y-1">
				<Label for="{id}-street">Street</Label>
				<Input id="{id}-street" bind:value={street} maxlength={200} />
			</div>
			<div class="space-y-1">
				<Label for="{id}-locality">Town or city</Label>
				<Input id="{id}-locality" bind:value={locality} maxlength={200} />
			</div>
			<div class="space-y-1">
				<Label for="{id}-country">Country code (for example DE), needed for a place</Label>
				<Input id="{id}-country" bind:value={country} minlength={2} maxlength={10} />
			</div>
		</div>
	</fieldset>
	<div class="space-y-1">
		<Label for="{id}-submissions">Who can submit their events</Label>
		<select
			id="{id}-submissions"
			bind:value={submissions}
			class="border-base-300 dark:border-base-700 bg-base-50 dark:bg-base-900 w-full rounded-lg text-sm"
		>
			<option value="open">Any account</option>
			<option value="standingOnly">Only accounts you give standing</option>
			<option value="closed">Nobody: only staff list events</option>
		</select>
		<p class="text-base-600 dark:text-base-400 text-xs">
			Whoever submits, staff decide each event. Nobody joins the group to submit, and being a member
			gives nothing here.
		</p>
	</div>
	<div class="flex items-start gap-2 text-sm">
		<Checkbox
			id="{id}-exclusive"
			class="mt-0.5"
			bind:checked={exclusive}
			aria-describedby="{id}-exclusive-help"
		/>
		<div>
			<Label for="{id}-exclusive">One event at a time</Label>
			<p id="{id}-exclusive-help" class="text-base-600 dark:text-base-400 text-xs">
				For a room: no two listed events may overlap, with or without slots.
			</p>
		</div>
	</div>
	<Button type="submit" size="sm" disabled={busy}
		>{calendar ? 'Save details' : 'Create calendar'}</Button
	>
	{#if failure}<p role="alert" class="text-base-950 dark:text-base-50 text-sm">{failure}</p>{/if}
</form>
