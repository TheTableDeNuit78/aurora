import { ArchiveRecoveryRequiredError } from './download-catchup-capture';
import { and, eq, inArray } from 'drizzle-orm';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import {
    readArchiveFinalizations,
    verifiedArchiveSize,
    recordArchiveCleanupPath,
} from './download-catchup-journal';
import { removeJournaledCatchupPartial } from './download-catchup-removal';
import {
    type DownloadLstat,
    isAvailableDownloadFile,
} from './download-file-availability';
import {
    askDisk,
    askDiskOfDownload,
    filesOfDownload,
} from './download-disk-asleep';
import { removePartialDownloadFile } from './download-file-path';
import { isPartialClaimed } from './download-path-claimed';
import {
    broadcastDownloadUpdate,
    isDownloadCommitting,
    hasRuntimeDownload,
    prepareArchiveRemoval,
    removeDownloadFromRuntime,
} from './download-runtime';

const removablePartialStatuses = new Set([
    'queued',
    'paused',
    'completed',
    'failed',
    'canceled',
]);

/**
 * C214 a (Hugo, 29 Nov 2026 at 20:41): a finished download whose file is on
 * the disk stays in « Sur le disque » until « Retirer du disque » deletes the
 * file. « Effacer les échoués » skips it here, in the main, since it clears
 * every row at once; a single row's removal is asked by the page only for a
 * row that is no file on the disk (`downloads.component.ts`, its spec « removes
 * a finished file on the disk from the disk »), and the TV archive's removal
 * keeps its journal checks (`xtream-catchup-timezone.e2e.ts`).
 */
export function isFinishedFileOnDisk(
    row: { readonly status: string; readonly filePath?: string | null },
    lstat?: DownloadLstat
): boolean {
    return (
        row.status === 'completed' &&
        isAvailableDownloadFile(row.filePath, lstat)
    );
}

export async function removeDownloadRequest(downloadId: number) {
    try {
        if (!(await prepareArchiveRemoval(downloadId)))
            return {
                success: false,
                error: 'Download is completing; try again shortly',
            };
        console.log('[Downloads] Remove download:', downloadId);
        const db = await getDatabase();
        await askDiskOfDownload(db, downloadId);
        const rows = await db
            .select({
                filePath: schema.downloads.filePath,
                contentType: schema.downloads.contentType,
                status: schema.downloads.status,
            })
            .from(schema.downloads)
            .where(eq(schema.downloads.id, downloadId))
            .limit(1);
        const row = rows[0];
        const proof =
            row?.contentType === 'catchup'
                ? (await readArchiveFinalizations(db, [downloadId])).get(
                      downloadId
                  )
                : undefined;
        // Its film erased, its name was free: the `.part` may be another's.
        const pieceOfAnother =
            !!row?.filePath &&
            row.contentType !== 'catchup' &&
            (await isPartialClaimed(row.filePath, [downloadId]));
        if (
            isDownloadCommitting(downloadId) ||
            (row?.contentType === 'catchup' && hasRuntimeDownload(downloadId))
        )
            return {
                success: false,
                error: 'Download is completing; try again shortly',
            };
        // A settled archive can still say downloading when its cancellation
        // status write failed. Its journal must be drained before row deletion.
        if (
            row?.filePath &&
            (row.contentType === 'catchup' ||
                removablePartialStatuses.has(row.status))
        ) {
            try {
                if (row.contentType === 'catchup')
                    removeJournaledCatchupPartial(
                        row.filePath,
                        proof,
                        (path, kind) => {
                            if (proof)
                                recordArchiveCleanupPath(
                                    db,
                                    downloadId,
                                    proof,
                                    path,
                                    kind
                                );
                        },
                        row.status !== 'completed' &&
                            verifiedArchiveSize(row.filePath, proof) === null
                    );
                else if (!pieceOfAnother)
                    removePartialDownloadFile(row.filePath);
            } catch (cleanupError) {
                // Keep the row (and its runtime entry) so the .part is never
                // orphaned, but answer with a structured failure the UI can
                // surface instead of an opaque IPC rejection. Retrying the
                // remove re-attempts the deletion.
                console.error(
                    '[Downloads] Failed to delete partial file on remove:',
                    row.filePath,
                    cleanupError
                );
                return {
                    error: 'Could not delete the partial file',
                    ...(cleanupError instanceof ArchiveRecoveryRequiredError
                        ? { recoveryPath: cleanupError.recoveryPath }
                        : {}),
                    success: false,
                };
            }
        }
        if (removeDownloadFromRuntime(downloadId) === false)
            return {
                success: false,
                error: 'Download is completing; try again shortly',
            };
        await db
            .delete(schema.downloads)
            .where(eq(schema.downloads.id, downloadId));
        broadcastDownloadUpdate();
        return { success: true };
    } catch (error) {
        console.error('[Downloads] Error removing download:', error);
        throw error;
    }
}

/**
 * Among the films that leave, those whose name a download that stays has taken:
 * the `.part` is that one's. Between two that leave, it goes with them. A TV
 * archive's journal already says whose piece it is.
 */
async function readPiecesOfOthers(
    leaving: readonly {
        contentType: string;
        filePath: string | null;
        id: number;
    }[]
): Promise<ReadonlySet<number>> {
    const films = leaving.filter((row) => row.contentType !== 'catchup');
    const filmIds = films.map((row) => row.id);
    const found = new Set<number>();
    for (const { filePath, id } of films)
        if (filePath && (await isPartialClaimed(filePath, filmIds)))
            found.add(id);
    return found;
}

export async function clearCompletedDownloadsRequest(playlistId?: string) {
    try {
        const db = await getDatabase();
        const terminalStatus = inArray(schema.downloads.status, [
            'completed',
            'failed',
            'canceled',
        ]);
        const terminalFilter = playlistId
            ? and(eq(schema.downloads.playlistId, playlistId), terminalStatus)
            : terminalStatus;
        const files = await db
            .select({ filePath: schema.downloads.filePath })
            .from(schema.downloads)
            .where(terminalFilter);
        await askDisk(files.flatMap((row) => filesOfDownload(row.filePath)));
        const rows = await db
            .select({
                id: schema.downloads.id,
                filePath: schema.downloads.filePath,
                contentType: schema.downloads.contentType,
                status: schema.downloads.status,
            })
            .from(schema.downloads)
            .where(terminalFilter);
        const proofs = await readArchiveFinalizations(
            db,
            rows
                .filter((row) => row.contentType === 'catchup')
                .map((row) => row.id)
        );
        const downloadIdsToDelete: number[] = [];
        let recoveryPath: string | undefined;
        // « Effacer les échoués » (C214 a): a file on the disk stays.
        const leaving = rows.filter(
            (row) => !hasRuntimeDownload(row.id) && !isFinishedFileOnDisk(row)
        );
        const piecesOfOthers = await readPiecesOfOthers(leaving);
        for (const row of leaving) {
            if (hasRuntimeDownload(row.id)) continue;
            if (row.filePath && removablePartialStatuses.has(row.status)) {
                try {
                    if (row.contentType === 'catchup')
                        removeJournaledCatchupPartial(
                            row.filePath,
                            proofs.get(row.id),
                            (path, kind) => {
                                const proof = proofs.get(row.id);
                                if (proof)
                                    recordArchiveCleanupPath(
                                        db,
                                        row.id,
                                        proof,
                                        path,
                                        kind
                                    );
                            },
                            row.status !== 'completed' &&
                                verifiedArchiveSize(
                                    row.filePath,
                                    proofs.get(row.id)
                                ) === null
                        );
                    else if (!piecesOfOthers.has(row.id))
                        removePartialDownloadFile(row.filePath);
                } catch (error) {
                    if (error instanceof ArchiveRecoveryRequiredError)
                        recoveryPath ??= error.recoveryPath;
                    console.error(
                        '[Downloads] Retaining download after partial cleanup failed:',
                        error
                    );
                    continue;
                }
            }
            downloadIdsToDelete.push(row.id);
        }
        if (downloadIdsToDelete.length > 0) {
            await db
                .delete(schema.downloads)
                .where(
                    and(
                        terminalFilter,
                        inArray(schema.downloads.id, downloadIdsToDelete)
                    )
                );
            broadcastDownloadUpdate();
        }
        return recoveryPath
            ? { success: false, recoveryPath }
            : { success: true };
    } catch (error) {
        console.error('[Downloads] Error clearing completed:', error);
        throw error;
    }
}
