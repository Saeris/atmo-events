// Starts atmo's dev server in its Terrarium sandbox (vite.terrarium.config.ts) for the run, and
// stops it afterwards. A dev server already in the sandbox, such as one started by hand to watch
// the tests, is used as it is and left running.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATMO_LOCAL, control, runCron } from './network.ts';
import { ATMO_HOST, ATMO_STATE_DIR, CONTROL, GROUP_HOSTS, GROUPS, SANDBOX_DIR } from './sandbox.ts';

const webRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Whether atmo's dev server is inside a running sandbox. */
async function inside() {
	try {
		const apps = await control<{ host: string }[]>('/apps');
		return apps.some(({ host }) => host === ATMO_HOST);
	} catch {
		return false;
	}
}

/** Whether atmo is inside the sandbox and its dev server answers. Its first page can take a while
 *  to compile. */
async function ready() {
	try {
		if (!(await inside())) return false;
		const signal = AbortSignal.timeout(60_000);
		return (await fetch(`${ATMO_LOCAL}/`, { signal })).status < 500;
	} catch {
		return false;
	}
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default async function setup() {
	if (GROUP_HOSTS.length === 0) {
		console.warn(
			'\nThe group tests are skipped: the sandbox has no group host. Set ATMO_GROUP_CONSOLE and ATMO_GROUP_HOST_WORKER or ATMO_GROUP_HOST_COMMAND (e2e/terrarium/README.md) to run them.\n'
		);
	}
	try {
		return await start();
	} catch (error) {
		// Vitest prints an error thrown here as "No test files found" and a crash of its own, so say
		// what went wrong first.
		console.error(`\natmo's Terrarium setup: ${error instanceof Error ? error.message : error}\n`);
		throw error;
	}
}

async function start() {
	if (await inside()) {
		if (await ready()) return;
		throw new Error(`atmo is in the sandbox at ${CONTROL} but its dev server doesn't answer.`);
	}

	// A fresh database and a fresh sandbox each run. A database kept from an earlier run would hold
	// records, and a place in Jetstream, from a sandbox that is gone; and a test couldn't join a
	// group it joined last time.
	rmSync(join(webRoot, ATMO_STATE_DIR), { recursive: true, force: true });
	rmSync(join(webRoot, SANDBOX_DIR), { recursive: true, force: true });

	// Nor Vitest's own variables, as e2e/setup.ts says: with them, the dev server stops at startup.
	const env = {
		...Object.fromEntries(
			Object.entries(process.env).filter(
				([name]) => !name.startsWith('VITEST') && name !== 'NODE_ENV'
			)
		),
		// The groups are made below, once atmo has first read Jetstream, not as the sandbox starts.
		ATMO_GROUPS_AFTER_FIRST_READ: 'true'
	};
	const server = spawn(
		process.execPath,
		[join(webRoot, 'node_modules/vite/bin/vite.js'), 'dev', '--config', 'vite.terrarium.config.ts'],
		{ cwd: webRoot, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
	);
	let log = '';
	server.stdout?.on('data', (chunk) => (log += chunk));
	server.stderr?.on('data', (chunk) => (log += chunk));
	// The whole tree: the dev server runs each Cirrus in a workerd of its own, and the reference PDS
	// in a Node process of its own.
	const stop = () => {
		if (!server.pid || server.exitCode !== null) return;
		if (process.platform === 'win32') {
			spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
		} else {
			try {
				process.kill(-server.pid, 'SIGTERM');
			} catch {
				// already gone
			}
		}
	};

	// A fresh sandbox makes its people before atmo is in it.
	const deadline = Date.now() + 300_000;
	const until = async (check: () => Promise<boolean>) => {
		while (!(await check())) {
			const ended = server.exitCode !== null || server.signalCode !== null;
			if (ended || Date.now() > deadline) {
				stop();
				throw new Error(`atmo's dev server did not come up in the sandbox:\n${log.slice(-3000)}`);
			}
			await pause(1000);
		}
	};
	try {
		await until(inside);
		// Its first page is warmed while its first read of Jetstream takes its time.
		await Promise.all([runCron(), until(ready)]);
		// atmo learns a group from the declaration its host writes when the group is made, and a
		// fresh database's first read of Jetstream starts at that moment. So the groups are made only
		// now that the first read is done: each read leaves off where it reached, and the next starts
		// there, so the next holds them however long the dev server took to come up. Then atmo reads
		// until it holds every one, so no test starts before it does.
		if (GROUP_HOSTS.length > 0) {
			const made = await control<{ did: string }[]>(
				'/groups',
				Object.entries(GROUPS).map(([name, group]) => ({ name, ...group }))
			);
			const groups = made.map(({ did }) => did);
			await until(async () => {
				await runCron();
				return holdsGroups(groups);
			});
		}
	} catch (error) {
		stop();
		throw error;
	}

	return stop;
}

/** Whether atmo's index holds the declaration of every group in `dids`. */
async function holdsGroups(dids: string[]): Promise<boolean> {
	const answer = await fetch(`${ATMO_LOCAL}/xrpc/rsvp.atmo.declaration.listDeclared?limit=100`);
	if (!answer.ok) return false;
	const { records } = (await answer.json()) as { records: { uri: string }[] };
	const held = new Set(records.map(({ uri }) => uri.split('/')[2]));
	return dids.every((did) => held.has(did));
}
