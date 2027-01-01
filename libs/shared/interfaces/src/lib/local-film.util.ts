import { phoneApp } from './phone-app';

/**
 * The address this PC gives a downloaded film (`local-film.server.ts`), or the
 * phone app one it keeps (`KeptFilms.java`).
 */
const LOCAL_FILM_URL =
    /^http:\/\/127\.0\.0\.1:\d+\/(?:film\/[\w-]{24}|kept\/[0-9a-f]{32})\//;

/** Whether the player reads a downloaded film, which needs no network. */
export function isLocalFilmUrl(url: string | null | undefined): boolean {
    return LOCAL_FILM_URL.test(url ?? '');
}

/** A downloaded film as the player takes it (`ResolvedPortalPlayback`). */
export interface LocalFilmCopy {
    readonly localFile: string;
    readonly streamUrl: string;
}

/** A row of the downloads, as far as its film is read (`DownloadItem`). */
interface FilmRow {
    readonly bytesDownloaded?: number;
    readonly filePath?: string | null;
    readonly status: string;
    readonly totalBytes?: number;
}

/** Idea 131: a film played while the rest of it downloads. */
export interface ComingFilmRest {
    /** Share of the film on the disk, 0 to 1. */
    readonly arrived: number;
    /** Paused or failed: nothing more comes until it starts again. */
    readonly stopped: boolean;
}

/** `null` once the film is whole, or its download cancelled. */
export function comingFilmRest(
    row: FilmRow | null | undefined
): ComingFilmRest | null {
    if (
        !row?.totalBytes ||
        !['downloading', 'failed', 'paused', 'queued'].includes(row.status)
    ) {
        return null;
    }
    return {
        arrived: Math.min(1, (row.bytesDownloaded ?? 0) / row.totalBytes),
        stopped: row.status === 'paused' || row.status === 'failed',
    };
}

/**
 * How much must be there past the point the film goes on from. Wide: its share
 * counts bytes, that point seconds.
 */
const SHARE_AHEAD = 0.05;

/**
 * Idea 131: the file of a film downloading now, when it is there up to where
 * it goes on from (`at`, nothing for its start). Else the provider's address
 * serves it, as before.
 */
export function comingFilePath(
    row: FilmRow | null | undefined,
    at: {
        readonly durationSeconds?: number | null;
        readonly positionSeconds: number;
    } | null
): string | undefined {
    const rest = comingFilmRest(row);
    if (!rest || row?.status !== 'downloading' || !playsInApp(row.filePath)) {
        return undefined;
    }
    const seconds = at?.positionSeconds ?? 0;
    const there =
        seconds <= 0 ||
        (!!at?.durationSeconds &&
            seconds / at.durationSeconds + SHARE_AHEAD <= rest.arrived);
    return there ? (row.filePath ?? undefined) : undefined;
}

/**
 * The files Chromium opens; the others stay with the system's player. The phone
 * app has no other: its own tries them all, and says what it cannot read.
 */
const PLAYED_HERE = new Set(['m4v', 'mkv', 'mov', 'mp4', 'ts', 'webm']);

export function playsInApp(filePath: string | null | undefined): boolean {
    const extension = /\.([^.\\/]+)$/.exec(filePath ?? '')?.[1];
    return (
        !!extension &&
        (!!phoneApp()?.downloads || PLAYED_HERE.has(extension.toLowerCase()))
    );
}

/**
 * Whether « Lire » on a download opens its offline sheet, where the app's
 * own player is: a replay has one on the phone alone, which has no other
 * player, and the formats this player does not read stay with the system's.
 */
export function playsOnItsSheet(item: {
    readonly contentType: string;
    readonly filePath?: string | null;
}): boolean {
    return (
        (item.contentType !== 'catchup' || !!phoneApp()?.downloads) &&
        playsInApp(item.filePath)
    );
}
