import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import type { XtreamMainCaptureStatus } from './m3u-refresh-main-capture';
import { isXtreamMainCaptureSettled } from './xtream-main-settlement';

describe('Xtream main capture settlement', () => {
    for (const [scenarioId, expectedCount] of [
        [XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE, 45],
        [XTREAM_SCENARIO_ID.REFRESH_LARGE, 14],
        [XTREAM_SCENARIO_ID.DELETE_LARGE, 1],
        [XTREAM_SCENARIO_ID.CANCEL_IMPORT, 35],
        [XTREAM_SCENARIO_ID.BACKGROUND_UI, 31],
    ] as const) {
        it(`accepts the exact terminal inventory for ${scenarioId}`, () => {
            const status = settledStatus(scenarioId);

            assert.equal(
                status.operationOutcomes.reduce(
                    (total, entry) => total + entry.count,
                    0
                ),
                expectedCount
            );
            assert.equal(isXtreamMainCaptureSettled(status, scenarioId), true);
        });
    }

    it('reports unsettled while a known request remains pending', () => {
        const status = settledStatus(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
        const first = status.operationOutcomes[0];
        assert.ok(first);

        assert.equal(
            isXtreamMainCaptureSettled(
                {
                    ...status,
                    activeOperations: [
                        {
                            operation: first.operation,
                            operationId: 'operation-1',
                            playlistId: 'playlist-1',
                            progress: null,
                            requestId: 'request-1',
                        },
                    ],
                    operationOutcomes: [
                        ...status.operationOutcomes.slice(1),
                        {
                            count: 1,
                            operation: first.operation,
                            outcome: 'pending',
                        },
                        ...(first.count > 1
                            ? [{ ...first, count: first.count - 1 }]
                            : []),
                    ],
                },
                XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE
            ),
            false
        );
    });

    it('reports unsettled while the update’s catalogue syncs or the poster’s recount still run', () => {
        const status = settledStatus(XTREAM_SCENARIO_ID.REFRESH_LARGE);
        for (const [operation, settledCount] of [
            ['DB_END_CATALOG_SYNC_APART', 3],
            ['DB_COUNT_CONTENT_BY_TYPE', 1],
        ] as const) {
            const done = status.operationOutcomes.find(
                (entry) => entry.operation === operation
            );
            assert.deepEqual(done, {
                count: settledCount,
                operation,
                outcome: 'success',
            });
            const running: XtreamMainCaptureStatus = {
                ...status,
                activeOperations: [
                    {
                        operation,
                        operationId: null,
                        playlistId: 'playlist-1',
                        progress: null,
                        requestId: 'update-read',
                    },
                ],
                operationOutcomes: [
                    ...status.operationOutcomes.filter(
                        (entry) => entry !== done
                    ),
                    ...(settledCount > 1
                        ? [
                              {
                                  count: settledCount - 1,
                                  operation,
                                  outcome: 'success' as const,
                              },
                          ]
                        : []),
                    { count: 1, operation, outcome: 'pending' as const },
                ],
            };
            assert.equal(
                isXtreamMainCaptureSettled(
                    running,
                    XTREAM_SCENARIO_ID.REFRESH_LARGE
                ),
                false
            );
            // Set aside, the recount alone no longer holds the rest back;
            // anything else still does.
            const setAside = new Set(['DB_COUNT_CONTENT_BY_TYPE']);
            assert.equal(
                isXtreamMainCaptureSettled(
                    {
                        ...running,
                        activeOperations: running.activeOperations.filter(
                            (entry) => !setAside.has(entry.operation)
                        ),
                        operationOutcomes: running.operationOutcomes.filter(
                            (entry) => !setAside.has(entry.operation)
                        ),
                    },
                    XTREAM_SCENARIO_ID.REFRESH_LARGE,
                    setAside
                ),
                operation === 'DB_COUNT_CONTENT_BY_TYPE'
            );
        }
    });

    it('fails closed on unexpected operations, excess counts, workers, and invalid capture evidence', () => {
        const status = settledStatus(XTREAM_SCENARIO_ID.REFRESH_LARGE);
        const invalid: XtreamMainCaptureStatus[] = [
            {
                ...status,
                operationOutcomes: [
                    ...status.operationOutcomes,
                    {
                        count: 1,
                        operation: 'DB_FOREIGN_OPERATION',
                        outcome: 'success',
                    },
                ],
            },
            {
                ...status,
                databaseWorkerCount: 2,
            },
            {
                ...status,
                playlistRefreshWorkerCount: 1,
            },
            {
                ...status,
                invalidReasons: ['database-capture-invalid'],
            },
            {
                ...status,
                lateDatabaseRequestCount: 1,
                lateEventCount: 1,
            },
        ];

        for (const candidate of invalid) {
            assert.throws(
                () =>
                    isXtreamMainCaptureSettled(
                        candidate,
                        XTREAM_SCENARIO_ID.REFRESH_LARGE
                    ),
                /xtream-main-settlement-invalid/
            );
        }
    });

    it('requires the cancellation save-content request to fail and every other request to succeed', () => {
        const status = settledStatus(XTREAM_SCENARIO_ID.CANCEL_IMPORT);
        const failed = status.operationOutcomes.find(
            ({ operation, outcome }) =>
                operation === 'DB_SAVE_CONTENT' && outcome === 'error'
        );
        assert.deepEqual(failed, {
            count: 1,
            operation: 'DB_SAVE_CONTENT',
            outcome: 'error',
        });

        assert.throws(
            () =>
                isXtreamMainCaptureSettled(
                    {
                        ...status,
                        operationOutcomes: status.operationOutcomes.map(
                            (entry) =>
                                entry === failed
                                    ? { ...entry, outcome: 'success' }
                                    : entry
                        ),
                    },
                    XTREAM_SCENARIO_ID.CANCEL_IMPORT
                ),
            /xtream-main-settlement-invalid/
        );
    });

    it('names the reason and the operations it saw, never anything else', () => {
        const status = settledStatus(XTREAM_SCENARIO_ID.DELETE_LARGE);
        assert.throws(
            () =>
                isXtreamMainCaptureSettled(
                    {
                        ...status,
                        operationOutcomes: [
                            ...status.operationOutcomes,
                            {
                                count: 3,
                                operation: 'DB_SYNC_XTREAM_CATALOG',
                                outcome: 'success',
                            },
                        ],
                    },
                    XTREAM_SCENARIO_ID.DELETE_LARGE
                ),
            /^Error: xtream-main-settlement-invalid: unexpected DB_SYNC_XTREAM_CATALOG \| seen DB_DELETE_PLAYLIST:success=1,DB_SYNC_XTREAM_CATALOG:success=3$/
        );
        assert.throws(
            () =>
                isXtreamMainCaptureSettled(
                    { ...status, lateEventCount: 1, databaseWorkerCount: 2 },
                    XTREAM_SCENARIO_ID.DELETE_LARGE
                ),
            /^Error: xtream-main-settlement-invalid: boundary lateEventCount,databaseWorkerCount \| seen DB_DELETE_PLAYLIST:success=1$/
        );
    });
});

function settledStatus(scenarioId: XtreamScenarioId): XtreamMainCaptureStatus {
    const expected = expectedOutcomes(scenarioId);
    return {
        active: true,
        activeOperations: [],
        captureGeneration: 2,
        captureStartedEpochMs: 1_000,
        cutoffPhase: 'active',
        databaseWorkerCount: 1,
        invalidReasons: [],
        lateDatabaseRequestCount: 0,
        lateEventCount: 0,
        measurementPhase: 'measuring',
        measurementStartedEpochMs: 1_001,
        operationOutcomes: expected,
        playlistRefreshWorkerCount: 0,
    };
}

function expectedOutcomes(
    scenarioId: XtreamScenarioId
): XtreamMainCaptureStatus['operationOutcomes'] {
    const inventory = {
        // Aurora's import, read from a real smoke run on 30 Nov 2026.
        [XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE]: [
            ['DB_UPSERT_APP_PLAYLIST', 1],
            ['DB_GET_PLAYLIST', 1],
            ['DB_GET_ALL_PLAYBACK_POSITIONS', 1],
            ['DB_GET_APP_STATE', 12],
            ['DB_GET_CATEGORIES', 6],
            ['DB_SAVE_CATEGORIES', 3],
            ['DB_GET_CONTENT', 6],
            ['DB_SAVE_CONTENT', 3],
            ['DB_SET_APP_STATE', 3],
            ['DB_COUNT_CONTENT_BY_TYPE', 1],
            ['DB_GET_ALL_CATEGORIES', 1],
            ['DB_GET_FAVORITES', 1],
            ['DB_GET_GLOBAL_RECENTLY_ADDED', 3],
            ['DB_GET_XTREAM_DETAIL_ANSWERS', 1],
            ['DB_SET_PLAYLIST_SERVER_TIMEZONE', 1],
            ['DB_TITLES_TOLD_APART_BY_COUNTRY', 1],
        ],
        // R5 (C216 a): « Préparer » updates the account in place — read
        // from the real smoke s24 of 30 Nov 2026.
        [XTREAM_SCENARIO_ID.REFRESH_LARGE]: [
            ['DB_GET_APP_STATE', 6],
            ['DB_BEGIN_CATALOG_SYNC_APART', 3],
            ['DB_END_CATALOG_SYNC_APART', 3],
            ['DB_UPDATE_PLAYLIST', 1],
            ['DB_COUNT_CONTENT_BY_TYPE', 1],
        ],
        // One worker invocation per delete (IPTVnator #1593) — the real
        // smoke s30 of 30 Nov 2026.
        [XTREAM_SCENARIO_ID.DELETE_LARGE]: [['DB_DELETE_PLAYLIST', 1]],
        // Aurora's cancelled import — the real smoke s32 of 30 Nov 2026.
        [XTREAM_SCENARIO_ID.CANCEL_IMPORT]: [
            ['DB_UPSERT_APP_PLAYLIST', 1],
            ['DB_GET_PLAYLIST', 1],
            ['DB_GET_ALL_PLAYBACK_POSITIONS', 1],
            ['DB_GET_APP_STATE', 10],
            ['DB_COUNT_CONTENT_BY_TYPE', 1],
            ['DB_GET_GLOBAL_RECENTLY_ADDED', 2],
            ['DB_GET_XTREAM_DETAIL_ANSWERS', 1],
            ['DB_SET_PLAYLIST_SERVER_TIMEZONE', 1],
            ['DB_GET_CATEGORIES', 6],
            ['DB_SAVE_CATEGORIES', 3],
            ['DB_GET_CONTENT', 1],
            ['DB_SAVE_CONTENT', 1],
            ['DB_SET_APP_STATE', 3],
            ['DB_CLEAR_XTREAM_IMPORT_CACHE', 3],
        ],
        // The update under Aurora's gestures — the real smoke s46 of 30 Nov
        // 2026 (R5-e2e-banc-fond).
        [XTREAM_SCENARIO_ID.BACKGROUND_UI]: [
            ['DB_GET_APP_STATE', 6],
            ['DB_BEGIN_CATALOG_SYNC_APART', 3],
            ['DB_END_CATALOG_SYNC_APART', 3],
            ['DB_UPDATE_PLAYLIST', 1],
            ['DB_GET_ALL_CATEGORIES', 5],
            ['DB_GET_ALL_GLOBAL_FAVORITES', 2],
            ['DB_GET_ALL_PLAYBACK_POSITIONS', 2],
            ['DB_GET_FAVORITES', 2],
            ['DB_GET_GLOBAL_RECENTLY_ADDED', 4],
            ['DB_GET_RECENTLY_VIEWED', 2],
            ['DB_SEARCH_CONTENT', 1],
        ],
    } as const;
    return inventory[scenarioId]
        .map(([operation, count]) => ({
            count,
            operation,
            outcome:
                scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT &&
                operation === 'DB_SAVE_CONTENT'
                    ? ('error' as const)
                    : ('success' as const),
        }))
        .sort((left, right) => left.operation.localeCompare(right.operation));
}
