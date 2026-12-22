import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { WorkerRequestPerformanceMetrics } from './m3u-refresh-cancellation-contract';
import type { XtreamIpcAttributionSpan } from './xtream-phase-attribution';
import {
    assertXtreamIpcWorkerIdentityBinding,
    xtreamWorkerOperationForIpcMethod,
} from './xtream-ipc-worker-identity-binding';

function call(
    ipcCallId: number,
    sourceEpochMs: number
): XtreamIpcAttributionSpan {
    return {
        boundary: 'request',
        correlationId: `search-${ipcCallId}`,
        endEpochMs: sourceEpochMs + 1,
        ipcCallId,
        method: 'dbSearchContent',
        outcome: 'success',
        sourceEpochMs,
        startEpochMs: sourceEpochMs + 0.5,
    };
}

function searchRequest(
    ipcCallId: number,
    sourceEpochMs: number
): WorkerRequestPerformanceMetrics {
    // Only the identity fields the binding reads.
    return {
        ipcCallId,
        operation: 'DB_SEARCH_CONTENT',
        sourceEpochMs,
    } as unknown as WorkerRequestPerformanceMetrics;
}

describe('Xtream IPC worker identity binding', () => {
    it('binds Aurora’s search call to its worker request, and only to it (R5-e2e-banc-fond, real smoke s47)', () => {
        assert.equal(
            xtreamWorkerOperationForIpcMethod('dbSearchContent'),
            'DB_SEARCH_CONTENT'
        );
        assert.doesNotThrow(() =>
            assertXtreamIpcWorkerIdentityBinding(
                [call(7, 100)],
                [searchRequest(7, 100)]
            )
        );
        // Another source time, another call, no worker request, or a worker
        // request no call explains: refused.
        for (const [spans, requests] of [
            [[call(7, 100)], [searchRequest(7, 101)]],
            [[call(7, 100)], [searchRequest(8, 100)]],
            [[call(7, 100)], []],
            [[], [searchRequest(7, 100)]],
        ] as const) {
            assert.throws(
                () => assertXtreamIpcWorkerIdentityBinding(spans, requests),
                /invalid Xtream IPC worker identity binding/
            );
        }
    });
});
