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
/** His own lists of films and series (idea 122, `TitleListsService`). */
export const AURORA_TITLE_LISTS_STORAGE_KEY = 'aurora-title-lists';
/** Sent on `window` each time they change, here or read back. */
export const AURORA_TITLE_LISTS_EVENT = 'aurora-title-lists-changed';
/**
 * Sent on `window` at each gesture on the titles hidden, the versions chosen,
 * the searches waited for or a TMDB sheet: the backup takes them at once.
 */
export const AURORA_OWN_LISTS_EVENT = 'aurora-own-lists-changed';
/** Sent on `window` once the backup read back changed one of those lists. */
export const AURORA_LISTS_TAKEN_EVENT = 'aurora-lists-taken';

/** What the window gives the backup and reads back; one it lacks is absent. */
export interface AuroraBackupLists {
    /** The titles taken off the Home page (its key's text). */
    homeHidden?: string;
    hiddenTitles?: string;
    waitedSearches?: string;
    liveVersions?: string;
    /** The TMDB sheets chosen by hand, or put back: `[[key, text], …]`. */
    sheetChoices?: string;
    /** His own lists of films and series (`aurora-title-lists.ts`). */
    titleLists?: string;
}
