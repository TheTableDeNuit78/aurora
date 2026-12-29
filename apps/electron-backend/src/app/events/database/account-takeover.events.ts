/**
 * Idea 159: what he has on one account goes on on another one.
 */

import type { AccountTakeoverChoice } from '@iptvnator/shared/interfaces';
import { pcActivityChanged } from '../../services/hosted-mirror-signal';
import { handleWorkerRequest } from './worker-events.utils';

/** Quitting waits for it (`held-writes.ts`). */
const HELD_AT_QUIT = true;

handleWorkerRequest(
    'DB_PREVIEW_ACCOUNT_TAKEOVER',
    (from: string, to: string) => ({ from, to })
);

// The phone hears of it too, as of any resume point the PC writes.
handleWorkerRequest(
    'DB_APPLY_ACCOUNT_TAKEOVER',
    (from: string, to: string, choices: AccountTakeoverChoice[]) => ({
        from,
        to,
        choices,
    }),
    undefined,
    pcActivityChanged,
    HELD_AT_QUIT
);
