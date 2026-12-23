import { inject, Injector } from '@angular/core';
import { spaceNeeded } from '@iptvnator/shared/interfaces';
import type {
    DownloadSpaceWatch,
    WaitingDownloads,
} from './download-space-watch';
import type { DownloadItem } from './downloads.models';

/**
 * Idea 132: hands each list read to the watch of the downloads that wait for
 * room, loaded with the first of them so that the startup does not carry it.
 */
export class DownloadSpaceWaits {
    private readonly injector = inject(Injector);
    private watch?: Promise<DownloadSpaceWatch>;
    /** The list before this one; `null` until a first one is read. */
    private before: readonly DownloadItem[] | null = null;

    constructor(private readonly owner: WaitingDownloads) {}

    follow(list: readonly DownloadItem[]): void {
        const before = this.before;
        this.before = list;
        if (!this.watch) {
            if (!list.some((item) => spaceNeeded(item) !== null)) return;
            this.watch = import('./download-space-watch').then(
                (file) => new file.DownloadSpaceWatch(this.owner, this.injector)
            );
        }
        this.watch
            .then((watch) => watch.follow(before, list))
            .catch((error) => {
                // The next list tries again.
                this.watch = undefined;
                console.error(
                    '[Downloads] Could not load the space watch:',
                    error
                );
            });
    }

    stop(): void {
        void this.watch?.then((watch) => watch.stop());
    }
}
