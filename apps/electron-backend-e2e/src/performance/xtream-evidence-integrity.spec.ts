/* eslint-disable playwright/expect-expect -- These are Node assertion-based performance contract tests. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    createXtreamIterationDefinitions,
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import { iteration } from './xtream-benchmark-report.fixtures';
import { assertXtreamIterationResult } from './xtream-iteration-validity';
import type { XtreamRawIterationResult } from './xtream-summary-contract';
import {
    validXtreamWorkerRequestIdentity,
    xtreamSourceReceiptToleranceMs,
} from './xtream-worker-request-identity';

test('enforces producer-coherent request identities and source-to-worker chronology', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
    assert.doesNotThrow(() => assertXtreamIterationResult(raw));

    const correlated = request(raw, 'DB_GET_CATEGORIES');
    const nonApplicable = request(raw, 'DB_GET_APP_STATE');
    const requiredOperationId = request(raw, 'DB_SAVE_CONTENT');
    const receivedEpochMs = requireEpoch(correlated.requestReceivedEpochMs);

    assert.equal(
        validXtreamWorkerRequestIdentity({
            ...correlated,
            sourceEpochMs: receivedEpochMs + 0.006,
        }),
        true
    );
    assert.equal(
        validXtreamWorkerRequestIdentity({
            ...correlated,
            sourceEpochMs: receivedEpochMs + 1,
        }),
        false
    );

    assert.equal(nonApplicable.ipcCallId, null);
    assert.equal(nonApplicable.operationId, null);
    assert.equal(
        nonApplicable.operationIdUnavailableReason,
        'preload-performance-marker-not-applicable'
    );
    assert.equal(nonApplicable.sourceEpochMs, null);

    const invalidRequests = [
        replaceRequest(raw, correlated, {
            ipcCallId: null,
            operationIdUnavailableReason:
                'preload-performance-marker-not-applicable',
            sourceEpochMs: null,
        }),
        replaceRequest(raw, nonApplicable, {
            ipcCallId: 900_001,
            operationId: 'forged-operation',
            operationIdUnavailableReason: null,
            sourceEpochMs:
                requireEpoch(nonApplicable.requestReceivedEpochMs) - 1,
        }),
        replaceRequest(raw, requiredOperationId, {
            operationId: null,
            operationIdUnavailableReason:
                'preload-performance-marker-uncorrelated',
        }),
        replaceRequest(raw, correlated, {
            operationId: 'forged-operation',
            operationIdUnavailableReason: null,
        }),
        replaceRequest(raw, correlated, {
            sourceEpochMs: receivedEpochMs + 1,
        }),
    ];

    for (const requests of invalidRequests) {
        assert.throws(
            () => assertXtreamIterationResult(withRequests(raw, requests)),
            /invalid Xtream iteration/
        );
    }
});

test('judges renderer sources on the clock lead the capture measured, and no more', () => {
    // Windows anchors each process's time origin on its own: smokes s33 and
    // s39 of 30 Nov 2026 had every renderer source 1.3 ms past the worker's
    // receipt for a whole import, nothing reversed, and a fixed 1 ms threw
    // the run away. The capture measures that lead (measureRendererClockLead)
    // and judges its markers with it; the worker requests now use the same.
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
    const correlated = request(raw, 'DB_GET_CATEGORIES');
    const receivedEpochMs = requireEpoch(correlated.requestReceivedEpochMs);
    const ahead = { ...correlated, sourceEpochMs: receivedEpochMs + 1.3 };
    const measured = xtreamSourceReceiptToleranceMs(1.25, 0.1);

    assert.equal(measured, 1 + 1.25 + 0.1);
    assert.equal(validXtreamWorkerRequestIdentity(ahead), false);
    assert.equal(validXtreamWorkerRequestIdentity(ahead, measured), true);
    // Past the measured bound (2.35 ms) — not on it: receipt + 2.35 − receipt
    // rounds below 2.35 in floating point.
    assert.equal(
        validXtreamWorkerRequestIdentity(
            { ...correlated, sourceEpochMs: receivedEpochMs + 2.4 },
            measured
        ),
        false
    );
    // A renderer behind the main widens nothing; no bound under 1 ms, and an
    // unreadable clock judges nothing.
    assert.equal(xtreamSourceReceiptToleranceMs(-3, 0), 1);
    assert.equal(validXtreamWorkerRequestIdentity({ ...correlated }, 0.5), false);
    for (const [leadMs, uncertaintyMs] of [
        [Number.NaN, 0],
        [Number.POSITIVE_INFINITY, 0],
        [0, Number.NaN],
        [0, -0.1],
    ] as const) {
        assert.ok(
            Number.isNaN(xtreamSourceReceiptToleranceMs(leadMs, uncertaintyMs))
        );
    }
    assert.equal(
        validXtreamWorkerRequestIdentity({ ...correlated }, Number.NaN),
        false
    );

    // The whole run, judged on the clock its validity carries: the worker
    // receipt 1.3 ms before the source (the fixture's spans sit apart from
    // its worker times, so the source and its spans stay as they are).
    const sourceEpochMs = requireEpoch(correlated.sourceEpochMs);
    const shifted = withRequests(
        raw,
        replaceRequest(raw, correlated, {
            requestReceivedEpochMs: sourceEpochMs - 1.3,
        })
    );
    assert.throws(
        () => assertXtreamIterationResult(shifted),
        /invalid Xtream iteration/
    );
    assert.doesNotThrow(() =>
        assertXtreamIterationResult(withRendererClock(shifted, 1.25, 0.1))
    );
    assert.throws(
        () => assertXtreamIterationResult(withRendererClock(shifted, 0.2, 0)),
        /invalid Xtream iteration/
    );
    for (const [leadMs, uncertaintyMs] of [
        [Number.NaN, 0],
        [0, -0.1],
    ] as const) {
        assert.throws(
            () =>
                assertXtreamIterationResult(
                    withRendererClock(raw, leadMs, uncertaintyMs)
                ),
            /invalid Xtream iteration/
        );
    }
});

test('binds the single playlist delete to its real producer identity', () => {
    // One worker invocation per delete (IPTVnator #1593): the empty NgRx
    // persistence follow-up is gone — the real smoke s30 of 30 Nov 2026.
    const raw = createRaw(XTREAM_SCENARIO_ID.DELETE_LARGE);
    assert.doesNotThrow(() => assertXtreamIterationResult(raw));
    const deletes = raw.databaseWorker.requests.evidence.filter(
        ({ operation }) => operation === 'DB_DELETE_PLAYLIST'
    );
    assert.equal(deletes.length, 1);
    const [populated] = deletes;
    assert.ok(populated?.operationId);
    assert.deepEqual(requestItemCounts(populated), [100_100, 100_101]);

    for (const identity of [
        { operationId: null, operationIdUnavailableReason: null },
        {
            operationId: null,
            operationIdUnavailableReason:
                'preload-performance-marker-uncorrelated',
        },
        { operationId: '', operationIdUnavailableReason: null },
    ] as const) {
        assert.throws(
            () =>
                assertXtreamIterationResult(
                    withRequests(raw, replaceRequest(raw, populated, identity))
                ),
            /invalid Xtream iteration/
        );
    }
});

test('requires producer IPC IDs to preserve per-producer source chronology', () => {
    // Two producer requests in a row: the delete has only one since
    // IPTVnator #1593, so they are the import's first two with an IPC ID.
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
    const [first, second] = raw.databaseWorker.requests.evidence.filter(
        ({ ipcCallId }) => ipcCallId !== null
    );
    assert.ok(first);
    assert.ok(second);
    assert.ok(first.ipcCallId !== null);
    assert.ok(second.ipcCallId !== null);
    assert.ok(first.sourceEpochMs !== null);
    assert.ok(second.sourceEpochMs !== null);
    const laterSourceEpochMs = first.sourceEpochMs + 0.25;
    const chronologicalRequests = raw.databaseWorker.requests.evidence.map(
        (candidate) =>
            candidate === second
                ? { ...candidate, sourceEpochMs: laterSourceEpochMs }
                : candidate
    );
    const chronologicalIpcSpans = raw.phaseCapture.ipcSpans.map((span) =>
        span.ipcCallId === second.ipcCallId
            ? { ...span, sourceEpochMs: laterSourceEpochMs }
            : span
    );
    const swapped = chronologicalRequests.map((candidate) => {
        if (candidate === first) {
            return { ...candidate, ipcCallId: second.ipcCallId };
        }
        return candidate.ipcCallId === second.ipcCallId
            ? { ...candidate, ipcCallId: first.ipcCallId }
            : candidate;
    });
    assert.throws(
        () =>
            assertXtreamIterationResult({
                ...withRequests(raw, swapped),
                phaseCapture: {
                    ...raw.phaseCapture,
                    ipcSpans: chronologicalIpcSpans,
                },
            }),
        /invalid Xtream iteration/
    );
    // Gaps between IPC IDs are allowed: every ID times ten keeps the order.
    const gapped = raw.databaseWorker.requests.evidence.map((candidate) =>
        candidate.ipcCallId === null
            ? candidate
            : { ...candidate, ipcCallId: candidate.ipcCallId * 10 }
    );
    const gappedIpcSpans = raw.phaseCapture.ipcSpans.map((span) => ({
        ...span,
        ipcCallId: span.ipcCallId * 10,
    }));
    assert.doesNotThrow(() =>
        assertXtreamIterationResult({
            ...withRequests(raw, gapped),
            phaseCapture: {
                ...raw.phaseCapture,
                ipcSpans: gappedIpcSpans,
            },
        })
    );

    const tied = raw.databaseWorker.requests.evidence.map((candidate) =>
        candidate === second
            ? { ...candidate, sourceEpochMs: first.sourceEpochMs }
            : candidate
    );
    const tiedIpcSpans = raw.phaseCapture.ipcSpans.map((span) =>
        span.ipcCallId === second.ipcCallId
            ? { ...span, sourceEpochMs: first.sourceEpochMs as number }
            : span
    );
    assert.doesNotThrow(() =>
        assertXtreamIterationResult({
            ...withRequests(raw, tied),
            phaseCapture: {
                ...raw.phaseCapture,
                ipcSpans: tiedIpcSpans,
            },
        })
    );
});

test('does not let caller-owned evidence methods hide a missing populated delete identity', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.DELETE_LARGE);
    const pristine = raw.databaseWorker.requests.evidence;
    const populated = pristine.find(
        (candidate) =>
            candidate.operation === 'DB_DELETE_PLAYLIST' &&
            JSON.stringify(requestItemCounts(candidate)) ===
                JSON.stringify([100_100, 100_101])
    );
    assert.ok(populated);
    const forged = replaceRequest(raw, populated, {
        operationId: null,
        operationIdUnavailableReason: null,
    });
    const invoked: string[] = [];
    for (const method of ['filter', 'flatMap', 'map', 'some'] as const) {
        Object.defineProperty(forged, method, {
            configurable: true,
            value(...args: unknown[]) {
                invoked.push(method);
                return Reflect.apply(Array.prototype[method], pristine, args);
            },
        });
    }

    assert.throws(
        () => assertXtreamIterationResult(withRequests(raw, forged)),
        /invalid Xtream iteration/
    );
    assert.deepEqual(invoked, []);
});

test('requires the database-worker isolate heap to fit inside main-process RSS only', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);

    assert.throws(
        () =>
            assertXtreamIterationResult({
                ...raw,
                databaseWorker: {
                    ...raw.databaseWorker,
                    peakHeapUsedBytes: raw.main.peakRssBytes + 1,
                },
            }),
        /invalid Xtream iteration/
    );
    assert.doesNotThrow(() =>
        assertXtreamIterationResult({
            ...raw,
            databaseWorker: {
                ...raw.databaseWorker,
                peakExternalBytes: raw.main.peakRssBytes + 1,
            },
        })
    );
});

function createRaw(scenarioId: XtreamScenarioId): XtreamRawIterationResult {
    const definition = createXtreamIterationDefinitions(false).find(
        (candidate) => candidate.scenarioId === scenarioId
    );
    assert.ok(definition);
    return iteration(definition, 1);
}

function request(raw: XtreamRawIterationResult, operation: string) {
    const value = raw.databaseWorker.requests.evidence.find(
        (candidate) => candidate.operation === operation
    );
    assert.ok(value);
    return value;
}

function replaceRequest(
    raw: XtreamRawIterationResult,
    target: (typeof raw.databaseWorker.requests.evidence)[number],
    replacement: Partial<typeof target>
) {
    return raw.databaseWorker.requests.evidence.map((candidate) =>
        candidate === target ? { ...candidate, ...replacement } : candidate
    );
}

function withRendererClock(
    raw: XtreamRawIterationResult,
    rendererClockLeadMs: number,
    rendererClockUncertaintyMs: number
): XtreamRawIterationResult {
    return {
        ...raw,
        validity: {
            ...raw.validity,
            rendererClockLeadMs,
            rendererClockUncertaintyMs,
        },
    };
}

function withRequests(
    raw: XtreamRawIterationResult,
    evidence: typeof raw.databaseWorker.requests.evidence
): XtreamRawIterationResult {
    return {
        ...raw,
        databaseWorker: {
            ...raw.databaseWorker,
            requests: { ...raw.databaseWorker.requests, evidence },
        },
    };
}

function requireEpoch(value: number | null): number {
    assert.ok(value !== null);
    return value;
}

function requestItemCounts(
    request: XtreamRawIterationResult['databaseWorker']['requests']['evidence'][number]
): readonly (number | null)[] {
    return request.phaseEvents
        .filter(({ boundary }) => boundary === 'end')
        .map(({ metadata }) => metadata?.itemCount ?? null);
}
