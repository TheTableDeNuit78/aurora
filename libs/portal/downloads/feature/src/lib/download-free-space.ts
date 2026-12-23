import { inject, type Signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { DownloadsService } from '@iptvnator/services';
import { asyncScheduler, merge, switchMap, throttleTime } from 'rxjs';

/** A running download refreshes the list twice a second. */
export const FREE_SPACE_EVERY_MS = 5_000;
/** Under it, room for one or two films is left: the figure warns. */
export const LOW_SPACE_BYTES = 10 * 1024 ** 3;

/**
 * Idea 132: what is free on the disk of the download folder, read again when
 * the folder or the list changes (the page also re-reads its list when the
 * window comes back). `null` when nobody can tell: the page then says nothing.
 */
export function injectFreeBytes(): Signal<number | null> {
    const { downloadFolder, downloads } = inject(DownloadsService);
    return toSignal(
        merge(
            toObservable(downloadFolder),
            toObservable(downloads).pipe(
                throttleTime(FREE_SPACE_EVERY_MS, asyncScheduler, {
                    leading: true,
                    trailing: true,
                })
            )
        ).pipe(switchMap(readFreeBytes)),
        { initialValue: null }
    );
}

async function readFreeBytes(): Promise<number | null> {
    try {
        const space = await window.electron?.downloadsDiskSpace?.();
        return space?.freeBytes ?? null;
    } catch {
        return null;
    }
}
