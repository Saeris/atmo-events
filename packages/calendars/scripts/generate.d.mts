import type { LexiconDoc } from '@saeris/valicon';

/** The directory of published lexicons ours reference, copied unchanged. */
export declare const pulled: string;
/** Every Lexicon document under `dir`, as parsed JSON. */
export declare const readLexicons: (dir?: string) => LexiconDoc[];
export declare const generate: () => Record<string, string>;
