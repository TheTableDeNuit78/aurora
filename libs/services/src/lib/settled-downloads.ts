import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import type { DownloadItem } from './downloads.models';

/** What a download is, whatever part of its file is already there. */
const SETTLED_FIELDS = [
    'id',
    'playlistId',
    'xtreamId',
    'contentType',
    'seriesXtreamId',
    'title',
    'filePath',
    'fileAvailability',
    'posterUrl',
    'status',
] as const satisfies readonly (keyof DownloadItem)[];

/** A download without its progress: the bytes read here would be old ones. */
export type SettledDownload = Pick<
    DownloadItem,
    (typeof SETTLED_FIELDS)[number] | 'keptImages'
> & {
    /** What tells the film: the rest of its page is for its own sheet. */
    readonly metadataSnapshot?: Pick<
        DownloadMetadataSnapshot,
        'tmdbId' | 'year'
    >;
};

/** The download of a film or of an episode, in one list or the other. */
export function rowOf<T extends SettledDownload>(
    rows: readonly T[],
    xtreamId: number,
    playlistId: string,
    contentType: 'vod' | 'episode'
): T | undefined {
    return rows.find(
        (row) =>
            row.xtreamId === xtreamId &&
            row.playlistId === playlistId &&
            row.contentType === contentType
    );
}

/** Its file is whole, and still on the disk. */
export function hasAvailableCompletedFile<T extends SettledDownload>(
    item: T | undefined
): item is T & { filePath: string } {
    return (
        item?.status === 'completed' &&
        !!item.filePath &&
        item.fileAvailability !== 'missing'
    );
}

/** Two lists that say the same of each download, its progress aside. */
export function sameSettledDownloads(
    before: readonly SettledDownload[],
    after: readonly SettledDownload[]
): boolean {
    return (
        before.length === after.length &&
        before.every((row, index) => sameSettledDownload(row, after[index]))
    );
}

function sameSettledDownload(
    before: SettledDownload,
    after: SettledDownload
): boolean {
    const page = before.metadataSnapshot;
    const next = after.metadataSnapshot;
    return (
        SETTLED_FIELDS.every((field) => before[field] === after[field]) &&
        page?.tmdbId === next?.tmdbId &&
        page?.year === next?.year &&
        sameImages(before.keptImages, after.keptImages)
    );
}

/** Each list read from the main process brings a new object. */
function sameImages(
    before: SettledDownload['keptImages'] = {},
    after: SettledDownload['keptImages'] = {}
): boolean {
    const addresses = Object.keys(before);
    return (
        addresses.length === Object.keys(after).length &&
        addresses.every((address) => before[address] === after[address])
    );
}
