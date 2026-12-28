import type {
    ElectronDownloadFileKeptReason,
    ElectronDownloadFoundFile,
} from '@iptvnator/shared/interfaces';
import { and, eq, ne } from 'drizzle-orm';
import { lstat } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { broadcastDownloadUpdate } from './download-broadcast';
import { readArchiveFinalizations } from './download-catchup-journal';
import {
    type DeletableDownload,
    readDeletableRows,
} from './download-file-deletion';
import { isDownloadMediaFile } from './download-media-file';
import { isPathClaimed } from './download-path-claimed';
import type { MovedFile } from './download-relocate-journal';
import { filesAt, pointRowAt } from './download-relocate-row';

/**
 * « Retrouver… » (idea 145): a finished download whose file was
 * moved outside the app is shown its new place, in Windows' own dialog. The
 * files that had left the same folder with it, a whole season most often, are
 * found by the same gesture. Nothing on the disk is touched.
 */

/** Windows' dialog, for the file at that old path; null when it was closed. */
export type ChooseLostFile = (oldPath: string) => Promise<string | null>;

/** A finished download, and the place its row gives its file. */
type FinishedDownload = DeletableDownload & { readonly filePath: string };

function isFinished(row: DeletableDownload): row is FinishedDownload {
    return row.status === 'completed' && Boolean(row.filePath);
}

/** `id` comes from the page: a whole number, or nothing is looked for. */
export async function findFileRequest(
    id: unknown,
    chooseFile: ChooseLostFile
): Promise<ElectronDownloadFoundFile> {
    try {
        const row = Number.isSafeInteger(id)
            ? (await readDeletableRows([id as number])).get(id as number)
            : undefined;
        if (!row) return { outcome: 'refused', reason: 'not-found' };
        if (!isFinished(row))
            return { outcome: 'refused', reason: 'not-finished' };
        if (row.busy) return { outcome: 'refused', reason: 'busy' };

        const chosen = await chooseFile(row.filePath);
        if (!chosen) return { outcome: 'canceled' };
        const reason = await adopt(row, chosen);
        if (reason) return { outcome: 'refused', reason };
        const count = 1 + (await adoptNeighbours(row, dirname(chosen)));
        broadcastDownloadUpdate();
        return { outcome: 'found', count };
    } catch (error) {
        console.error('[Downloads] The file could not be found again:', error);
        return { outcome: 'unavailable' };
    }
}

/** Null once the row says `path`; else why that file is not its own. */
async function adopt(
    row: FinishedDownload,
    path: string
): Promise<ElectronDownloadFileKeptReason | null> {
    if (!isDownloadMediaFile(path)) return 'not-media';
    const stats = await lstat(path).catch(() => null);
    if (!stats) return 'missing';
    if (!stats.isFile()) return 'not-a-file';
    const size = await recordedSize(row);
    if (size === null) return 'size-unknown';
    if (stats.size !== size) return 'size-changed';
    if (await isPathClaimed(path, row.id)) return 'shared-path';

    const [film, ...subtitles] = filesAt(
        { path: row.filePath, size },
        row.subtitles ?? [],
        path
    );
    const beside: MovedFile[] = [];
    for (const subtitle of subtitles) {
        const there = await lstat(subtitle.to).catch(() => null);
        if (there?.isFile() && there.size === subtitle.bytes)
            beside.push(subtitle);
    }
    await pointRowAt(row.id, [film, ...beside]);
    return null;
}

/** A TV archive's size is in its journal, read here without its lost file. */
async function recordedSize(row: DeletableDownload): Promise<number | null> {
    if (row.expectedBytes !== null) return row.expectedBytes;
    const proofs = await readArchiveFinalizations(await getDatabase(), [
        row.id,
    ]);
    const proof = proofs.get(row.id);
    return proof && proof.phase !== 'transfer' ? proof.size : null;
}

/**
 * The other lost files of the same old folder that are beside the found one,
 * under their own name and with their own size. One that cannot be taken is
 * left as it is: its own button is still there.
 */
async function adoptNeighbours(
    found: FinishedDownload,
    folder: string
): Promise<number> {
    const oldFolder = dirname(found.filePath);
    const db = await getDatabase();
    const others = await db
        .select({
            id: schema.downloads.id,
            filePath: schema.downloads.filePath,
        })
        .from(schema.downloads)
        .where(
            and(
                eq(schema.downloads.status, 'completed'),
                ne(schema.downloads.id, found.id)
            )
        );
    const ids = others
        .filter(
            ({ filePath }) =>
                filePath && relative(oldFolder, dirname(filePath)) === ''
        )
        .map(({ id }) => id);
    let count = 0;
    for (const row of (await readDeletableRows(ids)).values()) {
        if (!isFinished(row) || row.busy || !(await isGone(row.filePath)))
            continue;
        const refused = await adopt(
            row,
            join(folder, basename(row.filePath))
        ).catch(() => 'failed');
        if (!refused) count++;
    }
    return count;
}

/** Said by the disk itself: a drive unplugged says so too. */
async function isGone(path: string): Promise<boolean> {
    return lstat(path).then(
        () => false,
        (error: NodeJS.ErrnoException) => error.code === 'ENOENT'
    );
}
