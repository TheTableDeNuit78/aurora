import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { XTREAM_SCENARIO_ID } from './xtream-benchmark-contract';
import { createXtreamAssemblerFixture } from './xtream-iteration-assembler.fixture';
import { assembleXtreamRawIteration } from './xtream-iteration-assembler';
import {
    summarizeXtreamUiActionSamples,
    type XtreamUiActionProbeResult,
} from './xtream-ui-action-probe';

describe('Xtream raw iteration assembler background UI evidence', () => {
    // R5 (C216 a): « Préparer » updates the imported account in place — the
    // main process downloads films, live and series, then syncs them in
    // turn, nothing is deleted first. R5-e2e-banc-fond: the mock holds the
    // last list until Aurora's actions are done, so they all end before the
    // first catalog write.
    it('binds samples to the held update, before its first catalog write', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const syncs = input.mainCapture.requests.filter(
            ({ operation }) => operation === 'DB_BEGIN_CATALOG_SYNC_APART'
        );
        const background = input.terminal.backgroundProbe;
        assert.equal(syncs.length, 3);
        assert.ok(background);
        assert.deepEqual(
            uiResult(background).samples.map(({ kind }) => kind),
            ['movies', 'movies-category', 'dashboard', 'global-search']
        );
        assert.ok(
            background.completedEpochMs <= Number(syncs[0]?.workStartedEpochMs)
        );
        assert.equal(
            input.mainCapture.requests.some(
                ({ operation: candidate }) =>
                    candidate === 'DB_DELETE_XTREAM_CONTENT'
            ),
            false
        );

        assert.doesNotThrow(() => assembleXtreamRawIteration(input));
    });

    it('refuses actions that run into the catalog writes', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const syncs = input.mainCapture.requests.filter(
            ({ operation }) => operation === 'DB_BEGIN_CATALOG_SYNC_APART'
        );
        const background = input.terminal.backgroundProbe;
        const operation = input.terminal.operation;
        const storeTerminalEpochMs =
            input.rendererCapture.probe.storeTerminalEpochMs;
        const firstSyncStart = syncs[0]?.workStartedEpochMs;
        const lastSyncEnd = input.mainCapture.requests
            .filter(
                ({ operation: candidate }) =>
                    candidate === 'DB_END_CATALOG_SYNC_APART'
            )
            .at(-1)?.workEndedEpochMs;
        assert.ok(firstSyncStart);
        assert.ok(lastSyncEnd);
        assert.ok(background);
        assert.ok(operation);
        assert.ok(storeTerminalEpochMs);
        // Held no longer: the actions run while the catalog is written, and
        // end before its last write does — only its first one tells them apart.
        const step = (lastSyncEnd - firstSyncStart) / 12;
        assert.ok(step > 0);
        const samples = uiResult(background).samples.map((sample, index) => {
            const startEpochMs = firstSyncStart + step * (index * 2 + 1);
            const endEpochMs = startEpochMs + step;
            return {
                ...sample,
                endEpochMs,
                latencyMs: step,
                startEpochMs,
            };
        });
        const summary = summarizeXtreamUiActionSamples(samples);

        assert.throws(
            () =>
                assembleXtreamRawIteration({
                    ...input,
                    terminal: {
                        ...input.terminal,
                        backgroundProbe: {
                            ...background,
                            completedEpochMs: samples.at(-1)?.endEpochMs ?? 0,
                            result: {
                                ...summary,
                                dashboardPaintVisibility:
                                    'visible-without-overlay',
                                samples,
                            },
                            startedEpochMs: firstSyncStart,
                        },
                        operation: {
                            ...operation,
                            terminalEpochMs: storeTerminalEpochMs,
                        },
                    },
                }),
            /xtream-iteration-assembly-invalid/
        );
    });

    it('refuses actions that start once the update has synced everything', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const lastSyncEnd = input.mainCapture.requests
            .filter(
                ({ operation }) => operation === 'DB_END_CATALOG_SYNC_APART'
            )
            .at(-1)?.workEndedEpochMs;
        const background = input.terminal.backgroundProbe;
        const storeTerminalEpochMs =
            input.rendererCapture.probe.storeTerminalEpochMs;
        assert.ok(lastSyncEnd);
        assert.ok(background);
        assert.ok(storeTerminalEpochMs);
        // Too late to be « during » the update: nothing left in the main.
        const start = lastSyncEnd + 0.1;
        const step = (storeTerminalEpochMs - start) / 12;
        assert.ok(step > 0);
        const samples = uiResult(background).samples.map((sample, index) => {
            const startEpochMs = start + step * (index * 2 + 1);
            const endEpochMs = startEpochMs + step;
            return {
                ...sample,
                endEpochMs,
                latencyMs: step,
                startEpochMs,
            };
        });
        const summary = summarizeXtreamUiActionSamples(samples);

        assert.throws(
            () =>
                assembleXtreamRawIteration({
                    ...input,
                    terminal: {
                        ...input.terminal,
                        backgroundProbe: {
                            ...background,
                            completedEpochMs: samples.at(-1)?.endEpochMs ?? 0,
                            result: {
                                ...summary,
                                dashboardPaintVisibility:
                                    'visible-without-overlay',
                                samples,
                            },
                            startedEpochMs: start,
                        },
                    },
                }),
            /xtream-iteration-assembly-invalid/
        );
    });

    it('rejects overlapping samples', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const background = input.terminal.backgroundProbe;
        assert.ok(background);
        const samples = uiResult(background).samples.map(
            (sample, index, all) => {
                if (index !== 1) return sample;
                const previous = all[0];
                assert.ok(previous);
                const startEpochMs = previous.endEpochMs - 0.1;
                return {
                    ...sample,
                    latencyMs: sample.endEpochMs - startEpochMs,
                    startEpochMs,
                };
            }
        );
        const summary = summarizeXtreamUiActionSamples(samples);

        assert.throws(
            () =>
                assembleXtreamRawIteration({
                    ...input,
                    terminal: {
                        ...input.terminal,
                        backgroundProbe: {
                            ...background,
                            result: {
                                ...summary,
                                dashboardPaintVisibility:
                                    'visible-without-overlay',
                                samples,
                            },
                        },
                    },
                }),
            /xtream-iteration-assembly-invalid/
        );
    });

    it('rejects a sample after the final refresh store terminal', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const background = input.terminal.backgroundProbe;
        const storeTerminalEpochMs =
            input.rendererCapture.probe.storeTerminalEpochMs;
        assert.ok(background);
        assert.ok(storeTerminalEpochMs);
        const samples = uiResult(background).samples.map(
            (sample, index, all) => {
                if (index !== all.length - 1) return sample;
                const endEpochMs = storeTerminalEpochMs + 0.1;
                return {
                    ...sample,
                    endEpochMs,
                    latencyMs: endEpochMs - sample.startEpochMs,
                };
            }
        );
        const summary = summarizeXtreamUiActionSamples(samples);

        assert.throws(
            () =>
                assembleXtreamRawIteration({
                    ...input,
                    terminal: {
                        ...input.terminal,
                        backgroundProbe: {
                            ...background,
                            completedEpochMs: samples.at(-1)?.endEpochMs ?? 0,
                            result: {
                                ...summary,
                                dashboardPaintVisibility:
                                    'visible-without-overlay',
                                samples,
                            },
                        },
                    },
                }),
            /xtream-iteration-assembly-invalid/
        );
    });
});

// The background-UI fixture builds its probe result from the UI action probe;
// the terminal evidence type erases it to unknown.
function uiResult(background: {
    readonly result: unknown;
}): XtreamUiActionProbeResult {
    return background.result as XtreamUiActionProbeResult;
}
