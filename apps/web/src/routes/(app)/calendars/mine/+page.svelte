<script lang="ts">
	import { Button } from '@atmo-dev/kit';
	import type { FlatEventRecord } from '@atmo-dev/kit/events';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ConfirmDialog from '#lib/calendars/components/ConfirmDialog.svelte';
	import Notice from '#lib/calendars/components/Notice.svelte';
	import Status, { type Tone } from '#lib/calendars/components/Status.svelte';
	import TimelineEvent from '#lib/calendars/components/TimelineEvent.svelte';
	import { unlistEvent, withdrawSubmission } from '#lib/calendars/calendars.remote.js';
	import { formatSpan, formatWhen } from '#lib/calendars/format.js';
	import { byDay } from '#lib/calendars/timeline.js';

	let { data } = $props();

	type Submission = (typeof data.view.submissions)[number];
	/** What the last change did. */
	let done: string | null = $state(null);
	/** The group whose submissions these are, if not the person's own. */
	let asName = $derived(
		data.as ? (data.groups.find((group) => group.did === data.as)?.name ?? data.as) : null
	);
	let whose = $derived(asName ? `${asName}'s` : 'your');
	/** The same page, for the person's own submissions or a group's they post as. */
	const asHref = (did: string | null) =>
		`${resolve('/(app)/calendars/mine')}${did ? `?${new URLSearchParams({ as: did })}` : ''}`;
	const as = $derived(data.as ? { as: data.as } : {});

	/** Each of their events once, with every calendar they submitted it to: upcoming events, and any
	 *  event a submission names. */
	let events = $derived.by(() => {
		const byUri: Record<
			string,
			{ uri: string; card: FlatEventRecord | null; submissions: Submission[] }
		> = {};
		for (const event of data.view.events) {
			byUri[event.uri] = { uri: event.uri, card: event, submissions: [] };
		}
		for (const submission of data.view.submissions) {
			const entry = byUri[submission.event] ?? {
				uri: submission.event,
				card: submission.card,
				submissions: []
			};
			entry.submissions.push(submission);
			byUri[submission.event] = entry;
		}
		return Object.values(byUri);
	});
	let days = $derived(
		byDay(
			events.flatMap((entry) => (entry.card ? [{ ...entry, startsAt: entry.card.startsAt }] : []))
		)
	);
	let unknown = $derived(events.filter((entry) => !entry.card));

	const venueOf = (submission: Submission) =>
		data.venues[submission.to.split('/')[2] ?? ''] ?? 'the venue';

	/** Each state in the submitter's words. A decline is told to them alone: nothing public says
	 *  it. */
	const STATES: Record<string, { tone: Tone; label: (venue: string) => string; detail?: string }> =
		{
			waiting: { tone: 'waiting', label: (venue) => `Waiting at ${venue}` },
			// Who knows of a decline depends on where it is kept, which the page says beside it.
			declined: { tone: 'off', label: (venue) => `Declined by ${venue}` },
			listed: { tone: 'done', label: () => 'On the calendar' },
			notListed: {
				tone: 'off',
				label: () => 'Taken off the calendar',
				detail: 'Your event is unchanged. Submit it again if you want it back on.'
			},
			outOfSlot: {
				tone: 'attention',
				label: () => 'Listed, but hidden',
				detail:
					"Your event no longer fits the slot it was listed in, so the calendar doesn't show it. Move it back inside the slot, or ask for another by submitting it again."
			},
			outOfTime: {
				tone: 'attention',
				label: () => 'Listed, but hidden',
				detail:
					"Your event no longer keeps to the time it was listed at, so the calendar doesn't show it. Move it back, or ask for the new time by submitting it again."
			},
			moveRequested: {
				tone: 'waiting',
				label: () => 'Listed, move waiting',
				detail:
					"You asked to move it, so the calendar doesn't show it at the new time until staff accept. It keeps its old time until then."
			},
			overlapsAnother: {
				tone: 'attention',
				label: () => 'Listed, but hidden',
				detail:
					'This calendar holds one event at a time, and another event listed before yours takes some of that time.'
			},
			slotHeldByAnother: {
				tone: 'attention',
				label: () => 'Listed, but hidden',
				detail: 'Another event holds the slot it was listed in, so the calendar doesn’t show it.'
			},
			listedTwice: {
				tone: 'done',
				label: () => 'On the calendar',
				detail: 'Your event is listed twice; the calendar shows it once, by its other listing.'
			},
			eventGone: {
				tone: 'off',
				label: () => 'Event deleted',
				detail: 'You deleted this event, so the calendar no longer shows it.'
			}
		};
	const stateOf = (submission: Submission) => STATES[submission.state] ?? STATES.waiting!;

	let confirming = $state(false);
	let ask: {
		title: string;
		consequences: string[];
		confirm: string;
		cancel: string;
		run: () => Promise<unknown>;
		then: string;
	} | null = $state(null);
	/** Makes the change and reloads the page's data before saying it is done, so the page never says
	 *  so while it still shows things as they were. */
	async function make() {
		if (!ask) return;
		const { run, then } = ask;
		await run();
		await invalidateAll();
		done = then;
	}
	const calendarName = (submission: Submission) => submission.calendar?.name ?? 'this calendar';

	function withdraw(submission: Submission, name: string) {
		ask = {
			title: `Withdraw “${name}” from ${calendarName(submission)}?`,
			consequences: [
				`The request is deleted from ${whose} account, and staff at ${venueOf(submission)} no longer see it.`,
				'The event stays exactly as it is.',
				...(submission.slot ? ['The slot stays open for anyone to ask for, you included.'] : []),
				'You can submit it again later.'
			],
			confirm: 'Withdraw request',
			cancel: 'Keep waiting',
			run: () =>
				withdrawSubmission({
					group: submission.to.split('/')[2] ?? '',
					submission: submission.uri,
					...as
				}),
			then: `Withdrew “${name}” from ${calendarName(submission)}.`
		};
		confirming = true;
	}

	function takeOff(submission: Submission, name: string) {
		const calendar = submission.calendar!;
		ask = {
			title: `Take “${name}” off ${calendar.name}?`,
			consequences: [
				'It comes off the public calendar at once.',
				`This won't delete the event: it stays in ${whose} account, and you can list it elsewhere.`,
				...(submission.slot ? ['Its slot opens again for others to ask for.'] : []),
				`${venueOf(submission)} keeps a record that it was taken off.`
			],
			confirm: 'Remove from this calendar',
			cancel: 'Keep it listed',
			run: () => unlistEvent({ group: calendar.group, listing: submission.listing!, ...as }),
			then: `“${name}” is off ${calendar.name}. Your event wasn't touched.`
		};
		confirming = true;
	}
</script>

{#snippet where(submission: Submission, name: string)}
	{@const state = stateOf(submission)}
	<li class="border-base-200 dark:border-base-800 border-t pt-3 first:border-t-0 first:pt-0">
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
			{#if submission.calendar}
				<a
					class="text-base-900 dark:text-base-50 font-medium hover:underline"
					href={resolve('/(app)/calendars/[actor]/[calendar]', {
						actor: submission.calendar.group,
						calendar: submission.calendar.rkey
					})}>{submission.calendar.name}</a
				>
			{:else}
				<span class="text-base-900 dark:text-base-50 font-medium"
					>A calendar that can't be read now</span
				>
			{/if}
			<span class="text-base-600 dark:text-base-400">at {venueOf(submission)}</span>
			<Status tone={state.tone}>{state.label(venueOf(submission))}</Status>
		</div>
		<p class="text-base-600 dark:text-base-400 mt-1 text-xs">
			{#if submission.slot}For {submission.slot.name ? `${submission.slot.name}, ` : ''}{formatSpan(
					submission.slot.startsAt,
					submission.slot.endsAt,
					submission.calendar?.timezone
				)}{:else}No slot{/if} · Sent {formatWhen(submission.createdAt)}
		</p>
		{#if submission.state === 'waiting'}
			<p
				class="mt-2 rounded-xl border border-amber-600/20 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-300/20 dark:bg-amber-950/40 dark:text-amber-100"
			>
				Staff at {venueOf(submission)} decide whether to list it. There's nothing for you to do: it shows
				here when they do.
			</p>
		{:else if submission.declined}
			{#if submission.declined.note}
				<figure class="mt-2 text-sm">
					<figcaption class="text-base-600 dark:text-base-400 text-xs font-medium">
						Note from {venueOf(submission)}
					</figcaption>
					<blockquote
						class="border-base-300 dark:border-base-700 text-base-800 dark:text-base-200 mt-1 border-l-2 pl-3"
					>
						{submission.declined.note}
					</blockquote>
				</figure>
			{/if}
			<p class="text-base-700 dark:text-base-300 mt-2 text-sm">
				{submission.declined.keptByAtmo
					? 'Only you and its staff know, and atmo, which keeps it: to everyone else it looks unanswered.'
					: 'Only you and its staff know: to everyone else it looks unanswered.'}
				Withdraw it to submit the event again.
			</p>
		{:else if state.detail}
			<p class="text-base-700 dark:text-base-300 mt-2 text-sm">{state.detail}</p>
		{/if}
		{#if submission.state === 'waiting' || submission.state === 'declined'}
			<Button class="mt-2" size="sm" variant="secondary" onclick={() => withdraw(submission, name)}
				>Withdraw</Button
			>
		{:else if submission.listing && submission.calendar && submission.state !== 'notListed'}
			<Button class="mt-2" size="sm" variant="secondary" onclick={() => takeOff(submission, name)}
				>Remove from this calendar</Button
			>
		{/if}
	</li>
{/snippet}

{#snippet entryOf(entry: (typeof events)[number])}
	{@const name = entry.card?.name ?? 'This event'}
	<div class="mt-3 space-y-3">
		{#if entry.submissions.length > 0}
			<ul class="space-y-3">
				{#each entry.submissions as submission (submission.uri)}
					{@render where(submission, name)}
				{/each}
			</ul>
		{:else}
			<p class="text-base-600 dark:text-base-400 text-sm">Not on any venue's calendar yet.</p>
		{/if}
	</div>
{/snippet}

<div class="px-6 py-1 sm:py-2">
	<div class="mx-auto max-w-2xl">
		<header class="mb-8 pt-6 sm:pt-8">
			<h1 class="text-base-950 dark:text-base-50 text-2xl font-semibold tracking-tight sm:text-3xl">
				{asName ? `${asName}'s calendar submissions` : 'Your calendar submissions'}
			</h1>
			{#if data.groups.length > 0}
				<!-- asHref is resolve()'s, made in the script. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<p class="text-base-600 dark:text-base-400 mt-2 text-sm">
					Submissions of
					{#if data.as}<a
							class="text-accent-600 dark:text-accent-400 hover:underline"
							href={asHref(null)}>you</a
						>{:else}<span class="text-base-900 dark:text-base-50 font-medium">you</span
						>{/if}{#each data.groups as group (group.did)}
						·
						{#if group.did === data.as}<span class="text-base-900 dark:text-base-50 font-medium"
								>{group.name}</span
							>{:else}<a
								class="text-accent-600 dark:text-accent-400 hover:underline"
								href={asHref(group.did)}>{group.name}</a
							>{/if}
					{/each}
				</p>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/if}
			<p class="text-base-600 dark:text-base-400 mt-2 text-sm">
				Your events, and the calendars you've asked to list them on. You never join a venue to
				submit: an event stays yours wherever it's listed, and each venue decides only its own
				listing.
			</p>
			<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
				Your events' times are in your own time zone; each slot says which zone its venue uses.
			</p>
		</header>

		{#if done}<Notice kind="done" class="mb-8">{done}</Notice>{/if}

		<section class="mb-10" aria-labelledby="events-heading">
			<h2 id="events-heading" class="text-base-900 dark:text-base-50 mb-4 text-lg font-semibold">
				{asName ? `${asName}'s events` : 'Your events'}
			</h2>
			{#if events.length === 0}
				<div
					class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 rounded-2xl border px-6 py-10 text-center"
				>
					<p class="text-base-900 dark:text-base-50 font-medium">No events yet</p>
					<p class="text-base-600 dark:text-base-400 mx-auto mt-1 max-w-sm text-sm">
						Create an event, then submit it, or ask for an open slot, from the calendar you want it
						on.
					</p>
				</div>
			{:else}
				<div class="space-y-6">
					{#each days as day (day.key)}
						<div>
							<h3 class="text-base-900 dark:text-base-50 mb-2 text-sm font-semibold">
								{day.label}
							</h3>
							<ul class="border-base-200 dark:border-base-800 space-y-3 border-l pl-3 sm:pl-4">
								{#each day.items as entry (entry.uri)}
									<li>
										<TimelineEvent event={entry.card!} host={null} timezone={null}>
											{@render entryOf(entry)}
										</TimelineEvent>
									</li>
								{/each}
							</ul>
						</div>
					{/each}
					{#if unknown.length > 0}
						<div>
							<h3 class="text-base-900 dark:text-base-50 mb-2 text-sm font-semibold">
								Events atmo can't show right now
							</h3>
							<ul class="space-y-3">
								{#each unknown as entry (entry.uri)}
									<li class="border-base-200 dark:border-base-800 rounded-2xl border p-4">
										<p class="text-base-600 dark:text-base-400 text-sm break-all">{entry.uri}</p>
										{@render entryOf(entry)}
									</li>
								{/each}
							</ul>
						</div>
					{/if}
				</div>
			{/if}
		</section>
	</div>
</div>

{#if ask}
	<ConfirmDialog
		bind:open={confirming}
		title={ask.title}
		lead="When you do:"
		consequences={ask.consequences}
		confirm={ask.confirm}
		cancel={ask.cancel}
		onconfirm={make}
	/>
{/if}
