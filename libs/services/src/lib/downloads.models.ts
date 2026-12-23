import type {
    CatchupDownloadMetadata,
    DownloadContentType,
    DownloadMetadataSnapshot,
    ElectronBridgeDownloadStatus,
    ElectronBridgeDownloadStartPayload,
    ElectronDownloadFileAvailability,
} from '@iptvnator/shared/interfaces';

export type DownloadStatus = ElectronBridgeDownloadStatus;

export type DownloadStartInput = Omit<
    ElectronBridgeDownloadStartPayload,
    'downloadFolder'
>;

export interface DownloadItem {
    id: number;
    playlistId: string;
    xtreamId: number;
    contentType: DownloadContentType;
    catchup?: CatchupDownloadMetadata | null;
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeIdentityScope?:
        ElectronBridgeDownloadStartPayload['episodeIdentityScope'] | null;
    title: string;
    url: string;
    fileName?: string;
    filePath?: string;
    fileAvailability?: ElectronDownloadFileAvailability;
    posterUrl?: string;
    metadataSnapshot?: DownloadMetadataSnapshot;
    /** Its pictures kept on this PC (idea 138): the address, its `file:`. */
    keptImages?: Readonly<Record<string, string>>;
    status: DownloadStatus;
    bytesDownloaded?: number;
    totalBytes?: number;
    errorMessage?: string;
    /** 4-22: its place in the queue; null for a row older than the order. */
    queuePosition?: number | null;
    createdAt?: string;
    updatedAt?: string;
}

/**
 * The picture of this address kept on this PC, there without Internet, if one
 * of the rows has it: a series' poster may come from any of its episodes.
 */
export function keptImage(
    rows: readonly Pick<DownloadItem, 'keptImages'>[],
    url: string | null | undefined
): string | undefined {
    const address = url?.trim();
    if (!address) return undefined;
    return rows.find((row) => row.keptImages?.[address])?.keptImages?.[address];
}
