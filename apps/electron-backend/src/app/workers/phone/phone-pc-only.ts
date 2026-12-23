/**
 * In the phone's worker, in place of what only the PC's main process asks for
 * (build-phone-worker.js): the checks of the file on its disk
 * (`database-check.worker-ops.ts`), and the titles heard read back from
 * Firebase (`backup-heard-apart.ts`), whose bytes come from the main process.
 */
export function isDatabaseCheckOperation(): boolean {
    return false;
}

function onlyOnThePc(): never {
    throw new Error('Only on the PC');
}
export const runDatabaseCheckOperation = onlyOnThePc;
export const readBackHeard = onlyOnThePc;
