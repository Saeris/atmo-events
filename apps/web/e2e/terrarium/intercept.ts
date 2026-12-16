// The test process reaches the sandbox at the network's own addresses, as atmo's dev server does:
// a PDS at https://alice.terrarium.test, a group host at https://groups.terrarium.test. So the
// tests read and write with atcute's clients as any app would, and nothing they ask leaves this
// machine. atmo's dev server and the sandbox's control API are on this machine, and still answer.
import { CONTROL } from './sandbox.ts';

process.env.TERRARIUM_URL ??= CONTROL;
process.env.TERRARIUM_UNOWNED ??= 'refuse';
await import('@saeris/terrarium/register');
