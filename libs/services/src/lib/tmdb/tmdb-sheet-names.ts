import type { TmdbMediaType } from '@iptvnator/shared/interfaces';

/**
 * C419 A (3R-RECHERCHE-NOM-FR-FICHE-F5; Hugo, 8 Dec 2026 at 22:05: « pk c'est
 * ecrit venimeuses sur la fiche mais le nom du titre est crawlers donc en
 * anglais et quand je cherche venimeuses je ne trouve pas » ; 22:37 : « 419 ca
 * serait pas mieux B A? »): what a sheet just read of TMDB — its match's
 * number, its name and original in the language it was read in —, for the
 * provider's list name it was opened on. The cards' pass hears it, so a card
 * TMDB left without a French name (« FR - Crawlers (2026) », matched before
 * TMDB had one) takes the sheet's (« Venimeuses ») at once, and the search
 * finds it: nothing more is asked of TMDB.
 */
export interface TmdbSheetNameHeard {
    readonly mediaType: TmdbMediaType;
    /** The provider's list name of the sheet's item (« FR - Crawlers (2026) »). */
    readonly title: string;
    readonly tmdbId: number;
    /** TMDB's name in `language` (`title` of a film, `name` of a series). */
    readonly name: string;
    readonly original?: string;
    /** The language the sheet's TMDB page was read in. */
    readonly language: string;
}

type SheetNameListener = (heard: TmdbSheetNameHeard) => void;
let listener: SheetNameListener | null = null;

/** The cards' pass hears each sheet's TMDB name; the call returned stops it. */
export function onTmdbSheetName(next: SheetNameListener): () => void {
    listener = next;
    return () => {
        if (listener === next) listener = null;
    };
}

/** The part of a TMDB page a sheet's name is read from. */
export interface TmdbSheetPage {
    readonly id?: number;
    readonly title?: string;
    readonly original_title?: string;
    readonly name?: string;
    readonly original_name?: string;
}

/**
 * Told by `TmdbEnrichmentService` once a sheet's TMDB page is read: only with
 * the sheet's list name, a TMDB number and a name — nothing for the rest (the
 * dashboard's rails, a sheet without its list name).
 */
export function tellTmdbSheetName(
    mediaType: TmdbMediaType,
    title: string | null | undefined,
    page: TmdbSheetPage | null,
    language: string
): void {
    if (!listener || !page || !title) return;
    const tmdbId = page.id;
    if (typeof tmdbId !== 'number' || !Number.isInteger(tmdbId) || tmdbId <= 0)
        return;
    const name = mediaType === 'movie' ? page.title : page.name;
    if (typeof name !== 'string' || !name.trim()) return;
    const original =
        mediaType === 'movie' ? page.original_title : page.original_name;
    listener({
        mediaType,
        title,
        tmdbId,
        name,
        ...(typeof original === 'string' && original ? { original } : {}),
        language,
    });
}
