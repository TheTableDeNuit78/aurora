import type {
    ElectronBridgeDownloadStartPayload,
    ElectronBridgeDownloadStartReason,
} from './electron-api.interface';

/**
 * Idea 143: a film or an episode downloaded on the PC, asked from its phone.
 * The phone sends what the PC's own button would, the PC does what it does
 * for that button; nothing waits anywhere when the PC does not answer.
 */
export const AURORA_PC_DOWNLOADS_PATH = '/v1/aurora/pc-downloads';

const STATUSES = ['queued', 'downloading', 'paused', 'failed'] as const;

/** One on its way on the PC. Never its address nor its place on the disk. */
export interface AuroraPcDownload {
    readonly id: number;
    /** The server's id of its account: the phone's own playlist id. */
    readonly playlistId: string;
    readonly contentType: 'vod' | 'episode';
    readonly xtreamId: number;
    readonly status: (typeof STATUSES)[number];
    /** `null` while the provider has not said the film's size. */
    readonly percent: number | null;
}

/** What the PC's button sends, without the folder: the PC has its own. */
export type AuroraPcDownloadOrder = Pick<
    ElectronBridgeDownloadStartPayload,
    | 'playlistId'
    | 'xtreamId'
    | 'title'
    | 'url'
    | 'posterUrl'
    | 'metadataSnapshot'
    | 'subtitles'
    | 'headers'
    | 'seriesXtreamId'
    | 'seasonNumber'
    | 'episodeNumber'
> & { readonly contentType: 'vod' | 'episode' };

export type AuroraPcDownloadAsk =
    | { readonly action: 'start'; readonly order: AuroraPcDownloadOrder }
    | { readonly action: 'pause' | 'resume'; readonly id: number };

export interface AuroraPcDownloadResult {
    readonly success: boolean;
    readonly reason?: ElectronBridgeDownloadStartReason;
}

const isNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isText = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0;

const isFilmOrEpisode = (value: unknown): value is 'vod' | 'episode' =>
    value === 'vod' || value === 'episode';

/** The list read from the wire: a row that is not one is dropped. */
export function parseAuroraPcDownloads(value: unknown): AuroraPcDownload[] {
    if (!Array.isArray(value)) return [];
    return value.filter(
        (row) =>
            !!row &&
            typeof row === 'object' &&
            isNumber(row.id) &&
            isText(row.playlistId) &&
            isFilmOrEpisode(row.contentType) &&
            isNumber(row.xtreamId) &&
            STATUSES.includes(row.status) &&
            (row.percent === null || isNumber(row.percent))
    );
}

/**
 * What a phone asked, or null when it is not one. The sheet and the subtitles
 * are checked where the PC's own are (`startDownloadRequest`).
 */
export function parseAuroraPcDownloadAsk(
    value: unknown
): AuroraPcDownloadAsk | null {
    if (!value || typeof value !== 'object') return null;
    const { action, id, order } = value as Record<string, unknown>;
    if (action === 'pause' || action === 'resume')
        return isNumber(id) ? { action, id } : null;
    if (action !== 'start' || !order || typeof order !== 'object') return null;
    const asked = order as AuroraPcDownloadOrder;
    const { contentType, seriesXtreamId, seasonNumber, episodeNumber } = asked;
    if (
        !isText(asked.playlistId) ||
        !isNumber(asked.xtreamId) ||
        !isText(asked.title) ||
        !isText(asked.url) ||
        !isFilmOrEpisode(contentType) ||
        // Without its series, no sheet would ever show it again.
        (contentType === 'episode' && !isNumber(seriesXtreamId)) ||
        [seriesXtreamId, seasonNumber, episodeNumber].some(
            (number) => number !== undefined && !isNumber(number)
        )
    )
        return null;
    const header = (key: 'userAgent' | 'referer' | 'origin') =>
        isText(asked.headers?.[key])
            ? { [key]: asked.headers?.[key] }
            : undefined;
    return {
        action,
        order: {
            playlistId: asked.playlistId,
            xtreamId: asked.xtreamId,
            contentType,
            title: asked.title,
            url: asked.url,
            posterUrl: isText(asked.posterUrl) ? asked.posterUrl : undefined,
            metadataSnapshot: asked.metadataSnapshot,
            subtitles: Array.isArray(asked.subtitles) ? asked.subtitles : [],
            headers: {
                ...header('userAgent'),
                ...header('referer'),
                ...header('origin'),
            },
            seriesXtreamId,
            seasonNumber,
            episodeNumber,
        },
    };
}
