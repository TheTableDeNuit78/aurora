/**
 * In the phone's worker, in place of what only the PC's main process asks for
 * (build-phone-worker.js): the checks of the file on its disk
 * (`database-check.worker-ops.ts`), the titles heard read back from Firebase
 * (`backup-heard-apart.ts`), whose bytes come from the main process, and the
 * accounts of the Aurora before this one (`legacy-profile-recovery.ts`). The
 * provider's lists (`validated-axios.ts`) are not asked from here yet (4.13),
 * nor « Actualiser » (`xtream-catalog-sync-apart.ts`); and no question starts
 * a second worker (`database-worker-of-its-own.ts`): here there is one.
 */
export function isDatabaseCheckOperation(): boolean {
    return false;
}

function onlyOnThePc(): never {
    throw new Error('Only on the PC');
}
export const runDatabaseCheckOperation = onlyOnThePc;
export const readBackHeard = onlyOnThePc;
export const recoverLegacyProfile = onlyOnThePc;
export const requestWithValidatedRedirects = onlyOnThePc;
export const syncXtreamCatalogApart = onlyOnThePc;
export const askAWorkerOfItsOwn = onlyOnThePc;
