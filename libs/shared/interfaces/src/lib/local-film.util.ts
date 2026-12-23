/** The address this PC gives a downloaded film (`local-film.server.ts`). */
const LOCAL_FILM_URL = /^http:\/\/127\.0\.0\.1:\d+\/film\/[\w-]{24}\//;

/** Whether the player reads a downloaded film, which needs no network. */
export function isLocalFilmUrl(url: string | null | undefined): boolean {
    return LOCAL_FILM_URL.test(url ?? '');
}

/** A downloaded film as the player takes it (`ResolvedPortalPlayback`). */
export interface LocalFilmCopy {
    readonly localFile: string;
    readonly streamUrl: string;
}

/** The files Chromium opens; the others stay with the system's player. */
const PLAYED_HERE = new Set(['m4v', 'mkv', 'mov', 'mp4', 'ts', 'webm']);

export function playsInApp(filePath: string | null | undefined): boolean {
    const extension = /\.([^.\\/]+)$/.exec(filePath ?? '')?.[1];
    return !!extension && PLAYED_HERE.has(extension.toLowerCase());
}

/**
 * Whether « Lire » on a download opens its offline sheet, where the app's
 * own player is: a replay has none, and the formats this player does not
 * read stay with the system's.
 */
export function playsOnItsSheet(item: {
    readonly contentType: string;
    readonly filePath?: string | null;
}): boolean {
    return item.contentType !== 'catchup' && playsInApp(item.filePath);
}
