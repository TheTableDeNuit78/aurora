import { computed, inject, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import type { DownloadStartInput } from '@iptvnator/services';
import { PcDownloadsService } from '@iptvnator/services/pc-films';
import { TranslateService } from '@ngx-translate/core';
import {
    movieQueueOutcome,
    type MovieQueueOutcome,
} from './vod-details-download-queue';

/**
 * Idea 143: on the phone, the film's button is its PC's — « Télécharger sur
 * le PC », then « Pause » and « Reprendre ». Nothing of it on the PC itself.
 */
export class VodPcDownload {
    private readonly downloads = inject(PcDownloadsService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly asking = signal(false);
    /** Asked of the PC, not answered yet: a second press is not sent. */
    readonly isAsking = this.asking.asReadonly();

    constructor(
        private readonly film: () => {
            readonly playlistId: string;
            readonly vodId: number;
        } | null
    ) {}

    /** The film among what the PC downloads. */
    readonly row = computed(() => {
        const film = this.film();
        return film
            ? this.downloads.find('vod', film.vodId, film.playlistId)
            : undefined;
    });

    /** One that failed has its button back, which says « Réessayer ». */
    readonly isUnderWay = computed(() => {
        const row = this.row();
        return row !== undefined && row.status !== 'failed';
    });

    readonly percent = computed(() => this.row()?.percent ?? null);

    readonly startKey = computed(() => {
        if (!this.available()) return 'DOWNLOADS.DOWNLOAD';
        return this.row() ? 'DOWNLOADS.RETRY' : 'DOWNLOADS.TO_PC';
    });

    available(): boolean {
        return this.downloads.available();
    }

    async start(order: DownloadStartInput): Promise<MovieQueueOutcome> {
        const result = await this.downloads.start(order);
        if (!result) return 'pcSilent';
        return result.success ? 'queuedOnPc' : movieQueueOutcome(result);
    }

    /** Pauses it, or starts again the one that is paused or failed. */
    async press(): Promise<void> {
        const row = this.row();
        if (!row || this.asking()) return;
        this.asking.set(true);
        try {
            const result =
                row.status === 'paused' || row.status === 'failed'
                    ? await this.downloads.resume(row.id)
                    : await this.downloads.pause(row.id);
            if (!result) this.say('DOWNLOADS.PC_SILENT');
            else if (!result.success) this.say('DOWNLOADS.ACTION_FAILED');
        } finally {
            this.asking.set(false);
        }
    }

    private say(key: string): void {
        this.snackBar.open(this.translate.instant(key), undefined, {
            duration: 5000,
        });
    }
}
