// Each role in one plain sentence, made from what it holds in the venue's access records, so the
// sentence a page shows is what atmo enforces, never a description that has drifted from it. A
// role's capabilities in a calendar are the union of the group-wide record and that calendar's own,
// as the package's rules count them.

/** A capability token's name: `community.lexicon.calendar.access#manageSlots` is `manageSlots`. */
const idOf = (token: string) => token.slice(token.lastIndexOf('#') + 1);

export interface RoleGrants {
	/** Tokens from the group-wide record (`self`). */
	everywhere: readonly string[];
	/** Each calendar, with the tokens its own record gives the role. */
	calendars: readonly { name: string; grants: readonly string[] }[];
}

/** What running a calendar involves, in the order a sentence lists it. */
const RUNNING = [
	['manageListings', 'answers submissions'],
	['manageSlots', 'manages slots'],
	['editCalendar', 'edits details'],
	['manageAccess', 'changes who can do what']
] as const;

function list(words: readonly string[]): string {
	return words.length <= 1
		? (words[0] ?? '')
		: `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** One sentence on what a role may do, from its grants. */
export function roleSentence({ everywhere, calendars }: RoleGrants): string {
	const general = new Set(everywhere.map(idOf));
	if (general.has('administrator')) {
		return "Runs everything: every calendar, who can do what, and atmo's approval.";
	}
	// Where each duty holds: every calendar, or the calendars named. Each calendar is checked, since
	// one calendar's record can add a duty there alone.
	const where = (holds: (ids: Set<string>) => boolean): string | null => {
		if (calendars.length === 0) return holds(general) ? 'on every calendar' : null;
		const names = calendars
			.filter((calendar) => holds(new Set([...general, ...calendar.grants.map(idOf)])))
			.map((calendar) => calendar.name);
		if (names.length === 0) return null;
		return names.length === calendars.length ? 'on every calendar' : `on ${list(names)}`;
	};

	const clauses: { scope: string; text: (scope: string) => string }[] = [];
	if (general.has('createCalendar')) {
		clauses.push({ scope: '', text: () => 'creates and deletes calendars' });
	}
	const running = new Map<string, string[]>();
	for (const [id, words] of RUNNING) {
		const scope = where((ids) => ids.has(id));
		if (scope) running.set(scope, [...(running.get(scope) ?? []), words]);
	}
	for (const [scope, duties] of running) {
		clauses.push({ scope, text: (shown) => `${list(duties)}${shown}` });
	}
	if (clauses.length === 0) return 'Belongs to the group, with nothing to do on its calendars yet.';

	// A clause names its calendars unless the one before it named the same ones.
	const text = clauses
		.map((clause, i) =>
			clause.text(clause.scope && clause.scope !== clauses[i - 1]?.scope ? ` ${clause.scope}` : '')
		)
		.join('; ');
	return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
}

/** What saving a who-can-do-what grid changes, one line per role and direction, for the
 *  confirmation before it is saved: "Bar will be able to add and change slots on Main stage." */
export function accessChanges(
	before: Record<string, readonly string[]>,
	after: Record<string, readonly string[]>,
	roles: readonly { key: string; name: string }[],
	capabilities: readonly { token: string; label: string }[],
	where: string
): string[] {
	const verbs = (tokens: string[]) =>
		list(
			capabilities
				.filter((capability) => tokens.includes(capability.token))
				.map(({ label }) => `${label[0]!.toLowerCase()}${label.slice(1)}`)
		);
	return roles.flatMap(({ key, name }) => {
		const was = before[key] ?? [];
		const now = after[key] ?? [];
		const added = now.filter((token) => !was.includes(token));
		const removed = was.filter((token) => !now.includes(token));
		return [
			...(added.length ? [`${name} will be able to ${verbs(added)} ${where}.`] : []),
			...(removed.length ? [`${name} will no longer be able to ${verbs(removed)} ${where}.`] : [])
		];
	});
}
