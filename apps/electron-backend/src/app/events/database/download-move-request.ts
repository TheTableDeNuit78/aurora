import type { ElectronDownloadMoveResult } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import type { DownloadDirectoryAuthorizer } from './download-directory-authorization';
import { startDuringGame } from './download-game';
import {
    isMovePlacement,
    placeInQueue,
    readWaitingDownloads,
    writeQueueOrder,
} from './download-queue-order';
import { resumeDownloadRequest } from './download-resume-requests';
import {
    broadcastDownloadUpdate,
    yieldActiveDownloadTo,
} from './download-runtime';

const NOT_WAITING = 'Download is not waiting in the queue';

/**
 * 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29;
 * C553 A, A, A, validated on 15 Dec 2026 at 22:10). ↑ ↓ move a waiting
 * download (queued or paused) next to another; « Télécharger en premier »
 * puts it in front of all: a paused one resumes, and the running one steps
 * aside — written just behind it, it resumes where it was — unless its
 * server cannot resume: then it finishes and this one starts right after.
 */
export async function moveDownloadRequest(
    downloadId: unknown,
    placement: unknown,
    downloadFolder: unknown,
    authorizer: DownloadDirectoryAuthorizer
): Promise<ElectronDownloadMoveResult> {
    if (
        !Number.isSafeInteger(downloadId) ||
        (downloadId as number) <= 0 ||
        !isMovePlacement(placement)
    ) {
        return { error: 'Invalid download move', success: false };
    }
    const id = downloadId as number;
    // Idea 148: he wants it now, even while he plays.
    if (placement.position === 'first') await startDuringGame(id);
    const db = await getDatabase();
    const waiting = await readWaitingDownloads(db);
    const order = placeInQueue(
        waiting.map((row) => row.id),
        id,
        placement
    );
    if (!order) {
        return { error: NOT_WAITING, success: false };
    }
    writeQueueOrder(db, order);

    if (placement.position !== 'first') {
        broadcastDownloadUpdate();
        return { success: true };
    }

    if (waiting.find((row) => row.id === id)?.status === 'paused') {
        const resumed = await resumeDownloadRequest(
            id,
            typeof downloadFolder === 'string' ? downloadFolder : '',
            authorizer
        );
        if (!resumed.success) {
            broadcastDownloadUpdate();
            return resumed;
        }
    }

    // Decided and written in one go, nothing awaited between: the one that
    // steps aside reads its place, just behind, when it is queued again.
    const { activeId, yielded } = yieldActiveDownloadTo(id);
    if (activeId !== null && yielded) {
        writeQueueOrder(db, [
            id,
            activeId,
            ...order.filter((other) => other !== id && other !== activeId),
        ]);
    }
    broadcastDownloadUpdate();
    return activeId !== null && !yielded
        ? { startsAfterActive: true, success: true }
        : { success: true };
}
