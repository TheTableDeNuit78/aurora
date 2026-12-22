/**
 * 3R-OCTETS-DEMARRAGE-DEPASSE (8 Dec 2026): the names the launch reads
 * (`apps/web/src/app/backup-lists.ts`, on the startup path), kept apart from
 * the sync pass that also uses them. esbuild never splits a module, so these,
 * declared in `aurora-home-hidden-sync`, put that module whole on the startup
 * path, though its pass loads on demand (`apps/web/src/main.ts`). Import
 * nothing here: this file is on the startup path, and whatever it imports
 * would be too.
 */

/** The Home page's list of marks (`aurora-home-hidden-sync`). */
export const AURORA_HOME_HIDDEN_STORAGE_KEY =
    'aurora:dashboard-hidden-from-home';
/** Sent on `window` once a device's marks changed: its Home reads them again. */
export const AURORA_HOME_HIDDEN_EVENT = 'aurora-home-hidden-changed';
