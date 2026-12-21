import type { XtreamCatalogUpdateOutcome } from '@iptvnator/shared/interfaces';

/**
 * The films and series an Xtream update added, and how they are announced:
 * after the update alone (at launch, then every 6 h — 3R-NOUVEAUTES-NOTIF)
 * and after « Préparer » (C322 A; Hugo, 3 Dec 2026 at 15:08: « normalement il
 * doit avoir une notif qui dit X films et X series nouveaux ou quoi et quand je
 * clique ca me dit les nouveaux film/serie ? »). Pure: nothing of Angular, so
 * the startup files that read `@iptvnator/services` carry nothing more.
 */

/** Long enough to be read and clicked: « Voir » opens the dashboard. */
export const XTREAM_NEW_TITLES_TOAST_MS = 15_000;

/** The new titles' texts (3R-NOUVEAUTES-NOTIF). */
export const XTREAM_NEW_TITLES_KEYS = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';

/**
 * Where « Voir » leads: the « Nouveautés » page (3R-NOUVEAUTES-ECRAN, C369
 * 3 B; Hugo, 5 Dec 2026 at 21:04: « ilm'a mit sur accueil car pour le moment
 * pas decran nouveaute »), the titles of the message only
 * (`readXtreamNewTitlesList`).
 */
export const XTREAM_NEW_TITLES_URL = '/workspace/new-titles';

/** The films and series an update brought; its channels never count. */
export interface XtreamNewTitles {
    readonly movies: number;
    readonly series: number;
}

/**
 * The films and series an update added, from the catalogs it applied only:
 * one kept by a guard (`applied: false` — a short list, a catalog the worker
 * never imported) added nothing. A restore never counts: the main process
 * counts `added` before the service applies it, and it only marks the lists
 * changed (`XtreamDailyRefreshService.updateAccount`).
 */
export function countXtreamNewTitles(
    outcome: XtreamCatalogUpdateOutcome
): XtreamNewTitles {
    let movies = 0;
    let series = 0;
    for (const type of outcome.types) {
        if (!type.downloaded || !type.applied || !(type.added > 0)) continue;
        // Each title once (3R-NOUVEAUTES-ECRAN): one the provider files in
        // two categories wrote two rows; an older main process, rows only.
        const added = type.addedIds?.length ?? type.added;
        if (type.type === 'movie') movies += added;
        else if (type.type === 'series') series += added;
    }
    return { movies, series };
}

/**
 * « 3 nouveaux films, 1 nouvelle série »: only what is not 0, in the singular
 * or the plural (Hugo, 1 Dec 2026 at 01:25: « avoir une notif en disant
 * nouveau film et/nouvelles serie »). Empty when nothing is new.
 */
export function xtreamNewTitlesText(
    translate: {
        instant(key: string, params: Record<string, string | number>): unknown;
    },
    { movies, series }: XtreamNewTitles
): string {
    const say = (
        key: string,
        params: Record<string, string | number>
    ): string =>
        String(translate.instant(`${XTREAM_NEW_TITLES_KEYS}.${key}`, params));
    const moviesText =
        movies > 0
            ? say(movies === 1 ? 'MOVIES_ONE' : 'MOVIES_MANY', {
                  count: movies,
              })
            : '';
    const seriesText =
        series > 0
            ? say(series === 1 ? 'SERIES_ONE' : 'SERIES_MANY', {
                  count: series,
              })
            : '';
    if (moviesText && seriesText)
        return say('BOTH', { movies: moviesText, series: seriesText });
    return moviesText || seriesText;
}
