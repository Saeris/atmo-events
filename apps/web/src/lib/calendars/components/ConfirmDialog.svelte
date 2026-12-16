<script lang="ts">
	import { Button, Label, Modal, Textarea } from '@atmo-dev/kit';
	import { isHttpError } from '@sveltejs/kit';

	// A change that matters, asked once with what it will do: a title naming the change, "When you
	// …:" and its consequences, then a way out that has focus first and the change itself. The dialog
	// is the kit's, which keeps focus inside, closes on Escape and gives focus back to what opened
	// it. A refusal shows here, in the rule's own words, so the person can see why and back out.
	let {
		open = $bindable(false),
		title,
		lead,
		consequences,
		confirm,
		cancel = 'Cancel',
		noteLabel,
		note = $bindable(''),
		onconfirm
	}: {
		open?: boolean;
		title: string;
		/** "When you accept it:" */
		lead: string;
		consequences: string[];
		/** The button that makes the change, naming it: "Remove from calendar". */
		confirm: string;
		/** The way out, naming what it keeps: "Keep it listed". */
		cancel?: string;
		/** A field for a note sent with the change, labelled so, when there is one. */
		noteLabel?: string;
		note?: string;
		/** Makes the change; the dialog closes when it is done. */
		onconfirm: () => Promise<unknown>;
	} = $props();

	let busy = $state(false);
	let failure: string | null = $state(null);
	$effect(() => {
		if (open) failure = null;
	});

	async function run() {
		busy = true;
		failure = null;
		try {
			await onconfirm();
			open = false;
		} catch (e) {
			failure = isHttpError(e) ? e.body.message : 'That did not work. Try again.';
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open {title} dismissible={!busy}>
	<p class="text-base-700 dark:text-base-300 text-sm font-medium">{lead}</p>
	<ul
		class="text-base-600 dark:text-base-400 mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed"
	>
		{#each consequences as consequence (consequence)}
			<li>{consequence}</li>
		{/each}
	</ul>
	{#if noteLabel}
		<div class="mt-4 space-y-1">
			<Label for="confirm-note">{noteLabel}</Label>
			<Textarea id="confirm-note" bind:value={note} rows={3} maxlength={2000} />
		</div>
	{/if}
	{#if failure}<p role="alert" class="text-base-950 dark:text-base-50 mt-4 text-sm font-medium">
			{failure}
		</p>{/if}
	<div class="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
		<Button variant="secondary" data-autofocus disabled={busy} onclick={() => (open = false)}
			>{cancel}</Button
		>
		<Button loading={busy} onclick={run}>{confirm}</Button>
	</div>
</Modal>
