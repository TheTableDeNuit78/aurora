import type { WritableSignal } from '@angular/core';

/** « Rescan »: at rest, checking the files, or just checked. */
export type LibraryRescanState = 'idle' | 'busy' | 'done';

/** The library's « Checking… » stays at least this long, so it can be read. */
export const LIBRARY_RESCAN_MIN_MS = 600;

/** What a rescan needs from the downloads service. */
export interface LibraryRescanSource {
    loadDownloads(): Promise<unknown>;
    hasAuthoritativeDownloadList(): boolean;
}

/**
 * Re-reads the download list, which checks each file on the disk
 * (`downloadsGetList` stats every one), and keeps « Checking… » up for
 * LIBRARY_RESCAN_MIN_MS at least. Says « checked » only once a list really
 * came back; a failed read returns to idle. A second ask while checking
 * starts nothing.
 */
export async function runLibraryRescan(
    state: WritableSignal<LibraryRescanState>,
    source: LibraryRescanSource
): Promise<void> {
    if (state() === 'busy') return;
    state.set('busy');
    const checked = await Promise.all([
        source.loadDownloads(),
        new Promise<void>((resolve) =>
            setTimeout(resolve, LIBRARY_RESCAN_MIN_MS)
        ),
    ]).then(
        () => source.hasAuthoritativeDownloadList(),
        () => false
    );
    state.set(checked ? 'done' : 'idle');
}
