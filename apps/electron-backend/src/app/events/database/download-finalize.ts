import { ArchivePartialReplacedError } from './download-catchup-output';
import {
    finalizePartialDownload,
    removePartialFile,
} from './download-file-finalize';
import { cleanupStoredCatchupPartial } from './download-catchup-removal';
import { NotEnoughSpaceError } from './download-disk-space';
import { DiskWriteError } from './download-disk-write';
import { promoteCatchupDownload } from './download-catchup-completion';
import { recoverCatchupCompletion } from './download-catchup-finalize';
import { writeSubtitlesAfterFilm } from './download-subtitles-store';
import { eq, sql } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import * as schema from '../../database/schema';
import {
    getPartialDownloadPath,
    getPartialDownloadSize,
    type ReservedPartialDownloadFile,
} from './download-file-path';
import type {
    CompletedPartialProgress,
    DownloadsDatabase,
    DownloadTask,
    TransferProgress,
} from './download-task';
import {
    describeError,
    InterruptedTransferError,
    RefusedTransferError,
    TruncatedTransferError,
} from './download-transfer';
import { describeFailure } from './download-transfer-errors';

/**
 * Persistence for a failed startDownload() attempt, after its cancel/pause
 * checkpoints have been ruled out. Chooses between: retaining a recoverable
 * partial for a Range retry, committing an already-finalized file,
 * retaining a completed partial, or the generic delete-partial failure.
 */
export async function handleDownloadFailure(
    db: DownloadsDatabase,
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile | undefined,
    error: unknown
): Promise<void> {
    if (error instanceof NotEnoughSpaceError && reservation) {
        await persistWaitForSpace(db, task, reservation, error);
        return;
    }

    const retained =
        error instanceof TruncatedTransferError ||
        error instanceof InterruptedTransferError ||
        error instanceof RefusedTransferError ||
        error instanceof DiskWriteError
            ? error.progress
            : null;
    if (retained && reservation) {
        // The recoverable partial is retained so a retry can continue the
        // transfer via Range instead of starting over.
        await persistCompletedPartialFailure(
            db,
            task,
            {
                bytesDownloaded: retained.bytesDownloaded,
                filePath: reservation.path,
                totalBytes: retained.totalBytes,
            },
            error
        );
        return;
    }

    const existingCompletedFileProgress =
        await getExistingCompletedFileProgress(task);
    if (existingCompletedFileProgress) {
        if (task.catchup) {
            await cleanupStoredCatchupPartial(db, task.id, task.filePath);
        } else removePartialFile(existingCompletedFileProgress.filePath);
        await persistCompletion(
            db,
            task,
            task.fileName,
            existingCompletedFileProgress.filePath,
            existingCompletedFileProgress.bytesDownloaded,
            existingCompletedFileProgress.totalBytes
        );
        // 4-14: a film found complete on a retry gets its subtitles too
        // (those already beside it are kept, never written over).
        await writeSubtitlesAfterFilm(
            db,
            task,
            existingCompletedFileProgress.filePath
        );
        return;
    }

    const completedPartialProgress = getCompletedPartialProgress(task);
    if (completedPartialProgress) {
        await persistCompletedPartialFailure(
            db,
            task,
            completedPartialProgress,
            error
        );
        return;
    }

    console.error(
        `[Downloads] Error downloading ${task.fileName}:`,
        describeError(error)
    );
    const removed = task.catchup
        ? await cleanupStoredCatchupPartial(db, task.id, task.filePath, true)
        : removePartialFile(task.filePath);
    await db
        .update(schema.downloads)
        .set({
            errorMessage: describeFailure(error),
            filePath:
                task.catchup &&
                !removed &&
                !(error instanceof ArchivePartialReplacedError)
                    ? (task.filePath ?? null)
                    : null,
            resumeValidator: null,
            status: 'failed',
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(schema.downloads.id, task.id));
}

/**
 * Idea 132: paused rather than failed, what is written kept. With nothing
 * written yet, no empty file stays behind and no folder is held to: « Resume »
 * then goes to the folder chosen by that time.
 */
async function persistWaitForSpace(
    db: DownloadsDatabase,
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile,
    error: NotEnoughSpaceError
): Promise<void> {
    console.warn(
        `[Downloads] ${reservation.filename}: ${describeError(error)}`
    );
    const { bytesDownloaded, totalBytes } = error.progress;
    const nothingKept =
        bytesDownloaded === 0 && removePartialFile(reservation.path);
    await db
        .update(schema.downloads)
        .set({
            bytesDownloaded,
            errorMessage: describeError(error),
            fileName: reservation.filename,
            filePath: nothingKept ? null : reservation.path,
            resumeValidator: nothingKept
                ? null
                : (task.resumeValidator ?? null),
            status: 'paused',
            totalBytes,
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(schema.downloads.id, task.id));
}

export async function completeDownloadFromPartial(
    db: DownloadsDatabase,
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile,
    progress: TransferProgress
): Promise<void> {
    let fileSize: number;
    try {
        if (task.catchup) {
            fileSize = await promoteCatchupDownload(
                db,
                task,
                reservation,
                progress
            );
        } else {
            fileSize = await finalizePartialDownload(
                reservation,
                progress.bytesDownloaded
            );
        }
    } catch (error) {
        if (task.cancelRequested || task.pauseRequested) {
            throw error;
        }
        await persistFinalizationFailure(
            db,
            task,
            reservation,
            progress,
            error
        );
        return;
    }

    await persistCompletion(
        db,
        task,
        reservation.filename,
        reservation.path,
        fileSize,
        progress.totalBytes
    );
    // 4-14: the film is complete and recorded first — its subtitles never
    // hold it back, and a cancelled film never leaves one alone.
    await writeSubtitlesAfterFilm(db, task, reservation.path);
}

export async function persistCompletion(
    db: DownloadsDatabase,
    task: DownloadTask,
    fileName: string,
    filePath: string,
    fileSize: number,
    totalBytes: number | null
): Promise<void> {
    console.log(`[Downloads] Completed: ${fileName}`);
    await db
        .update(schema.downloads)
        .set({
            bytesDownloaded: fileSize,
            errorMessage: null,
            fileName,
            filePath,
            resumeValidator: null,
            status: 'completed',
            totalBytes: totalBytes ?? fileSize,
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(schema.downloads.id, task.id));
}

async function persistFinalizationFailure(
    db: DownloadsDatabase,
    task: DownloadTask,
    reservation: ReservedPartialDownloadFile,
    progress: TransferProgress,
    error: unknown
): Promise<void> {
    await persistRetainedPartialFailure(
        db,
        task,
        reservation.filename,
        reservation.path,
        progress,
        error,
        `[Downloads] Error finalizing ${reservation.filename}:`,
        // The transfer itself completed, so its byte count IS the total —
        // recording it lets Retry finalize the proven partial directly.
        true
    );
}

export async function persistCompletedPartialFailure(
    db: DownloadsDatabase,
    task: DownloadTask,
    progress: CompletedPartialProgress,
    error: unknown
): Promise<void> {
    await persistRetainedPartialFailure(
        db,
        task,
        task.fileName,
        progress.filePath,
        progress,
        error,
        `[Downloads] Error downloading ${task.fileName}:`,
        // An interrupted or unverified transfer must keep an unknown total
        // unknown: fabricating one equal to the partial's size would let
        // Retry's completed-partial shortcut finalize unverified bytes
        // without a request.
        false
    );
}

async function persistRetainedPartialFailure(
    db: DownloadsDatabase,
    task: DownloadTask,
    fileName: string,
    filePath: string,
    progress: TransferProgress,
    error: unknown,
    logMessage: string,
    fallbackTotalToBytes: boolean
): Promise<void> {
    console.error(logMessage, describeError(error));
    const totalBytes =
        progress.totalBytes ??
        (fallbackTotalToBytes ? progress.bytesDownloaded : null);
    task.totalBytes = totalBytes;
    await db
        .update(schema.downloads)
        .set({
            bytesDownloaded: progress.bytesDownloaded,
            errorMessage: describeError(error),
            fileName,
            filePath,
            // The task's validator is only ever proven-or-original, so a
            // validator promoted mid-attempt (complete overlap match)
            // survives into manual Retry instead of forcing a re-verify.
            resumeValidator: task.resumeValidator ?? null,
            status: 'failed',
            totalBytes,
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(schema.downloads.id, task.id));
}

export async function getExistingCompletedFileProgress(
    task: DownloadTask
): Promise<CompletedPartialProgress | null> {
    if (task.catchup) return recoverCatchupCompletion(task);
    if (
        !task.filePath ||
        task.totalBytes === null ||
        task.totalBytes === undefined
    ) {
        return null;
    }

    try {
        const fileStats = await stat(task.filePath);
        if (fileStats.size !== task.totalBytes) {
            return null;
        }
        return {
            bytesDownloaded: fileStats.size,
            filePath: task.filePath,
            totalBytes: task.totalBytes,
        };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            console.error('[Downloads] Failed to inspect target file:', error);
        }
        return null;
    }
}

export function getCompletedPartialProgress(
    task: DownloadTask
): CompletedPartialProgress | null {
    if (task.catchup) return null;
    if (
        !task.filePath ||
        task.totalBytes === null ||
        task.totalBytes === undefined
    ) {
        return null;
    }

    if (!existsSync(getPartialDownloadPath(task.filePath))) {
        return null;
    }

    try {
        const bytesDownloaded = getPartialDownloadSize(task.filePath);
        if (bytesDownloaded !== task.totalBytes) {
            return null;
        }
        return {
            bytesDownloaded,
            filePath: task.filePath,
            totalBytes: task.totalBytes,
        };
    } catch (error) {
        console.error('[Downloads] Failed to inspect partial file:', error);
        return null;
    }
}

export {
    getPausedByteCount,
    removePartialFile,
} from './download-file-finalize';
