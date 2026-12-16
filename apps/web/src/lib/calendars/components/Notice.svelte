<script lang="ts">
	import { Icon } from '@atmo-dev/kit';
	import { CircleAlert, CircleCheck, Info } from '@sketchyicons/svelte';
	import type { Snippet } from 'svelte';

	// What became of a change, or what a page needs the reader to know first: announced as it
	// appears, a success as a status and a refusal as an alert.
	let {
		kind = 'info',
		class: className = '',
		children
	}: { kind?: 'done' | 'info' | 'problem'; class?: string; children: Snippet } = $props();

	const ICONS = { done: CircleCheck, info: Info, problem: CircleAlert };
</script>

<div
	role={kind === 'problem' ? 'alert' : 'status'}
	class="rounded-ui flex items-start gap-2.5 border px-4 py-3 text-sm leading-relaxed {kind ===
	'done'
		? 'border-accent-700/20 bg-accent-50 text-base-900 dark:border-accent-300/20 dark:text-base-50 dark:bg-[color-mix(in_srgb,var(--accent-950)_55%,var(--base-950))]'
		: kind === 'problem'
			? 'text-base-900 dark:text-base-50 border-amber-600/30 bg-amber-50 dark:border-amber-300/25 dark:bg-amber-950/40'
			: 'border-base-200 bg-base-100 text-base-700 dark:border-base-800 dark:bg-base-950/50 dark:text-base-300'} {className}"
>
	<Icon
		img={ICONS[kind]}
		size={18}
		class="mt-0.5 shrink-0 {kind === 'done'
			? 'text-accent-700 dark:text-accent-300'
			: kind === 'problem'
				? 'text-amber-700 dark:text-amber-300'
				: 'text-base-500'}"
	/>
	<div class="min-w-0 flex-1">{@render children()}</div>
</div>
