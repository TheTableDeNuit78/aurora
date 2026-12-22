import { isTmdbNotFound, type TmdbApiClient } from './tmdb-api-client';
import { loadTmdbNamesakes } from './tmdb-namesakes-loader';
import type { NamesakeDetails } from './tmdb-namesakes';
import type { TmdbSearchResult } from './tmdb.types';

/**
 * C204 c: a film's sheet at its provider — the `info` of its `get_vod_info`
 * answer —, asked only when it is needed; null, or a rejection, when the
 * provider has none to give.
 */
export type ProviderSheetRead = () => Promise<unknown>;

/**
 * TMDB's file of a namesake (its directors, its runtime). Optional: a client
 * without it parts namesakes by the sheet's TMDB number and posters only.
 */
export type NamesakeFileApi = Partial<
    Pick<TmdbApiClient, 'getMovieWithCredits'>
>;

/**
 * Namesakes asked about at most, one TMDB request each: a wider tie (1 of the
 * 268 parted by posters, 3 Dec 2026) is left as it is.
 */
export const MAX_NAMESAKES_ASKED = 8;

/**
 * C204 c (Hugo, 29 Nov 2026 at 18:36: « la fiche du fournisseur d'abord, puis
 * son affiche, sinon rien »): films a search leaves tied — same title, same
 * year, the poster of this language parting none — are parted by the
 * provider's sheet, in Hugo's order: its TMDB number, else its director and
 * length against TMDB's file of each, else its poster (`partNamesakes`, the
 * film sheet's own rule: the card and the sheet name one film).
 *
 * The sheet is asked once per card, and only for such a tie: a card a search
 * names, or leaves without a candidate, costs its provider nothing. Each
 * namesake's TMDB file is asked once at most. A sheet that fails or says
 * nothing parts nothing: the posters part the tie as before. A TMDB error
 * other than 404 on a namesake's file goes up to the pass (a 429 waits), never
 * a verdict made on half the files.
 */
export function sheetParting(
    api: NamesakeFileApi,
    apiKey: string,
    read: ProviderSheetRead,
    providerPoster: string | null | undefined
): (
    results: TmdbSearchResult[],
    query: { title: string; year: number | null }
) => Promise<TmdbSearchResult | null> {
    let sheet: Promise<unknown> | null = null;
    const sheetOnce = (): Promise<unknown> => {
        if (!sheet) {
            sheet = Promise.resolve()
                .then(read)
                .then(
                    (info) => info ?? null,
                    () => null
                );
        }
        return sheet;
    };
    const files = new Map<number, Promise<NamesakeDetails | null>>();
    const fileOnce = (tmdbId: number): Promise<NamesakeDetails | null> => {
        let file = files.get(tmdbId);
        if (!file) {
            file = namesakeFile(api, apiKey, tmdbId);
            files.set(tmdbId, file);
        }
        return file;
    };
    return async (results, query) => {
        const namesakes = await loadTmdbNamesakes();
        const tied = namesakes.tiedNamesakes(
            results,
            { title: query.title, year: query.year },
            'movie'
        );
        // Only a tie: one candidate or none is the matcher's own verdict.
        if (tied.length < 2 || tied.length > MAX_NAMESAKES_ASKED) return null;
        const info = await sheetOnce();
        if (info === null) return null;
        const failures: unknown[] = [];
        const pick = await namesakes.partNamesakes(
            tied,
            namesakes.providerSheetFacts(info),
            (tmdbId) =>
                fileOnce(tmdbId).catch((error: unknown) => {
                    failures.push(error);
                    return null;
                }),
            providerPoster
        );
        if (failures.length > 0) throw failures[0];
        return pick;
    };
}

/** A namesake's directors and runtime; null when TMDB no longer knows it. */
async function namesakeFile(
    api: NamesakeFileApi,
    apiKey: string,
    tmdbId: number
): Promise<NamesakeDetails | null> {
    if (!api.getMovieWithCredits) return null;
    try {
        const film = await api.getMovieWithCredits(tmdbId, apiKey);
        return {
            directors: (film.credits?.crew ?? [])
                .filter((member) => member.job === 'Director')
                .map((member) => member.name),
            runtimeMinutes:
                typeof film.runtime === 'number' ? film.runtime : null,
        };
    } catch (error) {
        if (isTmdbNotFound(error)) return null;
        throw error;
    }
}
