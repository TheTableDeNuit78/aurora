import {
    XTREAM_ATTRIBUTION_PHASE as PHASE,
    type XtreamAttributionPhaseEvent,
    type XtreamPhaseAttributionInput,
} from './xtream-phase-attribution';
import {
    createXtreamFixtureInventoryBuilder as createInventoryBuilder,
    createXtreamFixtureIpcInventory as ipcInventory,
    type XtreamFixtureInventoryBuilder as InventoryBuilder,
} from './xtream-phase-attribution-fixture-builder';
import {
    expectedXtreamWorkerRequestInventory,
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import {
    XTREAM_PHASE_SEMANTIC_TYPE as SEMANTIC,
    xtreamUpdatesInPlace,
} from './xtream-phase-inventory';

export { pair } from './xtream-phase-attribution-fixture-builder';

/**
 * The probe's store-to-paint the fixtures give an update in place (its
 * capture runs from 100 to a paint just after the main process's worker
 * requests): what the renderer measures, the attribution's only rendering
 * figure for it.
 */
export const XTREAM_FIXTURE_UPDATE_STORE_TO_PAINT_MS = 2;

const CATEGORY_COUNTS = [60, 20, 20] as const;
const CONTENT_COUNTS = [60_000, 20_000, 20_000] as const;
const CATEGORY_SEMANTICS = [
    SEMANTIC.LIVE_CATEGORIES,
    SEMANTIC.VOD_CATEGORIES,
    SEMANTIC.SERIES_CATEGORIES,
] as const;
const CONTENT_SEMANTICS = [
    SEMANTIC.LIVE_CONTENT,
    SEMANTIC.VOD_CONTENT,
    SEMANTIC.SERIES_CONTENT,
] as const;

export function scenarioCapture(
    scenarioId: XtreamScenarioId
): XtreamPhaseAttributionInput {
    const builder = createInventoryBuilder();

    if (scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) {
        builder.add(
            PHASE.SQLITE_PLAYLIST_DELETE_COLLECT_IDS,
            'delete-request-1',
            100_100
        );
        builder.add(
            PHASE.SQLITE_PLAYLIST_DELETE_WRITE_TRANSACTIONS,
            'delete-request-1',
            100_101
        );
        builder.add(PHASE.STORE_DELETE_ROW, 'delete-store', 1);
        const paint = builder.cursor + 2;
        // One worker invocation (IPTVnator #1593): no empty NgRx
        // persistence follow-up — the real smoke s30 of 30 Nov 2026.
        return builder.capture(
            scenarioId,
            ipcInventory({ dbDeletePlaylist: 1 }),
            paint
        );
    }

    if (xtreamUpdatesInPlace(scenarioId)) {
        // R5: the update in place marks no phase and calls no provider IPC
        // (real smoke s29 of 30 Nov 2026). The main process does its work
        // before « … is up to date. » paints: request n of the worker
        // fixture runs from 1 000 + 20 n to 1 000 + 20 n + 15
        // (xtream-worker-request-evidence.fixtures.ts).
        const inventory = expectedXtreamWorkerRequestInventory(scenarioId);
        const requestCount = inventory.reduce(
            (total, { count }) => total + count,
            0
        );
        if (scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI) {
            addAuroraSearch(builder, inventory);
        }
        builder.advanceTo(1_000 + requestCount * 20 + 16);
        return builder.capture(
            scenarioId,
            ipcInventory(
                scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI
                    ? { dbSearchContent: 1 }
                    : {}
            )
        );
    }

    addPlaylistUpsert(builder);
    builder.addProvider('provider-account', SEMANTIC.ACCOUNT);
    builder.addProvider('provider-account-route', SEMANTIC.ACCOUNT);
    // Aurora's import reads the account a third time (real smoke s27 of
    // 30 Nov 2026), before any category; a cancelled import too (s36).
    builder.addProvider('provider-account-aurora', SEMANTIC.ACCOUNT);
    addCategories(builder);
    if (scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT) {
        builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories', 100);
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            'content-read-live-pre',
            0,
            SEMANTIC.LIVE_CONTENT
        );
        builder.addProvider('provider-content-0', SEMANTIC.LIVE_CONTENT);
        builder.add(
            PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
            'content-save-live',
            60,
            SEMANTIC.LIVE_CONTENT
        );
        builder.add(
            PHASE.NORMALIZE_CONTENT,
            'content-save-live',
            60_000,
            SEMANTIC.LIVE_CONTENT
        );
        const liveWriteStart = builder.cursor;
        builder.addAt(
            PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
            'content-save-live',
            liveWriteStart,
            6,
            null,
            SEMANTIC.LIVE_CONTENT
        );
        builder.addAt(
            PHASE.CANCEL_SESSION,
            'cancel-session',
            liveWriteStart + 2,
            1,
            0
        );
        builder.add(
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-live',
            6_060
        );
        builder.add(
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-movie',
            20
        );
        builder.add(
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-series',
            20
        );
        builder.add(PHASE.STORE_IMPORT_TERMINAL, 'store-terminal', 0);
        return builder.capture(
            scenarioId,
            ipcInventory({
                dbCancelOperation: 1,
                dbGetCategories: 6,
                dbGetContent: 1,
                dbSaveCategories: 3,
                dbSaveContent: -1,
                dbUpsertAppPlaylist: 1,
                xtreamCancelSession: 1,
                xtreamRequest: 7,
            })
        );
    }

    builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories', 100);
    addContentAndStores(builder);
    return builder.capture(
        scenarioId,
        ipcInventory({
            dbGetCategories: 6,
            dbGetContent: 6,
            dbSaveCategories: 3,
            dbSaveContent: 3,
            dbUpsertAppPlaylist: 1,
            xtreamRequest: 9,
        })
    );
}

function addImportFlow(builder: InventoryBuilder): void {
    addCategories(builder);
    builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories', 100);
    addContentAndStores(builder);
}

function addRouteHydration(builder: InventoryBuilder): void {
    builder.addProvider('provider-account-route', SEMANTIC.ACCOUNT);
    CATEGORY_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.SQLITE_CATEGORIES_READ,
            `category-read-${index}-route`,
            count,
            CATEGORY_SEMANTICS[index]
        );
    });
    builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories-route', 100);
    const storePhases = [
        PHASE.STORE_PUBLISH_LIVE,
        PHASE.STORE_PUBLISH_VOD,
        PHASE.STORE_PUBLISH_SERIES,
    ] as const;
    CONTENT_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            `content-read-${index}-route`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            storePhases[index],
            `store-${CONTENT_SEMANTICS[index]}-route`,
            count,
            CONTENT_SEMANTICS[index]
        );
    });
    builder.add(PHASE.STORE_IMPORT_TERMINAL, 'store-terminal-route', 100_000);
}

function addPlaylistRead(builder: InventoryBuilder, id: string): void {
    const requestId = `playlist-get-${id}`;
    builder.add(PHASE.SQLITE_GENERIC_READ, requestId, 1);
    builder.add(PHASE.DESERIALIZE_PLAYLIST, requestId, 1);
}

/**
 * Aurora's search, a background gesture (R5-e2e-banc-fond, real smoke s48 of
 * 30 Nov 2026): the worker's query then rank, in the slot of its own
 * DB_SEARCH_CONTENT request (request n runs from 1 000 + 20 n), then the
 * store's results.
 */
function addAuroraSearch(
    builder: InventoryBuilder,
    inventory: ReturnType<typeof expectedXtreamWorkerRequestInventory>
): void {
    let ordinal = 0;
    for (const { count, operation } of inventory) {
        ordinal += count;
        if (operation === 'DB_SEARCH_CONTENT') break;
    }
    const slot = 1_000 + ordinal * 20;
    builder.addAt(PHASE.SQLITE_SEARCH_QUERY, 'search-request', slot + 2, 1, 1);
    builder.addAt(
        PHASE.NORMALIZE_SEARCH_RANK,
        'search-request',
        slot + 4,
        1,
        1
    );
    builder.addAt(PHASE.STORE_SEARCH_RESULTS, 'search-store', slot + 6, 1, 1);
}

function addPlaylistUpsert(builder: InventoryBuilder): void {
    builder.add(PHASE.SERIALIZE_PLAYLIST, 'playlist-upsert', 1);
    builder.add(PHASE.SQLITE_GENERIC_WRITE, 'playlist-upsert', 1);
}

function addCategories(builder: InventoryBuilder): void {
    CATEGORY_COUNTS.forEach((_count, index) => {
        builder.add(
            PHASE.SQLITE_CATEGORIES_READ,
            `category-read-${index}-pre`,
            0,
            CATEGORY_SEMANTICS[index]
        );
    });
    CATEGORY_COUNTS.forEach((_count, index) => {
        builder.addProvider(
            `provider-category-${index}`,
            CATEGORY_SEMANTICS[index]
        );
    });
    CATEGORY_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.NORMALIZE_CATEGORIES,
            `category-save-${index}`,
            count,
            CATEGORY_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS,
            `category-save-${index}`,
            count,
            CATEGORY_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CATEGORIES_READ,
            `category-read-${index}-post`,
            count,
            CATEGORY_SEMANTICS[index]
        );
    });
}

function addContentAndStores(builder: InventoryBuilder): void {
    const storePhases = [
        PHASE.STORE_PUBLISH_LIVE,
        PHASE.STORE_PUBLISH_VOD,
        PHASE.STORE_PUBLISH_SERIES,
    ] as const;
    const storeIds = ['store-live', 'store-vod', 'store-series'] as const;
    CONTENT_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            `content-read-${index}-pre`,
            0,
            CONTENT_SEMANTICS[index]
        );
        builder.addProvider(
            `provider-content-${index}`,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
            `content-save-${index}`,
            CATEGORY_COUNTS[index],
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.NORMALIZE_CONTENT,
            `content-save-${index}`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
            `content-save-${index}`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            `content-read-${index}-post`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            storePhases[index],
            storeIds[index],
            count,
            CONTENT_SEMANTICS[index]
        );
    });
    builder.add(PHASE.STORE_IMPORT_TERMINAL, 'store-terminal', 100_000);
}

export function removePair(
    events: readonly XtreamAttributionPhaseEvent[],
    phase: string,
    correlationId: string
): XtreamAttributionPhaseEvent[] {
    return events.filter(
        (event) =>
            event.phase !== phase || event.correlationId !== correlationId
    );
}

export function lastStoreEnd(
    events: readonly XtreamAttributionPhaseEvent[]
): number {
    return Math.max(
        ...events
            .filter(
                (event) =>
                    event.boundary === 'end' && event.phase.startsWith('store.')
            )
            .map((event) => event.epochMs)
    );
}
