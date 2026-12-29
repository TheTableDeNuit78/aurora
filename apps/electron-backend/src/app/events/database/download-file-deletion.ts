import type {
    ElectronDownloadFileDeletion,
    ElectronDownloadFileDeletionResult,
    ElectronDownloadFileKeptReason,
} from '@iptvnator/shared/interfaces';
import { and, inArray, ne, sql } from 'drizzle-orm';
import { lstat, unlink } from 'node:fs/promises';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import {
    readArchiveFinalizations,
    verifiedArchiveSize,
} from './download-catchup-journal';
import { isDownloadMediaFile } from './download-media-file';
import { isFileOnTheWay } from './download-relocate-journal';
import { removeDownloadRequest } from './download-removal-requests';
import {
    decodeDownloadSubtitles,
    removeWrittenSubtitles,
    type WrittenDownloadSubtitle,
} from './download-subtitles-record';
import {
    broadcastDownloadUpdate,
    hasRuntimeDownload,
    isDownloadCommitting,
} from './download-runtime';

/**
 * « Retirer du disque » (C66 3 B, Hugo, 18 Nov 2026 at 12:55: « une fonction
 * neuve qui efface les fichiers choisis »). IPTVnator's « Remove » keeps the
 * file on the disk; this one deletes it, then takes the row out the way
 * IPTVnator does (`removeDownloadRequest`). A file is only deleted when all of
 * this holds, else it is kept and the reason said:
 * - the row exists, its download is finished (`completed`) and nothing runs
 *   for it (no retry, no re-download, no finalization);
 * - its path is a media file that no other download nor recording claims
 *   (compared without case: Windows paths ignore it);
 * - on the disk it is a plain file — not a link, not a folder — of the size
 *   the download recorded (a file replaced since is somebody else's);
 * - the delete ends within `UNLINK_TIMEOUT_MS` (a hung network drive must not
 *   hold the button) and without EBUSY/EPERM (a file open in a player).
 * The file goes first, the row after: if the row cannot go, it stays and shows
 * « fichier absent » — nothing is lost.
 */

/** A 50 GB file on a slow disk unlinks well under this; a hung share never. */
export const UNLINK_TIMEOUT_MS = 10_000;

// The renderer reads the same shapes (`window.electron.downloadsDeleteFiles`).
export type DownloadFileKeptReason = ElectronDownloadFileKeptReason;
export type DownloadFileDeletion = ElectronDownloadFileDeletion;
export interface DownloadFileDeletionResult extends ElectronDownloadFileDeletionResult {
    readonly success: true;
}

export interface DeletableDownload {
    readonly id: number;
    readonly status: string;
    readonly filePath: string | null;
    /** The size the download recorded; null when it never knew it. */
    readonly expectedBytes: number | null;
    /** True when another download or a recording claims the same path. */
    readonly shared: boolean;
    /** True while a retry, a re-download or a finalization runs for it. */
    readonly busy: boolean;
    /** 4-14: the subtitles written beside it, which leave with it. */
    readonly subtitles?: readonly WrittenDownloadSubtitle[];
}

export interface DownloadFileDeletionDeps {
    readonly lstat: (path: string) => Promise<{
        isFile(): boolean;
        isSymbolicLink(): boolean;
        size: number;
    }>;
    readonly unlink: (path: string) => Promise<void>;
    readonly removeRow: (id: number) => Promise<{ success: boolean }>;
    readonly timeoutMs?: number;
}

function codeOf(error: unknown): string | undefined {
    return (error as NodeJS.ErrnoException | null)?.code;
}

async function boundedUnlink(
    path: string,
    deps: DownloadFileDeletionDeps
): Promise<'done' | DownloadFileKeptReason> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            deps.unlink(path).then(
                () => 'done' as const,
                (error: unknown) => {
                    const code = codeOf(error);
                    if (code === 'ENOENT') return 'missing' as const;
                    if (
                        code === 'EBUSY' ||
                        code === 'EPERM' ||
                        code === 'EACCES'
                    )
                        return 'in-use' as const;
                    return 'failed' as const;
                }
            ),
            new Promise<'timeout'>((resolve) => {
                deadline = setTimeout(
                    () => resolve('timeout'),
                    deps.timeoutMs ?? UNLINK_TIMEOUT_MS
                );
            }),
        ]);
    } finally {
        if (deadline !== undefined) clearTimeout(deadline);
    }
}

/** A file every check let through: its path, and its size on the disk. */
export interface CheckedDownloadFile {
    readonly path: string;
    readonly size: number;
}

/**
 * Every check before a file may leave the disk, in order; never throws. The
 * sheet's « Supprimer du disque » and « Retélécharger » (S2-15) pass through
 * the very same ones.
 */
export async function checkDeletable(
    row: DeletableDownload | undefined,
    deps: Pick<DownloadFileDeletionDeps, 'lstat'>
): Promise<CheckedDownloadFile | DownloadFileKeptReason> {
    if (!row) return 'not-found';
    if (row.status !== 'completed' || !row.filePath) return 'not-finished';
    if (row.busy) return 'busy';
    if (!isDownloadMediaFile(row.filePath)) return 'not-media';
    if (row.shared) return 'shared-path';
    if (row.expectedBytes === null || row.expectedBytes <= 0)
        return 'size-unknown';
    let size: number;
    try {
        const stats = await deps.lstat(row.filePath);
        if (stats.isSymbolicLink() || !stats.isFile()) return 'not-a-file';
        size = stats.size;
    } catch (error) {
        return codeOf(error) === 'ENOENT' ? 'missing' : 'failed';
    }
    if (size !== row.expectedBytes) return 'size-changed';
    return { path: row.filePath, size };
}

/** The row after its file went; false when it could not go. */
export async function removeRowAfterFile(
    id: number,
    deps: Pick<DownloadFileDeletionDeps, 'removeRow'>
): Promise<boolean> {
    try {
        return (await deps.removeRow(id)).success;
    } catch {
        return false;
    }
}

/**
 * 4-14: once the film left the disk (erased, or to the recycle bin with
 * `remove` = the bin), the subtitles written for it follow, each checked and
 * bounded (`removeWrittenSubtitles`); never throws, never keeps the film's
 * outcome from being told.
 */
export async function removeFilmSubtitles(
    row: DeletableDownload | undefined,
    filmPath: string,
    deps: Pick<DownloadFileDeletionDeps, 'lstat' | 'timeoutMs'> & {
        readonly remove: (path: string) => Promise<void>;
    }
): Promise<number> {
    if (!row?.subtitles?.length) return 0;
    return removeWrittenSubtitles(filmPath, row.subtitles, {
        lstat: deps.lstat,
        unlink: deps.remove,
        timeoutMs: deps.timeoutMs ?? UNLINK_TIMEOUT_MS,
    });
}

/** One file, every check, in order; never throws. */
export async function deleteDownloadFile(
    row: DeletableDownload | undefined,
    id: number,
    deps: DownloadFileDeletionDeps
): Promise<DownloadFileDeletion> {
    const kept = (reason: DownloadFileKeptReason): DownloadFileDeletion => ({
        id,
        deleted: false,
        reason,
    });
    const checked = await checkDeletable(row, deps);
    if (typeof checked === 'string') return kept(checked);
    const { path, size } = checked;
    const unlinked = await boundedUnlink(path, deps);
    if (unlinked !== 'done') return kept(unlinked);
    await removeFilmSubtitles(row, path, { ...deps, remove: deps.unlink });
    return (await removeRowAfterFile(id, deps))
        ? { id, deleted: true, bytes: size }
        : { id, deleted: true, bytes: size, rowKept: true };
}

/** Each id once, one after the other: two deletes never race on a disk. */
export async function deleteDownloadFiles(
    ids: readonly number[],
    rows: ReadonlyMap<number, DeletableDownload>,
    deps: DownloadFileDeletionDeps
): Promise<DownloadFileDeletionResult> {
    const results: DownloadFileDeletion[] = [];
    let freedBytes = 0;
    for (const id of new Set(ids)) {
        const result = await deleteDownloadFile(rows.get(id), id, deps);
        if (result.deleted) freedBytes += result.bytes;
        results.push(result);
    }
    return { success: true, results, freedBytes };
}

function positiveOrNull(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;
}

/**
 * The IPC `DOWNLOADS_DELETE_FILES`: reads the rows, then deletes. `ids` comes
 * from the renderer: only whole numbers are taken.
 */
export async function deleteDownloadFilesRequest(
    ids: unknown
): Promise<DownloadFileDeletionResult> {
    const wanted = Array.isArray(ids)
        ? [...new Set(ids)].filter((id): id is number =>
              Number.isSafeInteger(id)
          )
        : [];
    const rows = await readDeletableRows(wanted);
    const result = await deleteDownloadFiles(wanted, rows, {
        lstat,
        unlink,
        removeRow: removeDownloadRequest,
    });
    // A row kept after its file went must show « fichier absent » now.
    if (result.freedBytes > 0) broadcastDownloadUpdate();
    return result;
}

/**
 * What the checks need of each wanted row: its state, its path, the size it
 * recorded, whether another download or a recording claims the same path,
 * and whether something runs for it now.
 */
export async function readDeletableRows(
    wanted: readonly number[]
): Promise<Map<number, DeletableDownload>> {
    const db = await getDatabase();
    const found =
        wanted.length === 0
            ? []
            : await db
                  .select({
                      id: schema.downloads.id,
                      status: schema.downloads.status,
                      filePath: schema.downloads.filePath,
                      contentType: schema.downloads.contentType,
                      bytesDownloaded: schema.downloads.bytesDownloaded,
                      totalBytes: schema.downloads.totalBytes,
                      subtitles: schema.downloads.subtitles,
                  })
                  .from(schema.downloads)
                  .where(inArray(schema.downloads.id, [...wanted]));
    const proofs = await readArchiveFinalizations(
        db,
        found.filter((row) => row.contentType === 'catchup').map((r) => r.id)
    );
    const rows = new Map<number, DeletableDownload>();
    for (const row of found) {
        const shared = row.filePath
            ? await isPathClaimed(row.filePath, row.id)
            : false;
        rows.set(row.id, {
            id: row.id,
            status: row.status,
            filePath: row.filePath,
            // A TV archive's true size is its journal's, not the counter's.
            expectedBytes:
                row.contentType === 'catchup'
                    ? verifiedArchiveSize(row.filePath, proofs.get(row.id))
                    : (positiveOrNull(row.bytesDownloaded) ??
                      positiveOrNull(row.totalBytes)),
            shared,
            busy:
                hasRuntimeDownload(row.id) ||
                isDownloadCommitting(row.id) ||
                isFileOnTheWay(row.id),
            subtitles: decodeDownloadSubtitles(row.subtitles).written,
        });
    }
    return rows;
}

/** Another download, or a recording, says this file is its own. */
export async function isPathClaimed(
    path: string,
    exceptId: number
): Promise<boolean> {
    const db = await getDatabase();
    // Both sides through SQLite's lower(): it folds ASCII only, so a JS
    // toLowerCase() on one side would miss « É » == « É ».
    const [otherDownload] = await db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .where(
            and(
                sql`lower(${schema.downloads.filePath}) = lower(${path})`,
                ne(schema.downloads.id, exceptId)
            )
        )
        .limit(1);
    if (otherDownload) return true;
    const [recording] = await db
        .select({ id: schema.recordings.id })
        .from(schema.recordings)
        .where(sql`lower(${schema.recordings.filePath}) = lower(${path})`)
        .limit(1);
    return Boolean(recording);
}
