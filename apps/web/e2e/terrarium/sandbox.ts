// What atmo's Terrarium sandbox holds, for vite.terrarium.config.ts and the tests beside this file:
// its ports, its people, its group hosts and groups, and the lexicons their PDSes look up when atmo
// asks for its permissions. Framework-free and side-effect-free, so the Vite config and the tests
// can both import it.
import { readFileSync } from 'node:fs';
import type { GroupHostConfig } from '@saeris/terrarium';
import type { GroupConfig } from '@saeris/terrarium/vite';

/** Every port the sandbox and atmo use, in 30000-30999 so they keep clear of other work. */
export const PORTS = {
	control: 30580,
	plc: 30582,
	jetstream: 30584,
	proxy: 30586,
	pds: 30600,
	/** atmo's dev server, as ATMO_DEV_PORT (src/lib/atproto/settings.ts). */
	atmo: 30554
} as const;

/** The sandbox's control API, for the CLI (`terrarium --url`) and the tests. */
export const CONTROL = `http://127.0.0.1:${PORTS.control}`;

/** Where atmo is inside the sandbox: its OAuth client metadata and every page. */
export const ATMO_HOST = 'atmo.internal';
export const ATMO = `https://${ATMO_HOST}`;

/** atmo's local database for the sandbox, apart from plain `pnpm dev`'s (LOCAL_STATE_DIR in
 *  vite.config.ts), and the sandbox's own state beside it. Both relative to apps/web. */
export const ATMO_STATE_DIR = '.wrangler/terrarium/atmo';
export const SANDBOX_DIR = '.wrangler/terrarium/sandbox';

const lexicon = (path: string) =>
	JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as {
		lexicon: number;
		id: string;
		defs: Record<string, unknown>;
	};

/**
 * The people, on both engines, and the accounts that publish the lexicons atmo's sign-in asks for.
 * A lexicon is found through its domain's `_lexicon` record, and Terrarium answers that with the
 * DID of the account that published it, so each domain's lexicons are one account's:
 * `community.lexicon.calendar.*` is calendar.lexicon.community's, `app.bsky.*` is bsky.app's.
 */
export const ACCOUNTS = {
	/** Hosts an event, and founds the groups, on Cirrus: alice.test. */
	alice: {},
	/** Answers alice's event, and posts the club's events, on the reference PDS: bob.reference.test. */
	bob: { engine: 'reference' },
	/** Joins groups through atmo, on Cirrus: carol.test. */
	carol: {},
	/** Joins groups through atmo, on the reference PDS: dave.reference.test. */
	dave: { engine: 'reference' },
	/** In no group, on Cirrus: erin.test. */
	erin: {},
	/** Hosts a private event, on the reference PDS: fay.reference.test. */
	fay: { engine: 'reference' },
	/** Is invited to fay's private event by a link, on Cirrus: gus.test. */
	gus: {},
	calendar: {
		lexicons: [
			// The permission set every sign-in asks for, as snowglobe publishes it.
			lexicon('../lexicons/community/lexicon/calendar/authFull.json'),
			// The space type of private events and of a group's members-only calendar, as Lexicon
			// Community publishes it on the network. The reference PDS refuses a sign-in that asks for
			// a space whose type it can't look up.
			lexicon('./lexicons/community/lexicon/calendar/collection.json')
		]
	},
	bluesky: {
		// Asked for at sign-in when "Bluesky posts" is ticked, which it is by default.
		lexicons: [lexicon('../lexicons/app/bsky/authCreatePosts.json')]
	}
} as const;

export type PersonName = 'alice' | 'bob' | 'carol' | 'dave' | 'erin' | 'fay' | 'gus';

/** A command as JSON, such as `["wsl","-d","Ubuntu","-e","/home/me/group-host/target/release/terrarium-group-host"]`. */
function command(name: string): string[] | undefined {
	const raw = process.env[name]?.trim();
	if (!raw) return undefined;
	const parsed: unknown = JSON.parse(raw);
	if (
		!Array.isArray(parsed) ||
		parsed.length === 0 ||
		!parsed.every((part) => typeof part === 'string')
	) {
		throw new Error(
			`${name} should be a command as a JSON array of strings, such as ["wsl","-e","/path/to/terrarium-group-host"].`
		);
	}
	return parsed;
}

/** A group host in the sandbox, and what its tests call it. */
export interface GroupHost {
	/** Its name in the sandbox: it answers at `https://<name>.terrarium.test`, its groups' handles
	 *  are under `.<name>.test`, and its console is at `https://<name>.internal`. */
	name: string;
	/** What the tests say it is. */
	label: string;
	/** Its groups' names in the sandbox, which are the first label of their handles. */
	club: string;
	guild: string;
	/** As Terrarium's `groupHost` takes it. */
	config: GroupHostConfig;
}

/**
 * The sandbox's group hosts, from the machine's own builds, so none are named here. Each needs the
 * reference host's console, ATMO_GROUP_CONSOLE: the absolute path of its built `web/build`
 * (bluesky-social/group-host 0.14.0, built as Terrarium's README says). Beside it:
 *
 * - ATMO_GROUP_HOST_WORKER, the absolute path of Cumulus's built bundle (`dist/index.js`), a group
 *   host that's a Cloudflare Worker, at `https://groups.terrarium.test`.
 * - ATMO_GROUP_HOST_COMMAND, Bluesky's reference host as a command, a JSON array, at
 *   `https://refgroups.terrarium.test`.
 *
 * Either, or both, in which case the group tests run against each. Without a console, or without
 * either host, atmo's groups stay off and the group tests are skipped, saying why.
 */
export const GROUP_HOSTS: GroupHost[] = (() => {
	const built = process.env.ATMO_GROUP_CONSOLE?.trim();
	if (!built) return [];
	const consoleCommand = ['node', built];
	const hosts: GroupHost[] = [];
	const script = process.env.ATMO_GROUP_HOST_WORKER?.trim();
	if (script) {
		hosts.push({
			name: 'groups',
			label: 'Cumulus',
			club: 'club',
			guild: 'guild',
			config: {
				// The bindings Cumulus's wrangler.jsonc declares.
				worker: {
					script,
					compatibilityDate: '2026-09-01',
					durableObjects: { GROUP: 'GroupDO', HOST: 'HostDO' },
					r2Buckets: ['BLOBS'],
					secrets: ['PLC_ROTATION_KEY', 'SIGNING_KEY']
				},
				console: consoleCommand
			}
		});
	}
	const host = command('ATMO_GROUP_HOST_COMMAND');
	if (host) {
		hosts.push({
			name: 'refgroups',
			label: "Bluesky's reference host",
			club: 'refclub',
			guild: 'refguild',
			config: { name: 'refgroups', command: host, console: consoleCommand }
		});
	}
	return hosts;
})();

/** The first group host, which atmo points people at to make a group: its GROUP_HOST_URL. */
export const GROUP_HOST_URL = GROUP_HOSTS[0] && `https://${GROUP_HOSTS[0].name}.terrarium.test`;

/** What lets a group's member post its events through atmo: the calendar's events in the group's
 *  repo. The host gives a member's approval of atmo the parts of atmo's calendar permission set
 *  this allows, and image uploads beside them. */
const POSTER_ROLE = {
	id: 'poster',
	displayName: 'Poster',
	description: 'Posts the group’s events.',
	permissions: ['repo:community.lexicon.calendar.event'],
	canAssign: []
};

/**
 * Each host's groups, founded by alice: a club anyone may join, whose poster bob posts its events,
 * and a guild whose founder approves each member. carol and dave join the club through atmo in the
 * tests, and dave the guild, with no role but `member`, which posts nothing; erin joins neither.
 */
export const GROUPS: Record<string, GroupConfig> = Object.fromEntries(
	GROUP_HOSTS.flatMap(({ name, club, guild }) => [
		[
			club,
			{
				host: name,
				founder: 'alice',
				displayName: 'Picnic Club',
				description: 'Picnics in the park, whatever the weather.',
				joinPolicy: 'open',
				roles: [POSTER_ROLE],
				members: { bob: ['poster'] }
			}
		],
		[
			guild,
			{
				host: name,
				founder: 'alice',
				displayName: 'Quilting Guild',
				description: 'Quilters. The guild says who joins.',
				joinPolicy: 'approval'
			}
		]
	])
);
