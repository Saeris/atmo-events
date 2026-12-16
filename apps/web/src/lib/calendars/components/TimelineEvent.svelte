<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		eventUrl,
		getCDNImageBlobUrl,
		getEventExternalImage,
		getEventThumbnail,
		type FlatEventRecord
	} from '@atmo-dev/kit/events';
	import { formatTimes } from '../format';

	// An event on a calendar's timeline, in the calendar's own zone, which the page names once: the
	// kit's EventCard shows the reader's own zone, which beside a venue's slots would put two clocks
	// on one page. The host is named on the card and the venue apart from it, since the event is the
	// host's and only its listing is the venue's.
	let {
		event,
		host,
		timezone,
		children
	}: {
		event: FlatEventRecord;
		/** The host's name, as the page knows it. */
		host: string | null;
		timezone: string | null;
		/** Under the card: its status and actions, where the page has them. */
		children?: Snippet;
	} = $props();

	function thumbnailOf(record: FlatEventRecord): { url: string; alt: string } | null {
		const media = getEventThumbnail(record.media) ?? record.media?.find((m) => m.role === 'header');
		if (media?.content) {
			const url = getCDNImageBlobUrl({ did: record.did, blob: media.content });
			if (url) return { url, alt: media.alt || record.name };
		}
		return getEventExternalImage(record);
	}

	let thumbnail = $derived(thumbnailOf(event));
</script>

<article
	class="border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-900/40 rounded-2xl border p-3 sm:p-4"
>
	<div
		class="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:gap-4"
	>
		{#if thumbnail}
			<img
				src={thumbnail.url}
				alt=""
				loading="lazy"
				class="border-base-200 dark:border-base-800 aspect-square w-full rounded-xl border object-cover"
			/>
		{:else}
			<div
				aria-hidden="true"
				class="from-accent-200 to-accent-400 dark:from-accent-800 dark:to-accent-600 aspect-square w-full rounded-xl bg-gradient-to-br"
			></div>
		{/if}
		<div class="min-w-0 self-center">
			<p class="text-base-600 dark:text-base-400 text-xs font-medium tabular-nums">
				{formatTimes(event.startsAt, event.endsAt, timezone)}
			</p>
			<h4
				class="text-base-900 dark:text-base-50 mt-0.5 text-sm leading-snug font-semibold sm:text-base"
			>
				<!-- The kit's own address for an event page, as its EventCard links it. -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a class="hover:underline" href={eventUrl(event, event.did)}>{event.name}</a>
			</h4>
			{#if host}<p class="text-base-600 dark:text-base-400 mt-0.5 text-xs">by {host}</p>{/if}
		</div>
	</div>
	{#if children}<div class="mt-3">{@render children()}</div>{/if}
</article>
