import {
    getPartialDownloadSize,
    type ReservedPartialDownloadFile,
} from './download-file-path';
import { SlowConnectionError } from './download-slow-relaunch';
import type { DownloadTask, TransferProgress } from './download-task';

/**
 * Log transfer failures by message only: a raw AxiosError dumps its request
 * config, and download URLs can embed portal credentials.
 */
export function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * The response stream ended cleanly before the advertised representation
 * size was reached (e.g. a proxy that caps each response). The partial is
 * valid — the caller must retain it so a retry can continue via Range.
 */
export class TruncatedTransferError extends Error {
    constructor(readonly progress: TransferProgress) {
        super('Transfer ended before the advertised size');
    }
}

export class InterruptedTransferError extends Error {
    constructor(
        readonly progress: TransferProgress,
        networkCode: string,
        /** This app closed a connection that was still receiving. */
        readonly letGo = false
    ) {
        super(
            `DOWNLOAD_NETWORK_INTERRUPTED (${networkCode}): Retry to continue from the saved partial file`
        );
    }
}

/** Idea 131: this app closed it, to ask for the film's end by its one place. */
export class FilmEndAskedError extends Error {
    readonly code = 'ETIMEDOUT';

    constructor() {
        super('Download connection reopened: the player waits for the end');
    }
}

/**
 * An archive that ended before it was whole. Without an announced size, a cut
 * ends the answer cleanly: nothing else tells it from the provider's own end.
 */
export class ArchiveCutError extends Error {}

/**
 * The request that continues a partial got no film: the provider refused it
 * (account full, forbidden, unknown for now), or no answer could be read. That
 * says nothing about the bytes on the disk, so they stay for a later retry.
 */
export class RefusedTransferError extends Error {
    readonly status: number | undefined;

    constructor(
        readonly progress: TransferProgress,
        cause: unknown
    ) {
        const status = answeredStatus(cause);
        super(
            status === undefined
                ? describeError(cause)
                : `DOWNLOAD_REFUSED (${status}): Retry to continue from the saved partial file`
        );
        this.status = status;
    }
}

/** The status of a request the server answered and refused. */
export function answeredStatus(error: unknown): number | undefined {
    return error instanceof RefusedTransferError
        ? error.status
        : (error as { response?: { status?: number } } | null)?.response
              ?.status;
}

/**
 * Mid-transfer codes plus connection-establishment failures: a reconnect
 * attempt against a rebooting host fails before any response, and deleting
 * a multi-gigabyte partial over that would be data loss, not cleanup.
 */
const RETAINABLE_NETWORK_ERROR_CODES = new Set([
    'EAI_AGAIN',
    'ECONNABORTED',
    'ECONNREFUSED',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EPIPE',
    'ETIMEDOUT',
    'ERR_HTTP2_STREAM_CANCEL',
    'ERR_HTTP2_STREAM_ERROR',
    'ERR_STREAM_PREMATURE_CLOSE',
]);

export function getNetworkErrorCode(error: unknown): string {
    return error && typeof error === 'object' && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
}

export function isRetainableNetworkCode(code: string): boolean {
    return RETAINABLE_NETWORK_ERROR_CODES.has(code);
}

/**
 * What the list says of a download that kept nothing. A provider out of reach
 * is told by its code: Node's own words give its address away.
 */
export function describeFailure(error: unknown): string {
    const networkCode = getNetworkErrorCode(error);
    return isRetainableNetworkCode(networkCode)
        ? `DOWNLOAD_UNREACHABLE (${networkCode}): Check the connection, then Retry`
        : describeError(error);
}

/**
 * Null when nothing was on the disk yet, or when the network failed before any
 * answer: an interruption, which {@link toRetainedInterruption} keeps.
 */
export function toRefusedTransfer(
    error: unknown,
    retainedBytes: number,
    totalBytes: number | null | undefined
): RefusedTransferError | null {
    if (
        retainedBytes === 0 ||
        isRetainableNetworkCode(getNetworkErrorCode(error))
    ) {
        return null;
    }
    return new RefusedTransferError(
        {
            bytesDownloaded: retainedBytes,
            // Never N/N: the completed-partial shortcut would finalize it.
            totalBytes:
                totalBytes != null && retainedBytes < totalBytes
                    ? totalBytes
                    : null,
        },
        error
    );
}

/**
 * The answer settles nothing: the film is asked again, the bytes on the disk
 * kept. Its size stays known, or any other file could take its place; never
 * N/N, which would pass for a whole film.
 */
export function toAskAgain(
    task: DownloadTask,
    retainedBytes: number
): TruncatedTransferError {
    if (task.totalBytes === retainedBytes) task.totalBytes = null;
    return new TruncatedTransferError({
        bytesDownloaded: retainedBytes,
        totalBytes: task.totalBytes ?? null,
    });
}

export type RangeNotSatisfiableAction = 'complete' | 'restart' | 'retain';

/**
 * Decides what a 416 answer to a resume request proves. `complete` requires
 * an exact-EOF request with identity proof (If-Range, or the EOF probe that
 * follows a fully verified overlap replay) AND a stated length equal to the
 * partial — a bare length match on a rewound request proves nothing about
 * whose bytes are on disk. `restart` requires a stated total that proves the
 * entity shrank below the requested offset; everything ambiguous or
 * contradictory retains, because deleting bytes is the only unrecoverable
 * outcome.
 */
export function classifyRangeNotSatisfiable(input: {
    confirmedTotal: number | null;
    identityProven: boolean;
    resumeOffset: number;
    retainedOffset: number;
}): RangeNotSatisfiableAction {
    const { confirmedTotal, identityProven, resumeOffset, retainedOffset } =
        input;
    const atExactEof = resumeOffset === retainedOffset;
    if (atExactEof && identityProven && confirmedTotal === retainedOffset) {
        return 'complete';
    }
    if (confirmedTotal === null) {
        // Unsatisfiability alone never proves the entity shrank relative to
        // the retained bytes — the stated length is optional, and a request
        // at the entity's true end always collects a 416. Data safety wins.
        return 'retain';
    }
    if (
        confirmedTotal < resumeOffset ||
        (confirmedTotal === resumeOffset && !atExactEof)
    ) {
        // The stated entity end sits at or below the requested first byte of
        // a REWOUND request: the partial provably extends past the current
        // entity, so the representation changed. (Equality at an exact-EOF
        // request means the opposite — the partial IS the entity — and is
        // handled by the complete/retain branches.)
        return 'restart';
    }
    // Ambiguous or contradictory: an exact-EOF length match without identity
    // proof, or a stated total claiming the rewound range WAS satisfiable.
    return 'retain';
}

/** HTTP 416: the requested Range starts at or past the entity's end. */
export function isRangeNotSatisfiable(error: unknown): boolean {
    return (
        !!error &&
        typeof error === 'object' &&
        'response' in error &&
        (error as { response?: { status?: number } }).response?.status === 416
    );
}

/**
 * A mid-transfer reset, or a request-phase failure (no response, e.g. a
 * refused reconnect), as an interruption that keeps the bytes already on
 * disk. `initialBytes`: where the response started. Returns null when the
 * error or the on-disk state does not justify retention.
 */
export function toRetainedInterruption(
    error: unknown,
    reservation: ReservedPartialDownloadFile,
    totalBytes: number | null | undefined,
    initialBytes = 0
): InterruptedTransferError | null {
    const networkCode = getNetworkErrorCode(error);
    if (!RETAINABLE_NETWORK_ERROR_CODES.has(networkCode)) {
        return null;
    }

    const bytesDownloaded = getPartialDownloadSize(reservation.path);
    if (bytesDownloaded === 0 || bytesDownloaded < initialBytes) {
        return null;
    }
    // Retention needs no further evidence: since overlap verification owns
    // resume correctness, the next attempt can safely prove, resume, or
    // restart over ANY retained partial — deleting bytes is the only
    // unrecoverable outcome. A total the bytes on disk have falsified is
    // persisted as unknown, never as the falsified value, which would let
    // the completed-partial shortcut finalize unverified bytes.
    const known = totalBytes != null && bytesDownloaded < totalBytes;
    return new InterruptedTransferError(
        { bytesDownloaded, totalBytes: known ? totalBytes : null },
        networkCode,
        error instanceof FilmEndAskedError ||
            (error instanceof SlowConnectionError && error.receiving)
    );
}
