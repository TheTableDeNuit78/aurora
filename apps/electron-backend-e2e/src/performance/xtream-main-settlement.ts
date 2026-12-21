import {
    expectedXtreamWorkerRequestInventory,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import type {
    XtreamMainCaptureOperationOutcomeKind,
    XtreamMainCaptureStatus,
} from './m3u-refresh-main-capture';

interface ExpectedOutcome {
    readonly count: number;
    readonly outcome: Exclude<XtreamMainCaptureOperationOutcomeKind, 'pending'>;
}

/**
 * `setAside`: operations judged apart, absent from both the expectation and
 * the status passed in (the follow-up reads of an update in place, which
 * `xtream-benchmark-iteration-support.ts` waits for on their own).
 */
export function isXtreamMainCaptureSettled(
    status: XtreamMainCaptureStatus,
    scenarioId: XtreamScenarioId,
    setAside: ReadonlySet<string> = new Set()
): boolean {
    try {
        assertCaptureBoundary(status);
        const expected = expectedOutcomes(scenarioId);
        for (const operation of setAside) expected.delete(operation);
        const observed = new Map<
            string,
            { error: number; pending: number; success: number }
        >();
        for (const entry of status.operationOutcomes) {
            const expectation = expected.get(entry.operation);
            if (!expectation) invalid(`unexpected ${entry.operation}`);
            const counts = observed.get(entry.operation) ?? {
                error: 0,
                pending: 0,
                success: 0,
            };
            if (counts[entry.outcome] !== 0) {
                invalid(`repeated ${entry.operation} ${entry.outcome}`);
            }
            counts[entry.outcome] = entry.count;
            if (
                counts.error + counts.pending + counts.success >
                    expectation.count ||
                (expectation.outcome === 'success' && counts.error > 0) ||
                (expectation.outcome === 'error' && counts.success > 0)
            ) {
                invalid(`over ${entry.operation} (${expectation.count})`);
            }
            observed.set(entry.operation, counts);
        }
        for (const active of status.activeOperations) {
            if (!expected.has(active.operation)) {
                invalid(`unexpected active ${active.operation}`);
            }
        }
        if (
            status.databaseWorkerCount === 0 ||
            status.activeOperations.length > 0
        ) {
            return false;
        }
        for (const [operation, expectation] of expected) {
            const counts = observed.get(operation);
            if (
                !counts ||
                counts.pending !== 0 ||
                counts[expectation.outcome] !== expectation.count ||
                counts.error + counts.success !== expectation.count
            ) {
                return false;
            }
        }
        return observed.size === expected.size;
    } catch (error) {
        const reason =
            error instanceof Error &&
            error.message.startsWith(`${INVALID}: `)
                ? error.message.slice(INVALID.length + 2)
                : error instanceof Error && error.message === INVALID
                  ? 'boundary'
                  : 'unreadable status';
        // Operation names and counts only: they say which inventory the app
        // really ran when the benchmark's expectation drifts from it.
        throw new Error(
            `${INVALID}: ${reason} | seen ${describeOutcomes(status)}`
        );
    }
}

const INVALID = 'xtream-main-settlement-invalid';

/**
 * Operation names and counts only, sorted: what the main process ran, for a
 * refusal to name when the benchmark's expectation drifts from the app.
 */
export function describeXtreamMainCaptureOutcomes(
    status: XtreamMainCaptureStatus
): string {
    return describeOutcomes(status);
}

function describeOutcomes(status: XtreamMainCaptureStatus): string {
    try {
        return [
            ...status.operationOutcomes.map(
                ({ count, operation, outcome }) =>
                    `${operation}:${outcome}=${count}`
            ),
            ...status.activeOperations.map(
                ({ operation }) => `${operation}:active`
            ),
        ]
            .sort()
            .join(',');
    } catch {
        return '?';
    }
}

function expectedOutcomes(
    scenarioId: XtreamScenarioId
): Map<string, ExpectedOutcome> {
    const expected = new Map<string, ExpectedOutcome>();
    for (const entry of expectedXtreamWorkerRequestInventory(scenarioId)) {
        if (expected.has(entry.operation)) invalid();
        expected.set(entry.operation, {
            count: entry.count,
            outcome: entry.success ? 'success' : 'error',
        });
    }
    return expected;
}

function assertCaptureBoundary(status: XtreamMainCaptureStatus): void {
    const broken = [
        ['active', !status.active],
        ['cutoffPhase', status.cutoffPhase !== 'active'],
        ['measurementPhase', status.measurementPhase !== 'measuring'],
        [
            'measurementStartedEpochMs',
            typeof status.measurementStartedEpochMs !== 'number' ||
                !Number.isFinite(status.measurementStartedEpochMs) ||
                status.measurementStartedEpochMs <
                    status.captureStartedEpochMs,
        ],
        [
            `invalidReasons[${status.invalidReasons.join(';')}]`,
            status.invalidReasons.length !== 0,
        ],
        ['lateDatabaseRequestCount', status.lateDatabaseRequestCount !== 0],
        ['lateEventCount', status.lateEventCount !== 0],
        ['databaseWorkerCount', status.databaseWorkerCount > 1],
        ['playlistRefreshWorkerCount', status.playlistRefreshWorkerCount !== 0],
        [
            'captureGeneration',
            !Number.isSafeInteger(status.captureGeneration) ||
                status.captureGeneration <= 0,
        ],
    ] as const;
    const fields = broken.filter(([, isBroken]) => isBroken);
    if (fields.length > 0) {
        invalid(`boundary ${fields.map(([field]) => field).join(',')}`);
    }
}

function invalid(reason?: string): never {
    throw new Error(reason ? `${INVALID}: ${reason}` : INVALID);
}
