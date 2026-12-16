<script lang="ts">
	import { Button, Checkbox, Input, Label, Select } from '@atmo-dev/kit';
	import { isHttpError } from '@sveltejs/kit';
	import type { INVITE_LIFETIMES, INVITE_USES } from 'calendars/invites';
	import { invalidateAll } from '$app/navigation';
	import { createInvite, revokeInvite } from '../calendars.remote';
	import { formatWhen } from '../format';
	import type { CalendarSummary, InviteSummary } from '../server/views';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Notice from './Notice.svelte';

	// Link invites: each gives roles, lasts at most 7 days and works a set number of times. Its code
	// is shown once, here, to whoever made it, and only a hash of it is kept. Each role is offered
	// with what it may do, so whoever makes the link knows what they are handing out. Offered to
	// someone who may give roles at all; the rule decides each one.
	let {
		group,
		venue,
		roles,
		calendars,
		invites,
		lifetimes,
		uses,
		roleNames,
		sentences,
		joinPolicy
	}: {
		group: string;
		venue: string;
		/** The roles they may give. */
		roles: string[];
		calendars: CalendarSummary[];
		invites: InviteSummary[];
		lifetimes: { label: string; ms: number }[];
		uses: number[];
		roleNames: Record<string, string>;
		/** What each role may do, in a sentence. */
		sentences: Record<string, string>;
		joinPolicy: string | null;
	} = $props();

	let chosen = $state<string[]>([]);
	let calendar = $state('');
	let lifetime = $state(String(24 * 60 * 60_000));
	let maxUses = $state('1');
	let forWhom = $state('');
	let busy = $state(false);
	let failure: string | null = $state(null);
	let made: string | null = $state(null);
	let copied = $state(false);
	let done: string | null = $state(null);
	const id = $props.id();

	const nameOf = (role: string) => roleNames[role] ?? role;
	const pick = (role: string, on: boolean) =>
		(chosen = on ? [...chosen, role] : chosen.filter((held) => held !== role));
	const usesOf = (n: number) => (n === 0 ? 'Any number of times' : n === 1 ? 'Once' : `${n} times`);

	async function make(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		failure = null;
		made = null;
		copied = false;
		done = null;
		const dids = forWhom
			.split(/[\s,]+/)
			.map((did) => did.trim())
			.filter(Boolean);
		try {
			const result = await createInvite({
				group,
				roles: chosen,
				...(calendar ? { calendar } : {}),
				lifetimeMs: Number(lifetime) as (typeof INVITE_LIFETIMES)[number]['ms'],
				maxUses: Number(maxUses) as (typeof INVITE_USES)[number],
				...(dids.length ? { for: dids } : {})
			});
			made = new URL(`/calendars/invite/${String(result.code)}`, location.origin).href;
			await invalidateAll();
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}

	async function copy() {
		if (!made) return;
		await navigator.clipboard.writeText(made).catch(() => {});
		copied = true;
	}

	let revoking: InviteSummary | null = $state(null);
	let confirming = $state(false);
	async function revoke() {
		if (!revoking) return;
		const turnedOff = `Turned off the ${revoking.roles.map(nameOf).join(', ')} link.`;
		await revokeInvite({ group, id: revoking.id });
		await invalidateAll();
		done = turnedOff;
	}
</script>

<section class="mb-12" aria-labelledby="{id}-heading">
	<h2 id="{id}-heading" class="text-base-900 dark:text-base-50 text-lg font-semibold">
		Invite links
	</h2>
	<p class="text-base-600 dark:text-base-400 mt-1 mb-4 text-sm">
		A link lets people join {venue} with the roles you choose. They sign in with their own account, and
		the link's page tells them what the role lets them do before they join.
	</p>
	{#if joinPolicy === 'invite'}
		<Notice kind="problem" class="mb-4">
			{venue} takes members by invitation only, so a link alone may not let someone in: they may also
			need an invitation sent to their account from the group host.
		</Notice>
	{/if}

	<form
		class="border-base-200 dark:border-base-800 space-y-4 rounded-2xl border p-4 sm:p-5"
		onsubmit={make}
	>
		<fieldset>
			<legend class="text-base-900 dark:text-base-50 mb-2 text-sm font-semibold"
				>Roles it gives</legend
			>
			<div class="grid gap-2 sm:grid-cols-2">
				{#each roles as role (role)}
					<label
						class="border-base-200 dark:border-base-800 has-[:checked]:border-accent-500 has-[:checked]:bg-accent-50/50 dark:has-[:checked]:bg-accent-950/30 flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm"
					>
						<Checkbox
							class="mt-0.5"
							aria-label={nameOf(role)}
							aria-describedby="{id}-role-{role}"
							value={role}
							checked={chosen.includes(role)}
							onchange={(event) => pick(role, event.currentTarget.checked)}
						/>
						<span class="min-w-0">
							<span class="text-base-900 dark:text-base-50 block font-medium">{nameOf(role)}</span>
							<span id="{id}-role-{role}" class="text-base-600 dark:text-base-400 block text-xs"
								>{sentences[role] ?? ''}</span
							>
						</span>
					</label>
				{/each}
			</div>
		</fieldset>
		<div class="grid gap-3 sm:grid-cols-3">
			<div class="space-y-1">
				<Label for="{id}-calendar">Leads to calendar</Label>
				<Select id="{id}-calendar" bind:value={calendar}>
					<option value="">None</option>
					{#each calendars as option (option.uri)}
						<option value={option.rkey}>{option.name}</option>
					{/each}
				</Select>
			</div>
			<div class="space-y-1">
				<Label for="{id}-lifetime">Expires after</Label>
				<Select id="{id}-lifetime" bind:value={lifetime}>
					{#each lifetimes as option (option.ms)}
						<option value={String(option.ms)}>{option.label}</option>
					{/each}
				</Select>
			</div>
			<div class="space-y-1">
				<Label for="{id}-uses">Works</Label>
				<Select id="{id}-uses" bind:value={maxUses}>
					{#each uses as option (option)}
						<option value={String(option)}>{usesOf(option)}</option>
					{/each}
				</Select>
			</div>
		</div>
		<div class="space-y-1">
			<Label for="{id}-for">Only for these accounts (DIDs, optional)</Label>
			<Input id="{id}-for" bind:value={forWhom} />
		</div>
		{#if failure}<p role="alert" class="text-base-950 dark:text-base-50 text-sm font-medium">
				{failure}
			</p>{/if}
		<Button type="submit" size="sm" loading={busy} disabled={chosen.length === 0}
			>Make an invite link</Button
		>
	</form>

	{#if made}
		<div class="mt-4" role="status">
			<Notice kind="done">
				<p>Here is the link. It is shown only now: copy it and send it to the people it is for.</p>
				<div class="mt-2 flex flex-col gap-2 sm:flex-row">
					<Input readonly value={made} aria-label="The invite link" class="min-w-0 flex-1" />
					<Button size="sm" variant="secondary" onclick={copy}
						>{copied ? 'Copied' : 'Copy link'}</Button
					>
				</div>
			</Notice>
		</div>
	{/if}
	{#if done}<Notice kind="done" class="mt-4">{done}</Notice>{/if}

	{#if invites.length > 0}
		<h3 class="text-base-900 dark:text-base-50 mt-6 mb-2 text-sm font-semibold">
			Links that still work
		</h3>
		<ul
			class="border-base-200 dark:border-base-800 divide-base-200 dark:divide-base-800 divide-y rounded-2xl border"
		>
			{#each invites as invite (invite.id)}
				<li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
					<span class="min-w-0">
						<span class="text-base-900 dark:text-base-50 font-medium"
							>{invite.roles.map(nameOf).join(', ')}</span
						>
						<span class="text-base-600 dark:text-base-400 block text-xs">
							used {invite.uses} of {invite.maxUses === 0 ? 'unlimited' : invite.maxUses} · expires
							{formatWhen(invite.expiresAt)}{#if invite.for.length}
								· for {invite.for.length} account{invite.for.length === 1 ? '' : 's'}{/if}
						</span>
					</span>
					<Button
						size="sm"
						variant="ghost"
						onclick={() => {
							revoking = invite;
							confirming = true;
						}}>Turn off</Button
					>
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if revoking}
	<ConfirmDialog
		bind:open={confirming}
		title="Turn off this {revoking.roles.map(nameOf).join(', ')} link?"
		lead="When you turn it off:"
		consequences={[
			"Anyone who hasn't used it yet can't join with it.",
			'People who already joined with it stay members, with their roles.'
		]}
		confirm="Turn off link"
		cancel="Keep it working"
		onconfirm={revoke}
	/>
{/if}
