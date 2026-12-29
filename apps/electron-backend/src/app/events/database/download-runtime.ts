import { cleanupArchiveCapture } from './download-catchup-capture';
import { reserveTarget } from './download-runtime-reservation';
import {
    clearArchiveFinalization,
    readArchiveFinalizations,
} from './download-catchup-journal';
import { cleanupStoredCatchupPartial } from './download-catchup-removal';
import {
    persistCancellation,
    persistPause,
    persistQueuedCancellation,
} from './download-runtime-persistence';
import { transferCatchupToPartialFile } from './download-catchup-transfer';
import { eq, sql } from 'drizzle-orm';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { broadcastDownloadUpdate } from './download-broadcast';
import {
    askDisk,
    askDiskOfDownload,
    filesOfDownload,
} from './download-disk-asleep';
import type { ReservedPartialDownloadFile } from './download-file-path';
import {
    completeDownloadFromPartial,
    getCompletedPartialProgress,
    handleDownloadFailure,
    removePartialFile,
} from './download-finalize';
import {
    forgetGame,
    isGameUnderWay,
    runsDuringGame,
    tellWaitsForGame,
} from './download-game';
import { followRowAddress, leavePlace, waitForHisFilm } from './download-place';
import { transferWithReconnects } from './download-reconnect';
import { readQueueOrder, RUNNING_QUEUE_POSITION } from './download-queue-order';
import {
    hasNoChanges,
    requestDownloadCancellation,
    requestDownloadPause,
    requestDownloadYield,
    type DownloadsDatabase,
    type DownloadTask,
} from './download-task';
import { describeError } from './download-transfer';
import { basename, dirname, join } from 'node:path';

export { broadcastDownloadUpdate, setMainWindow } from './download-broadcast';

const downloadQueue: DownloadTask[] = [];
let activeDownload: DownloadTask | null = null;
/** 4-22: the next start is being read from the database's order. */
let choosingNext = false;
/** Idea 148: asked meanwhile, what it found may have changed. */
let chooseAgain = false;
const settlementWaiters = new Map<number, Array<() => void>>();

export function enqueueDownload(task: DownloadTask): void {
    // A duplicate id (e.g. two rapid Resume clicks racing the status
    // refresh) must not produce two transfers for the same row.
    if (
        activeDownload?.id === task.id ||
        downloadQueue.some((queued) => queued.id === task.id)
    ) {
        return;
    }

    downloadQueue.push(task);
    broadcastDownloadUpdate();
    void processQueue();
}

/** One runs or waits its turn: the account's place is the downloads'. */
export function hasDownloadsUnderWay(): boolean {
    return activeDownload !== null || choosingNext || downloadQueue.length > 0;
}

export async function pauseDownload(downloadId: number): Promise<boolean> {
    if (activeDownload?.id === downloadId) {
        return requestDownloadPause(activeDownload);
    }

    const queueIndex = downloadQueue.findIndex(
        (task) => task.id === downloadId
    );
    if (queueIndex === -1) {
        return false;
    }

    downloadQueue.splice(queueIndex, 1);
    const db = await getDatabase();
    await db
        .update(schema.downloads)
        .set({
            errorMessage: null,
            status: 'paused',
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(schema.downloads.id, downloadId));
    broadcastDownloadUpdate();
    return true;
}

export async function cancelDownload(downloadId: number): Promise<boolean> {
    if (activeDownload?.id === downloadId) {
        return requestDownloadCancellation(activeDownload);
    }

    const queueIndex = downloadQueue.findIndex(
        (task) => task.id === downloadId
    );
    if (queueIndex !== -1) {
        const [queuedTask] = downloadQueue.splice(queueIndex, 1);
        const db = await getDatabase();
        // Out of the queue already: nothing starts it meanwhile.
        await askDisk(filesOfDownload(queuedTask?.filePath));
        const removed = queuedTask?.catchup
            ? await cleanupStoredCatchupPartial(
                  db,
                  downloadId,
                  queuedTask.filePath,
                  true
              )
            : removePartialFile(queuedTask?.filePath);
        await persistQueuedCancellation(
            db,
            downloadId,
            removed ? null : (queuedTask?.filePath ?? null)
        );
        broadcastDownloadUpdate();
        return true;
    }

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
    const item = rows[0];
    if (item?.status !== 'paused') {
        return false;
    }

    const removed =
        item.contentType === 'catchup'
            ? await cleanupStoredCatchupPartial(
                  db,
                  downloadId,
                  item.filePath,
                  true
              )
            : removePartialFile(item.filePath);
    await persistQueuedCancellation(
        db,
        downloadId,
        removed ? null : item.filePath
    );
    broadcastDownloadUpdate();
    return true;
}

/** Keep the journal row until an accepted active cancellation has settled. */
export async function prepareArchiveRemoval(
    downloadId: number
): Promise<boolean> {
    if (activeDownload?.id === downloadId && activeDownload.catchup) {
        if (!requestDownloadCancellation(activeDownload)) return false;
        await new Promise<void>((resolve) => {
            const waiters = settlementWaiters.get(downloadId) ?? [];
            waiters.push(resolve);
            settlementWaiters.set(downloadId, waiters);
        });
    } else if (
        downloadQueue.some((task) => task.id === downloadId && task.catchup)
    ) {
        await cancelDownload(downloadId);
    }
    return true;
}

export function hasRuntimeDownload(downloadId: number): boolean {
    return (
        activeDownload?.id === downloadId ||
        downloadQueue.some((task) => task.id === downloadId)
    );
}

/** Idea 131: the download writing `filePath` right now. */
export function runningDownloadOf(filePath: string): DownloadTask | null {
    return activeDownload?.filePath === filePath ? activeDownload : null;
}

export function isDownloadCommitting(downloadId: number): boolean {
    return (
        activeDownload?.id === downloadId &&
        !!activeDownload.catchupCommitStarted
    );
}

export function removeDownloadFromRuntime(downloadId: number): boolean {
    if (activeDownload?.id === downloadId) {
        if (!requestDownloadCancellation(activeDownload)) return false;
    }

    const queueIndex = downloadQueue.findIndex(
        (task) => task.id === downloadId
    );
    if (queueIndex !== -1) {
        downloadQueue.splice(queueIndex, 1);
    }
    return true;
}

/**
 * 4-22 (C553 A, question 2): the running download steps aside for
 * `downloadId`, put first, when its server can resume it; otherwise it
 * finishes and `downloadId` starts right after. `activeId` is null when
 * nothing else runs.
 */
export function yieldActiveDownloadTo(downloadId: number): {
    activeId: number | null;
    yielded: boolean;
} {
    if (!activeDownload || activeDownload.id === downloadId) {
        // Idea 148: all of them may be waiting for the end of a game.
        void processQueue();
        return { activeId: null, yielded: false };
    }
    return {
        activeId: activeDownload.id,
        yielded: requestDownloadYield(activeDownload),
    };
}

/**
 * Idea 148: told at each look while he plays, then once he is done. A server
 * that has not answered yet does not say whether it resumes: asked again at
 * the next look. A replay, which would start over, goes on to its end.
 */
export function holdDownloads(gameRuns: boolean): void {
    if (!gameRuns) {
        void forgetGame().then(processQueue);
    } else if (activeDownload) {
        if (!runsDuringGame(activeDownload))
            requestDownloadYield(activeDownload);
    } else if (downloadQueue.some(runsDuringGame)) {
        // The film he watches waits for its next bytes.
        void processQueue();
    }
}

/**
 * 4-22: the queued task first in the database's order — the list's order —,
 * instead of the first arrived. Without a readable order, the first arrived.
 * None while he plays (idea 148), but those `runsDuringGame` lets go on.
 */
async function takeNextQueued(): Promise<DownloadTask | undefined> {
    let order: number[];
    try {
        order = await readQueueOrder(
            await getDatabase(),
            downloadQueue.map((task) => task.id)
        );
    } catch {
        order = [];
    }
    const gameRuns = await isGameUnderWay();
    // Read after the waits: a pause or a cancel may have taken one meanwhile.
    const ready = gameRuns
        ? downloadQueue.filter(runsDuringGame)
        : downloadQueue;
    const nextId = order.find((id) => ready.some((task) => task.id === id));
    const next = ready.find((task) => task.id === nextId) ?? ready[0];
    if (next) downloadQueue.splice(downloadQueue.indexOf(next), 1);
    // Not waited for: until it is active, a pause would not find `next`.
    if (gameRuns && downloadQueue.length > 0)
        void tellWaitsForGame(downloadQueue.map((task) => task.id));
    return next;
}

async function processQueue(): Promise<void> {
    if (activeDownload || downloadQueue.length === 0) {
        return;
    }
    if (choosingNext) {
        chooseAgain = true;
        return;
    }

    choosingNext = true;
    let task: DownloadTask | undefined;
    try {
        do {
            chooseAgain = false;
            task = await takeNextQueued();
        } while (!task && chooseAgain);
    } finally {
        choosingNext = false;
    }
    // Empty, or waiting for the end of a game (`holdDownloads`).
    if (!task) return;

    activeDownload = task;
    try {
        await startDownload(task);
    } catch (error) {
        console.error(
            `[Downloads] Unhandled error for ${task.fileName}:`,
            describeError(error)
        );
        finishTask(task);
    }
}

/**
 * A pause keeps the partial and the row paused. A download stepping aside
 * (4-22) is written waiting, then queued again as a resume would rebuild it
 * from its row (`download-resume-requests.ts`): its place, just behind the one
 * put first, was written before it stopped.
 */
async function settlePause(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<void> {
    if (!task.yieldRequested) {
        await persistPause(db, task);
        return;
    }
    await persistPause(db, task, 'queued');
    const filePath = task.filePath ?? null;
    downloadQueue.push({
        directory: filePath ? dirname(filePath) : task.directory,
        fileName: filePath ? basename(filePath) : task.fileName,
        filePath,
        headers: task.headers,
        id: task.id,
        resumeValidator: task.resumeValidator ?? null,
        totalBytes: task.totalBytes ?? null,
        url: task.url,
    });
}

/**
 * `true` once a pause or a cancel asked meanwhile is written. The address
 * first: a pause or a failure would write the validator of the former one
 * beside the new, and the subtitles would be asked at the former.
 */
async function settleStop(
    db: DownloadsDatabase,
    task: DownloadTask
): Promise<boolean> {
    await followRowAddress(db, task);
    if (task.cancelRequested) await persistCancellation(db, task);
    else if (task.pauseRequested) await settlePause(db, task);
    else return false;
    return true;
}

function finishTask(task: DownloadTask): void {
    if (activeDownload === task) {
        activeDownload = null;
    }
    for (const resolve of settlementWaiters.get(task.id) ?? []) resolve();
    settlementWaiters.delete(task.id);
    broadcastDownloadUpdate();
    void processQueue();
}

async function startDownload(task: DownloadTask): Promise<void> {
    const db = await getDatabase();
    const started = await db
        .update(schema.downloads)
        .set({
            errorMessage: null,
            // 4-22: it heads the queue's order, as the list shows it.
            queuePosition: RUNNING_QUEUE_POSITION,
            status: 'downloading',
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(schema.downloads.id, task.id));
    // Taken off the list while its request waited for a disk asleep: with no
    // row, it would run unseen on the account's one place
    // (5-DISQUE-ENDORMI-TELECHARGEMENT-FANTOME-F4).
    if (hasNoChanges(started)) {
        finishTask(task);
        return;
    }
    broadcastDownloadUpdate();

    let reservation: ReservedPartialDownloadFile | undefined;
    try {
        await askDisk(
            filesOfDownload(
                task.filePath ?? join(task.directory, task.fileName)
            )
        );
        if (await settleStop(db, task)) return;

        if (task.catchup) {
            if (task.filePath) {
                const proof = (
                    await readArchiveFinalizations(db, [task.id])
                ).get(task.id);
                cleanupArchiveCapture(proof);
                task.catchupExpectedPartialIdentity = proof?.partialIdentity;
                // No durable ownership evidence: preserve the old entry and
                // reserve a fresh destination instead of adopting it.
                if (!proof) task.filePath = null;
            }
            if (!task.filePath) {
                // A fresh reservation must not inherit a previous attempt's proof.
                await clearArchiveFinalization(db, task.id);
            }
        }
        reservation = await reserveTarget(db, task);
        task.fileName = reservation.filename;
        task.filePath = reservation.path;
        await db
            .update(schema.downloads)
            .set({
                errorMessage: null,
                fileName: reservation.filename,
                filePath: reservation.path,
                updatedAt: sql`CURRENT_TIMESTAMP`,
            })
            .where(eq(schema.downloads.id, task.id));

        if (await settleStop(db, task)) return;

        const completedPartialProgress = getCompletedPartialProgress(task);
        if (completedPartialProgress) {
            await completeDownloadFromPartial(
                db,
                task,
                reservation,
                completedPartialProgress
            );
            return;
        }

        await waitForHisFilm(db, task);
        if (await settleStop(db, task)) return;

        const progress = await (task.catchup
            ? transferCatchupToPartialFile(db, task, reservation)
            : transferWithReconnects(db, task, reservation));
        leavePlace(task);
        if (await settleStop(db, task)) return;

        await completeDownloadFromPartial(db, task, reservation, progress);
    } catch (error) {
        if (await settleStop(db, task)) return;

        await handleDownloadFailure(db, task, reservation, error);
    } finally {
        leavePlace(task);
        task.abortController = undefined;
        finishTask(task);
    }
}
