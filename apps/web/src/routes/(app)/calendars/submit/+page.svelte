<script lang="ts">
	import { Button, Checkbox, Icon, Input, Label, Textarea } from '@atmo-dev/kit';
	import { CalendarClock } from '@sketchyicons/svelte';
	import { isHttpError } from '@sveltejs/kit';
	import { resolve } from '$app/paths';
	import { atProtoLoginModalState } from '#lib/components/LoginModal.svelte';
	import { askSubmitPermission } from '#lib/calendars/ask-submit.js';
	import { createEventForSlot, submitEvent } from '#lib/calendars/calendars.remote.js';
	import Notice from '#lib/calendars/components/Notice.svelte';
	import {
		formatDay,
		formatTimes,
		fromLocalInput,
		toLocalInput,
		zone,
		zoneLabel
	} from '#lib/calendars/format.js';

	let { data } = $props();

	let view = $derived(data.signedIn ? data.view : null);
	/** The event for a slot, which takes one. */
	let chosen = $state('');
	/** The events for the calendar with no slot: several are submitted together, as a series. */
	let several: string[] = $state([]);
	let message = $state('');
	let busy = $state(false);
	let failure: string | null = $state(null);
	/** How many were sent, once they were. */
	let sent: number | null = $state(null);
	/** The group they submit as, if not themselves. */
	let as = $derived(data.signedIn ? data.as : null);
	let asName = $derived(
		data.signedIn ? (data.groups.find((group) => group.did === as)?.name ?? null) : null
	);
	// A new event for the slot: its name and times, the slot's own to start with.
	let creating = $state(false);
	let newName = $state('');
	let newStarts = $state('');
	let newEnds = $state('');
	/** Whether an event can be chosen here: it fits the slot, and the rules would take it on this
	 *  calendar now. */
	const offered = (event: { fits: boolean; refused: string | null }) =>
		event.fits && event.refused === null;
	$effect.pre(() => {
		// The event they came from, unless it can't go here.
		const from = view?.events.find((event) => event.uri === data.event);
		const start = data.event && (!from || offered(from)) ? data.event : '';
		// Not read back from `chosen`, or choosing another event would run this again and undo it.
		chosen = start;
		several = start ? [start] : [];
		sent = null;
		if (view?.slot) {
			newStarts = toLocalInput(view.slot.startsAt, view.calendar.timezone);
			newEnds = toLocalInput(view.slot.endsAt, view.calendar.timezone);
		}
	});

	const venue = $derived(data.signedIn && data.venue ? data.venue.name : 'the venue');
	const span = (startsAt: string, endsAt: string | null | undefined) =>
		`${formatDay(startsAt, view?.calendar.timezone)}, ${formatTimes(startsAt, endsAt, view?.calendar.timezone)}`;
	const calendarHref = $derived(
		view && data.signedIn && data.venue
			? resolve('/(app)/calendars/[actor]/[calendar]', {
					actor: data.venue.did,
					calendar: view.calendar.rkey
				})
			: null
	);

	async function send(events: string[]) {
		if (!view) return;
		await submitEvent({
			group: view.calendar.group,
			calendar: view.calendar.uri,
			events,
			...(view.slot ? { slot: view.slot.uri } : {}),
			...(message.trim() ? { message } : {}),
			...(as ? { as } : {})
		});
		sent = events.length;
	}
	/** The same page, submitting as someone else: the person, or a group they post as. */
	const asHref = (did: string | null) =>
		`${resolve('/(app)/calendars/submit')}?${new URLSearchParams([
			...(data.calendar ? [['calendar', data.calendar]] : []),
			...(data.slot ? [['slot', data.slot]] : []),
			...(did ? [['as', did]] : [])
		])}`;

	async function run(work: () => Promise<void>) {
		busy = true;
		failure = null;
		try {
			await work();
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}

	const submitChosen = (event: SubmitEvent) => {
		event.preventDefault();
		return run(() => send(view?.slot ? [chosen] : several));
	};

	const createAndSubmit = (event: SubmitEvent) => {
		event.preventDefault();
		return run(async () => {
			const { uri } = await createEventForSlot({
				name: newName,
				startsAt: fromLocalInput(newStarts, view?.calendar.timezone),
				endsAt: fromLocalInput(newEnds, view?.calendar.timezone),
				...(view ? { calendar: view.calendar.uri } : {})
			});
			chosen = uri;
			await send([uri]);
		});
	};
</script>

{#snippet failed()}
	{#if failure}<p role="alert" class="text-base-950 dark:text-base-50 text-sm font-medium">
			{failure}
		</p>{/if}
{/snippet}

<div class="px-6 py-1 sm:py-2">
	<div class="mx-auto max-w-xl">
		<header class="mb-6 pt-6 sm:pt-8">
			<h1 class="text-base-950 dark:text-base-50 text-2xl font-semibold tracking-tight sm:text-3xl">
				{view?.slot ? 'Ask for a slot' : 'Submit an event'}
			</h1>
		</header>

		{#if !data.signedIn}
			<p class="text-base-700 dark:text-base-300 mb-4 text-sm">
				Sign in to submit one of your events to a venue's calendar.
			</p>
			<Button size="sm" onclick={() => atProtoLoginModalState.show()}>Sign in</Button>
		{:else if sent}
			<Notice kind="done">
				<p class="font-medium">
					{sent === 1
						? "Sent. The venue's staff will decide, and you'll see it here when they do."
						: `Sent ${sent} events together. The venue's staff will decide on each, and you'll see it here when they do.`}
				</p>
				<p class="text-base-700 dark:text-base-300 mt-1">
					Until then it waits at {venue}. You can follow it, or withdraw it, from your submissions.
				</p>
			</Notice>
			<div class="mt-4 flex flex-wrap gap-2">
				<!-- The group's own submissions, when it was submitted as a group. -->
				<Button
					size="sm"
					href="{resolve('/(app)/calendars/mine')}{as ? `?${new URLSearchParams({ as })}` : ''}"
					>{as ? `${asName}'s submissions` : 'Your submissions'}</Button
				>
				{#if calendarHref && view}
					<Button size="sm" variant="secondary" href={calendarHref}
						>Back to {view.calendar.name}</Button
					>
				{/if}
			</div>
		{:else if view && data.venue}
			<!-- Where it goes, and what that means for their event, before they choose anything. -->
			<section
				aria-label="Where it goes"
				class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 mb-8 rounded-2xl border p-4 sm:p-5"
			>
				<!-- calendarHref is resolve()'s, made in the script. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<p class="text-base-600 dark:text-base-400 text-sm">
					To <a
						class="text-base-900 dark:text-base-50 font-medium hover:underline"
						href={calendarHref}>{view.calendar.name}</a
					>, at {data.venue.name}
				</p>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{#if view.slot}
					<div class="mt-3 flex items-start gap-2.5">
						<Icon
							img={CalendarClock}
							size={18}
							class="text-base-600 dark:text-base-400 mt-0.5 shrink-0"
						/>
						<div>
							<p class="text-base-900 dark:text-base-50 font-medium">
								{view.slot.name ?? 'Open slot'} · {span(view.slot.startsAt, view.slot.endsAt)}
							</p>
							<p class="text-base-600 dark:text-base-400 text-sm">
								In {zoneLabel(view.calendar.timezone)}. Your event has to start and end inside it.
							</p>
						</div>
					</div>
				{/if}
				{#if view.may?.ok}
					<p
						class="border-base-200 dark:border-base-800 text-base-600 dark:text-base-400 mt-4 border-t pt-3 text-xs leading-relaxed"
					>
						Staff at {data.venue.name} decide whether to list it; you don't join {data.venue.name}
						to submit. The event stays in {as ? `${asName}'s` : 'your'} account and only its author can
						edit it; {data.venue.name} lists it, and can take that listing off later, which never deletes
						the event.
					</p>
				{/if}
				{#if data.groups.length > 0}
					<!-- asHref is resolve()'s, made in the script. -->
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<p class="text-base-600 dark:text-base-400 mt-3 text-sm">
						Submitting as
						{#if as}<a
								class="text-accent-600 dark:text-accent-400 hover:underline"
								href={asHref(null)}>you</a
							>{:else}<span class="text-base-900 dark:text-base-50 font-medium">you</span
							>{/if}{#each data.groups as group (group.did)}
							·
							{#if group.did === as}<span class="text-base-900 dark:text-base-50 font-medium"
									>{group.name}</span
								>{:else}<a
									class="text-accent-600 dark:text-accent-400 hover:underline"
									href={asHref(group.did)}>{group.name}</a
								>{/if}
						{/each}
					</p>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				{/if}
			</section>

			{#if view.may === null}
				<Notice kind="problem">
					This venue doesn't run its calendars on atmo right now, so nothing can be submitted here.
				</Notice>
			{:else if !view.may.ok}
				<Notice kind="problem">{view.may.reason}</Notice>
			{:else if as && !data.canSubmit}
				<Notice kind="problem">
					atmo can't save submissions as {asName}: the approval its group host gave atmo covers
					posting {asName}'s events, not submitting them to calendars.
				</Notice>
			{:else if !data.canSubmit}
				<p class="text-base-700 dark:text-base-300 mb-3 text-sm">
					atmo saves your submission to your own account, so your server asks you first.
				</p>
				<Button size="sm" onclick={() => run(askSubmitPermission)} disabled={busy}
					>Allow submitting events</Button
				>
				<div class="mt-4">{@render failed()}</div>
			{:else}
				<form class="space-y-6" onsubmit={submitChosen}>
					<fieldset>
						<legend class="text-base-900 dark:text-base-50 mb-2 text-sm font-semibold"
							>Which of {as ? `${asName}'s` : 'your'} events</legend
						>
						{#if view.events.length === 0}
							<p class="text-base-600 dark:text-base-400 text-sm">
								You have no upcoming events{view.slot ? ': create one for this slot below.' : '.'}
							</p>
						{/if}
						<div class="space-y-2">
							{#each view.events as event (event.uri)}
								<label
									class="border-base-200 dark:border-base-800 has-[:checked]:border-accent-500 has-[:checked]:bg-accent-50/50 dark:has-[:checked]:bg-accent-950/30 flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm has-[:disabled]:cursor-not-allowed"
								>
									{#if view.slot}
										<input
											type="radio"
											name="event"
											class="text-accent-600 mt-0.5"
											value={event.uri}
											bind:group={chosen}
											disabled={!offered(event)}
											aria-describedby={!offered(event) ? `fit-${event.rkey}` : undefined}
										/>
									{:else}
										<!-- With no slot, several may go together, as a series staff answer
										     together. -->
										<Checkbox
											name="event"
											class="mt-0.5"
											value={event.uri}
											checked={several.includes(event.uri)}
											onchange={(change) =>
												(several = change.currentTarget.checked
													? [...several, event.uri]
													: several.filter((uri) => uri !== event.uri))}
											disabled={!offered(event)}
											aria-describedby={!offered(event) ? `fit-${event.rkey}` : undefined}
										/>
									{/if}
									<span class="min-w-0">
										<span
											class="block font-medium {offered(event)
												? 'text-base-900 dark:text-base-50'
												: 'text-base-600 dark:text-base-400'}">{event.name}</span
										>
										<span class="text-base-600 dark:text-base-400 block text-xs"
											>{span(event.startsAt, event.endsAt)}</span
										>
										{#if event.refused}
											<span
												id="fit-{event.rkey}"
												class="text-base-700 dark:text-base-300 mt-1 block text-xs"
												>{event.refused}</span
											>
										{:else if !event.fits && view.slot}
											<span
												id="fit-{event.rkey}"
												class="text-base-700 dark:text-base-300 mt-1 block text-xs"
												>Doesn't fit inside {view.slot.name ?? 'this slot'}: it has to start and end
												between {formatTimes(
													view.slot.startsAt,
													view.slot.endsAt,
													view.calendar.timezone
												)}.</span
											>
										{/if}
									</span>
								</label>
							{/each}
						</div>
					</fieldset>
					<div class="space-y-1">
						<Label for="message"
							>{data.view.noteKeptByAtmo
								? "A note for the venue's staff (optional: only they see it, and atmo, which keeps it)"
								: "A note for the venue's staff (optional, only they see it)"}</Label
						>
						<Textarea id="message" bind:value={message} rows={3} maxlength={2000} />
					</div>
					{@render failed()}
					<Button
						type="submit"
						disabled={busy || (view.slot ? !chosen : several.length === 0)}
						loading={busy && !creating}
						>{view.slot
							? 'Ask for this slot'
							: several.length > 1
								? `Submit ${several.length} together`
								: 'Submit'}</Button
					>
				</form>

				{#if view.slot && !as}
					<div class="border-base-200 dark:border-base-800 mt-8 border-t pt-6">
						{#if !creating}
							<Button size="sm" variant="secondary" onclick={() => (creating = true)}
								>Or create a new event for this slot</Button
							>
						{:else}
							<form class="space-y-3" onsubmit={createAndSubmit}>
								<h2 class="text-base-900 dark:text-base-50 text-sm font-semibold">
									A new event for this slot
								</h2>
								<p class="text-base-600 dark:text-base-400 text-sm">
									A plain event in your own account, at the calendar's usual place, with the slot's
									times to start with. You can add to it later from its own page.
								</p>
								<div class="space-y-1">
									<Label for="new-name">Name</Label>
									<Input id="new-name" bind:value={newName} required maxlength={64} />
								</div>
								<div class="grid gap-2 sm:grid-cols-2">
									<div class="space-y-1">
										<Label for="new-starts"
											>Starts{zone(view.calendar.timezone)
												? ` (${view.calendar.timezone} time)`
												: ''}</Label
										>
										<Input id="new-starts" type="datetime-local" bind:value={newStarts} required />
									</div>
									<div class="space-y-1">
										<Label for="new-ends"
											>Ends{zone(view.calendar.timezone)
												? ` (${view.calendar.timezone} time)`
												: ''}</Label
										>
										<Input id="new-ends" type="datetime-local" bind:value={newEnds} required />
									</div>
								</div>
								{@render failed()}
								<Button type="submit" size="sm" loading={busy}>Create and submit</Button>
							</form>
						{/if}
					</div>
				{/if}
			{/if}
		{:else}
			<!-- atmo can't list the calendars that would take an event: they are found on their
			     venues' own pages. -->
			<Notice>Open the calendar you want your event on, and submit it from there.</Notice>
		{/if}
	</div>
</div>
