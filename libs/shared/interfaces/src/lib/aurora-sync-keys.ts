/**
 * 3R-OCTETS-DEMARRAGE-DEPASSE (8 Dec 2026): the names the launch reads
 * (`apps/web/src/app/backup-lists.ts`, on the startup path), kept apart from
 * the two sync passes that also use them. esbuild never splits a module, so
 * these three, declared in `aurora-home-hidden-sync` and `aurora-muted-sync`,
 * put both modules whole (8,775 bytes) on the startup path, though their
 * passes load on demand (`apps/web/src/main.ts`). Both modules re-export
 * them, so every import of before still works. Import nothing here: this file
 * is on the startup path, and whatever it imports would be too.
 */

/** The Home page's list of marks (`aurora-home-hidden-sync`). */
export const AURORA_HOME_HIDDEN_STORAGE_KEY =
    'aurora:dashboard-hidden-from-home';
/** Sent on `window` once a device's marks changed: its Home reads them again. */
export const AURORA_HOME_HIDDEN_EVENT = 'aurora-home-hidden-changed';
/** The checker's key (`MUTED_TITLES_STORAGE_PREFIX`, `aurora-muted-sync`). */
export const AURORA_MUTED_PREFIX = 'aurora-muted-titles-';
