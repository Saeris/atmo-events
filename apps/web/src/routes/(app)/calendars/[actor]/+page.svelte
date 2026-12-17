<script lang="ts">
	import { Button, Modal } from '@atmo-dev/kit';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { atProtoLoginModalState } from '#lib/components/LoginModal.svelte';
	import GroupAvatar from '#lib/groups/components/GroupAvatar.svelte';
	import AccessMatrix from '#lib/calendars/components/AccessMatrix.svelte';
	import CalendarForm from '#lib/calendars/components/CalendarForm.svelte';
	import ConfirmDialog from '#lib/calendars/components/ConfirmDialog.svelte';
	import InviteLinks from '#lib/calendars/components/InviteLinks.svelte';
	import Notice from '#lib/calendars/components/Notice.svelte';
	import Status from '#lib/calendars/components/Status.svelte';
	import { isHttpError } from '@sveltejs/kit';
	import { endSharedSession, openCalendarInbox } from '#lib/calendars/calendars.remote.js';
	import { formatWhen } from '#lib/calendars/format.js';
	import { nameOf } from '#lib/calendars/names.js';
	import { roleSentence } from '#lib/calendars/roles.js';

	let { data } = $props();

	let view = $derived(data.view);
	let you = $derived(view.you);
	let venue = $derived(data.venue.name);
	let roleNames = $derived(Object.fromEntries(view.roles.map((role) => [role.key, role.name])));
	/** What the last change did. */
	let done: string | null = $state(null);
	let creating = $state(false);
	let stopping = $state(false);

	/** Each role in one sentence, from what the group-wide record and each calendar's own give it. */
	let sentences = $derived(
		Object.fromEntries(
			view.roles.map((role) => [
				role.key,
				roleSentence({
					everywhere: view.access?.grants[role.key] ?? [],
					calendars: view.calendars.map((calendar) => ({
						name: calendar.name,
						grants: view.calendarGrants[calendar.uri]?.[role.key] ?? []
					}))
				})
			])
		)
	);
	/** Each role with the members who hold it; `member` lists only those with no other role, since
	 *  everyone holds it. */
	let roleCards = $derived(
		view.roles.map((role) => ({
			...role,
			members: view.members.filter((member) =>
				role.key === 'member'
					? member.roles.every((held) => held === 'member')
					: member.roles.includes(role.key)
			)
		}))
	);
	let counts = $derived(
		[
			`${view.members.length} ${view.members.length === 1 ? 'member' : 'members'}`,
			...roleCards
				.filter((role) => role.key !== 'member' && role.members.length > 0)
				.map((role) => `${role.name}: ${role.members.length}`)
		].join(' · ')
	);

	/** Whether the viewer helps run a calendar: every capability is a part of running it, since
	 *  submitting is never a role. */
	const runs = (uri: string) => (you?.perCalendar[uri] ?? []).length > 0;
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

	async function stop() {
		await endSharedSession({ group: data.venue.did });
		await invalidateAll();
		done =
			'Stopped. atmo no longer changes these calendars; what is published stays. An administrator can approve again here.';
	}

	/** Why turning the inbox on didn't work, in the server's words. */
	let inboxProblem: string | null = $state(null);
	let opening = $state(false);

	async function openInbox() {
		opening = true;
		inboxProblem = null;
		try {
			await openCalendarInbox({ group: data.venue.did });
			await invalidateAll();
			done = `${venue}'s calendar inbox is on.`;
		} catch (e) {
			inboxProblem = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			opening = false;
		}
	}
</script>

{#snippet approveForm(label: string, variant: 'primary' | 'secondary')}
	<form method="POST" action="/oauth/calendars/authorise">
		<input type="hidden" name="group" value={data.venue.did} />
		<Button type="submit" size="sm" {variant}>{label}</Button>
	</form>
{/snippet}

<div class="px-6 py-1 sm:py-2">
	<div class="mx-auto max-w-2xl">
		<header class="mb-8 pt-6 sm:pt-8">
			<div class="flex flex-wrap items-start justify-between gap-4">
				<GroupAvatar name={venue} size={64} />
				<div class="flex flex-wrap items-center gap-2">
					<!-- The main action, chosen for who is looking. -->
					{#if you?.createCalendar}
						<Button size="sm" onclick={() => (creating = true)}>New calendar</Button>
					{:else if !data.signedIn}
						<Button size="sm" variant="secondary" onclick={() => atProtoLoginModalState.show()}
							>Sign in</Button
						>
					{/if}
					<Button
						size="sm"
						variant="ghost"
						href={resolve('/(app)/groups/[actor]', { actor: data.venue.did })}>Group page</Button
					>
				</div>
			</div>
			<p class="text-base-600 dark:text-base-400 mt-4 text-sm">Calendars of</p>
			<h1
				class="text-base-950 dark:text-base-50 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl"
			>
				{venue}
			</h1>

			<!-- Who is looking, and what they can do here. -->
			<div class="text-base-700 dark:text-base-300 mt-3 text-sm" role="note">
				{#if !data.signedIn}
					Anyone can see these calendars. Sign in to see what you can do here.
				{:else if you}
					<p>
						You're {nameOf(data.names, data.viewer ?? '')}, a member as
						{you.roles
							.filter((role) => role !== 'member' || you.roles.length === 1)
							.map((role) => roleNames[role] ?? role)
							.join(' and ')}.
					</p>
					{#each you.roles.filter((role) => role !== 'member' || you.roles.length === 1) as role (role)}
						<p class="text-base-600 dark:text-base-400 mt-0.5">
							{roleNames[role] ?? role}: {sentences[role]}
						</p>
					{/each}
				{:else if view.setUp === 'ready'}
					You're not a member of {venue}, and you don't need to be: open one of its calendars to
					submit your own events to it, if it takes them.
				{/if}
			</div>
		</header>

		{#if data.notice}<Notice kind={data.noticeDone ? 'done' : 'problem'} class="mb-8"
				>{data.notice}</Notice
			>{/if}
		{#if done}<Notice kind="done" class="mb-8">{done}</Notice>{/if}
		{#if view.setUp === 'unavailable'}
			<Notice kind="problem" class="mb-8">
				The venue's group host couldn't be read just now, so only its public calendars are shown.
			</Notice>
		{/if}

		{#if view.setUp === 'notSetUp' && data.signedIn && data.canApprove}
			<!-- Anyone signed in may try; the group host and then the calendar rules decide. -->
			<section
				class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 mb-10 rounded-2xl border p-5"
				aria-labelledby="setup-heading"
			>
				<h2 id="setup-heading" class="text-base-900 dark:text-base-50 font-semibold">
					Run these calendars on atmo
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
					An administrator of {venue} approves atmo once, at the group host, as the group. After that:
				</p>
				<ul class="text-base-700 dark:text-base-300 mt-2 list-disc space-y-1 pl-5 text-sm">
					<li>
						atmo writes calendars, slots, listings and who may submit as the group, for the people
						whose roles allow each change.
					</li>
					<li>
						atmo adds members from invite links, if your role at the group host manages members.
					</li>
					<li>Any administrator can stop it again here.</li>
				</ul>
				<div class="mt-4">{@render approveForm('Approve at the group host', 'primary')}</div>
			</section>
		{/if}

		<section class="mb-12" aria-labelledby="calendars-heading">
			<h2 id="calendars-heading" class="text-base-900 dark:text-base-50 mb-4 text-lg font-semibold">
				Calendars
			</h2>
			{#if view.calendars.length === 0}
				<div
					class="border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-950/50 rounded-2xl border px-6 py-10 text-center"
				>
					<p class="text-base-900 dark:text-base-50 font-medium">No calendars yet</p>
					<p class="text-base-600 dark:text-base-400 mx-auto mt-1 max-w-sm text-sm">
						{#if you?.createCalendar}
							Make the first one. It gets its own public page, and you choose who may submit to it.
						{:else}
							{venue} hasn't published any calendars yet.
						{/if}
					</p>
					{#if you?.createCalendar}
						<Button class="mt-4" size="sm" onclick={() => (creating = true)}>New calendar</Button>
					{/if}
				</div>
			{:else}
				<ul class="grid gap-3 sm:grid-cols-2">
					{#each view.calendars as calendar (calendar.uri)}
						{@const tally = view.counts[calendar.uri]}
						<li
							class="border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-900/40 flex flex-col rounded-2xl border p-4"
						>
							<h3 class="text-base-900 dark:text-base-50 font-semibold">
								<a
									class="hover:underline"
									href={resolve('/(app)/calendars/[actor]/[calendar]', {
										actor: data.venue.did,
										calendar: calendar.rkey
									})}>{calendar.name}</a
								>
							</h3>
							{#if calendar.description}<p
									class="text-base-600 dark:text-base-400 mt-1 line-clamp-2 text-sm"
								>
									{calendar.description}
								</p>{/if}
							<div class="mt-3 flex flex-wrap gap-1.5">
								<Status tone="quiet"
									>{plural(tally?.openSlots ?? 0, 'open slot', 'open slots')}</Status
								>
								{#if tally?.waiting}
									<Status tone="waiting">{tally.waiting} waiting for staff</Status>
								{/if}
							</div>
							{#if runs(calendar.uri) || you?.administrator}
								<p class="text-base-600 dark:text-base-400 mt-2 text-xs">You help run it</p>
								<div class="mt-auto pt-3">
									<Button
										size="sm"
										variant="secondary"
										href={resolve('/(app)/calendars/[actor]/[calendar]/manage', {
											actor: data.venue.did,
											calendar: calendar.rkey
										})}>Manage</Button
									>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		{#if you}
			<section class="mb-12" aria-labelledby="roles-heading">
				<h2 id="roles-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
					People and roles
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
					{counts}. Roles are given and taken away at the group host; only members see this.
				</p>
				<ul class="mt-4 space-y-3">
					{#each roleCards as role (role.key)}
						<li>
							<section
								aria-labelledby="role-{role.key}"
								class="border-base-200 dark:border-base-800 rounded-2xl border p-4"
							>
								<div class="flex flex-wrap items-baseline justify-between gap-2">
									<h3 id="role-{role.key}" class="text-base-900 dark:text-base-50 font-semibold">
										{role.name}
									</h3>
									<span class="text-base-600 dark:text-base-400 text-xs"
										>{role.key === 'member'
											? plural(role.members.length, 'with no other role', 'with no other role')
											: plural(role.members.length, 'person', 'people')}</span
									>
								</div>
								<p class="text-base-700 dark:text-base-300 mt-0.5 text-sm">
									{#if role.key === 'member'}
										Everyone in {venue} holds it, whatever else they hold.
										{sentences[role.key]?.startsWith('Belongs')
											? 'On its own it gives nothing on the calendars.'
											: `With it, everyone ${sentences[role.key]?.[0]?.toLowerCase()}${sentences[role.key]?.slice(1)}`}
									{:else}
										{sentences[role.key]}
									{/if}
								</p>
								{#if role.members.length > 0}
									<ul class="mt-2 flex flex-wrap gap-1.5">
										{#each role.members as member (member.did)}
											<li
												class="bg-base-100 dark:bg-base-800 text-base-800 dark:text-base-200 rounded-lg px-2 py-0.5 text-xs"
											>
												{nameOf(data.names, member.did)}
											</li>
										{/each}
									</ul>
								{/if}
							</section>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if view.access}
			<!-- A calendar's own grid links here for what it shows as given in every calendar. -->
			<div id="every-calendar" class="scroll-mt-6">
				<AccessMatrix
					matrix={view.access}
					group={data.venue.did}
					heading="Who can do what, in every calendar"
				/>
			</div>
		{/if}

		{#if you && you.inviteRoles.length > 0}
			{#if view.invitesAvailable}
				<InviteLinks
					group={data.venue.did}
					{venue}
					roles={view.roles
						.map((role) => role.key)
						.filter((role) => you.inviteRoles.includes(role))}
					calendars={view.calendars}
					invites={view.invites}
					lifetimes={view.lifetimes}
					uses={view.uses}
					{roleNames}
					{sentences}
					joinPolicy={view.joinPolicy}
				/>
			{:else}
				<Notice class="mb-12">
					Invite links need atmo to add members, which this venue's approval doesn't allow. An
					administrator whose role manages members can approve atmo again.
				</Notice>
			{/if}
		{/if}

		{#if you?.administrator && view.setUp === 'ready'}
			<section
				class="border-base-200 dark:border-base-800 mb-12 rounded-2xl border p-5"
				aria-labelledby="approval-heading"
			>
				<h2 id="approval-heading" class="text-base-900 dark:text-base-50 font-semibold">
					atmo runs these calendars
				</h2>
				<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
					{#if view.approved}Approved by {nameOf(data.names, view.approved.by)} on {formatWhen(
							view.approved.at
						)}.{/if}
					atmo makes every change here as the group, and only for people whose roles allow it.
				</p>
				<div class="mt-4 flex flex-wrap items-center gap-2">
					{@render approveForm('Approve again', 'secondary')}
					<Button size="sm" variant="ghost" onclick={() => (stopping = true)}
						>Stop atmo running these calendars</Button
					>
				</div>
				<!-- Where private answers to the group go: lib/calendars/server/inboxes.ts. -->
				<div
					class="border-base-200 dark:border-base-800 mt-5 border-t pt-4"
					role="group"
					aria-labelledby="inbox-heading"
				>
					<h3 id="inbox-heading" class="text-base-900 dark:text-base-50 text-sm font-semibold">
						Calendar inbox: {view.inbox === 'on'
							? 'on'
							: view.inbox === 'unknown'
								? 'unknown'
								: 'off'}
					</h3>
					<p class="text-base-600 dark:text-base-400 mt-1 text-sm">
						{#if view.inbox === 'on'}
							Notes that submitters send {venue}, and venues' declines of the events {venue} submits,
							go into its own calendar inbox at the group host, which anyone can write in and only
							{venue} reads. atmo reads it as the group, and shows each note only to the people whose
							roles let them answer it.
						{:else if view.inbox === 'unknown'}
							The group host couldn't say just now whether {venue} keeps a calendar inbox.
						{:else}
							atmo keeps the notes that submitters send {venue}, and venues' declines of the events
							{venue} submits, and can read them. With the inbox on, they go into {venue}'s own
							calendar inbox at the group host instead, which anyone can write in and only {venue}
							reads.
						{/if}
					</p>
					{#if view.inbox === 'off'}
						<div class="mt-3">
							<Button size="sm" variant="secondary" disabled={opening} onclick={openInbox}
								>Turn on the calendar inbox</Button
							>
						</div>
					{:else if view.inbox === 'approveAgain'}
						<p class="text-base-600 dark:text-base-400 mt-2 text-sm">
							This approval doesn't let atmo make the inbox or read it. Approve again to let it.
						</p>
					{/if}
					{#if inboxProblem}<Notice kind="problem" class="mt-3">{inboxProblem}</Notice>{/if}
				</div>
			</section>
		{/if}
	</div>
</div>

{#if you?.createCalendar}
	<Modal
		bind:open={creating}
		title="New calendar"
		description="It gets its own public page. You choose who can submit events to it."
	>
		<CalendarForm
			group={data.venue.did}
			ondone={(rkey) =>
				goto(
					resolve('/(app)/calendars/[actor]/[calendar]/manage', {
						actor: data.venue.did,
						calendar: rkey
					})
				)}
		/>
	</Modal>
{/if}

{#if you?.administrator}
	<ConfirmDialog
		bind:open={stopping}
		title="Stop atmo running these calendars?"
		lead="When you stop it:"
		consequences={[
			'Nobody can change these calendars here: no new slots, no answers to submissions, no invite links.',
			'Calendars, slots and listings already published stay as they are, and anyone can still see them.',
			"Submitters' events and requests stay in their own accounts.",
			'An administrator can approve atmo again from this page.'
		]}
		confirm="Stop atmo"
		cancel="Keep it running"
		onconfirm={stop}
	/>
{/if}
