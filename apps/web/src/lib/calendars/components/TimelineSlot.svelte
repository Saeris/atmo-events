<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatTimes } from '../format';
	import type { SlotSummary } from '../server/views';

	// An open slot in a calendar's timeline, drawn more quietly than an event: a dashed outline, the
	// time first, and the slot's own label and note. Its action, where the reader has one, comes from
	// the page.
	let {
		slot,
		timezone,
		children
	}: { slot: SlotSummary; timezone: string | null; children?: Snippet } = $props();
</script>

<article
	class="border-base-300 dark:border-base-700 rounded-2xl border border-dashed px-4 py-3 sm:flex sm:items-center sm:justify-between sm:gap-4"
>
	<div class="min-w-0">
		<p class="text-base-600 dark:text-base-400 text-xs font-medium tabular-nums">
			<span class="text-base-700 dark:text-base-300 font-semibold tracking-wide uppercase"
				>Open</span
			><span aria-hidden="true" class="mx-1.5">·</span>{formatTimes(
				slot.startsAt,
				slot.endsAt,
				timezone
			)}
		</p>
		{#if slot.name}<h4 class="text-base-800 dark:text-base-200 mt-0.5 text-sm font-medium">
				{slot.name}
			</h4>{/if}
		{#if slot.description}<p class="text-base-600 dark:text-base-400 mt-0.5 text-sm">
				{slot.description}
			</p>{/if}
	</div>
	{#if children}<div class="mt-3 shrink-0 sm:mt-0">{@render children()}</div>{/if}
</article>
