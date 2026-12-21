import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';

/**
 * C145 d (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): a series opened again showed its episodes as skeletons, then the
 * provider's names turning into TMDB's — only the show's merge was kept. Each
 * season TMDB filled is now kept with it: what TMDB changed in each episode,
 * never the provider's own fields again (their stream details among them),
 * drawn in the same task while the provider's episodes of that season are the
 * ones it was merged on.
 */

type EpisodeInfo = Record<string, unknown>;

/** What TMDB changed in one episode. */
export interface KeptEpisodeChange {
    readonly title?: string;
    readonly info: EpisodeInfo;
}

export interface KeptTmdbSeason {
    /** The TMDB show its episodes were merged from. */
    readonly tmdbId: number;
    /** The provider's episodes it was merged on, as a fingerprint. */
    readonly from: string;
    /** One per provider episode, in their order; null: left as sent. */
    readonly changes: readonly (KeptEpisodeChange | null)[];
    readonly overview: string | null;
    readonly poster: string | null;
}

export type KeptTmdbSeasons = Readonly<Record<string, KeptTmdbSeason>>;

type SeasonEpisodes = Readonly<Record<string, readonly XtreamSerieEpisode[]>>;

/** A 64-bit hash of the text, with its length (cyrb53's mixing). */
function fingerprint(text: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ code, 2654435761);
        h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 =
        Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
        Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 =
        Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
        Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${text.length}:${(h2 >>> 0).toString(36)}:${(h1 >>> 0).toString(36)}`;
}

/**
 * The provider's episodes of a season, with what else picks its TMDB season
 * and names: the series title and how many seasons the provider lists.
 */
function seasonFrom(
    name: string | null | undefined,
    seasonCount: number,
    episodes: readonly XtreamSerieEpisode[]
): string {
    return fingerprint(JSON.stringify([name ?? '', seasonCount, episodes]));
}

function infoOf(episode: XtreamSerieEpisode): EpisodeInfo {
    return !episode.info || Array.isArray(episode.info)
        ? {}
        : (episode.info as unknown as EpisodeInfo);
}

function changeOf(
    provider: XtreamSerieEpisode,
    merged: XtreamSerieEpisode
): KeptEpisodeChange | null {
    if (JSON.stringify(merged) === JSON.stringify(provider)) return null;
    const before = infoOf(provider);
    const info: EpisodeInfo = {};
    for (const [key, value] of Object.entries(infoOf(merged)))
        if (JSON.stringify(value) !== JSON.stringify(before[key]))
            info[key] = value;
    return merged.title !== provider.title
        ? { title: merged.title, info }
        : { info };
}

/** The episode as merged: its own fields, then what TMDB changed. */
function applyChange(
    episode: XtreamSerieEpisode,
    change: KeptEpisodeChange | null | undefined
): XtreamSerieEpisode {
    if (!change) return episode;
    return {
        ...episode,
        ...(change.title !== undefined ? { title: change.title } : {}),
        info: { ...infoOf(episode), ...change.info },
    } as XtreamSerieEpisode;
}

/** A season TMDB filled, as it is kept; null when it cannot be. */
export function keptTmdbSeason(season: {
    readonly tmdbId: number;
    readonly name: string | null | undefined;
    readonly seasonCount: number;
    readonly provider: readonly XtreamSerieEpisode[] | undefined;
    readonly merged: readonly XtreamSerieEpisode[] | null;
    readonly overview: string | null;
    readonly poster: string | null;
}): KeptTmdbSeason | null {
    const { provider, merged } = season;
    if (!provider?.length || (merged && merged.length !== provider.length))
        return null;
    return {
        tmdbId: season.tmdbId,
        from: seasonFrom(season.name, season.seasonCount, provider),
        changes: merged
            ? provider.map((episode, index) => changeOf(episode, merged[index]))
            : [],
        overview: season.overview,
        poster: season.poster,
    };
}

/** The kept seasons of the show `tmdbId`, or none. */
export function keptSeasonsOf(
    seasons: KeptTmdbSeasons | undefined,
    tmdbId: unknown
): KeptTmdbSeasons | undefined {
    // No Object.fromEntries: the app's compile target lacks it (build:pwa).
    let same: Record<string, KeptTmdbSeason> | undefined;
    for (const [key, season] of Object.entries(seasons ?? {})) {
        if (season.tmdbId === tmdbId) (same ??= {})[key] = season;
    }
    return same;
}

/**
 * The series sheet drawn with its kept seasons, in the same task: each one
 * whose provider episodes are still the ones it was merged on. `seasons`
 * names them — their rows never go back to skeletons.
 */
export function withKeptTmdbSeasons<TItem extends Record<string, unknown>>(
    selection: TItem,
    seasons: KeptTmdbSeasons | undefined
): { readonly item: TItem; readonly seasons: readonly string[] } {
    const info = selection['info'] as {
        tmdb_id?: unknown;
        name?: string;
    } | null;
    const episodes = selection['episodes'] as SeasonEpisodes | undefined;
    const served: string[] = [];
    if (!seasons || !episodes || !info?.tmdb_id)
        return { item: selection, seasons: served };
    const seasonCount = Object.keys(episodes).length;
    const drawn: Record<string, readonly XtreamSerieEpisode[]> = {
        ...episodes,
    };
    const overviews = {
        ...(selection['tmdb_season_overviews'] as Record<string, string>),
    };
    const posters = {
        ...(selection['tmdb_season_posters'] as Record<string, string>),
    };
    for (const [key, season] of Object.entries(seasons)) {
        const provider = episodes[key];
        if (
            !provider?.length ||
            season.tmdbId !== info.tmdb_id ||
            season.from !== seasonFrom(info.name, seasonCount, provider)
        )
            continue;
        drawn[key] = provider.map((episode, index) =>
            applyChange(episode, season.changes[index])
        );
        if (season.overview !== null) overviews[key] = season.overview;
        if (season.poster !== null) posters[key] = season.poster;
        served.push(key);
    }
    if (!served.length) return { item: selection, seasons: served };
    return {
        item: {
            ...selection,
            episodes: drawn,
            ...(Object.keys(overviews).length
                ? { tmdb_season_overviews: overviews }
                : {}),
            ...(Object.keys(posters).length
                ? { tmdb_season_posters: posters }
                : {}),
        },
        seasons: served,
    };
}
