import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attributeXtreamPhases,
    XTREAM_ATTRIBUTION_PHASE as PHASE,
} from './xtream-phase-attribution';
import {
    lastStoreEnd,
    pair,
    removePair,
    scenarioCapture,
    XTREAM_FIXTURE_UPDATE_STORE_TO_PAINT_MS,
} from './xtream-phase-attribution.fixtures';
import { XTREAM_SCENARIO_ID } from './xtream-benchmark-contract';

describe('Xtream phase attribution', () => {
    it('requires the exact scenario-specific worker, store, and IPC inventory', () => {
        for (const scenarioId of Object.values(XTREAM_SCENARIO_ID)) {
            const input = scenarioCapture(scenarioId);
            const updatesInPlace =
                scenarioId === XTREAM_SCENARIO_ID.REFRESH_LARGE ||
                scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI;
            const result = attributeXtreamPhases(
                input,
                XTREAM_FIXTURE_UPDATE_STORE_TO_PAINT_MS
            );

            assert.equal(
                result.structuredCloneAttribution,
                'selected-ipc-proxy-includes-queueing-and-scheduling'
            );
            assert.equal(
                result.angularRenderingMs,
                updatesInPlace
                    ? XTREAM_FIXTURE_UPDATE_STORE_TO_PAINT_MS
                    : input.uiPaintEpochMs - lastStoreEnd(input.events)
            );
            assert.ok(result.totalMs > 0);
            assert.equal(result.restoreUserDataReason, 'not-invoked-by-scenario');
            if (scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) {
                assert.equal(result.dataAcquisitionMs, 0);
                assert.equal(result.jsonParsingMs, 0);
                assert.equal(result.normalizationMs, 0);
            } else {
                assert.ok(result.dataAcquisitionMs >= 0);
                assert.ok(result.jsonParsingMs >= 0);
                assert.ok(result.normalizationMs >= 0);
            }
            if (updatesInPlace) {
                // R5: nothing marked, nothing estimated — the total and the
                // probe's store-to-paint only. Under the background update,
                // only Aurora's search marks its phases and calls its IPC,
                // and neither counts in the update (R5-e2e-banc-fond).
                const search = scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI;
                assert.deepEqual(
                    [...new Set(input.events.map(({ phase }) => phase))].sort(),
                    search
                        ? [
                              PHASE.NORMALIZE_SEARCH_RANK,
                              PHASE.SQLITE_SEARCH_QUERY,
                              PHASE.STORE_SEARCH_RESULTS,
                          ]
                        : []
                );
                assert.deepEqual(
                    input.ipcSpans.map(({ method }) => method),
                    search ? ['dbSearchContent', 'dbSearchContent'] : []
                );
                assert.equal(
                    result.backgroundSearchMarkerReason,
                    search
                        ? 'aurora-search-timed-by-its-global-search-gesture'
                        : null
                );
                for (const key of [
                    'dataAcquisitionMs',
                    'jsonParsingMs',
                    'normalizationMs',
                    'serializationMs',
                    'deserializationMs',
                    'structuredCloneProxyMs',
                    'sqliteReadMs',
                    'sqliteWriteMs',
                    'storeUpdateMs',
                ] as const) {
                    assert.equal(result[key], 0, key);
                }
            }
        }
    });

    it('measures the update in place whole and refuses it without the probe’s store-to-paint or with any marked phase (R5)', () => {
        for (const scenarioId of [
            XTREAM_SCENARIO_ID.REFRESH_LARGE,
            XTREAM_SCENARIO_ID.BACKGROUND_UI,
        ]) {
            const input = scenarioCapture(scenarioId);
            const span = input.uiPaintEpochMs - input.operationStartEpochMs;
            for (const storeToPaint of [undefined, 0, -1, span + 1, Number.NaN]) {
                assert.throws(
                    () => attributeXtreamPhases(input, storeToPaint),
                    /update in place: store-to-paint/
                );
            }
            assert.equal(
                attributeXtreamPhases(input, span).angularRenderingMs,
                span
            );
            // A phase the update does not mark is a drift, never attributed.
            assert.throws(
                () =>
                    attributeXtreamPhases(
                        {
                            ...input,
                            events: pair(
                                PHASE.STORE_PUBLISH_LIVE,
                                'unexpected-live',
                                101,
                                1,
                                1
                            ),
                        },
                        XTREAM_FIXTURE_UPDATE_STORE_TO_PAINT_MS
                    ),
                /phase inventory: seen store\.xtream-publish-live=1/
            );
        }
    });

    it('accepts parallel category completion as a multiset rather than temporal type order', () => {
        const initial = scenarioCapture(
            XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE
        );
        const originalStarts = new Map(
            initial.events
                .filter(({ boundary }) => boundary === 'start')
                .map(({ correlationId, epochMs, phase }) => [
                    `${phase}\0${correlationId}`,
                    epochMs,
                ])
        );
        const swappedRequests = new Map([
            ['category-save-0', 'category-save-1'],
            ['category-save-1', 'category-save-0'],
            ['category-read-0-post', 'category-read-1-post'],
            ['category-read-1-post', 'category-read-0-post'],
        ]);
        const events = initial.events.map((event) => {
            const swappedRequest = swappedRequests.get(event.correlationId);
            const start =
                swappedRequest === undefined
                    ? undefined
                    : originalStarts.get(`${event.phase}\0${swappedRequest}`);
            return start === undefined
                ? event
                : {
                      ...event,
                      epochMs:
                          start +
                          (event.boundary === 'end'
                              ? Number(event.durationMs)
                              : 0),
                  };
        });

        assert.doesNotThrow(() =>
            attributeXtreamPhases({ ...initial, events })
        );
    });

    it('includes only performance-marked app-playlist reads in IPC inventory', () => {
        // R5: the update in place reads no app playlist through the IPC proxy
        // (it runs in the main process).
        const expectedReads = new Map([
            [XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE, 0],
            [XTREAM_SCENARIO_ID.REFRESH_LARGE, 0],
            [XTREAM_SCENARIO_ID.DELETE_LARGE, 0],
            [XTREAM_SCENARIO_ID.CANCEL_IMPORT, 0],
            [XTREAM_SCENARIO_ID.BACKGROUND_UI, 0],
        ]);
        for (const [scenarioId, expected] of expectedReads) {
            const requests = scenarioCapture(scenarioId).ipcSpans.filter(
                ({ boundary, method }) =>
                    boundary === 'request' && method === 'dbGetAppPlaylist'
            );
            assert.equal(requests.length, expected);
        }
    });

    it('rejects missing, extra, or mislabeled phases and IPC pairs', () => {
        const initial = scenarioCapture(
            XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE
        );
        const missingNormalization = removePair(
            initial.events,
            PHASE.NORMALIZE_CONTENT,
            'content-save-2'
        );
        const missingIpcResponse = initial.ipcSpans.slice(0, -1);
        const wrongIpcMethod = initial.ipcSpans.map((span, index) =>
            index === 0 ? { ...span, method: 'dbSearchContent' } : span
        );
        const extraStore = [
            ...initial.events,
            ...pair(PHASE.STORE_PUBLISH_LIVE, 'extra-live', 900, 1, 1),
        ];
        const numericPhaseCorrelation = initial.events.map((event) =>
            event.phase === PHASE.NORMALIZE_CONTENT &&
            event.correlationId === 'content-save-2'
                ? { ...event, correlationId: 7 as unknown as string }
                : event
        );
        const numericIpcCorrelation = initial.ipcSpans.map((span) =>
            span.correlationId === 'dbGetCategories-0'
                ? { ...span, correlationId: 7 as unknown as string }
                : span
        );

        for (const candidate of [
            { ...initial, events: missingNormalization },
            { ...initial, ipcSpans: missingIpcResponse },
            { ...initial, ipcSpans: wrongIpcMethod },
            { ...initial, events: extraStore },
            { ...initial, events: numericPhaseCorrelation },
            { ...initial, ipcSpans: numericIpcCorrelation },
            {
                ...initial,
                uiPaintEpochMs: initial.terminalEpochMs + 1,
            },
            {
                ...initial,
                scenarioId: 'xtream-unknown' as typeof initial.scenarioId,
            },
            {
                ...initial,
                backgroundSearchMarkerObserved: 'false' as unknown as boolean,
            },
        ]) {
            assert.throws(
                () => attributeXtreamPhases(candidate),
                /invalid Xtream phase capture/
            );
        }
    });

    it('requires the exact cancel prefix, cleanup, and unsuccessful live write', () => {
        const cancel = scenarioCapture(XTREAM_SCENARIO_ID.CANCEL_IMPORT);
        const liveWrite = cancel.events.findIndex(
            (event) =>
                event.phase === PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS &&
                event.boundary === 'end'
        );
        const withSuccessfulWrite = cancel.events.map((event, index) =>
            index === liveWrite ? { ...event, itemCount: 60_000 } : event
        );
        const missingCacheClear = removePair(
            cancel.events,
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-live'
        );
        const misorderedCacheClear = cancel.events.map((event) => {
            if (event.boundary !== 'end') return event;
            if (event.correlationId === 'cache-clear-live') {
                return { ...event, itemCount: 20 };
            }
            if (event.correlationId === 'cache-clear-movie') {
                return { ...event, itemCount: 6_060 };
            }
            return event;
        });

        assert.throws(
            () =>
                attributeXtreamPhases({
                    ...cancel,
                    events: withSuccessfulWrite,
                }),
            /invalid Xtream phase capture/
        );
        assert.throws(
            () =>
                attributeXtreamPhases({
                    ...cancel,
                    events: missingCacheClear,
                }),
            /invalid Xtream phase capture/
        );
        assert.throws(
            () =>
                attributeXtreamPhases({
                    ...cancel,
                    events: misorderedCacheClear,
                }),
            /invalid Xtream phase capture/
        );
    });

    it('keeps first visible store-to-paint separate from later delete settlement', () => {
        const deletion = scenarioCapture(XTREAM_SCENARIO_ID.DELETE_LARGE);

        assert.ok(deletion.uiPaintEpochMs < deletion.terminalEpochMs);
        const result = attributeXtreamPhases(deletion);
        assert.equal(
            result.angularRenderingMs,
            deletion.uiPaintEpochMs - lastStoreEnd(deletion.events)
        );
        assert.ok(result.totalMs > result.angularRenderingMs);
    });

    it('requires Aurora’s one search under the background update, and refuses it anywhere else (R5-e2e-banc-fond)', () => {
        const background = scenarioCapture(XTREAM_SCENARIO_ID.BACKGROUND_UI);
        const refresh = scenarioCapture(XTREAM_SCENARIO_ID.REFRESH_LARGE);
        const attribute = (input: typeof background) =>
            attributeXtreamPhases(
                input,
                XTREAM_FIXTURE_UPDATE_STORE_TO_PAINT_MS
            );

        assert.equal(background.backgroundSearchMarkerObserved, true);
        assert.equal(refresh.backgroundSearchMarkerObserved, false);
        // The marker without its store phase, or none at all: refused.
        assert.throws(
            () =>
                attribute({
                    ...background,
                    backgroundSearchMarkerObserved: false,
                }),
            /missing background search marker/
        );
        assert.throws(
            () =>
                attribute({
                    ...refresh,
                    backgroundSearchMarkerObserved: true,
                }),
            /unexpected background search marker/
        );
        // A second search, a search without its IPC, or one on the refresh:
        // drifts, never attributed.
        const secondSearch = [
            ...background.events,
            ...pair(PHASE.SQLITE_SEARCH_QUERY, 'second-search', 900, 1, 1),
        ];
        assert.throws(
            () => attribute({ ...background, events: secondSearch }),
            /phase inventory: seen .*sqlite\.search\.query=2/
        );
        assert.throws(
            () => attribute({ ...background, ipcSpans: [] }),
            /invalid Xtream phase capture/
        );
        assert.throws(
            () =>
                attribute({
                    ...refresh,
                    events: pair(
                        PHASE.SQLITE_SEARCH_QUERY,
                        'refresh-search',
                        900,
                        1,
                        1
                    ),
                }),
            /phase inventory: seen sqlite\.search\.query=1/
        );
    });
});
