// atmo in a Terrarium sandbox (@saeris/terrarium): a PLC directory, a Cirrus PDS and the reference
// PDS, Jetstream, Slingshot, the image CDN and DNS answers, all on this machine, with atmo inside it
// at https://atmo.internal. e2e/terrarium/README.md says how to run it and its tests.
//
// It is the app's own vite.config.ts plus the sandbox. atmo is a confidential OAuth client at
// https://atmo.internal, which every PDS and group host in the sandbox reaches, and its network
// settings (src/env.ts) are left at the public network's addresses, where Terrarium answers. The
// people, group hosts and lexicons are in e2e/terrarium/sandbox.ts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type UserConfig } from 'vite';
import { terrarium } from '@saeris/terrarium/vite';
import { generateClientAssertionKey } from '@atcute/oauth-node-client';
import {
	ACCOUNTS,
	ATMO,
	ATMO_HOST,
	ATMO_STATE_DIR,
	GROUP_HOST_URL,
	GROUP_HOSTS,
	GROUPS,
	PORTS,
	SANDBOX_DIR
} from './e2e/terrarium/sandbox.ts';

const webRoot = dirname(fileURLToPath(import.meta.url));

/** A confidential client's key and the cookie secret, kept so sign-ins survive a restart of the
 *  dev server. In .wrangler, which git ignores. */
async function secrets(): Promise<{ CLIENT_ASSERTION_KEY: string; COOKIE_SECRET: string }> {
	const file = resolve(webRoot, '.wrangler/terrarium/secrets.json');
	if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
	const made = {
		CLIENT_ASSERTION_KEY: JSON.stringify(await generateClientAssertionKey('main-key')),
		COOKIE_SECRET: randomBytes(32).toString('base64url')
	};
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, JSON.stringify(made));
	return made;
}

/** atmo's settings in the sandbox. Each can still be set in the environment, which wins. */
async function environment(): Promise<Record<string, string>> {
	return {
		...(await secrets()),
		// atmo's server reads its Worker env from wrangler.jsonc; this adds the process environment,
		// as snowglobe.yml does, so these settings reach it.
		CLOUDFLARE_INCLUDE_PROCESS_ENV: 'true',
		LOCAL_STATE_DIR: ATMO_STATE_DIR,
		ATMO_DEV_PORT: String(PORTS.atmo),
		// A confidential client inside the sandbox, where every PDS fetches its metadata.
		OAUTH_PUBLIC_URL: ATMO,
		// As in snowglobe.yml: no production report routing or public action authors from wrangler.
		REPORT_ORIGIN: '',
		REPORT_GROUP: '',
		REPORT_HANDLE: '',
		MODERATOR_DIDS: '',
		MODERATION_SOURCE_DIDS: '',
		// For POST /api/cron, which takes records from Jetstream; the tests run it.
		CRON_SECRET: 'terrarium',
		// Each run reads the sandbox's Jetstream, on this machine, for 3 s rather than 20.
		CRON_DRAIN_MS: '3000',
		// Handle suggestions from Terrarium's stand-in for Bluesky's API rather than
		// typeahead.cove.town, which knows nobody here.
		PUBLIC_APPVIEW_URL: 'https://public.api.bsky.app',
		// Groups on, at the sandbox's first group host, when it has one, and shared calendars with
		// them, whose lexicons are published only here (e2e/terrarium/sandbox.ts).
		...(GROUP_HOST_URL ? { GROUP_HOST_URL, CALENDARS: 'true' } : {})
	};
}

export default defineConfig(async (env) => {
	for (const [name, value] of Object.entries(await environment())) process.env[name] ??= value;
	// Only now: the app's config reads ATMO_DEV_PORT as it loads.
	const { default: base } = await import('./vite.config.ts');
	const app = typeof base === 'function' ? await base(env) : base;
	return mergeConfig(app as UserConfig, {
		plugins: [
			terrarium({
				app: ATMO_HOST,
				dir: SANDBOX_DIR,
				port: PORTS.control,
				ports: { plc: PORTS.plc, jetstream: PORTS.jetstream, pds: PORTS.pds, proxy: PORTS.proxy },
				accounts: ACCOUNTS,
				...(GROUP_HOSTS.length > 0
					? {
							groupHost: GROUP_HOSTS.map(({ config }) => config),
							// Made as the sandbox starts, unless the tests' setup (e2e/terrarium/setup.ts)
							// makes them itself once atmo has first read Jetstream.
							...(process.env.ATMO_GROUPS_AFTER_FIRST_READ === 'true' ? {} : { groups: GROUPS })
						}
					: {}),
				// TERRARIUM_UNOWNED=refuse keeps the dev server off the network, and says on stderr what
				// it refused: what atmo still asks of services the sandbox doesn't have.
				unowned: process.env.TERRARIUM_UNOWNED === 'refuse' ? 'refuse' : 'network'
			})
		],
		// Bundled before the first page, not when a page first asks for them: Vite reloads every open
		// page each time it finds a dependency it hadn't bundled, which lands in the middle of a
		// sign-in. These are what the tests' pages ask for.
		optimizeDeps: {
			include: [
				'@atcute/atproto/types/repo/strongRef',
				'@atcute/bluesky/types/app/actor/profile',
				'@atcute/lexicons/syntax',
				'@atcute/lexicons/validations',
				'@atcute/tid',
				'@atmo-dev/groups',
				'@atmo-dev/groups/ids',
				// Shared calendars' pages, through the calendars package.
				'@saeris/valicon',
				'@sketchyicons/svelte',
				'@sketchyicons/svelte/icons/calendar',
				'@sketchyicons/svelte/icons/handshake',
				'@sketchyicons/svelte/icons/lock-keyhole',
				'@sketchyicons/svelte/icons/message-circle',
				'@sketchyicons/svelte/icons/users',
				'@svelte-atproto/oauth/client',
				'@svelte-atproto/oauth/helper',
				'@svelte-atproto/oauth/network',
				'mode-watcher',
				'valibot'
			]
		}
	} satisfies UserConfig);
});
