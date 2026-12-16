<script lang="ts">
	import { Button, Icon } from '@atmo-dev/kit';
	import { Link } from '@sketchyicons/svelte';
	import { isHttpError } from '@sveltejs/kit';
	import { resolve } from '$app/paths';
	import { atProtoLoginModalState } from '#lib/components/LoginModal.svelte';
	import GroupAccessNotice from '#lib/groups/components/GroupAccessNotice.svelte';
	import GroupAvatar from '#lib/groups/components/GroupAvatar.svelte';
	import Notice from '#lib/calendars/components/Notice.svelte';
	import { redeemInvite } from '#lib/calendars/calendars.remote.js';
	import { formatWhen } from '#lib/calendars/format.js';
	import { roleSentence } from '#lib/calendars/roles.js';

	let { data } = $props();

	let busy = $state(false);
	let failure: string | null = $state(null);
	let step: string | null = $state(null);

	async function join() {
		busy = true;
		failure = null;
		try {
			const result = await redeemInvite({ code: data.code });
			step = String(result.step);
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}

	const ENDED = {
		revoked: 'Whoever made this link has turned it off.',
		expired: 'This link has expired.',
		usedUp: 'This link has been used as many times as it allows.'
	} as const;

	let roleNames = $derived(
		data.found ? data.view.roles.map((role) => role.name).join(' and ') : ''
	);
	let calendarHref = $derived(
		data.found && data.view.calendar
			? resolve('/(app)/calendars/[actor]/[calendar]', {
					actor: data.venue.did,
					calendar: data.view.calendar.rkey
				})
			: null
	);
	let joined = $derived(step === 'admitted' || step === 'rolesGiven');
</script>

<div class="px-6 py-1 sm:py-2">
	<div class="mx-auto max-w-lg pt-8 sm:pt-14">
		<!-- One card: what the invite is to, what it allows, and the one thing to do next. -->
		<article
			class="border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-900/40 rounded-3xl border p-6 sm:p-8"
		>
			{#if !data.found}
				<span
					class="bg-base-100 dark:bg-base-800 text-base-600 dark:text-base-300 inline-grid size-12 place-items-center rounded-full"
					><Icon img={Link} size={22} /></span
				>
				<h1 class="text-base-950 dark:text-base-50 mt-4 text-2xl font-semibold tracking-tight">
					This invite link doesn't work
				</h1>
				<p class="text-base-600 dark:text-base-400 mt-2 text-sm leading-relaxed">
					Check that you have the whole link, or ask whoever sent it for a new one.
				</p>
			{:else}
				{@const view = data.view}
				<GroupAvatar name={data.venue.name} size={48} />
				<p class="text-base-600 dark:text-base-400 mt-4 text-sm">
					You're invited to {data.venue.name}
				</p>
				<h1 class="text-base-950 dark:text-base-50 mt-1 text-2xl font-semibold tracking-tight">
					Join as {roleNames}
				</h1>

				<!-- What the role allows, in the same sentence the venue's own pages give it. -->
				<dl class="mt-4 space-y-3 text-sm">
					{#each view.roles as role (role.key)}
						<div>
							<dt class="text-base-900 dark:text-base-50 font-medium">{role.name}</dt>
							<dd class="text-base-700 dark:text-base-300">
								{role.grants.everywhere.length || role.grants.calendars.some((c) => c.grants.length)
									? roleSentence(role.grants)
									: `A role at ${data.venue.name}; what it may do on the calendars is up to the venue.`}
							</dd>
						</div>
					{/each}
					{#if view.calendar}
						<div>
							<dt class="text-base-900 dark:text-base-50 font-medium">Leads to</dt>
							<dd>
								<!-- calendarHref is resolve()'s, made in the script. -->
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
								<a class="text-accent-600 dark:text-accent-400 hover:underline" href={calendarHref}
									>{view.calendar.name}</a
								>
							</dd>
						</div>
					{/if}
				</dl>
				<p class="text-base-600 dark:text-base-400 mt-4 text-xs leading-relaxed">
					Joining makes you a member of the group {data.venue.name}; other members can see that you
					are. {#if view.live}The link works until {formatWhen(view.expiresAt)}.{/if}
				</p>

				<div class="border-base-200 dark:border-base-800 mt-6 border-t pt-6">
					{#if joined}
						<Notice kind="done">
							<p class="font-medium">You're in. Welcome to {data.venue.name}.</p>
							<p class="text-base-700 dark:text-base-300 mt-1">
								You're a member as {roleNames}.
							</p>
						</Notice>
						<div class="mt-4 flex flex-wrap gap-2">
							{#if calendarHref && view.calendar}
								<Button href={calendarHref}>Go to {view.calendar.name}</Button>
							{/if}
							<Button
								variant="secondary"
								href={resolve('/(app)/calendars/[actor]', { actor: data.venue.did })}
								>{data.venue.name}'s calendars</Button
							>
						</div>
					{:else if step === 'addressedInviteNeeded'}
						<Notice kind="problem">
							{data.venue.name} lets people in only by an invitation sent to their own account, and a
							link alone can't do that. Ask whoever sent you the link to invite you from the group host;
							then come back to this link.
						</Notice>
					{:else if view.ended}
						<Notice kind="problem">{ENDED[view.ended]} Ask whoever sent it for a new one.</Notice>
					{:else if !data.signedIn}
						<Button
							class="w-full sm:w-auto"
							onclick={() => atProtoLoginModalState.show({ groups: true })}>Sign in to join</Button
						>
						<p class="text-base-600 dark:text-base-400 mt-3 text-xs">
							Sign in with your own account. You don't need anything from {data.venue.name} first.
						</p>
					{:else if data.access && data.you}
						<GroupAccessNotice
							access={data.access}
							did={data.you}
							purpose="To join this group, atmo asks your server to act for you in groups."
							spacesServer={data.spacesServer}
						/>
					{:else if view.you && !view.you.ok}
						{#if view.you.code === 'alreadyMember'}
							<Notice>You already have everything this invite gives.</Notice>
							{#if calendarHref && view.calendar}
								<Button class="mt-4" variant="secondary" href={calendarHref}
									>Go to {view.calendar.name}</Button
								>
							{/if}
						{:else}
							<Notice kind="problem">{view.you.reason}</Notice>
						{/if}
					{:else if view.you === null}
						<Notice kind="problem">
							This venue's group can't be read just now, so the invite can't be used. Try again
							shortly.
						</Notice>
					{:else}
						<Button class="w-full sm:w-auto" loading={busy} onclick={join}
							>Join {data.venue.name}</Button
						>
						{#if view.joinPolicy === 'invite'}
							<p class="text-base-600 dark:text-base-400 mt-3 text-xs">
								{data.venue.name} takes members by invitation only, so it may also need to invite your
								account directly. If so, this page will say.
							</p>
						{:else if view.joinPolicy === 'approval'}
							<p class="text-base-600 dark:text-base-400 mt-3 text-xs">
								{data.venue.name}'s admins usually approve new members; this link lets you in
								without waiting.
							</p>
						{/if}
					{/if}
					{#if failure}<div class="mt-4"><Notice kind="problem">{failure}</Notice></div>{/if}
				</div>
			{/if}
		</article>
	</div>
</div>
