/**
 * Every rule answers with a decision: allowed, or refused with a `code` for code to branch on and
 * a `reason` a UI can show as it is.
 */
export type Decision<Allowed extends object = object> =
	| ({ readonly ok: true } & Allowed)
	| { readonly ok: false; readonly code: string; readonly reason: string };

export type Refusal = Extract<Decision, { ok: false }>;

export const allow = { ok: true } as const;

export const deny = (code: string, reason: string): Refusal => ({ ok: false, code, reason });
