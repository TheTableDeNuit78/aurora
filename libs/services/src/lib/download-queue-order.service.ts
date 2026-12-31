import { inject, Injectable } from '@angular/core';
import type {
    ElectronDownloadMovePlacement,
    ElectronDownloadMoveResult,
} from '@iptvnator/shared/interfaces';
import { downloader } from './downloader';
import { DownloadsService } from './downloads.service';

/**
 * 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29:
 * « Ordonner la file des téléchargements, ouais. Et quand je mets un premier,
 * il se télécharge avant le deuxième. »; C553 A, A, A): asks Electron to move
 * a waiting download in the queue. Never throws to the page. Kept apart from
 * DownloadsService, which is at the project's file-size limit.
 */
@Injectable({ providedIn: 'root' })
export class DownloadQueueOrderService {
    private readonly downloads = inject(DownloadsService);

    /** The queue can be reordered: an Electron that knows the move. */
    canMove(): boolean {
        return (
            this.downloads.isAvailable() &&
            typeof downloader()?.downloadsMove === 'function'
        );
    }

    /**
     * Put first, it starts now: a paused one resumes, so the folder goes
     * with it, as for Resume.
     */
    async moveDownload(
        downloadId: number,
        placement: ElectronDownloadMovePlacement
    ): Promise<ElectronDownloadMoveResult> {
        const move = this.canMove() ? downloader().downloadsMove : undefined;
        if (!move) {
            return { success: false, error: 'Downloads not available' };
        }
        try {
            const folder =
                placement.position === 'first'
                    ? await this.downloads.loadDownloadFolder()
                    : '';
            return await move(downloadId, placement, folder ?? '');
        } catch (error) {
            console.error(
                '[DownloadQueueOrderService] Moving a download failed:',
                error
            );
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }
}
