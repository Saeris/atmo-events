<script lang="ts">
	import { Button, Checkbox, Icon, Input, Label } from '@atmo-dev/kit';
	import { ArrowUpRight, Clock } from '@sketchyicons/svelte';
	import { isHttpError } from '@sveltejs/kit';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import AccessMatrix from '#lib/calendars/components/AccessMatrix.svelte';
	import CalendarForm from '#lib/calendars/components/CalendarForm.svelte';
	import ConfirmDialog from '#lib/calendars/components/ConfirmDialog.svelte';
	import Notice from '#lib/calendars/components/Notice.svelte';
	import SlotForm from '#lib/calendars/components/SlotForm.svelte';
	import Status from '#lib/calendars/components/Status.svelte';
	import TimelineEvent from '#lib/calendars/components/TimelineEvent.svelte';
	import {
		answerSeries,
		answerSubmission,
		blockAccount,
		giveStanding,
		removeSlot,
		unlistEvent,
		withdrawStanding
	} from '#lib/calendars/calendars.remote.js';
	import { formatDay, formatTimes, formatWhen, zoneLabel } from '#lib/calendars/format.js';
	import { nameOf } from '#lib/calendars/names.js';

	let { data } = $props();

	let view = $derived(data.view);
	let calendar = $derived(view.calendar);
	const group = $derived(data.venue.did);
	/** The slot being changed, by URI. */
	let editing: string | null = $state(null);
	/** What the last change did, said where the page starts. */
	let done: string | null = $state(null);

	/** Who made an event: the account whose repo holds it. */
	const author = (event: string) => nameOf(data.names, event.split('/')[2] ?? '');
	type Slot = (typeof view.slots)[number];
	const when = (slot: { startsAt: string; endsAt: string }) =>
		`${formatDay(slot.startsAt, calendar.timezone)}, ${formatTimes(slot.startsAt, slot.endsAt, calendar.timezone)}`;
	const slotName = (slot: { name: string | null; startsAt: string; endsAt: string }) =>
		slot.name ? `${slot.name} (${when(slot)})` : when(slot);
	/** Every waiting submission, series or not. */
	let waiting = $derived(view.queue.flat());
	/** Requests waiting for each slot, from the queue. */
	let asking = $derived(
		waiting.reduce<Record<string, number>>((counts, entry) => {
			if (entry.slot) counts[entry.slot.uri] = (counts[entry.slot.uri] ?? 0) + 1;
			return counts;
		}, {})
	);
	/** The listed event holding each slot, by name. */
	let holders = $derived(
		Object.fromEntries(view.listed.map((entry) => [entry.event, entry.card?.name ?? 'An event']))
	);

	/** How a listing stands, to staff, when it isn't simply on the calendar. */
	const LISTING_STATES: Record<string, string> = {
		outOfSlot:
			'Hidden from the public page: its author moved it out of its slot. It keeps the slot until you remove it, or they move it back.',
		outOfTime:
			'Hidden from the public page: its author moved it away from the time you listed it at. It keeps that time until you remove it, or they move it back.',
		moveRequested:
			'Hidden from the public page while its author asks to move it: answer that request in Waiting. It keeps its old time until then.',
		slotHeldByAnother:
			'Hidden from the public page: another listed event holds its slot. Remove one of them.',
		overlapsAnother:
			'Hidden from the public page: it overlaps an event listed before it, and this calendar holds one event at a time. Remove one of them.',
		listedTwice:
			'Hidden from the public page: the same event is listed again before it, and that listing stands. Remove this one.',
		eventGone:
			'Hidden from the public page: its author deleted the event, so its slot is free again.'
	};

	// One confirmation at a time: what it asks, and the change it makes.
	let confirming = $state(false);
	let ask: {
		title: string;
		lead: string;
		consequences: string[];
		confirm: string;
		cancel: string;
		/** A note sent with the change, labelled so, when it takes one. */
		noteLabel?: string;
		run: () => Promise<unknown>;
		then: string;
	} | null = $state(null);
	/** Staff's note to a submitter, sent beside a decline. */
	let note = $state('');
	function confirm(next: NonNullable<typeof ask>) {
		ask = next;
		confirming = true;
	}
	/** Makes the change and reloads the page's data before saying it is done, so the page never says
	 *  so while it still shows things as they were. */
	async function make() {
		if (!ask) return;
		const { run, then } = ask;
		await run();
		await invalidateAll();
		done = then;
	}

	type Entry = (typeof waiting)[number];

	function accept(entry: Entry) {
		const name = entry.card?.name ?? 'this event';
		const by = nameOf(data.names, entry.author);
		confirm({
			title: entry.move
				? `Move “${name}” on ${calendar.name}?`
				: `List “${name}” on ${calendar.name}?`,
			lead: 'When you accept it:',
			consequences: [
				entry.move
					? 'Its one listing moves to the new time, and it shows there on the public calendar.'
					: 'It shows on the public calendar from now on.',
				...(entry.slot
					? [`It takes ${slotName(entry.slot)}: no one else can ask for that slot.`]
					: []),
				`${by} sees it as listed, and can take it off again themselves.`
			],
			confirm: entry.move ? 'Accept the move' : 'Accept and list',
			cancel: 'Not yet',
			run: () => answerSubmission({ group, submission: entry.submission, answer: 'accept' }),
			then: `“${name}” is on ${calendar.name} now.`
		});
	}

	function decline(entry: Entry) {
		const name = entry.card?.name ?? 'this event';
		const by = nameOf(data.names, entry.author);
		note = '';
		confirm({
			title: `Decline “${name}”?`,
			lead: 'When you decline it:',
			consequences: [
				'Nothing public changes: to everyone else it looks unanswered.',
				// Where it is kept decides who else can read it, and the page says so, never more.
				entry.declineKeptByAtmo
					? `${by} sees that you declined it, and any note you write, and nobody else does but atmo, which keeps them.`
					: `${by} sees that you declined it, and any note you write, and nobody else does.`,
				"It can't be accepted later. They would have to submit it again."
			],
			confirm: 'Decline it',
			cancel: 'Keep it waiting',
			noteLabel: `A note to ${by} (optional)`,
			run: () =>
				answerSubmission({
					group,
					submission: entry.submission,
					answer: 'decline',
					...(note.trim() ? { note } : {})
				}),
			then: `Declined “${name}”. Only its author is told.`
		});
	}

	/** In each series, the submissions ticked to accept; the rest are declined. */
	let picked: Record<string, boolean> = $state({});
	function answerTogether(series: Entry[]) {
		const accepting = series.filter((entry) => picked[entry.submission]);
		const declining = series.filter((entry) => !picked[entry.submission]);
		const names = (entries: Entry[]) =>
			entries.map((entry) => `“${entry.card?.name ?? 'an event'}”`).join(', ');
		const by = nameOf(data.names, series[0]?.author ?? '');
		confirm({
			title: `Answer ${by}'s series?`,
			lead: 'When you answer it:',
			consequences: [
				...(accepting.length ? [`${names(accepting)} go on the public calendar.`] : []),
				...(declining.length
					? [`${names(declining)} are declined: only ${by} is told, nothing public changes.`]
					: []),
				'If one you accept can no longer be listed, nothing changes, and this says why.'
			],
			confirm: 'Answer the series',
			cancel: 'Not yet',
			run: () =>
				answerSeries({
					group,
					accept: accepting.map((entry) => entry.submission),
					decline: declining.map((entry) => entry.submission)
				}),
			then: `Answered ${by}'s series: ${accepting.length} listed, ${declining.length} declined.`
		});
	}

	function unlist(entry: (typeof view.listed)[number]) {
		const name = entry.card?.name ?? 'this event';
		confirm({
			title: `Remove “${name}” from ${calendar.name}?`,
			lead: 'When you remove it:',
			consequences: [
				'It comes off the public calendar at once.',
				`This won't delete the event. It stays in ${author(entry.event)}'s account, and stays theirs.`,
				...(entry.slot ? [`${slotName(entry.slot)} opens again for others to ask for.`] : []),
				'The listing is kept, marked removed, so the same submission is never answered twice.'
			],
			confirm: 'Remove from calendar',
			cancel: 'Keep it listed',
			run: () => unlistEvent({ group, listing: entry.listing }),
			then: `“${name}” is off ${calendar.name}. The event itself wasn't touched.`
		});
	}

	function remove(slot: Slot) {
		const asked = asking[slot.uri] ?? 0;
		confirm({
			title: `Remove ${slotName(slot)}?`,
			lead: 'When you remove it:',
			consequences: [
				'Nobody can see it or ask for it any more.',
				...(asked > 0
					? [
							`${asked === 1 ? 'The request' : `The ${asked} requests`} waiting for it can't be accepted any more. Decline ${asked === 1 ? 'it' : 'them'}, or leave ${asked === 1 ? 'it' : 'them'} for their authors to withdraw.`
						]
					: [])
			],
			confirm: 'Remove slot',
			cancel: 'Keep it',
			run: () => removeSlot({ group, slot: slot.uri }),
			then: `Removed ${slotName(slot)}.`
		});
	}

	/** Who the calendar takes submissions from, in a sentence. */
	const POLICIES = {
		open: 'Any account may submit its own events to this calendar.',
		standingOnly: 'Only accounts given standing may submit their own events to this calendar.',
		closed: 'This calendar takes no submissions: only staff list events on it.'
	};

	// Giving standing, and blocking: the account as typed, and where standing is given.
	let subject = $state('');
	let everywhere = $state(false);
	let busy = $state(false);
	let failure: string | null = $state(null);
	/** Makes a change that needs no confirming, then reloads the page's data before saying it is
	 *  done. */
	async function change(run: () => Promise<unknown>, then: string) {
		busy = true;
		failure = null;
		try {
			await run();
			await invalidateAll();
			done = then;
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}
	function give(event: SubmitEvent) {
		event.preventDefault();
		const who = subject.trim();
		return change(
			() =>
				giveStanding({ group, subject: who, ...(everywhere ? {} : { calendar: calendar.rkey }) }),
			`Gave ${who} standing on ${everywhere ? `every calendar of ${data.venue.name}` : calendar.name}.`
		).then(() => {
			if (!failure) subject = '';
		});
	}
	function block() {
		const who = subject.trim();
		if (!who) return;
		return change(
			() => blockAccount({ group, subject: who, blocked: true }),
			`Blocked ${who} from submitting to ${data.venue.name}'s calendars.`
		).then(() => {
			if (!failure) subject = '';
		});
	}

	let sections = $derived(
		[
			view.can.manageListings && { id: 'queue', label: 'Waiting', count: waiting.length },
			view.can.manageListings && { id: 'listed', label: 'Listed', count: view.listed.length },
			view.can.manageSlots && { id: 'slots', label: 'Slots', count: view.slots.length },
			(view.can.standingHere || view.can.standingEverywhere) && {
				id: 'standing',
				label: 'Who may submit'
			},
			view.can.editCalendar && { id: 'details', label: 'Details' },
			view.access && { id: 'access', label: 'Who can do what' }
		].filter((section): section is { id: string; label: string; count?: number } => !!section)
	);
	const cardBox = 'border-base-200 dark:border-base-800 rounded-2xl border p-4';
</script>

{#snippet missing(uri: string)}
	<p class="text-base-600 dark:text-base-400 text-sm">
		This event isn't in atmo's index yet, or can't be shown. <span class="break-all">{uri}</span>
	</p>
{/snippet}

<div class="px-6 py-1 sm:py-2">
	<div class="mx-auto max-w-2xl">
		<header class="mb-6 pt-6 sm:pt-8">
			<p class="text-base-600 dark:text-base-400 text-sm">
				<a
					class="text-accent-600 dark:text-accent-400 font-medium hover:underline"
					href={resolve('/(app)/calendars/[actor]', { actor: group })}>{data.venue.name}</a
				>
				<span aria-hidden="true">›</span> Manage
			</p>
			<div class="mt-1 flex flex-wrap items-center justify-between gap-3">
				<h1
					class="text-base-950 dark:text-base-50 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl"
				>
					{calendar.name}
				</h1>
				<Button
					size="sm"
					variant="secondary"
					href={resolve('/(app)/calendars/[actor]/[calendar]', {
						actor: group,
						calendar: calendar.rkey
					})}>Public page <Icon img={ArrowUpRight} size={14} /></Button
				>
			</div>
			<p class="text-base-600 dark:text-base-400 mt-2 flex items-center gap-1.5 text-sm">
				<Icon img={Clock} size={16} class="shrink-0" />Times are in {zoneLabel(calendar.timezone)}
			</p>
		</header>

		<nav aria-label="On this page" class="-mx-1 mb-8 overflow-x-auto">
			<ul class="flex gap-1 px-1 text-sm whitespace-nowrap">
				{#each sections as section (section.id)}
					<li>
						<a
							class="text-base-700 dark:text-base-300 hover:bg-base-200/60 dark:hover:bg-base-800/60 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium"
							href="#{section.id}"
							>{section.label}{#if section.count !== undefined}<span
									class="text-base-500 tabular-nums">{section.count}</span
								>{/if}</a
						>
					</li>
				{/each}
			</ul>
		</nav>

		{#if done}<Notice kind="done" class="mb-8">{done}</Notice>{/if}

		{#if view.can.manageListings}
			<section id="queue" class="mb-12 scroll-mt-6" aria-labelledby="queue-heading">
				<h2 id="queue-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
					Waiting submissions
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
					Other accounts' requests to list their own events here, none of them members for it.
					Declining publishes nothing: only the submitter is told, and to everyone else it looks
					unanswered.
				</p>
				<!-- Where notes go: lib/calendars/server/inboxes.ts. -->
				<p class="{cardBox} text-base-700 dark:text-base-300 mb-4 text-sm">
					{#if view.notesTo === 'inbox'}
						The notes submitters send {data.venue.name} go into its calendar inbox at the group host,
						which only {data.venue.name} reads: atmo reads them there for those who answer submissions.
						A note marked "kept by atmo" was sent where atmo holds it, and atmo can read it.
					{:else}
						atmo holds the notes submitters send {data.venue.name}, and can read them.
					{/if}
				</p>
				{#if waiting.length === 0}
					<div
						class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 rounded-2xl border px-6 py-8 text-center"
					>
						<p class="text-base-900 dark:text-base-50 font-medium">Nothing is waiting</p>
						<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
							{view.slots.some((slot) => slot.open && !slot.heldBy)
								? 'Your open slots are on the public page for others to ask for.'
								: 'Add an open slot below to give others something to ask for.'}
						</p>
					</div>
				{:else}
					<ul class="space-y-4">
						{#each view.queue as series (series[0]?.submission)}
							<li>
								{#if series.length > 1}
									{@render together(series)}
								{:else}
									{#each series as entry (entry.submission)}
										{#if entry.card}
											<TimelineEvent
												event={entry.card}
												host={nameOf(data.names, entry.author)}
												timezone={calendar.timezone}
											>
												{@render queued(entry)}
											</TimelineEvent>
										{:else}
											<article class={cardBox}>
												{@render missing(entry.event)}
												<div class="mt-3">{@render queued(entry)}</div>
											</article>
										{/if}
									{/each}
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			{#if view.declined.length > 0}
				<section class="mb-12" aria-labelledby="declined-heading">
					<h2 id="declined-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
						Declined
					</h2>
					<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
						{view.declined.some((entry) => entry.keptByAtmo)
							? 'Only you and each submitter see these, and atmo sees those it keeps. To everyone else they look unanswered.'
							: 'Only you and each submitter see these. To everyone else they look unanswered.'}
					</p>
					<ul class="space-y-2 text-sm">
						{#each view.declined as entry (entry.submission)}
							<li>
								<span class="text-base-900 dark:text-base-50 font-medium"
									>{entry.card?.name ?? entry.event}</span
								>
								<span class="text-base-600 dark:text-base-400"
									>from {nameOf(data.names, entry.author)}{entry.keptByAtmo
										? ' · kept by atmo'
										: ''}</span
								>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			<section id="listed" class="mb-12 scroll-mt-6" aria-labelledby="listed-heading">
				<h2 id="listed-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
					Listed events
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
					Each is its author's own event, listed here. Removing one takes it off this calendar; it
					never deletes the event.
				</p>
				{#if view.listed.length === 0}
					<div
						class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 rounded-2xl border px-6 py-8 text-center"
					>
						<p class="text-base-900 dark:text-base-50 font-medium">Nothing is listed</p>
						<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
							Events you accept appear here.
						</p>
					</div>
				{:else}
					<ul class="space-y-4">
						{#each view.listed as entry (entry.listing)}
							<li>
								{#if entry.card}
									<TimelineEvent
										event={entry.card}
										host={author(entry.event)}
										timezone={calendar.timezone}
									>
										{@render listing(entry)}
									</TimelineEvent>
								{:else}
									<article class={cardBox}>
										{@render missing(entry.event)}
										<div class="mt-3">{@render listing(entry)}</div>
									</article>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}

		{#if view.can.manageSlots}
			<section id="slots" class="mb-12 scroll-mt-6" aria-labelledby="slots-heading">
				<h2 id="slots-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
					Slots
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
					Times this calendar offers. Others ask for an open one with an event that fits inside it.
				</p>
				{#if view.slots.length > 0}
					<ul class="mb-8 space-y-3">
						{#each view.slots as slot (slot.uri)}
							<li>
								<article
									class="rounded-2xl border p-4 {slot.open && !slot.heldBy
										? 'border-base-300 dark:border-base-700 border-dashed'
										: 'border-base-200 dark:border-base-800'}"
								>
									<div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
										<div class="min-w-0">
											<h3 class="text-base-900 dark:text-base-50 text-sm font-semibold">
												{slot.name ?? 'Untitled slot'}
											</h3>
											<p class="text-base-600 dark:text-base-400 text-sm tabular-nums">
												{when(slot)}
											</p>
										</div>
										<div class="flex flex-wrap gap-1.5">
											{#if slot.heldBy}
												<Status tone="done">Taken by {holders[slot.heldBy] ?? 'an event'}</Status>
											{:else if slot.open}
												<Status tone="quiet">Open</Status>
											{:else}
												<Status tone="off">Closed to requests</Status>
											{/if}
											{#if asking[slot.uri]}
												<Status tone="waiting"
													>{asking[slot.uri]}
													{asking[slot.uri] === 1 ? 'request' : 'requests'} waiting</Status
												>
											{/if}
										</div>
									</div>
									{#if slot.description}<p class="text-base-700 dark:text-base-300 mt-2 text-sm">
											{slot.description}
										</p>{/if}
									{#if editing === slot.uri}
										<div class="border-base-200 dark:border-base-800 mt-4 border-t pt-4">
											<SlotForm
												{group}
												calendar={calendar.rkey}
												timezone={calendar.timezone}
												{slot}
												ondone={async () => {
													const saved = `Saved ${slot.name ?? 'the slot'}.`;
													await invalidateAll();
													editing = null;
													done = saved;
												}}
											/>
											<Button
												class="mt-2"
												size="sm"
												variant="ghost"
												onclick={() => (editing = null)}>Cancel</Button
											>
										</div>
									{:else}
										<div class="mt-3 flex flex-wrap items-center gap-2">
											<Button size="sm" variant="secondary" onclick={() => (editing = slot.uri)}
												>Change</Button
											>
											<Button
												size="sm"
												variant="ghost"
												disabled={slot.heldBy !== null}
												aria-describedby={slot.heldBy ? `held-${slot.uri}` : undefined}
												onclick={() => remove(slot)}>Remove</Button
											>
											{#if slot.heldBy}
												<span id="held-{slot.uri}" class="text-base-600 dark:text-base-400 text-xs">
													An event is listed in it: remove that event from the calendar first.
												</span>
											{/if}
										</div>
									{/if}
								</article>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-base-600 dark:text-base-400 mb-6 text-sm">
						No slots yet. Events can still be submitted without one.
					</p>
				{/if}
				<div class="border-base-200 dark:border-base-800 rounded-2xl border p-4 sm:p-5">
					<h3 class="text-base-900 dark:text-base-50 mb-3 text-sm font-semibold">Add a slot</h3>
					<SlotForm
						{group}
						calendar={calendar.rkey}
						timezone={calendar.timezone}
						ondone={async () => {
							await invalidateAll();
							done = 'Added the slot. Others can ask for it on the public page now.';
						}}
					/>
				</div>
			</section>
		{/if}

		{#if view.can.standingHere || view.can.standingEverywhere}
			<section id="standing" class="mb-12 scroll-mt-6" aria-labelledby="standing-heading">
				<h2 id="standing-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
					Who may submit
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
					{POLICIES[calendar.submissions]} Standing is public, and never makes anyone a member of
					{data.venue.name}.
				</p>
				{#if view.standing.length > 0}
					<ul class="mb-4 space-y-2" aria-label="Accounts with standing">
						{#each view.standing as given (given.uri)}
							<li class="flex flex-wrap items-center justify-between gap-2 text-sm">
								<span
									><span class="text-base-900 dark:text-base-50 font-medium"
										>{nameOf(data.names, given.subject)}</span
									>
									<span class="text-base-600 dark:text-base-400"
										>· {given.everywhere
											? `every calendar of ${data.venue.name}`
											: 'this calendar'}</span
									></span
								>
								{#if given.everywhere ? view.can.standingEverywhere : view.can.standingHere}
									<Button
										size="sm"
										variant="ghost"
										onclick={() =>
											change(
												() => withdrawStanding({ group, standing: given.uri }),
												`Withdrew ${nameOf(data.names, given.subject)}'s standing.`
											)}>Withdraw standing</Button
									>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-base-600 dark:text-base-400 mb-4 text-sm">
						No account has standing here yet.
					</p>
				{/if}
				<form class="flex flex-wrap items-end gap-2" onsubmit={give}>
					<div class="space-y-1">
						<Label for="standing-subject">Handle or DID</Label>
						<Input id="standing-subject" bind:value={subject} required maxlength={2048} />
					</div>
					{#if view.can.standingEverywhere}
						<div class="space-y-1">
							<Label for="standing-where">Where</Label>
							<select
								id="standing-where"
								bind:value={everywhere}
								class="border-base-300 dark:border-base-700 bg-base-50 dark:bg-base-900 rounded-lg text-sm"
							>
								<option value={false}>This calendar</option>
								<option value={true}>Every calendar of {data.venue.name}</option>
							</select>
						</div>
					{/if}
					<Button type="submit" size="sm" disabled={busy}>Give standing</Button>
					{#if view.can.standingEverywhere}
						<Button type="button" size="sm" variant="secondary" disabled={busy} onclick={block}
							>Block</Button
						>
					{/if}
				</form>
				{#if failure}<p role="alert" class="text-base-950 dark:text-base-50 mt-2 text-sm">
						{failure}
					</p>{/if}
				{#if view.can.standingEverywhere}
					<h3 class="text-base-900 dark:text-base-50 mt-6 text-sm font-semibold">Blocked</h3>
					<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
						A blocked account can't submit to any of {data.venue.name}'s calendars, whatever its
						standing, and is told only what an account without standing is told. atmo keeps this
						list; it is never published.
					</p>
					{#if view.blocked.length > 0}
						<ul class="mt-2 space-y-2" aria-label="Blocked accounts">
							{#each view.blocked as blocked (blocked)}
								<li class="flex flex-wrap items-center justify-between gap-2 text-sm">
									<span class="text-base-900 dark:text-base-50 font-medium"
										>{nameOf(data.names, blocked)}</span
									>
									<Button
										size="sm"
										variant="ghost"
										onclick={() =>
											change(
												() => blockAccount({ group, subject: blocked, blocked: false }),
												`Unblocked ${nameOf(data.names, blocked)}.`
											)}>Unblock</Button
									>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="text-base-600 dark:text-base-400 mt-2 text-sm">Nobody is blocked.</p>
					{/if}
				{/if}
			</section>
		{/if}

		{#if view.can.editCalendar}
			<section id="details" class="mb-12 scroll-mt-6" aria-labelledby="details-heading">
				<h2 id="details-heading" class="text-base-900 dark:text-base-50 mb-4 text-lg font-semibold">
					Details
				</h2>
				<CalendarForm
					{group}
					{calendar}
					ondone={async () => {
						await invalidateAll();
						done = 'Saved the calendar’s details.';
					}}
				/>
			</section>
		{/if}

		{#if view.access}
			<div id="access" class="scroll-mt-6">
				<AccessMatrix
					matrix={view.access}
					{group}
					calendar={calendar.rkey}
					calendarName={calendar.name}
					heading="Who can do what in this calendar"
				/>
			</div>
		{/if}
		{#if view.groupAccess}
			<details class="mb-12">
				<summary
					class="text-base-700 dark:text-base-300 hover:text-base-900 dark:hover:text-base-100 cursor-pointer text-sm font-medium"
					>What each role may do in every calendar</summary
				>
				<p class="text-base-600 dark:text-base-400 mt-2 text-sm">
					Set on the venue's page. A role may do here what this grid gives it, together with what
					the one above adds for this calendar.
				</p>
				<AccessMatrix
					matrix={view.groupAccess}
					{group}
					heading="What roles may do in every calendar (read only here)"
				/>
			</details>
		{/if}
	</div>
</div>

{#snippet queued(entry: Entry)}
	<div class="space-y-2 text-sm">
		<p class="text-base-600 dark:text-base-400">
			Sent {formatWhen(entry.createdAt, calendar.timezone)} ·
			{#if entry.slot}For <span class="text-base-900 dark:text-base-50 font-medium"
					>{slotName(entry.slot)}</span
				>{:else}No slot: asks to be listed{/if}
		</p>
		{#if entry.move}
			<p
				class="rounded-xl border border-amber-600/20 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-300/20 dark:bg-amber-950/40 dark:text-amber-100"
			>
				Asks to move this event, which is listed here already. Accepting moves its one listing;
				until then it is hidden, and keeps its old time.
			</p>
		{/if}
		{#if entry.message}
			<figure>
				<figcaption class="text-base-600 dark:text-base-400 text-xs font-medium">
					Note from {nameOf(data.names, entry.author)}{view.notesTo === 'inbox' &&
					entry.message.keptByAtmo
						? ' · kept by atmo'
						: ''}
				</figcaption>
				<blockquote
					class="border-base-300 dark:border-base-700 text-base-800 dark:text-base-200 mt-1 border-l-2 pl-3"
				>
					{entry.message.text}
				</blockquote>
			</figure>
		{/if}
		{#if entry.blocked}
			<p class="text-base-800 dark:text-base-200 flex items-start gap-1.5">
				<Status tone="attention">Can't be accepted now</Status>
				<span>{entry.blocked}</span>
			</p>
		{/if}
		<div class="flex flex-wrap gap-2 pt-1">
			<Button size="sm" disabled={entry.blocked !== null} onclick={() => accept(entry)}
				>Accept</Button
			>
			<Button size="sm" variant="secondary" onclick={() => decline(entry)}>Decline</Button>
		</div>
	</div>
{/snippet}

{#snippet together(series: Entry[])}
	{@const by = nameOf(data.names, series[0]?.author ?? '')}
	<section class={cardBox} aria-label="Series from {by}">
		<h3 class="text-base-900 dark:text-base-50 text-sm font-semibold">
			{series.length} events from {by}, made together
		</h3>
		<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
			Tick the ones to list. The rest are declined: only {by} is told.
		</p>
		<ul class="mt-3 space-y-3">
			{#each series as entry (entry.submission)}
				{@const name = entry.card?.name ?? 'An event'}
				<li class="text-sm">
					<label class="flex items-start gap-2">
						<Checkbox
							class="mt-0.5"
							checked={picked[entry.submission] ?? false}
							onchange={(event) => (picked[entry.submission] = event.currentTarget.checked)}
							aria-label="List {name}"
						/>
						<span>
							<span class="text-base-900 dark:text-base-50 font-medium">{name}</span>
							<span class="text-base-600 dark:text-base-400 block text-xs"
								>{entry.card
									? `${formatDay(entry.card.startsAt, calendar.timezone)}, ${formatTimes(entry.card.startsAt, entry.card.endsAt, calendar.timezone)}`
									: entry.event}{entry.slot ? ` · for ${slotName(entry.slot)}` : ''}</span
							>
						</span>
					</label>
					{#if entry.blocked}
						<p class="text-base-800 dark:text-base-200 mt-1 flex items-start gap-1.5">
							<Status tone="attention">Can't be accepted now</Status>
							<span>{entry.blocked}</span>
						</p>
					{/if}
				</li>
			{/each}
		</ul>
		<Button class="mt-3" size="sm" onclick={() => answerTogether(series)}>Answer the series</Button>
	</section>
{/snippet}

{#snippet listing(entry: (typeof view.listed)[number])}
	<div class="space-y-2 text-sm">
		<div class="flex flex-wrap items-center gap-2">
			{#if entry.view === 'listed'}
				<Status tone="done">Listed here</Status>
			{:else}
				<Status tone="attention">Hidden</Status>
			{/if}
			{#if entry.changed}
				<Status tone="attention">Changed since you listed it</Status>
			{/if}
			<span class="text-base-600 dark:text-base-400"
				>{entry.slot ? `In ${slotName(entry.slot)}` : 'No slot'}</span
			>
		</div>
		{#if entry.view !== 'listed'}
			<p class="text-base-700 dark:text-base-300">{LISTING_STATES[entry.view] ?? entry.view}</p>
		{/if}
		<Button size="sm" variant="secondary" onclick={() => unlist(entry)}>Remove from calendar</Button
		>
	</div>
{/snippet}

{#if ask}
	<ConfirmDialog
		bind:open={confirming}
		title={ask.title}
		lead={ask.lead}
		consequences={ask.consequences}
		confirm={ask.confirm}
		cancel={ask.cancel}
		noteLabel={ask.noteLabel}
		bind:note
		onconfirm={make}
	/>
{/if}
