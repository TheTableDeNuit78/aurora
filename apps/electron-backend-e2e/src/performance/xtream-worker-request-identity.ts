import { isPositiveSafeInteger } from './xtream-exact-schema';

const SOURCE_RECEIPT_CLOCK_SKEW_TOLERANCE_MS = 1;

/**
 * How far a renderer source may run past the worker's receipt: 1 ms, plus the
 * renderer's measured lead over the main clock and its uncertainty — the
 * bound the capture judged its preload markers with
 * (xtream-ipc-marker-events.ts, acceptPreload). The worker shares the main
 * clock (118 real runs, 30 Nov 2026); the renderer anchors its own: smokes
 * s33 and s39 of that day had it 1.3 ms ahead for a whole launch, nothing
 * reversed, and a fixed 1 ms refused 2 of the 69 complete import captures.
 */
export function xtreamSourceReceiptToleranceMs(
    rendererClockLeadMs: number,
    rendererClockUncertaintyMs: number
): number {
    if (
        !Number.isFinite(rendererClockLeadMs) ||
        !Number.isFinite(rendererClockUncertaintyMs) ||
        rendererClockUncertaintyMs < 0
    ) {
        return Number.NaN;
    }
    return (
        SOURCE_RECEIPT_CLOCK_SKEW_TOLERANCE_MS +
        Math.max(0, rendererClockLeadMs) +
        rendererClockUncertaintyMs
    );
}

export const XTREAM_WORKER_REQUEST_IDENTITY_KIND = {
    LEGACY_PRELOAD: 'legacy-preload',
    NOT_APPLICABLE: 'not-applicable',
    PRODUCER_IPC: 'producer-ipc',
    PRODUCER_OPERATION: 'producer-operation',
} as const;

export type XtreamWorkerRequestIdentityKind =
    (typeof XTREAM_WORKER_REQUEST_IDENTITY_KIND)[keyof typeof XTREAM_WORKER_REQUEST_IDENTITY_KIND];

const PRODUCER_OPERATION_ID_OPERATIONS = new Set([
    'DB_DELETE_PLAYLIST',
    'DB_DELETE_XTREAM_CONTENT',
    'DB_RESTORE_XTREAM_USER_DATA',
    'DB_SAVE_CONTENT',
]);
const PRODUCER_IPC_OPERATIONS = new Set([
    'DB_GET_CATEGORIES',
    'DB_GET_CONTENT',
    'DB_SAVE_CATEGORIES',
    'DB_SEARCH_CONTENT',
]);
const LEGACY_PRELOAD_OPERATIONS = new Set([
    'DB_GET_APP_PLAYLIST',
    'DB_UPSERT_APP_PLAYLIST',
]);

export function xtreamWorkerRequestIdentityKind(
    operation: string
): XtreamWorkerRequestIdentityKind {
    if (PRODUCER_OPERATION_ID_OPERATIONS.has(operation)) {
        return XTREAM_WORKER_REQUEST_IDENTITY_KIND.PRODUCER_OPERATION;
    }
    if (PRODUCER_IPC_OPERATIONS.has(operation)) {
        return XTREAM_WORKER_REQUEST_IDENTITY_KIND.PRODUCER_IPC;
    }
    if (LEGACY_PRELOAD_OPERATIONS.has(operation)) {
        return XTREAM_WORKER_REQUEST_IDENTITY_KIND.LEGACY_PRELOAD;
    }
    return XTREAM_WORKER_REQUEST_IDENTITY_KIND.NOT_APPLICABLE;
}

export function validXtreamWorkerRequestIdentity(
    value: Record<string, unknown>,
    sourceReceiptToleranceMs: number = SOURCE_RECEIPT_CLOCK_SKEW_TOLERANCE_MS
): boolean {
    const operation = value['operation'];
    if (typeof operation !== 'string') return false;
    const kind = xtreamWorkerRequestIdentityKind(operation);
    if (kind === XTREAM_WORKER_REQUEST_IDENTITY_KIND.NOT_APPLICABLE) {
        return (
            value['ipcCallId'] === null &&
            value['sourceEpochMs'] === null &&
            value['operationId'] === null &&
            value['operationIdUnavailableReason'] ===
                'preload-performance-marker-not-applicable'
        );
    }
    if (!hasOrderedIpcIdentity(value, sourceReceiptToleranceMs)) return false;
    if (kind === XTREAM_WORKER_REQUEST_IDENTITY_KIND.PRODUCER_OPERATION) {
        // The delete is one worker invocation with its operation ID: the NgRx
        // persistence follow-up without one is gone (IPTVnator #1593).
        return (
            nonEmptyString(value['operationId']) &&
            value['operationIdUnavailableReason'] === null
        );
    }
    if (kind === XTREAM_WORKER_REQUEST_IDENTITY_KIND.PRODUCER_IPC) {
        return (
            value['operationId'] === null &&
            value['operationIdUnavailableReason'] === null
        );
    }
    return nonEmptyString(value['operationId'])
        ? value['operationIdUnavailableReason'] === null
        : value['operationId'] === null &&
              value['operationIdUnavailableReason'] ===
                  'preload-performance-marker-uncorrelated';
}

function hasOrderedIpcIdentity(
    value: Record<string, unknown>,
    sourceReceiptToleranceMs: number
): boolean {
    const sourceEpochMs = value['sourceEpochMs'];
    const requestReceivedEpochMs = value['requestReceivedEpochMs'];
    const responseEpochMs = value['responseEpochMs'];
    return (
        Number.isFinite(sourceReceiptToleranceMs) &&
        sourceReceiptToleranceMs >= SOURCE_RECEIPT_CLOCK_SKEW_TOLERANCE_MS &&
        isPositiveSafeInteger(value['ipcCallId']) &&
        isFinitePositive(sourceEpochMs) &&
        isFiniteNonNegative(requestReceivedEpochMs) &&
        isFiniteNonNegative(responseEpochMs) &&
        sourceEpochMs - requestReceivedEpochMs < sourceReceiptToleranceMs &&
        requestReceivedEpochMs <= responseEpochMs
    );
}

function isFinitePositive(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function nonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}
