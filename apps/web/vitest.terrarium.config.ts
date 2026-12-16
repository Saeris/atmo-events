// atmo end to end in a Terrarium sandbox (vite.terrarium.config.ts), apart from the snowglobe run in
// vitest.e2e.config.ts: `pnpm --filter web test:terrarium`. e2e/terrarium/setup.ts starts atmo's dev
// server in the sandbox, unless one is there already; the tests drive a Chromium on the sandbox's
// proxy through real sign-ins at each person's own PDS, on Cirrus and on the reference PDS.
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['e2e/terrarium/**/*.terrarium.ts'],
		globalSetup: ['e2e/terrarium/setup.ts'],
		// The test process reaches the sandbox at the network's addresses, and a failing test prints
		// what the sandbox saw go wrong while it ran.
		setupFiles: ['e2e/terrarium/intercept.ts', 'e2e/terrarium/evidence.ts'],
		// One file at a time: the tests share the sandbox and one dev server.
		fileParallelism: false,
		testTimeout: 180_000,
		hookTimeout: 180_000
	}
});
