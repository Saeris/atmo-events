// A failing sandbox test brings what went wrong in the sandbox while it ran: each test drops a mark
// in the sandbox's event log as it starts, and one that fails gets the failed requests, refusals,
// crashes and stderr lines since its mark beside its own error. The sandbox is in atmo's dev server
// (setup.ts), so it is read at its control API.
import { evidence } from '@saeris/terrarium/vitest';
import { CONTROL } from './sandbox.ts';

evidence(CONTROL);
