import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    expectedXtreamWorkerRequestInventory,
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import {
    assertXtreamSettlementAfterTerminal,
    finalizeXtreamCaptureAfterRendererTerminal,
} from './xtream-benchmark-iteration-support';
import type { XtreamMainCaptureStatus } from './m3u-refresh-main-capture';

describe('Xtream terminal settlement ordering', () => {
    it('reads main status exactly once and only after terminal evidence resolves', async () => {
        const terminal = deferred<void>();
        let readCount = 0;
        const settlement = assertXtreamSettlementAfterTerminal({
            captureGeneration: 2,
            readStatus: async () => {
                readCount += 1;
                return settledStatus();
            },
            scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
            terminal: terminal.promise,
        });

        assert.equal(readCount, 0);
        terminal.resolve();
        await settlement;
        assert.equal(readCount, 1);
    });

    it('fails closed on pending terminal status without polling again', async () => {
        let readCount = 0;
        const status = settledStatus();
        const first = status.operationOutcomes[0];
        assert.ok(first);

        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 2,
                readStatus: async () => {
                    readCount += 1;
                    return {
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
                    };
                },
                scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
                terminal: Promise.resolve(),
            }),
            (error: unknown) =>
                error instanceof Error &&
                error.message.startsWith(
                    'xtream-main-not-settled-after-terminal | seen '
                ) &&
                // The refusal names what the main ran, the active one too.
                error.message.includes(`${first.operation}:active`) &&
                error.message.includes(
                    `${first.operation}:${first.outcome}=${first.count}`
                )
        );
        assert.equal(readCount, 1);
    });

    it('waits, bounded, for the poster’s recount after an update, and only for it', async () => {
        const refresh = XTREAM_SCENARIO_ID.REFRESH_LARGE;
        // s27 (30 Nov 2026): the recount still running at the terminal.
        const reads = [
            withRecount(settledStatus(refresh), 'running'),
            withRecount(settledStatus(refresh), 'not-asked'),
            settledStatus(refresh),
        ];
        const clock = fakeClock();
        let readCount = 0;
        await assertXtreamSettlementAfterTerminal({
            captureGeneration: 2,
            clock,
            readStatus: async () =>
                reads[readCount++] ?? settledStatus(refresh),
            scenarioId: refresh,
            terminal: Promise.resolve(),
        });
        assert.equal(readCount, 3);
        assert.deepEqual(clock.sleeps, [25, 25]);
    });

    it('waits, bounded, for the category column’s total after the update under Aurora’s gestures, and only for it', async () => {
        const background = XTREAM_SCENARIO_ID.BACKGROUND_UI;
        const total = 'DB_GET_ALL_CATEGORIES';
        const settled = settledStatus(background);
        // s46 (30 Nov 2026): four totals read, the fifth still running.
        const s46: XtreamMainCaptureStatus = {
            ...settled,
            activeOperations: [
                {
                    operation: total,
                    operationId: null,
                    playlistId: 'playlist-1',
                    progress: null,
                    requestId: 'request-1',
                },
            ],
            operationOutcomes: [
                ...settled.operationOutcomes.filter(
                    ({ operation }) => operation !== total
                ),
                { count: 4, operation: total, outcome: 'success' },
                { count: 1, operation: total, outcome: 'pending' },
            ],
        };
        const reads = [s46, s46, settled];
        const clock = fakeClock();
        let readCount = 0;
        await assertXtreamSettlementAfterTerminal({
            captureGeneration: 2,
            clock,
            readStatus: async () => reads[readCount++] ?? settled,
            scenarioId: background,
            terminal: Promise.resolve(),
        });
        assert.equal(readCount, 3);
        assert.deepEqual(clock.sleeps, [25, 25]);

        // No poster recount there: one still running is unexpected.
        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 2,
                clock: fakeClock(),
                readStatus: async () =>
                    withRecount(settled, 'running', 'DB_COUNT_CONTENT_BY_TYPE'),
                scenarioId: background,
                terminal: Promise.resolve(),
            }),
            /xtream-main-settlement-invalid: unexpected DB_COUNT_CONTENT_BY_TYPE/
        );
    });

    it('waits, bounded, for the detail answers read after a cancelled import, and only for it', async () => {
        const cancel = XTREAM_SCENARIO_ID.CANCEL_IMPORT;
        const detail = 'DB_GET_XTREAM_DETAIL_ANSWERS';
        // s32 and s34 (30 Nov 2026): asked after the cache clears.
        const reads = [
            withRecount(settledStatus(cancel), 'not-asked', detail),
            withRecount(settledStatus(cancel), 'running', detail),
            settledStatus(cancel),
        ];
        const clock = fakeClock();
        let readCount = 0;
        await assertXtreamSettlementAfterTerminal({
            captureGeneration: 2,
            clock,
            readStatus: async () => reads[readCount++] ?? settledStatus(cancel),
            scenarioId: cancel,
            terminal: Promise.resolve(),
        });
        assert.equal(readCount, 3);
        assert.deepEqual(clock.sleeps, [25, 25]);

        // The cleanup itself is no follow-up: a clear still running fails.
        let failedReads = 0;
        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 2,
                clock: fakeClock(),
                readStatus: async () => {
                    failedReads += 1;
                    return withRecount(
                        settledStatus(cancel),
                        'running',
                        'DB_CLEAR_XTREAM_IMPORT_CACHE'
                    );
                },
                scenarioId: cancel,
                terminal: Promise.resolve(),
            }),
            /xtream-main-not-settled-after-terminal/
        );
        assert.equal(failedReads, 1);
    });

    it('fails at once when anything but the recount is still running after an update', async () => {
        const refresh = XTREAM_SCENARIO_ID.REFRESH_LARGE;
        const status = withRecount(settledStatus(refresh), 'running');
        let readCount = 0;
        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 2,
                clock: fakeClock(),
                readStatus: async () => {
                    readCount += 1;
                    return {
                        ...status,
                        activeOperations: [
                            ...status.activeOperations,
                            {
                                operation: 'DB_END_CATALOG_SYNC_APART',
                                operationId: null,
                                playlistId: 'playlist-1',
                                progress: null,
                                requestId: 'request-2',
                            },
                        ],
                    };
                },
                scenarioId: refresh,
                terminal: Promise.resolve(),
            }),
            /xtream-main-not-settled-after-terminal/
        );
        assert.equal(readCount, 1);
    });

    it('fails at once when the rest of the update is not exactly as expected', async () => {
        const refresh = XTREAM_SCENARIO_ID.REFRESH_LARGE;
        const status = withRecount(settledStatus(refresh), 'running');
        let readCount = 0;
        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 2,
                clock: fakeClock(),
                readStatus: async () => {
                    readCount += 1;
                    return {
                        ...status,
                        operationOutcomes: status.operationOutcomes.filter(
                            ({ operation }) =>
                                operation !== 'DB_UPDATE_PLAYLIST'
                        ),
                    };
                },
                scenarioId: refresh,
                terminal: Promise.resolve(),
            }),
            /xtream-main-not-settled-after-terminal/
        );
        assert.equal(readCount, 1);
    });

    it('fails when the recount never answers within its bound', async () => {
        const refresh = XTREAM_SCENARIO_ID.REFRESH_LARGE;
        const clock = fakeClock();
        let readCount = 0;
        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 2,
                clock,
                readStatus: async () => {
                    readCount += 1;
                    return withRecount(settledStatus(refresh), 'running');
                },
                scenarioId: refresh,
                terminal: Promise.resolve(),
            }),
            /xtream-main-not-settled-after-terminal/
        );
        assert.equal(readCount, 10_000 / 25 + 1);
        assert.equal(clock.nowMs(), 10_000);
    });

    it('rejects a changed capture generation after terminal evidence', async () => {
        await assert.rejects(
            assertXtreamSettlementAfterTerminal({
                captureGeneration: 3,
                readStatus: async () => settledStatus(),
                scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
                terminal: Promise.resolve(),
            }),
            /xtream-measured-capture-generation-changed/
        );
    });

    it('freezes both captures after renderer settlement without waiting for late driver evidence', async () => {
        const rendererTerminal = deferred<void>();
        const driverTerminal = deferred<{ terminalEpochMs: number }>();
        const calls: string[] = [];
        const finalization = finalizeXtreamCaptureAfterRendererTerminal({
            captureGeneration: 2,
            driverTerminal: driverTerminal.promise,
            readStatus: async () => {
                calls.push('status');
                return settledStatus();
            },
            rendererTerminal: rendererTerminal.promise,
            scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
            stopMain: async () => {
                calls.push('stop-main');
                return 'main';
            },
            stopRenderer: async () => {
                calls.push('stop-renderer');
                return 'renderer';
            },
        });

        await Promise.resolve();
        assert.deepEqual<string[]>(calls, []);

        rendererTerminal.resolve();
        await waitFor(() => calls.includes('stop-main'));
        assert.deepEqual(calls, ['status', 'stop-renderer', 'stop-main']);

        let completed = false;
        void finalization.then(() => {
            completed = true;
        });
        await Promise.resolve();
        assert.equal(completed, false);

        driverTerminal.resolve({ terminalEpochMs: 2_000 });
        assert.deepEqual(await finalization, {
            driverTerminal: { terminalEpochMs: 2_000 },
            mainCapture: 'main',
            rendererCapture: 'renderer',
        });
    });
});

function withRecount(
    status: XtreamMainCaptureStatus,
    recount: 'not-asked' | 'running',
    followUp = 'DB_COUNT_CONTENT_BY_TYPE'
): XtreamMainCaptureStatus {
    const others = status.operationOutcomes.filter(
        ({ operation }) => operation !== followUp
    );
    if (recount === 'not-asked') {
        return { ...status, operationOutcomes: others };
    }
    return {
        ...status,
        activeOperations: [
            {
                operation: followUp,
                operationId: null,
                playlistId: 'playlist-1',
                progress: null,
                requestId: 'request-1',
            },
        ],
        operationOutcomes: [
            ...others,
            {
                count: 1,
                operation: followUp,
                outcome: 'pending',
            },
        ],
    };
}

function fakeClock(): {
    nowMs(): number;
    sleep(ms: number): Promise<void>;
    readonly sleeps: number[];
} {
    let now = 0;
    const sleeps: number[] = [];
    return {
        nowMs: () => now,
        sleep: async (ms: number) => {
            sleeps.push(ms);
            now += ms;
        },
        sleeps,
    };
}

function settledStatus(
    scenarioId: XtreamScenarioId = XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE
): XtreamMainCaptureStatus {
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
        operationOutcomes: expectedXtreamWorkerRequestInventory(scenarioId).map(
            ({ count, operation, success }) => ({
                count,
                operation,
                outcome: success ? 'success' : 'error',
            })
        ),
        playlistRefreshWorkerCount: 0,
    };
}

function deferred<T>(): {
    promise: Promise<T>;
    resolve(value: T): void;
} {
    let resolvePromise: (value: T) => void = () => undefined;
    const promise = new Promise<T>((resolve) => {
        resolvePromise = resolve;
    });
    return {
        promise,
        resolve: resolvePromise,
    };
}

async function waitFor(predicate: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 10 && !predicate(); attempt += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.equal(predicate(), true);
}
