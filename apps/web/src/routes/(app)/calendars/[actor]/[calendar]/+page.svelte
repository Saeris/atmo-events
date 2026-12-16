<script lang="ts">
	import { Button, Icon } from '@atmo-dev/kit';
	import { Clock, MapPin } from '@sketchyicons/svelte';
	import { resolve } from '$app/paths';
	import { atProtoLoginModalState } from '#lib/components/LoginModal.svelte';
	import Notice from '#lib/calendars/components/Notice.svelte';
	import Status from '#lib/calendars/components/Status.svelte';
	import TimelineEvent from '#lib/calendars/components/TimelineEvent.svelte';
	import TimelineSlot from '#lib/calendars/components/TimelineSlot.svelte';
	import { zoneLabel } from '#lib/calendars/format.js';
	import { nameOf } from '#lib/calendars/names.js';
	import { byDay } from '#lib/calendars/timeline.js';

	let { data } = $props();

	let view = $derived(data.view);
	let calendar = $derived(view.calendar);
	let venue = $derived(data.venue.name);
	/** Whether the viewer may submit, as themselves or as a group they post as: the same rule decides
	 *  when they do, by the calendar's policy and the owner's word about the account submitting,
	 *  never by membership. */
	let maySubmit = $derived(
		view.you !== null && (view.you.refused === null || view.you.groups.length > 0)
	);
	/** When the rule refuses them and admits a group they post as, that group, which the submit page
	 *  opens as; they may choose another there. */
	let asGroup = $derived(view.you?.refused != null ? (view.you.groups[0] ?? null) : null);
	let asParams = $derived<Record<string, string>>(asGroup ? { as: asGroup } : {});
	let asName = $derived(asGroup ? (data.groupNames[asGroup] ?? asGroup) : null);
	let manages = $derived(view.you?.manage === true);
	/** Who is looking, which decides the page's main action and what its empty state says. */
	let viewer = $derived(
		manages ? 'staff' : maySubmit ? 'submitter' : !data.signedIn ? 'visitor' : 'refused'
	);
	/** Who the calendar takes submissions from, in words: public, since the calendar says it, and the
	 *  same whoever reads it. */
	let policy = $derived(
		calendar.submissions === 'open'
			? `Any account can submit its own events here, without joining ${venue}; staff decide each one.`
			: calendar.submissions === 'standingOnly'
				? `It takes submissions from accounts ${venue} has given standing; staff decide each one.`
				: `Only ${venue}'s staff list events here.`
	);

	/** Listed events and open slots in one timeline, by day in the calendar's zone. */
	let days = $derived(
		byDay(
			[
				...view.events.map((event) => ({
					kind: 'event' as const,
					startsAt: event.startsAt,
					event
				})),
				...view.slots.map((slot) => ({ kind: 'slot' as const, startsAt: slot.startsAt, slot }))
			],
			calendar.timezone
		)
	);

	const submitHref = (params: Record<string, string>) =>
		`${resolve('/(app)/calendars/submit')}?${new URLSearchParams(params)}`;
	const manageHref = $derived(
		resolve('/(app)/calendars/[actor]/[calendar]/manage', {
			actor: data.venue.did,
			calendar: calendar.rkey
		})
	);
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	let staffNote = $derived(
		`You help run this calendar.${view.you?.queue ? ` ${plural(view.you.queue, 'submission waits', 'submissions wait')} for staff.` : ''}`
	);
</script>

<div class="px-6 py-1 sm:py-2">
	<div class="mx-auto max-w-2xl">
		<header class="mb-8 pt-6 sm:pt-8">
			<p class="text-base-600 dark:text-base-400 text-sm">
				A calendar of <a
					class="text-accent-600 dark:text-accent-400 font-medium hover:underline"
					href={resolve('/(app)/calendars/[actor]', { actor: data.venue.did })}>{venue}</a
				>
			</p>
			<h1
				class="text-base-950 dark:text-base-50 mt-1 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl"
			>
				{calendar.name}
			</h1>
			{#if calendar.description}<p
					class="text-base-700 dark:text-base-300 mt-3 text-sm leading-relaxed whitespace-pre-wrap"
				>
					{calendar.description}
				</p>{/if}
			<ul class="text-base-600 dark:text-base-400 mt-3 space-y-1 text-sm">
				{#if calendar.place}<li class="flex items-start gap-1.5">
						<Icon img={MapPin} size={16} class="mt-0.5 shrink-0" />{calendar.place}
					</li>{/if}
				<li class="flex items-start gap-1.5">
					<Icon img={Clock} size={16} class="mt-0.5 shrink-0" />Times are in {zoneLabel(
						calendar.timezone
					)}
				</li>
			</ul>

			<!-- The main action is chosen for who is looking: staff run it, a host asks, a visitor
			     signs in to. -->
			<div class="mt-5 flex flex-wrap items-center gap-2">
				{#if manages}
					<Button size="sm" href={manageHref}
						>Manage calendar{#if view.you?.queue}<span
								class="bg-base-950/10 rounded-md px-1.5 py-0.5 tabular-nums"
								>{view.you.queue} waiting</span
							>{/if}</Button
					>
				{/if}
				{#if maySubmit}
					<Button
						size="sm"
						variant={manages ? 'secondary' : 'primary'}
						href={submitHref({ calendar: calendar.uri, ...asParams })}
						>{asName ? `Submit an event as ${asName}` : 'Submit an event'}</Button
					>
				{:else if viewer === 'visitor'}
					<Button size="sm" onclick={() => atProtoLoginModalState.show()}
						>Sign in to ask for a slot</Button
					>
				{/if}
			</div>
			<p class="text-base-600 dark:text-base-400 mt-3 text-sm" role="note">
				{#if view.setUp !== 'ready' && data.signedIn}
					{venue} doesn't run this calendar on atmo right now, so nothing can be submitted to it.
				{:else if manages}
					{staffNote}
				{:else if asName}
					{view.you?.refused}
					{asName} can ask for an open slot, or submit an event without one. Staff at {venue} decide.
				{:else if maySubmit}
					You can ask for an open slot, or submit an event without one. Staff at {venue} decide.
				{:else if viewer === 'visitor'}
					{policy}
				{:else}
					{view.you?.refused ?? "You can't submit events to this calendar."}
					{calendar.submissions === 'open' ? '' : policy}
				{/if}
			</p>
		</header>

		{#if view.you && view.you.waiting > 0}
			<Notice class="mb-8">
				You have {plural(view.you.waiting, 'event', 'events')} waiting for staff at {venue}. {view
					.you.waiting === 1
					? 'It shows'
					: 'They show'} here once accepted.
				<a
					class="text-accent-700 dark:text-accent-300 font-medium hover:underline"
					href={resolve('/(app)/calendars/mine')}>Your submissions</a
				>
			</Notice>
		{/if}

		<section class="mb-10" aria-labelledby="schedule-heading">
			<h2 id="schedule-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
				What's on
			</h2>
			{#if view.slots.length > 0}
				<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
					Open slots are times {venue} offers. Asking for one sends one of your own events that fits inside
					it; staff decide, and the event stays yours.
				</p>
			{:else if view.events.length > 0}
				<p class="text-base-600 dark:text-base-400 mt-1 text-sm">No open slots right now.</p>
			{/if}

			{#if days.length === 0}
				<div
					class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 mt-4 rounded-2xl border px-6 py-10 text-center"
				>
					<p class="text-base-900 dark:text-base-50 font-medium">Nothing on yet</p>
					<p class="text-base-600 dark:text-base-400 mx-auto mt-1 max-w-sm text-sm">
						{#if viewer === 'staff'}
							No events are listed and no slots are open. Add open slots for others to ask for, or
							answer what's waiting.
						{:else if viewer === 'submitter'}
							No events are listed and no slots are open. You can still submit an event without a
							slot; staff decide.
						{:else}
							No events are listed and no slots are open. Check back soon.
						{/if}
					</p>
					{#if viewer === 'staff'}
						<Button class="mt-4" size="sm" variant="secondary" href={manageHref}
							>Manage calendar</Button
						>
					{:else if viewer === 'submitter'}
						<Button
							class="mt-4"
							size="sm"
							variant="secondary"
							href={submitHref({ calendar: calendar.uri, ...asParams })}>Submit an event</Button
						>
					{/if}
				</div>
			{:else}
				<ol class="mt-5 space-y-6">
					{#each days as day (day.key)}
						<li>
							<h3 class="text-base-900 dark:text-base-50 mb-2 text-sm font-semibold">
								{day.label}
							</h3>
							<ul class="border-base-200 dark:border-base-800 space-y-3 border-l pl-3 sm:pl-4">
								{#each day.items as item (item.kind === 'event' ? item.event.uri : item.slot.uri)}
									<li>
										{#if item.kind === 'event'}
											<TimelineEvent
												event={item.event}
												host={nameOf(data.names, item.event.did)}
												timezone={calendar.timezone}
											/>
										{:else}
											{#if view.you?.asked.includes(item.slot.uri)}
												<TimelineSlot slot={item.slot} timezone={calendar.timezone}>
													<Status tone="waiting">You asked for this</Status>
												</TimelineSlot>
											{:else if maySubmit}
												<TimelineSlot slot={item.slot} timezone={calendar.timezone}>
													<Button
														size="sm"
														variant="secondary"
														href={submitHref({ slot: item.slot.uri, ...asParams })}
														>Ask for this slot</Button
													>
												</TimelineSlot>
											{:else if viewer === 'visitor'}
												<TimelineSlot slot={item.slot} timezone={calendar.timezone}>
													<Button
														size="sm"
														variant="ghost"
														onclick={() => atProtoLoginModalState.show()}>Sign in to ask</Button
													>
												</TimelineSlot>
											{:else}
												<TimelineSlot slot={item.slot} timezone={calendar.timezone} />
											{/if}
										{/if}
									</li>
								{/each}
							</ul>
						</li>
					{/each}
				</ol>
			{/if}
		</section>
	</div>
</div>
