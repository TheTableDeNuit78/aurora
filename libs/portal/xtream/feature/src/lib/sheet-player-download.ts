import { computed, inject } from '@angular/core';
import { DownloadsService, type DownloadItem } from '@iptvnator/services';
import type { PlayerDownload } from '@iptvnator/ui/playback';
import { PlaybackDownloadPauseService } from './account-full/playback-download-pause.service';

/** What a sheet knows of the film, or the episode, its player plays. */
export interface SheetDownload {
    /** Its page offers « Télécharger » for it. */
    readonly offered: () => boolean;
    /** Its row in the downloads, whatever its state. */
    readonly row: () => DownloadItem | undefined;
    /** On the disk, its file still there. */
    readonly done: () => boolean;
    /** Asked for, the queue has not answered yet. */
    readonly asking: () => boolean;
    readonly download: () => Promise<void>;
}

/**
 * Idea 146: for a sheet's `PLAYER_DOWNLOAD`. Pressed while the film plays from
 * an account with one place, its download waits: the account's hold
 * ({@link PlaybackDownloadPauseService}) starts it once the player is closed.
 */
export function playerDownloadOf(sheet: SheetDownload): PlayerDownload {
    const downloads = inject(DownloadsService);
    const pause = inject(PlaybackDownloadPauseService);
    const state = computed(() => {
        if (!downloads.isAvailable() || !sheet.offered()) return null;
        if (sheet.done()) return 'done';
        if (sheet.asking()) return 'waiting';
        const row = sheet.row();
        switch (row?.status) {
            case 'downloading':
                return 'coming';
            case 'queued':
                return 'waiting';
            case 'paused':
                // By the hold, or a press on its way: it starts on its own.
                return pause.pausedForPlayback(row.id) ||
                    downloads.isResuming(row.id)
                    ? 'waiting'
                    : 'paused';
            default:
                return 'none';
        }
    });
    return {
        state,
        percent: computed(() => {
            const row = sheet.row();
            return row?.totalBytes ? downloads.getProgressPercent(row) : null;
        }),
        press: () => {
            const row = sheet.row();
            if (state() === 'paused' && row) {
                void downloads.resumeDownload(row.id);
            } else if (state() === 'none') {
                void sheet.download();
            }
        },
    };
}
