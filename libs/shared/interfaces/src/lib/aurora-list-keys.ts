/**
 * 3R-SAUVEGARDE-TITRES-CACHES-RECHERCHES-F1: the lists of this computer the
 * backup keeps beside the Home page's (`apps/web/src/app/backup-lists.ts`).
 * Apart from `aurora-sync-keys`, which the launch reads: esbuild never splits
 * a module, and nothing here is needed that early.
 */

/** The titles hidden one by one (`XtreamHiddenTitlesService`). */
export const AURORA_HIDDEN_TITLES_STORAGE_KEY = 'aurora-hidden-titles';
/** The version chosen for a channel (`XtreamLiveVersionsService`, idea 44). */
export const AURORA_LIVE_VERSIONS_STORAGE_KEY = 'aurora-live-versions';
/** The searches he waits for (`WaitedSearchesService`). */
export const AURORA_WAITED_SEARCHES_STORAGE_KEY = 'aurora-waited-searches';
/**
 * What every TMDB sheet chosen by hand is kept under, a key each
 * (`tmdbMatchTitleKey`, `tmdbMatchKey`): 3R-SAUVEGARDE-FICHES-CHOISIES-F1.
 */
export const AURORA_SHEET_CHOICE_KEY_PREFIX = 'iptvnator:tmdb-match:v1:';
/** Sent on `window` once a new PC took these lists from its backup. */
export const AURORA_LISTS_TAKEN_EVENT = 'aurora-lists-taken';

/** What the window gives the backup and reads back; one it lacks is absent. */
export interface AuroraBackupLists {
    /** The titles taken off the Home page (its key's text). */
    homeHidden?: string;
    hiddenTitles?: string;
    waitedSearches?: string;
    liveVersions?: string;
    /** The TMDB sheets chosen by hand: `[[key, text], …]`; `[]`: none left. */
    sheetChoices?: string;
}
