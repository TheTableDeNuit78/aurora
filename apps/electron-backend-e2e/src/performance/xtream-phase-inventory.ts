import type { XtreamScenarioId } from './xtream-benchmark-contract';

export const XTREAM_ATTRIBUTION_PHASE = {
    CANCEL_SESSION: 'xtream.cancel-session',
    DESERIALIZE_PLAYLIST: 'deserialize.playlist',
    JSON_TRANSFORM: 'xtream.json.transform',
    NETWORK_TOTAL: 'xtream.network.total',
    NORMALIZE_CATEGORIES: 'normalize.categories',
    NORMALIZE_CONTENT: 'normalize.content',
    NORMALIZE_SEARCH_RANK: 'normalize.search-rank',
    RESPONSE_READY: 'xtream.response.ready',
    SERIALIZE_PLAYLIST: 'serialize.playlist',
    SQLITE_CATEGORIES_READ: 'sqlite.categories.read',
    SQLITE_CATEGORIES_WRITE_TRANSACTIONS:
        'sqlite.categories.write-transactions',
    SQLITE_CONTENT_CATEGORY_MAP_READ: 'sqlite.content.category-map-read',
    SQLITE_CONTENT_READ: 'sqlite.content.read',
    SQLITE_CONTENT_WRITE_TRANSACTIONS: 'sqlite.content.write-transactions',
    SQLITE_GENERIC_READ: 'sqlite.read',
    SQLITE_GENERIC_WRITE: 'sqlite.write',
    SQLITE_PLAYLIST_DELETE_COLLECT_IDS: 'sqlite.playlist-delete.collect-ids',
    SQLITE_PLAYLIST_DELETE_WRITE_TRANSACTIONS:
        'sqlite.playlist-delete.write-transactions',
    SQLITE_SEARCH_QUERY: 'sqlite.search.query',
    SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS:
        'sqlite.xtream-cache-clear.write-transactions',
    SQLITE_XTREAM_DELETE_COLLECT_USER_DATA:
        'sqlite.xtream-delete.collect-user-data',
    SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS:
        'sqlite.xtream-delete.write-transactions',
    STORE_DELETE_ROW: 'store.xtream-delete-row',
    STORE_IMPORT_TERMINAL: 'store.xtream-import-terminal',
    STORE_PUBLISH_CATEGORIES: 'store.xtream-publish-categories',
    STORE_PUBLISH_LIVE: 'store.xtream-publish-live',
    STORE_PUBLISH_SERIES: 'store.xtream-publish-series',
    STORE_PUBLISH_VOD: 'store.xtream-publish-vod',
    STORE_REFRESH_META: 'store.xtream-refresh-meta',
    STORE_SEARCH_RESULTS: 'store.xtream-search-results',
} as const;

export const XTREAM_PHASE_SEMANTIC_TYPE = {
    ACCOUNT: 'account',
    LIVE_CATEGORIES: 'live-categories',
    LIVE_CONTENT: 'live-content',
    SERIES_CATEGORIES: 'series-categories',
    SERIES_CONTENT: 'series-content',
    VOD_CATEGORIES: 'vod-categories',
    VOD_CONTENT: 'vod-content',
} as const;

export type XtreamPhaseSemanticType =
    (typeof XTREAM_PHASE_SEMANTIC_TYPE)[keyof typeof XTREAM_PHASE_SEMANTIC_TYPE];

export interface XtreamInventoryExpectation {
    readonly itemCounts?: readonly (number | null)[];
    readonly occurrences: number;
}

export interface XtreamIpcOutcomeCounts {
    readonly error: number;
    readonly success: number;
}

type AddExpectation = (
    phase: string,
    occurrences: number,
    itemCounts?: readonly (number | null)[]
) => void;

const PHASE = XTREAM_ATTRIBUTION_PHASE;

export const XTREAM_NORMALIZATION_PHASES = new Set<string>([
    PHASE.NORMALIZE_CATEGORIES,
    PHASE.NORMALIZE_CONTENT,
    PHASE.NORMALIZE_SEARCH_RANK,
]);
export const XTREAM_SQLITE_READ_PHASES = new Set<string>([
    PHASE.SQLITE_CATEGORIES_READ,
    PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
    PHASE.SQLITE_CONTENT_READ,
    PHASE.SQLITE_GENERIC_READ,
    PHASE.SQLITE_PLAYLIST_DELETE_COLLECT_IDS,
    PHASE.SQLITE_SEARCH_QUERY,
    PHASE.SQLITE_XTREAM_DELETE_COLLECT_USER_DATA,
]);
export const XTREAM_SQLITE_WRITE_PHASES = new Set<string>([
    PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS,
    PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
    PHASE.SQLITE_GENERIC_WRITE,
    PHASE.SQLITE_PLAYLIST_DELETE_WRITE_TRANSACTIONS,
    PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
    PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS,
]);

export function matchesXtreamPhaseItemCounts(
    phase: string,
    actual: readonly (number | null)[],
    expected: readonly (number | null)[]
): boolean {
    const categories = new Set<string>([
        PHASE.NORMALIZE_CATEGORIES,
        PHASE.SQLITE_CATEGORIES_READ,
        PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS,
    ]);
    if (!categories.has(phase)) {
        return actual.every((value, index) => value === expected[index]);
    }
    const ordered = (values: readonly (number | null)[]) =>
        [...values].sort(
            (left, right) =>
                (left === null ? -1 : left) - (right === null ? -1 : right)
        );
    return (
        actual.length === expected.length &&
        ordered(actual).every(
            (value, index) => value === ordered(expected)[index]
        )
    );
}

/**
 * R5 (C216 a, Hugo, 29 Nov 2026): « Préparer » updates an imported account in
 * place, in the main process (apps/electron-backend/src/app/services/
 * xtream-catalog-update.ts) — no renderer import, no delete, no restore. The
 * real smoke s29 of 30 Nov 2026 saw no phase marker and no provider IPC at
 * all, only 11 worker requests without phases: the update is measured whole
 * (trigger to paint, and the probe's store-to-paint), never split into
 * phases nobody marks. The refresh branches below are IPTVnator's, kept.
 */
export function xtreamUpdatesInPlace(scenarioId: XtreamScenarioId): boolean {
    return (
        scenarioId === 'xtream-refresh-large' ||
        scenarioId === 'xtream-background-ui'
    );
}

export function expectedXtreamPhases(
    scenarioId: XtreamScenarioId
): ReadonlyMap<string, XtreamInventoryExpectation> {
    const result = new Map<string, XtreamInventoryExpectation>();
    if (scenarioId === 'xtream-background-ui') {
        // Aurora's search, one of the gestures played under the update
        // (R5-e2e-banc-fond, real smoke s48 of 30 Nov 2026): the worker's
        // query and rank, then the store's results — once each; how many
        // items depends on the results, so no count is required.
        for (const phase of [
            PHASE.SQLITE_SEARCH_QUERY,
            PHASE.NORMALIZE_SEARCH_RANK,
            PHASE.STORE_SEARCH_RESULTS,
        ]) {
            result.set(phase, { occurrences: 1 });
        }
        return result;
    }
    if (xtreamUpdatesInPlace(scenarioId)) return result;
    const add: AddExpectation = (phase, occurrences, itemCounts) =>
        result.set(phase, {
            occurrences,
            ...(itemCounts ? { itemCounts } : {}),
        });
    // Aurora's import reads the account once more (seen on a real smoke run
    // on 30 Nov 2026): 9 provider requests instead of IPTVnator's 8, and a
    // cancelled import 7 instead of 6 (real smoke s36).
    const provider =
        scenarioId === 'xtream-delete-large'
            ? 0
            : scenarioId === 'xtream-cancel-import'
              ? 7
              : scenarioId === 'xtream-initial-import-large'
                ? 9
                : 8;
    for (const phase of [
        PHASE.NETWORK_TOTAL,
        PHASE.JSON_TRANSFORM,
        PHASE.RESPONSE_READY,
    ]) {
        add(phase, provider);
    }
    if (scenarioId === 'xtream-delete-large') {
        // One worker invocation (IPTVnator #1593), real smoke s30.
        add(PHASE.SQLITE_PLAYLIST_DELETE_COLLECT_IDS, 1, [100_100]);
        add(PHASE.SQLITE_PLAYLIST_DELETE_WRITE_TRANSACTIONS, 1, [100_101]);
        add(PHASE.STORE_DELETE_ROW, 1, [1]);
        return result;
    }
    add(PHASE.SERIALIZE_PLAYLIST, 1);
    add(PHASE.SQLITE_GENERIC_WRITE, 1);
    const playlistReads = scenarioId === 'xtream-refresh-large' ? 1 : 0;
    add(PHASE.SQLITE_GENERIC_READ, playlistReads);
    add(PHASE.DESERIALIZE_PLAYLIST, playlistReads);
    const routeHydratesAfterImport = scenarioId === 'xtream-refresh-large';
    addFullCategories(add, routeHydratesAfterImport);
    if (scenarioId === 'xtream-cancel-import') {
        add(PHASE.CANCEL_SESSION, 1);
        add(PHASE.SQLITE_CONTENT_READ, 1, [0]);
        add(PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ, 1, [60]);
        add(PHASE.NORMALIZE_CONTENT, 1, [60_000]);
        add(PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS, 1, [null]);
        add(PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS, 3);
        add(PHASE.STORE_PUBLISH_CATEGORIES, 1, [100]);
        add(PHASE.STORE_IMPORT_TERMINAL, 1, [0]);
        return result;
    }
    if (scenarioId === 'xtream-refresh-large') {
        add(PHASE.SQLITE_XTREAM_DELETE_COLLECT_USER_DATA, 1, [100_100]);
        add(PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS, 1, [100_100]);
        add(PHASE.STORE_REFRESH_META, 1, [1]);
    }
    addFullContent(add, routeHydratesAfterImport);
    add(
        PHASE.STORE_PUBLISH_CATEGORIES,
        routeHydratesAfterImport ? 2 : 1,
        routeHydratesAfterImport ? [100, 100] : [100]
    );
    add(
        PHASE.STORE_PUBLISH_LIVE,
        routeHydratesAfterImport ? 2 : 1,
        routeHydratesAfterImport ? [60_000, 60_000] : [60_000]
    );
    add(
        PHASE.STORE_PUBLISH_VOD,
        routeHydratesAfterImport ? 2 : 1,
        routeHydratesAfterImport ? [20_000, 20_000] : [20_000]
    );
    add(
        PHASE.STORE_PUBLISH_SERIES,
        routeHydratesAfterImport ? 2 : 1,
        routeHydratesAfterImport ? [20_000, 20_000] : [20_000]
    );
    add(
        PHASE.STORE_IMPORT_TERMINAL,
        routeHydratesAfterImport ? 2 : 1,
        routeHydratesAfterImport ? [100_000, 100_000] : [100_000]
    );
    return result;
}

export function expectedXtreamIpc(
    scenarioId: XtreamScenarioId
): ReadonlyMap<string, XtreamIpcOutcomeCounts> {
    // The update itself calls no Xtream IPC; Aurora's search, one of the
    // background gestures, calls it once (R5-e2e-banc-fond).
    if (scenarioId === 'xtream-background-ui') {
        return new Map([['dbSearchContent', { error: 0, success: 1 }]]);
    }
    if (xtreamUpdatesInPlace(scenarioId)) return new Map();
    const counts =
        scenarioId === 'xtream-delete-large'
            ? { dbDeletePlaylist: 1 }
            : scenarioId === 'xtream-cancel-import'
              ? {
                    dbCancelOperation: 1,
                    dbGetCategories: 6,
                    dbGetContent: 1,
                    dbSaveCategories: 3,
                    dbSaveContent: -1,
                    dbUpsertAppPlaylist: 1,
                    xtreamCancelSession: 1,
                    // Three account reads, as on import (real smoke s36).
                    xtreamRequest: 7,
                }
              : scenarioId === 'xtream-refresh-large'
                ? {
                      dbDeleteXtreamContent: 1,
                      dbGetAppPlaylist: 1,
                      dbGetCategories: 9,
                      dbGetContent: 9,
                      dbRestoreXtreamUserData: 1,
                      dbSaveCategories: 3,
                      dbSaveContent: 3,
                      dbUpsertAppPlaylist: 1,
                      xtreamRequest: 8,
                  }
                : {
                      dbGetCategories: 6,
                      dbGetContent: 6,
                      dbSaveCategories: 3,
                      dbSaveContent: 3,
                      dbUpsertAppPlaylist: 1,
                      xtreamRequest: 9,
                  };
    return new Map(
        Object.entries(counts).map(([method, count]) => [
            method,
            { error: count < 0 ? -count : 0, success: Math.max(0, count) },
        ])
    );
}

function addFullCategories(
    add: AddExpectation,
    routeHydratesAfterImport: boolean
): void {
    add(
        PHASE.SQLITE_CATEGORIES_READ,
        routeHydratesAfterImport ? 9 : 6,
        routeHydratesAfterImport
            ? [0, 0, 0, 60, 20, 20, 60, 20, 20]
            : [0, 0, 0, 60, 20, 20]
    );
    add(PHASE.NORMALIZE_CATEGORIES, 3, [60, 20, 20]);
    add(PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS, 3, [60, 20, 20]);
}

function addFullContent(
    add: AddExpectation,
    routeHydratesAfterImport: boolean
): void {
    add(
        PHASE.SQLITE_CONTENT_READ,
        routeHydratesAfterImport ? 9 : 6,
        routeHydratesAfterImport
            ? [0, 60_000, 0, 20_000, 0, 20_000, 60_000, 20_000, 20_000]
            : [0, 60_000, 0, 20_000, 0, 20_000]
    );
    add(PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ, 3, [60, 20, 20]);
    add(PHASE.NORMALIZE_CONTENT, 3, [60_000, 20_000, 20_000]);
    add(PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS, 3, [60_000, 20_000, 20_000]);
}
