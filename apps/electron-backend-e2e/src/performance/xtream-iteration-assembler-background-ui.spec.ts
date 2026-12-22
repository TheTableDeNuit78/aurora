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
    // main process syncs films, live and series in turn, nothing is deleted
    // first; the actions run while it syncs and end before « … is up to
    // date. » (the store terminal).
    it('binds samples to the update in place, from the first sync to « up to date »', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const syncs = input.mainCapture.requests.filter(
            ({ operation }) => operation === 'DB_SYNC_XTREAM_CATALOG'
        );
        const background = input.terminal.backgroundProbe;
        const operation = input.terminal.operation;
        const storeTerminalEpochMs =
            input.rendererCapture.probe.storeTerminalEpochMs;
        const firstSyncStart = syncs[0]?.workStartedEpochMs;
        assert.equal(syncs.length, 3);
        assert.ok(firstSyncStart);
        assert.ok(background);
        assert.ok(operation);
        assert.ok(storeTerminalEpochMs);
        assert.equal(
            input.mainCapture.requests.some(
                ({ operation: candidate }) =>
                    candidate === 'DB_DELETE_XTREAM_CONTENT'
            ),
            false
        );
        // The last actions may end after the last sync, while the account
        // poster is still busy, but never after « up to date ».
        const step = (storeTerminalEpochMs - firstSyncStart) / 12;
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
        assert.ok(
            Number(samples.at(-1)?.endEpochMs) >
                Number(syncs.at(-1)?.workEndedEpochMs)
        );

        assert.doesNotThrow(() =>
            assembleXtreamRawIteration({
                ...input,
                terminal: {
                    ...input.terminal,
                    backgroundProbe: {
                        ...background,
                        completedEpochMs: samples.at(-1)?.endEpochMs ?? 0,
                        result: {
                            ...summary,
                            dashboardPaintVisibility: 'visible-without-overlay',
                            samples,
                        },
                        startedEpochMs: firstSyncStart,
                    },
                    operation: {
                        ...operation,
                        terminalEpochMs: storeTerminalEpochMs,
                    },
                },
            })
        );
    });

    it('refuses actions that start once the update has synced everything', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const lastSyncEnd = input.mainCapture.requests
            .filter(({ operation }) => operation === 'DB_SYNC_XTREAM_CATALOG')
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
