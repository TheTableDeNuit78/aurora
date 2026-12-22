import type { DownloadItem } from '@iptvnator/services';

/**
 * The downloads manager suite's shared fixtures: a finished movie download
 * by id, and a promise settled by hand. Kept apart so the suite and the cases
 * it registers (`downloads-opening.cases.ts`) build the same items.
 */
export interface Deferred<T> {
    readonly promise: Promise<T>;
    resolve(value: T): void;
}

export function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((settle) => {
        resolve = settle;
    });
    return { promise, resolve };
}

export function download(
    id: number,
    overrides: Partial<DownloadItem> = {}
): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: 1000 + id,
        contentType: 'vod',
        title: `Download ${id}`,
        url: `https://example.com/${id}.mp4`,
        status: 'completed',
        fileAvailability: 'available',
        bytesDownloaded: id * 10,
        filePath: `/downloads/${id}.mp4`,
        createdAt: `2026-07-${String(id).padStart(2, '0')}T12:00:00Z`,
        ...overrides,
    };
}
