/** A person as a page names them: their display name, else their handle, else their DID. */
export function nameOf(
	names: Record<string, { name?: string; handle?: string } | undefined>,
	did: string
): string {
	const known = names[did];
	return known?.name ?? (known?.handle ? `@${known.handle}` : did);
}
