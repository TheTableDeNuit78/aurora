import { computed, inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type DownloadItem, DownloadsService } from '@iptvnator/services';
import { TranslateService } from '@ngx-translate/core';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { DownloadRelocationService } from './download-relocation.service';
import {
    foundFileMessage,
    relocationLeftSomething,
    relocationMessage,
} from './library/download-relocation';

/**
 * What the page does of « Déplacer vers… » and « Retrouver… »
 * (idea 145): the files are busy until Electron answers, then one message
 * says what moved and what stayed, and why.
 */
@Injectable()
export class DownloadRelocationActionsService {
    private readonly relocation = inject(DownloadRelocationService);
    private readonly downloads = inject(DownloadsService);
    private readonly actions = inject(DownloadManagerActionsService);
    private readonly translate = inject(TranslateService);
    private readonly snackBar = inject(MatSnackBar);

    readonly progress = this.relocation.progress;
    readonly canRelocate = computed(() => this.relocation.canRelocate());
    /** The film on its way, for the bar. */
    readonly title = computed(() => {
        const id = this.progress()?.downloadId;
        return (
            this.downloads.downloads().find((item) => item.id === id)?.title ??
            ''
        );
    });

    stop(): void {
        void this.relocation.stop();
    }

    relocate(items: readonly DownloadItem[]): Promise<void> {
        return this.actions.withAllPending(items, async (ids) => {
            const result = await this.relocation.relocate(ids);
            this.say(
                relocationMessage(result, this.translate),
                relocationLeftSomething(result)
            );
        });
    }

    findFile(item: DownloadItem): Promise<void> {
        return this.actions.withAllPending([item], async ([id]) => {
            const result = await this.relocation.findFile(id);
            this.say(
                foundFileMessage(result, this.translate),
                result.outcome !== 'found'
            );
        });
    }

    /** Twice as long when something is left to do. */
    private say(message: string | null, long: boolean): void {
        if (message)
            this.snackBar.open(message, undefined, {
                duration: long ? 8000 : 4000,
            });
    }
}
