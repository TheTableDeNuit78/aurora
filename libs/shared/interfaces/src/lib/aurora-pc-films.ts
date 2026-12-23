/**
 * Idea 137: what is downloaded on the PC, watched on its phone without taking
 * the account's place at the provider. The phone's page asks the server it
 * came from, which asks the PC as it is then: nothing is kept in between.
 */
export const AURORA_PC_FILMS_PATH = '/v1/aurora/pc-films';

/** `…/<token>/film.<extension>`: one film, for the phone that opened it. */
export const AURORA_PC_FILM_STREAM_PATH = '/v1/aurora/pc-films/stream';

/** The newest downloads the phone is told of. */
export const AURORA_PC_FILMS_LIMIT = 500;

/** A finished download of the PC. Never its place on the disk. */
export interface AuroraPcFilm {
    /** The download's number on the PC: what the phone opens it by. */
    readonly id: number;
    /** The server's id of its account: the phone's own playlist id. */
    readonly playlistId: string;
    readonly contentType: 'vod' | 'episode';
    /** The provider's number of the film, or of the episode. */
    readonly xtreamId: number;
    /** The provider's category of the film, or of the episode's series. */
    readonly categoryId: number;
    readonly title: string;
    readonly posterUrl?: string;
    /** An episode's series, whose sheet plays it. */
    readonly series?: { readonly xtreamId: number; readonly title: string };
    readonly seasonNumber?: number;
    readonly episodeNumber?: number;
}

const isNumber = (value: unknown): boolean =>
    Number.isSafeInteger(value) && (value as number) >= 0;

const isText = (value: unknown): boolean =>
    typeof value === 'string' && value.length > 0;

function isPcFilm(value: unknown): value is AuroraPcFilm {
    if (!value || typeof value !== 'object') return false;
    const film = value as Record<string, unknown>;
    const series = film['series'] as Record<string, unknown> | undefined;
    return (
        isNumber(film['id']) &&
        isText(film['playlistId']) &&
        isNumber(film['xtreamId']) &&
        isNumber(film['categoryId']) &&
        isText(film['title']) &&
        (film['contentType'] === 'vod' ||
            (film['contentType'] === 'episode' &&
                isNumber(series?.['xtreamId']) &&
                isText(series?.['title'])))
    );
}

/** The list read from the wire: a row that is not one is dropped. */
export function parseAuroraPcFilms(value: unknown): AuroraPcFilm[] {
    return Array.isArray(value) ? value.filter(isPcFilm) : [];
}
