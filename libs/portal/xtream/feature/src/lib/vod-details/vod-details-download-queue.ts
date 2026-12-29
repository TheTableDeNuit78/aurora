import {
    ELECTRON_BRIDGE_DOWNLOAD_START_REASONS,
    type ElectronBridgeDownloadStartResult,
} from '@iptvnator/shared/interfaces';

/**
 * What a film's « Télécharger » ended in, once the queue answered: the old
 * sheet said it in a toast, « Ajouté à la file de téléchargement »
 * (fiche-film.md:437, MovieDetailPage.tsx:362), where this page said nothing
 * at all — not even when the film could not be queued (4.3, 24 Nov 2026).
 * A film already in the queue or on the disk is no failure, as for an
 * episode (`season-download-coordinator.service.ts`, « Skipped »).
 */
export type MovieQueueOutcome =
    | 'queued'
    | 'alreadyQueued'
    | 'alreadyDownloaded'
    | 'failed'
    /** Idea 143, on the phone: in its PC's queue, or no answer from it. */
    | 'queuedOnPc'
    | 'pcSilent';

/** The toast of each outcome; the old sheet's words (MDP:362, :535-539). */
export const MOVIE_QUEUE_TOAST_KEYS: Readonly<
    Record<MovieQueueOutcome, string>
> = {
    queued: 'DOWNLOADS.MOVIE_QUEUED',
    alreadyQueued: 'DOWNLOADS.MOVIE_ALREADY_QUEUED',
    alreadyDownloaded: 'DOWNLOADS.MOVIE_ALREADY_DOWNLOADED',
    failed: 'DOWNLOADS.MOVIE_QUEUE_FAILED',
    queuedOnPc: 'DOWNLOADS.PC_ADDED',
    pcSilent: 'DOWNLOADS.PC_SILENT',
};

export function movieQueueOutcome(
    result: ElectronBridgeDownloadStartResult | null | undefined
): MovieQueueOutcome {
    if (result?.success) {
        return 'queued';
    }
    if (
        result?.reason ===
        ELECTRON_BRIDGE_DOWNLOAD_START_REASONS.AlreadyInProgress
    ) {
        return 'alreadyQueued';
    }
    if (
        result?.reason ===
        ELECTRON_BRIDGE_DOWNLOAD_START_REASONS.AlreadyDownloaded
    ) {
        return 'alreadyDownloaded';
    }
    return 'failed';
}
