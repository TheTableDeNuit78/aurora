import type {
    ElectronDownloadFileRemovalMode,
    ElectronDownloadFileSheetKeptReason,
    ElectronDownloadFileSheetResult,
} from '@iptvnator/shared/interfaces';
import { shell } from 'electron';
import { lstat, unlink } from 'node:fs/promises';
import {
    type DeletableDownload,
    type DownloadFileDeletionDeps,
    UNLINK_TIMEOUT_MS,
    checkDeletable,
    deleteDownloadFile,
    readDeletableRows,
    removeFilmSubtitles,
    removeRowAfterFile,
} from './download-file-deletion';
import { redownloadMissingRequest } from './download-redownload';
import { removeDownloadRequest } from './download-removal-requests';
import { broadcastDownloadUpdate } from './download-runtime';

/**
 * S2-15 — the film sheet's « ⋯ » (C118, Hugo, 24 Nov 2026: « F4 oui »,
 * « F5 oui », « au choix corbeille ou définitif ; rien n'est effacé si
 * Windows refuse la corbeille »):
 * - « Supprimer du disque »: one finished file to the recycle bin, or erased
 *   for good, then its row — after every check « Retirer du disque » makes
 *   (`checkDeletable`);
 * - « Retélécharger »: the file on the disk to the recycle bin, its row kept,
 *   then the film queued again by the « fichier absent » path
 *   (`redownloadMissingRequest`). The old Aurora wrote over the file; here it
 *   can still be restored if the provider fails.
 * A recycle bin that refuses is never followed by an erase (the old Aurora's
 * D29: Electron's `trashItem` « Rejects if there was an error »).
 */

export interface SheetDiskDeps extends DownloadFileDeletionDeps {
    /** Electron's `shell.trashItem`. */
    readonly trash: (path: string) => Promise<void>;
}

function codeOf(error: unknown): string | undefined {
    return (error as NodeJS.ErrnoException | null)?.code;
}

type TrashOutcome = 'done' | 'trash-refused' | 'timeout' | 'failed';

/**
 * Moves a checked file to the recycle bin; never erases it. A bin that says
 * yes must have taken it: the file is looked for at its place afterwards.
 */
export async function boundedTrash(
    path: string,
    deps: Pick<SheetDiskDeps, 'trash' | 'lstat' | 'timeoutMs'>
): Promise<TrashOutcome> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let settled: 'moved' | 'trash-refused' | 'timeout';
    try {
        settled = await Promise.race([
            deps.trash(path).then(
                () => 'moved' as const,
                () => 'trash-refused' as const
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
    if (settled !== 'moved') return settled;
    try {
        await deps.lstat(path);
        return 'trash-refused';
    } catch (error) {
        return codeOf(error) === 'ENOENT' ? 'done' : 'failed';
    }
}

function kept(
    reason: ElectronDownloadFileSheetKeptReason
): ElectronDownloadFileSheetResult {
    return { outcome: 'kept', reason };
}

/** « Supprimer du disque », one file; never throws. */
export async function removeSheetFile(
    row: DeletableDownload | undefined,
    id: number,
    mode: ElectronDownloadFileRemovalMode,
    deps: SheetDiskDeps
): Promise<ElectronDownloadFileSheetResult> {
    if (mode === 'permanent') {
        const result = await deleteDownloadFile(row, id, deps);
        // `=== false`: the main compiles without strictNullChecks, where a
        // bare `!` does not narrow the union.
        if (result.deleted === false) return kept(result.reason);
        return result.rowKept
            ? { outcome: 'removed', mode, bytes: result.bytes, rowKept: true }
            : { outcome: 'removed', mode, bytes: result.bytes };
    }
    const checked = await checkDeletable(row, deps);
    if (typeof checked === 'string') return kept(checked);
    const trashed = await boundedTrash(checked.path, deps);
    if (trashed !== 'done') return kept(trashed);
    // 4-14: its subtitles go to the bin with it.
    await removeFilmSubtitles(row, checked.path, {
        ...deps,
        remove: deps.trash,
    });
    return (await removeRowAfterFile(id, deps))
        ? { outcome: 'removed', mode, bytes: checked.size }
        : { outcome: 'removed', mode, bytes: checked.size, rowKept: true };
}

/**
 * « Retélécharger », one file; never throws. The row stays: once the file is
 * in the recycle bin, the « fichier absent » path queues it again.
 */
export async function redownloadSheetFile(
    row: DeletableDownload | undefined,
    id: number,
    deps: Pick<SheetDiskDeps, 'trash' | 'lstat' | 'timeoutMs'>,
    requeue: (id: number) => Promise<{
        success: boolean;
        recovered?: boolean;
        error?: string;
    }>,
    fileWent: () => void = () => undefined
): Promise<ElectronDownloadFileSheetResult> {
    const checked = await checkDeletable(row, deps);
    if (typeof checked === 'string') return kept(checked);
    const trashed = await boundedTrash(checked.path, deps);
    if (trashed !== 'done') return kept(trashed);
    // 4-14: its subtitles to the bin too — the new film writes them afresh
    // (never over a file that is there).
    await removeFilmSubtitles(row, checked.path, {
        ...deps,
        remove: deps.trash,
    });
    fileWent();
    try {
        const result = await requeue(id);
        return result.success && !result.recovered
            ? { outcome: 'requeued' }
            : { outcome: 'requeue-failed', error: result.error };
    } catch (error) {
        return {
            outcome: 'requeue-failed',
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

function wantedId(id: unknown): number | null {
    return typeof id === 'number' && Number.isSafeInteger(id) ? id : null;
}

function realDisk(): SheetDiskDeps {
    return {
        lstat,
        unlink,
        removeRow: removeDownloadRequest,
        trash: (path) => shell.trashItem(path),
    };
}

/**
 * The IPC `DOWNLOADS_REMOVE_FILE`. `id` and `mode` come from the renderer:
 * a whole number, and one of the two modes, or nothing is touched.
 */
export async function removeDownloadFileRequest(
    id: unknown,
    mode: unknown
): Promise<ElectronDownloadFileSheetResult> {
    const wanted = wantedId(id);
    if (wanted === null) return kept('not-found');
    if (mode !== 'trash' && mode !== 'permanent') return kept('failed');
    const rows = await readDeletableRows([wanted]);
    const result = await removeSheetFile(
        rows.get(wanted),
        wanted,
        mode,
        realDisk()
    );
    // A row kept after its file went must show « fichier absent » now.
    if (result.outcome === 'removed') broadcastDownloadUpdate();
    return result;
}

/** The IPC `DOWNLOADS_REDOWNLOAD_FILE`. */
export async function redownloadDownloadFileRequest(
    id: unknown
): Promise<ElectronDownloadFileSheetResult> {
    const wanted = wantedId(id);
    if (wanted === null) return kept('not-found');
    const rows = await readDeletableRows([wanted]);
    return redownloadSheetFile(
        rows.get(wanted),
        wanted,
        realDisk(),
        redownloadMissingRequest,
        broadcastDownloadUpdate
    );
}
