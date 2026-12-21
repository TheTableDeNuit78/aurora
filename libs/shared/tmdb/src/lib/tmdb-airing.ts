import type { TmdbTvDetails } from './tmdb.types';

/** One episode as the series sheet ranks it: season, then episode. */
export interface EpisodeRank {
    season: number;
    episode: number;
}

/** The next episode TMDB announces, with its day when it gives a whole one. */
export interface AnnouncedEpisode extends EpisodeRank {
    /** `YYYY-MM-DD`, its first airing in its country of origin */
    date: string | null;
}

/** What `/tv/{id}` says of a show's airing, kept for the series sheet. */
export interface TmdbAiring {
    next: AnnouncedEpisode | null;
    /** ISO 3166-1 alpha-2 code of the first country of origin */
    country: string | null;
}

const WHOLE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY_CODE = /^[A-Z]{2}$/;

/**
 * Idea 9 (CHOISIES.md:41): the next episode and the show's country, read
 * from `/tv/{id}`. An entry without its season or episode number names no
 * episode; a day that is not whole (`2026-11`) is no day.
 */
export function readTmdbAiring(
    details: Pick<
        TmdbTvDetails,
        'next_episode_to_air' | 'origin_country'
    > | null
): TmdbAiring {
    const entry = details?.next_episode_to_air;
    const season = entry?.season_number;
    const episode = entry?.episode_number;
    const next =
        Number.isInteger(season) && Number.isInteger(episode)
            ? {
                  season: season as number,
                  episode: episode as number,
                  date:
                      typeof entry?.air_date === 'string' &&
                      WHOLE_DAY.test(entry.air_date)
                          ? entry.air_date
                          : null,
              }
            : null;
    const first = details?.origin_country?.[0];
    const country =
        next && typeof first === 'string' && COUNTRY_CODE.test(first)
            ? first
            : null;
    return { next, country };
}

/**
 * The episode worth announcing on the sheet: dated, not past (`today` is
 * the local day), and further than the last one the provider already has —
 * once the provider adds it, the line has nothing left to say.
 */
export function announcedNextEpisode(
    airing: TmdbAiring | null,
    lastOnProvider: EpisodeRank | null,
    today: string
): AnnouncedEpisode | null {
    const next = airing?.next;
    if (!next?.date || next.date < today) return null;
    if (lastOnProvider && compareEpisodeRank(next, lastOnProvider) <= 0) {
        return null;
    }
    return next;
}

/** Negative when `a` comes before `b`. */
export function compareEpisodeRank(a: EpisodeRank, b: EpisodeRank): number {
    return a.season - b.season || a.episode - b.episode;
}

/** What the next-episode line needs to know of the provider's episodes. */
export interface ProviderEpisodes {
    /** False when the provider numbers episodes on its own (no seasons). */
    comparable: boolean;
    /** The furthest episode the provider has, `null` when it has none. */
    last: EpisodeRank | null;
}

/** An episode as the Xtream and Stalker sheets hold it, by season. */
export interface ProviderEpisodeNumbering {
    season: number | string;
    episode_num: number | string;
    seasonUnknown?: boolean;
}

/**
 * The furthest (season, episode) a provider has, so the sheet announces
 * only an episode it does not have yet. An absolute numbering
 * (`seasonUnknown`) cannot be set against TMDB's seasons: then nothing is
 * announced rather than an episode that may already be there.
 */
export function providerEpisodes(
    episodesBySeason:
        Record<string, readonly ProviderEpisodeNumbering[]> | null | undefined
): ProviderEpisodes {
    let last: EpisodeRank | null = null;
    for (const episodes of Object.values(episodesBySeason ?? {})) {
        for (const episode of episodes ?? []) {
            if (episode.seasonUnknown) return { comparable: false, last: null };
            const rank = {
                season: Number(episode.season),
                episode: Number(episode.episode_num),
            };
            if (
                !Number.isInteger(rank.season) ||
                !Number.isInteger(rank.episode)
            ) {
                continue;
            }
            if (!last || compareEpisodeRank(rank, last) > 0) last = rank;
        }
    }
    return { comparable: true, last };
}

/** The local calendar day of `now`, as TMDB writes days (`YYYY-MM-DD`). */
export function localDay(now: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
