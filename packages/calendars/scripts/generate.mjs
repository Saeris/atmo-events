// Writes src/lexicons/*.ts from lexicons/**/*.json with Valicon's fromLexicon().
// src/lexicons.test.ts fails when the committed output differs from what this produces.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromLexicon } from '@saeris/valicon';

const root = fileURLToPath(new URL('..', import.meta.url));
const lexicons = join(root, 'lexicons');
const outdir = join(root, 'src', 'lexicons');

/**
 * Published lexicons ours reference (`calendar.locations` uses `community.lexicon.calendar.event`'s location union), copied unchanged from `apps/web/lexicons/pulled` so their schemas are generated beside ours. They are not this package's to edit.
 */
export const pulled = join(lexicons, 'pulled');

/** Every Lexicon document under `dir`. */
export const readLexicons = (dir = lexicons) =>
	readdirSync(dir, { recursive: true })
		.filter((file) => file.endsWith('.json'))
		.map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')));

/** The module fromLexicon() makes for each document, the permission sets among them, by file name. */
export const generate = () =>
	Object.fromEntries(readLexicons().map((doc) => [`${doc.id}.ts`, fromLexicon(doc)]));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	mkdirSync(outdir, { recursive: true });
	for (const [file, source] of Object.entries(generate())) {
		writeFileSync(join(outdir, file), source);
		console.log(`wrote ${relative(root, join(outdir, file))}`);
	}
}
