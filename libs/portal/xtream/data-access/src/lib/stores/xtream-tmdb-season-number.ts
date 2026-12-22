import {
    XtreamSerieDetails,
    resolveEnrichmentSeasonNumber,
} from '@iptvnator/shared/interfaces';

/**
 * TMDB's number of a provider's season, or null for one without a number.
 * Per-season provider slices ("The Mandalorian (2 season)") renumber their
 * single season to 1 — the title marker names the real TMDB season.
 */
export function tmdbSeasonNumber(
    selected: XtreamSerieDetails,
    name: string,
    seasonKey: string
): number | null {
    const providerSeasonNumber = Number(
        selected.episodes?.[seasonKey]?.[0]?.season ?? seasonKey
    );
    if (!Number.isFinite(providerSeasonNumber)) return null;
    return resolveEnrichmentSeasonNumber({
        rawTitle: name,
        providerSeasonNumber,
        providerSeasonCount: Object.keys(selected.episodes ?? {}).length,
    });
}

/**
 * 5-FICHES-F4: the names and images of the season a show opens on (the first
 * of the provider's), asked as soon as the show's number is known, beside its
 * page and not after it. `enrichSerialSeasonWithTmdb` takes them.
 */
export function firstSeasonAhead(
    selected: XtreamSerieDetails,
    name: string,
    ask: (tmdbId: number, seasonNumber: number) => void
): { onShowMatched?: (tmdbId: number) => void } {
    const first = Object.keys(selected.episodes ?? {}).sort(
        (a, b) => Number(a) - Number(b)
    )[0];
    const season =
        first === undefined ? null : tmdbSeasonNumber(selected, name, first);
    return season === null
        ? {}
        : { onShowMatched: (tmdbId) => ask(tmdbId, season) };
}
