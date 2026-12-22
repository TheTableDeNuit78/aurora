import type { DownloadItem } from '@iptvnator/services';
import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    buildDownloadLibrary,
    compareDownloadIds,
    deriveStandardizedSeriesTitle,
    isUsableDownloadOrderNumber,
    normalizedDownloadTimestamp,
    type DownloadLibraryEntity,
    type DownloadLibraryRow,
} from './download-library.viewmodel';
import { foldSearchText } from '@iptvnator/shared/interfaces';

export type {
    DownloadCatchupCardViewModel,
    DownloadEpisodeCardViewModel,
    DownloadLibraryEntity,
    DownloadMovieCardViewModel,
    DownloadSeriesCardViewModel,
} from './download-library.viewmodel';

export type DownloadFilterId = 'all' | 'movie' | 'series' | 'in-progress';

export type DownloadAttentionReason = 'file-missing' | 'transfer';

export interface DownloadListItemViewModel extends DownloadLibraryRow {
    readonly attentionReason: DownloadAttentionReason;
    readonly seriesTitle: string;
}

export interface DownloadManagerCounts {
    readonly all: number;
    readonly movie: number;
    readonly series: number;
    readonly inProgress: number;
}

export interface DownloadManagerViewModel {
    readonly scopedItems: readonly DownloadItem[];
    readonly active: readonly DownloadListItemViewModel[];
    readonly attention: readonly DownloadListItemViewModel[];
    /**
     * « Historique » of the old Aurora (`ecrans-ancien/telechargements.md`,
     * l. 287-288), under « En cours »: each failed or canceled download, and
     * each finished one whose file left the disk. A file on the disk is no
     * longer a row here: it lives in « Sur le disque » (C205 b, C214 a).
     */
    readonly history: readonly DownloadListItemViewModel[];
    /** The files on the disk, under the page's search and filter. */
    readonly library: readonly DownloadLibraryEntity[];
    /**
     * « Sur le disque » (C205 b, C215 a): every file of this scope on the
     * disk, whatever the « En cours » search and pills hide — the tab has its
     * own title filter and pills.
     */
    readonly disk: readonly DownloadLibraryEntity[];
    /** The tabs' counts: what « En cours » lists, and the files on the disk. */
    readonly tabCounts: DownloadManagerTabCounts;
    /** The pills of « En cours »: its rows alone, not the files on the disk. */
    readonly counts: DownloadManagerCounts;
    readonly activeCount: number;
    readonly trackedBytes: number;
    /**
     * « Effacer les échoués » (C214 a, Hugo, 29 Nov 2026 at 20:41): a failed
     * or canceled download, or a finished one whose file is gone — never a
     * file still on the disk.
     */
    readonly hasClearable: boolean;
}

export interface DownloadManagerTabCounts {
    readonly active: number;
    readonly disk: number;
}

export interface BuildDownloadManagerViewModelInput {
    readonly downloads: readonly DownloadItem[];
    readonly playlists: readonly Pick<Playlist, '_id' | 'title'>[];
    readonly scopePlaylistId?: string;
    readonly filter: string | null | undefined;
    readonly searchTerm?: string;
}

export function normalizeDownloadFilter(
    value: string | null | undefined
): DownloadFilterId {
    switch (value) {
        case 'movie':
        case 'series':
        case 'in-progress':
            return value;
        // The gone « Enregistrements » chip's `recording` (C125, 24 Nov
        // 2026) reads like any unknown value: All.
        default:
            return 'all';
    }
}

function episodeLabel(item: DownloadItem, seasonUnknown: boolean): string {
    if (
        item.contentType !== 'episode' ||
        !isUsableDownloadOrderNumber(item.seasonNumber) ||
        !isUsableDownloadOrderNumber(item.episodeNumber)
    ) {
        return '';
    }

    const season = String(item.seasonNumber).padStart(2, '0');
    const episode = String(item.episodeNumber).padStart(2, '0');
    return `${seasonUnknown ? '' : `S${season}`}E${episode}`;
}

function seriesGroupKey(item: DownloadItem): string {
    return JSON.stringify([item.playlistId, item.seriesXtreamId]);
}

function seriesTitle(item: DownloadItem): string {
    if (item.contentType !== 'episode') {
        return '';
    }
    return deriveStandardizedSeriesTitle(item) ?? item.title;
}

function isActive(item: DownloadItem): boolean {
    return (
        item.status === 'queued' ||
        item.status === 'downloading' ||
        item.status === 'paused'
    );
}

function needsAttention(item: DownloadItem): boolean {
    return item.status === 'failed' || item.status === 'canceled';
}

function isMissingCompletedFile(item: DownloadItem): boolean {
    return item.status === 'completed' && item.fileAvailability === 'missing';
}

function isReady(item: DownloadItem): boolean {
    return item.status === 'completed' && item.fileAvailability !== 'missing';
}

function compareQueued(
    left: DownloadListItemViewModel,
    right: DownloadListItemViewModel
): number {
    return (
        normalizedDownloadTimestamp(left.item.createdAt) -
            normalizedDownloadTimestamp(right.item.createdAt) ||
        compareDownloadIds(left.item.id, right.item.id)
    );
}

/**
 * 4-22 (C553 A, question 3): « En cours » in the order they start — the
 * running one first, then the queue's places (`queue_position`, a row older
 * than the order read as 0), then the date added, as Electron starts them
 * (`download-queue-order.ts`).
 */
function compareActive(
    left: DownloadListItemViewModel,
    right: DownloadListItemViewModel
): number {
    return (
        Number(right.item.status === 'downloading') -
            Number(left.item.status === 'downloading') ||
        (left.item.queuePosition ?? 0) - (right.item.queuePosition ?? 0) ||
        compareQueued(left, right)
    );
}

function matchesSearch(
    row: DownloadListItemViewModel,
    searchTerm: string
): boolean {
    const query = foldSearchText(searchTerm.trim());
    return (
        query.length === 0 ||
        [
            row.item.title,
            row.seriesTitle,
            row.sourceName,
            row.episodeLabel,
            row.item.errorMessage ?? '',
        ].some((value) => foldSearchText(value).includes(query))
    );
}

function matchesFilter(
    row: DownloadListItemViewModel,
    filter: DownloadFilterId
): boolean {
    if (filter === 'in-progress') {
        return isActive(row.item);
    }
    if (filter === 'movie') {
        return row.item.contentType === 'vod';
    }
    if (filter === 'series') {
        return row.item.contentType === 'episode';
    }
    return true;
}

function countContentType(
    rows: readonly DownloadListItemViewModel[],
    contentType: DownloadItem['contentType']
): number {
    return rows.filter((row) => row.item.contentType === contentType).length;
}

export function buildDownloadManagerViewModel({
    downloads,
    playlists,
    scopePlaylistId,
    filter,
    searchTerm = '',
}: BuildDownloadManagerViewModelInput): DownloadManagerViewModel {
    const sourceNames = new Map(
        playlists.map(({ _id, title }) => [_id, title] as const)
    );
    const scopedItems = downloads.filter(
        (item) =>
            scopePlaylistId === undefined || item.playlistId === scopePlaylistId
    );
    const unknownSeasonGroups = new Set(
        scopedItems
            .filter(
                (item) =>
                    item.contentType === 'episode' &&
                    Number.isSafeInteger(item.seriesXtreamId) &&
                    (item.seriesXtreamId ?? 0) > 0 &&
                    item.metadataSnapshot?.episode?.seasonUnknown
            )
            .map(seriesGroupKey)
    );
    const scopedRows = scopedItems.map((item) => {
        const seasonUnknown =
            item.contentType === 'episode' &&
            (!!item.metadataSnapshot?.episode?.seasonUnknown ||
                unknownSeasonGroups.has(seriesGroupKey(item)));
        return {
            attentionReason: isMissingCompletedFile(item)
                ? ('file-missing' as const)
                : ('transfer' as const),
            item,
            ...(seasonUnknown ? { seasonUnknown: true } : {}),
            episodeLabel: episodeLabel(item, seasonUnknown),
            seriesTitle: seriesTitle(item),
            sourceName: sourceNames.get(item.playlistId) ?? '',
        };
    });
    const scopedActive = scopedRows.filter(({ item }) => isActive(item));
    const scopedAttention = scopedRows.filter(
        ({ item }) => needsAttention(item) || isMissingCompletedFile(item)
    );
    const scopedReady = scopedRows.filter(({ item }) => isReady(item));
    // « Sur le disque » follows the search (`?q`), as the Library did — its
    // series' episodes too —, never the pills of « En cours »: it has its own.
    const disk = buildDownloadLibrary(
        scopedReady.filter((row) => matchesSearch(row, searchTerm))
    );
    const activeFilter = normalizeDownloadFilter(filter);
    const displayed = scopedRows
        .filter((row) => matchesSearch(row, searchTerm))
        .filter((row) => matchesFilter(row, activeFilter));
    const active = displayed
        .filter(({ item }) => isActive(item))
        .sort(compareActive);
    const attention = displayed
        .filter(
            ({ item }) => needsAttention(item) || isMissingCompletedFile(item)
        )
        .sort(compareQueued);
    const library = buildDownloadLibrary(
        displayed.filter(({ item }) => isReady(item))
    );

    // The rows needing attention, in their order; a finished file on the
    // disk is in « Sur le disque » (C205 b, C214 a), no longer here.
    const history = attention;

    return {
        scopedItems,
        active,
        attention,
        history,
        library,
        disk,
        tabCounts: {
            active: scopedActive.length + scopedAttention.length,
            disk: scopedReady.length,
        },
        counts: {
            all: scopedActive.length + scopedAttention.length,
            movie:
                countContentType(scopedActive, 'vod') +
                countContentType(scopedAttention, 'vod'),
            series:
                countContentType(scopedActive, 'episode') +
                countContentType(scopedAttention, 'episode'),
            inProgress: scopedActive.length,
        },
        activeCount: scopedItems.filter(
            (item) => item.status === 'queued' || item.status === 'downloading'
        ).length,
        trackedBytes: scopedItems.reduce(
            (total, item) => total + (item.bytesDownloaded ?? 0),
            0
        ),
        hasClearable: scopedItems.some(
            (item) => needsAttention(item) || isMissingCompletedFile(item)
        ),
    };
}
