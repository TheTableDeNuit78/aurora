import {
    WORKER_PERFORMANCE_INVALID_REASON,
    armWorkerPerformanceCapture,
    executeWithWorkerPerformanceCapture,
    registerDatabaseWorkerPerformanceCapture,
    releaseDatabaseWorkerPerformanceCapture,
    startWorkerPerformanceCapture,
    type WorkerPerformanceCapture,
} from './worker-performance-capture';
import type { WorkerPerformanceCaptureRuntime } from './worker-performance-capture.model';
import { DEFAULT_WORKER_PERFORMANCE_RUNTIME } from './worker-performance-capture.runtime';
import { createFakeRuntime } from './worker-performance-capture.test-harness';

const PROFILING_ENV = 'IPTVNATOR_PERF_WORKER_PROFILING';

const BLOCK_DURATION_MS = 20;
const HELD_UP_MS = 60;
const REAL_TIMER_TEST_TIMEOUT_MS = 30_000;

function holdUpTheProcess(durationMs: number): void {
    const startedAt = performance.now();
    while (performance.now() - startedAt < durationMs) {
        // Nothing else runs meanwhile, as on a machine that is too busy.
    }
}

describe('worker performance capture concurrency and real timers', () => {
    const originalProfilingValue = process.env[PROFILING_ENV];

    afterEach(() => {
        if (originalProfilingValue === undefined) {
            delete process.env[PROFILING_ENV];
        } else {
            process.env[PROFILING_ENV] = originalProfilingValue;
        }
    });

    it('fails every overlapping database request capture closed without serializing execution', async () => {
        const activeCaptures = new Set<WorkerPerformanceCapture>();
        const firstHarness = createFakeRuntime();
        const secondHarness = createFakeRuntime();
        const first = startWorkerPerformanceCapture({
            enabled: true,
            runtime: firstHarness.runtime,
        });
        const second = startWorkerPerformanceCapture({
            enabled: true,
            runtime: secondHarness.runtime,
        });
        registerDatabaseWorkerPerformanceCapture(activeCaptures, first);
        registerDatabaseWorkerPerformanceCapture(activeCaptures, second);
        await Promise.all([
            armWorkerPerformanceCapture(first),
            armWorkerPerformanceCapture(second),
        ]);

        const [firstExecution, secondExecution] = await Promise.all([
            executeWithWorkerPerformanceCapture(first, async () => 'first'),
            executeWithWorkerPerformanceCapture(second, async () => 'second'),
        ]);
        releaseDatabaseWorkerPerformanceCapture(activeCaptures, first);
        releaseDatabaseWorkerPerformanceCapture(activeCaptures, second);

        for (const execution of [firstExecution, secondExecution]) {
            expect(execution.performance).toMatchObject({
                eventLoopDelay: null,
                eventLoopDelayUnavailableReason:
                    WORKER_PERFORMANCE_INVALID_REASON.OVERLAPPING_DATABASE_WORKER_REQUESTS,
                eventLoopUtilization: null,
                eventLoopUtilizationUnavailableReason:
                    WORKER_PERFORMANCE_INVALID_REASON.OVERLAPPING_DATABASE_WORKER_REQUESTS,
                histogramFlushedEpochMs: null,
                invalidReason:
                    WORKER_PERFORMANCE_INVALID_REASON.OVERLAPPING_DATABASE_WORKER_REQUESTS,
                threadCpuSystemMicros: null,
                threadCpuUnavailableReason:
                    WORKER_PERFORMANCE_INVALID_REASON.OVERLAPPING_DATABASE_WORKER_REQUESTS,
                threadCpuUserMicros: null,
            });
        }
        expect(firstExecution.result).toBe('first');
        expect(secondExecution.result).toBe('second');
        expect(activeCaptures.size).toBe(0);
    });

    it.each<[string, WorkerPerformanceCaptureRuntime | undefined]>([
        ['', undefined],
        [
            ', the process held up past the deadline at each poll',
            {
                ...DEFAULT_WORKER_PERFORMANCE_RUNTIME,
                scheduleTimeout: (callback, delayMs) => {
                    DEFAULT_WORKER_PERFORMANCE_RUNTIME.scheduleTimeout(
                        callback,
                        delayMs
                    );
                    holdUpTheProcess(HELD_UP_MS);
                },
            },
        ],
    ])(
        'measures a real 20ms event-loop block through condition-based arming%s',
        async (_when, runtime) => {
            process.env[PROFILING_ENV] = '1';
            // Another timer already waiting: Node's come before the histogram's.
            setTimeout(() => undefined, 1);

            // No `enabled` override: the env variable is the opt-in under test.
            const capture = startWorkerPerformanceCapture({ runtime });

            expect(capture).not.toBeNull();

            await armWorkerPerformanceCapture(capture);
            const execution = await executeWithWorkerPerformanceCapture(
                capture,
                // This deliberate block is the behavior under measurement.
                async () => holdUpTheProcess(BLOCK_DURATION_MS)
            );

            expect(execution.success).toBe(true);
            expect(execution.performance?.invalidReason).toBeNull();
            expect(
                execution.performance?.eventLoopDelayUnavailableReason
            ).toBeNull();
            expect(
                execution.performance?.histogramFlushedEpochMs
            ).not.toBeNull();
            expect(
                execution.performance?.eventLoopDelay?.maxMs
            ).toBeGreaterThan(10);
        },
        REAL_TIMER_TEST_TIMEOUT_MS
    );
});
