import { inject, Injector, signal } from '@angular/core';
import { spaceNeeded } from '@iptvnator/shared/interfaces';
import type { DownloadWatch, WatchedDownloads } from './download-watch';
import type { DownloadItem } from './downloads.models';

/** In place of a time: its hour has come, but a film plays or the network is gone. */
export const RETRY_WHEN_POSSIBLE = 0;

/** It failed since the list before; what failed in an earlier session did not. */
export function hasJustFailed(
    before: readonly DownloadItem[] | null,
    item: DownloadItem
): boolean {
    return (
        item.status === 'failed' &&
        before !== null &&
        before.find(({ id }) => id === item.id)?.status !== 'failed'
    );
}

/**
 * Hands each list read to the watch of the downloads that wait for room
 * (idea 132) or for another try (idea 136), loaded with the first of them so
 * that the startup does not carry it.
 */
export class DownloadWaits {
    /**
     * Idea 136: the failed downloads the app tries again on its own, each with
     * its time, or {@link RETRY_WHEN_POSSIBLE}.
     */
    readonly retryTimes = signal<ReadonlyMap<number, number>>(new Map());
    private readonly injector = inject(Injector);
    private watch?: Promise<DownloadWatch>;
    /** The list before this one; `null` until a first one is read. */
    private before: readonly DownloadItem[] | null = null;

    constructor(private readonly owner: WatchedDownloads) {}

    follow(list: readonly DownloadItem[]): void {
        const before = this.before;
        this.before = list;
        if (!this.watch) {
            const waits = (item: DownloadItem) =>
                spaceNeeded(item) !== null || hasJustFailed(before, item);
            if (!list.some(waits)) return;
            this.watch = import('./download-watch').then(
                (file) =>
                    new file.DownloadWatch(
                        this.owner,
                        this.retryTimes,
                        this.injector
                    )
            );
        }
        this.watch
            .then((watch) => watch.follow(before, list))
            .catch((error) => {
                // The next list tries again.
                this.watch = undefined;
                console.error(
                    '[Downloads] Could not load the watch of the waits:',
                    error
                );
            });
    }

    stop(): void {
        void this.watch?.then((watch) => watch.stop());
    }
}
