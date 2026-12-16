<script lang="ts">
	import { Button, Checkbox, Input, Label, Textarea } from '@atmo-dev/kit';
	import { isHttpError } from '@sveltejs/kit';
	import { saveSlot } from '../calendars.remote';
	import { fromLocalInput, toLocalInput, zone } from '../format';
	import type { SlotSummary } from '../server/views';

	// A slot, new or changed. Times are entered in the reader's own time and stored as absolute
	// times; the rule decides on save, and its reason shows here when it refuses.
	let {
		group,
		calendar,
		slot = null,
		timezone = null,
		ondone
	}: {
		group: string;
		/** The calendar's record key. */
		calendar: string;
		/** The calendar's time zone, which times are entered in; the reader's own without one. */
		timezone?: string | null;
		slot?: SlotSummary | null;
		ondone: () => void | Promise<void>;
	} = $props();

	let startsAt = $state('');
	let endsAt = $state('');
	let name = $state('');
	let description = $state('');
	let open = $state(true);
	$effect.pre(() => {
		startsAt = slot ? toLocalInput(slot.startsAt, timezone) : '';
		endsAt = slot ? toLocalInput(slot.endsAt, timezone) : '';
		name = slot?.name ?? '';
		description = slot?.description ?? '';
		open = slot?.open ?? true;
	});
	let busy = $state(false);
	let failure: string | null = $state(null);
	const id = $props.id();
	const zoneName = $derived(zone(timezone));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		failure = null;
		try {
			await saveSlot({
				group,
				calendar,
				...(slot ? { slot: slot.uri } : {}),
				startsAt: fromLocalInput(startsAt, timezone),
				endsAt: fromLocalInput(endsAt, timezone),
				open,
				...(name.trim() ? { name } : {}),
				...(description.trim() ? { description } : {})
			});
			if (!slot) {
				startsAt = '';
				endsAt = '';
				name = '';
				description = '';
			}
			await ondone();
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}
</script>

<form class="space-y-3" onsubmit={save}>
	<div class="grid gap-2 sm:grid-cols-2">
		<div class="space-y-1">
			<Label for="{id}-starts">Starts{zoneName ? ` (${zoneName} time)` : ''}</Label>
			<Input id="{id}-starts" type="datetime-local" bind:value={startsAt} required />
		</div>
		<div class="space-y-1">
			<Label for="{id}-ends">Ends{zoneName ? ` (${zoneName} time)` : ''}</Label>
			<Input id="{id}-ends" type="datetime-local" bind:value={endsAt} required />
		</div>
	</div>
	<div class="space-y-1">
		<Label for="{id}-name">Label (optional)</Label>
		<Input id="{id}-name" bind:value={name} maxlength={64} />
	</div>
	<div class="space-y-1">
		<Label for="{id}-description">What you offer or expect (optional)</Label>
		<Textarea id="{id}-description" bind:value={description} rows={2} maxlength={3000} />
	</div>
	<label class="text-base-700 dark:text-base-300 inline-flex items-center gap-2 text-sm">
		<Checkbox bind:checked={open} /> Taking submissions
	</label>
	<div>
		<Button type="submit" size="sm" variant="secondary" disabled={busy}
			>{slot ? 'Save slot' : 'Add slot'}</Button
		>
	</div>
	{#if failure}<p role="alert" class="text-base-950 dark:text-base-50 text-sm">{failure}</p>{/if}
</form>
