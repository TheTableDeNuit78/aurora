import type { ArchiveFileIdentity } from './download-catchup-output';
import type { CatchupDownloadMetadata } from '@iptvnator/shared/interfaces';
import type { getDatabase } from '../../database/connection';
import type { FilmEnd } from '../../services/local-film/local-film.server';
import type { SlowRelaunchState } from './download-slow-relaunch';

export type DownloadsDatabase = Awaited<ReturnType<typeof getDatabase>>;

export interface TransferProgress {
    bytesDownloaded: number;
    totalBytes: number | null;
}

export interface CompletedPartialProgress extends TransferProgress {
    filePath: string;
}

export interface DownloadTask {
    catchup?: CatchupDownloadMetadata;
    catchupPartialIdentity?: ArchiveFileIdentity;
    catchupExpectedPartialIdentity?: ArchiveFileIdentity;
    catchupCommitStarted?: boolean;
    catchupFinalized?: {
        filePath: string;
        identity: ArchiveFileIdentity;
        size: number;
    };
    id: number;
    url: string;
    fileName: string;
    directory: string;
    headers?: Record<string, string>;
    cancelRequested?: boolean;
    pauseRequested?: boolean;
    abortController?: AbortController;
    filePath?: string | null;
    totalBytes?: number | null;
    /** ETag/Last-Modified of the entity the partial belongs to (If-Range). */
    resumeValidator?: string | null;
    /**
     * Times this task discarded its partial and rewrote from byte zero
     * (overlap mismatch, shrunk entity, 416, or a server that ignored
     * Range). The reconnect loop reads it to open a fresh progress epoch —
     * an explicit signal, because a rebuild that happens to land near the
     * previous attempt's byte count is indistinguishable from a stall by
     * byte comparison alone.
     */
    transferRestarts?: number;
    // The previous attempt verified the complete overlap of an indeterminate
    // range and appended nothing: the partial may already BE the complete
    // unknown-length entity. The next attempt requests the byte AFTER the
    // partial so a compliant 416 (Content-Range `bytes */N`) can confirm
    // completion, which the ordinary rewound request can never observe.
    // One-shot; consumed at the start of the next attempt.
    probeEof?: boolean;
    /** R6 (E3): this download's connection relaunches, once it relaunched one. */
    slowRelaunch?: SlowRelaunchState;
    /**
     * 4-22: the server of the current response can resume it with `Range`
     * (a 206, or `Accept-Ranges: bytes`). Unknown until a response came.
     */
    rangeResumable?: boolean;
    /**
     * 4-22: it steps aside for a download put first — stopped like a pause,
     * then written as waiting and queued again, to resume where it was.
     */
    yieldRequested?: boolean;
    /** His film has the account's place: nothing is open (`download-place.ts`). */
    waitsForPlace?: boolean;
    /**
     * The account's place is this download's, since the film came and until
     * somebody has it: lost, it is noted then (`download-place.ts`).
     */
    hasPlace?: boolean;
    /** Idea 131: the player waits for the film from this byte on (`download-film-end.ts`). */
    endAsked?: number;
    /** Its last bytes, fetched ahead; void once `transferRestarts` moved on. */
    filmEnd?: FilmEnd & { readonly restarts: number };
    /** Closes the running answer, for that end to be asked. */
    reopen?: () => void;
}

/** The database wrote no row: it is gone, or no longer in the state asked. */
export function hasNoChanges(result: unknown): boolean {
    return (
        typeof result === 'object' &&
        result !== null &&
        'changes' in result &&
        (result as { changes: number }).changes === 0
    );
}

export function requestDownloadCancellation(task: DownloadTask): boolean {
    if (task.catchupCommitStarted) return false;
    task.cancelRequested = true;
    task.abortController?.abort();
    return true;
}

export function requestDownloadPause(task: DownloadTask): boolean {
    if (task.catchupCommitStarted) return false;
    // A pause asked while it steps aside wins: it stays paused.
    task.yieldRequested = false;
    task.pauseRequested = true;
    task.abortController?.abort();
    return true;
}

/**
 * 4-22 (C553 A, question 2): a running download steps aside only when its
 * server can resume it — never an archive (it starts over), never one
 * already stopping or committing. One that waits for the account's place has
 * nothing open to lose.
 */
export function canDownloadYield(task: DownloadTask): boolean {
    return (
        !task.catchup &&
        !task.catchupCommitStarted &&
        !task.cancelRequested &&
        !task.pauseRequested &&
        (task.rangeResumable === true || task.waitsForPlace === true)
    );
}

export function requestDownloadYield(task: DownloadTask): boolean {
    if (!canDownloadYield(task)) return false;
    task.yieldRequested = true;
    task.pauseRequested = true;
    task.abortController?.abort();
    return true;
}
