<script lang="ts" module>
	/** How something stands: its words carry the meaning, and its icon and colour repeat it. */
	export type Tone = 'waiting' | 'done' | 'off' | 'attention' | 'quiet';
</script>

<script lang="ts">
	import { Icon } from '@atmo-dev/kit';
	import { Ban, CircleAlert, CircleCheck, CircleDashed, Hourglass } from '@sketchyicons/svelte';
	import type { Snippet } from 'svelte';

	let { tone, children }: { tone: Tone; children: Snippet } = $props();

	const ICONS = {
		waiting: Hourglass,
		done: CircleCheck,
		off: Ban,
		attention: CircleAlert,
		quiet: CircleDashed
	};
	const TONES: Record<Tone, string> = {
		waiting:
			'border-amber-600/25 bg-amber-50 text-amber-800 dark:border-amber-300/20 dark:bg-amber-950/40 dark:text-amber-200',
		done: 'border-accent-700/20 bg-accent-50 text-accent-700 dark:border-accent-300/20 dark:bg-[color-mix(in_srgb,var(--accent-950)_65%,var(--base-950))] dark:text-accent-300',
		off: 'border-base-300 bg-transparent text-base-600 dark:border-base-800 dark:text-base-400',
		attention:
			'border-amber-600/25 bg-amber-50 text-amber-800 dark:border-amber-300/20 dark:bg-amber-950/40 dark:text-amber-200',
		quiet:
			'border-base-300 border-dashed bg-transparent text-base-600 dark:border-base-700 dark:text-base-400'
	};
</script>

<span
	class="inline-flex w-fit items-center gap-1 rounded-lg border px-2 py-0.5 text-[.6875rem] leading-normal font-medium {TONES[
		tone
	]}"><Icon img={ICONS[tone]} size={12} class="shrink-0" />{@render children()}</span
>
