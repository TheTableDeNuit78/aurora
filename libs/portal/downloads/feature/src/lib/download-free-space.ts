import { inject, Injectable, type Signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { downloader, DownloadsService } from '@iptvnator/services';
import { asyncScheduler, map, merge, switchMap, tap, throttleTime } from 'rxjs';

/** A running download refreshes the list twice a second. */
export const FREE_SPACE_EVERY_MS = 5_000;
/** Under it, room for one or two films is left: the figure warns. */
export const LOW_SPACE_BYTES = 10 * 1024 ** 3;

/** What the disk of a folder had free when it was last read. */
@Injectable({ providedIn: 'root' })
class LastFreeSpace {
    read: { folder: string; bytes: number | null } | null = null;
}

/**
 * Idea 132: what is free on the disk of the download folder, read again when
 * the folder or the list changes (the page also re-reads its list when the
 * window comes back). `null` when nobody can tell: the page then says nothing.
 *
 * The page opened again says at once what it read last of the same folder, and
 * reads the disk all the same: the figure came after the page at each visit
 * (5-TELECHARGEMENTS-PLACE-LIBRE-DES-LA-1RE-IMAGE-F4).
 */
export function injectFreeBytes(): Signal<number | null> {
    const { downloadFolder, downloads } = inject(DownloadsService);
    const last = inject(LastFreeSpace);
    return toSignal(
        merge(
            toObservable(downloadFolder),
            toObservable(downloads).pipe(
                throttleTime(FREE_SPACE_EVERY_MS, asyncScheduler, {
                    leading: true,
                    trailing: true,
                })
            )
        ).pipe(
            switchMap(async () => ({
                folder: downloadFolder(),
                bytes: await readFreeBytes(),
            })),
            tap((read) => (last.read = read)),
            map(({ bytes }) => bytes)
        ),
        {
            initialValue:
                last.read?.folder === downloadFolder() ? last.read.bytes : null,
        }
    );
}

async function readFreeBytes(): Promise<number | null> {
    try {
        const space = await downloader()?.downloadsDiskSpace?.();
        return space?.freeBytes ?? null;
    } catch {
        return null;
    }
}
