import {
    isNewTitle,
    type PlaybackPositionData,
    type XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import type {
    EpisodePlace,
    NewEpisodeArrival,
    NewEpisodesService,
} from './new-episodes.service';

type EpisodeRow = Pick<
    PlaybackPositionData,
    'contentType' | 'seriesXtreamId' | 'seasonNumber' | 'episodeNumber'
>;

/** The account, as the check asks it. */
export interface NewEpisodesSource {
    /** Every playback position of the account. */
    positions(): Promise<readonly EpisodeRow[]>;
    /** A series of the catalog, its change date with it; null: gone. */
    listed(seriesId: number): Promise<{
        readonly title?: string | null;
        readonly added?: string | number | null;
    } | null>;
    /** Its episodes by season, asked of the provider. */
    episodes(
        seriesId: number
    ): Promise<Readonly<Record<string, readonly XtreamSerieEpisode[]>>>;
}

/** Below zero: `a` comes before `b` in the series. */
const compare = (a: EpisodePlace, b: EpisodePlace): number =>
    a.season - b.season || a.number - b.number;

const later = (
    a: EpisodePlace | undefined,
    b: EpisodePlace | undefined
): EpisodePlace | undefined =>
    a && b ? (compare(a, b) < 0 ? b : a) : (a ?? b);

/** Epoch seconds: the catalog's and the sheets' dates; null for none. */
function epochSeconds(value: string | number | null | undefined) {
    const seconds = Number(value);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** An episode position's place; null for a film, or an extra (season 0). */
function placeOf(row: EpisodeRow): EpisodePlace | null {
    const season = Number(row.seasonNumber);
    const number = Number(row.episodeNumber);
    return row.contentType === 'episode' && season > 0 && number >= 0
        ? { season, number }
        : null;
}

/**
 * The episodes added since `since` that come after all those known: an old
 * file sent again, or an extra, is no new episode. Nothing known before —
 * every date moved at once —: none, rather than a whole series said new.
 */
function episodesAfter(
    seasons: Readonly<Record<string, readonly XtreamSerieEpisode[]>>,
    since: number,
    known: { readonly last?: EpisodePlace; readonly met?: EpisodePlace }
): { fresh: EpisodePlace[]; last: EpisodePlace | undefined } {
    const all: (EpisodePlace & { added: number | null })[] = [];
    for (const [key, episodes] of Object.entries(seasons)) {
        for (const episode of episodes) {
            const season = Number(episode.season ?? key);
            const number = Number(episode.episode_num);
            if (season > 0 && number >= 0) {
                all.push({
                    season,
                    number,
                    added: epochSeconds(episode.added),
                });
            }
        }
    }
    all.sort(compare);
    const old = all.filter(({ added }) => added === null || added <= since);
    const before = later(known.last, old[old.length - 1]);
    const floor = before && later(before, known.met);
    const end = all[all.length - 1];
    return {
        fresh: floor
            ? all
                  .filter((episode) => compare(episode, floor) > 0)
                  .map(({ season, number }) => ({ season, number }))
            : [],
        last: end && { season: end.season, number: end.number },
    };
}

/**
 * Idea 76: the account's catalog was updated. A series he started whose
 * change date moved is asked of the provider again, no other, one at a time;
 * what came after the episodes known is kept as arrived. A series met for the
 * first time only has its date written. One that cannot be read, or whose
 * sheet comes empty, keeps the date it had: the next update asks again.
 */
export async function checkNewEpisodes(
    service: NewEpisodesService,
    playlistId: string,
    source: NewEpisodesSource,
    now: () => number = Date.now
): Promise<void> {
    /** The series started, each with the last episode he met. */
    const started = new Map<number, EpisodePlace | undefined>();
    for (const row of await source.positions()) {
        const seriesId = Number(row.seriesXtreamId);
        if (row.contentType !== 'episode' || !(seriesId > 0)) continue;
        started.set(
            seriesId,
            later(started.get(seriesId), placeOf(row) ?? undefined)
        );
    }
    service.keepOnly(playlistId, new Set(started.keys()));
    for (const [seriesId, met] of started) {
        try {
            const listed = await source.listed(seriesId);
            const changed = epochSeconds(listed?.added);
            if (!listed || changed === null) continue;
            const known = service.find(playlistId, seriesId);
            if (!known) {
                service.follow({ playlistId, seriesId, changed });
                continue;
            }
            if (changed <= known.changed) continue;
            const seasons = await source.episodes(seriesId);
            if (!Object.values(seasons).some((list) => list.length > 0))
                continue;
            const { fresh, last } = episodesAfter(seasons, known.changed, {
                last: known.last,
                met,
            });
            service.follow({
                ...known,
                changed,
                ...(last ? { last } : {}),
                ...(fresh.length > 0
                    ? {
                          arrived: {
                              ...fresh[0],
                              at: now(),
                              title: (listed.title ?? '').trim(),
                              count: fresh.length,
                          },
                          said: false,
                      }
                    : {}),
            });
        } catch {
            continue;
        }
    }
}

/**
 * Whether the Home card still says « Nouvel épisode »: until he starts that
 * episode, or one after it, and two weeks at most, as « Nouveau ».
 */
export function showsNewEpisode(
    arrived: NewEpisodeArrival | undefined,
    rows: readonly EpisodeRow[],
    now: number
): boolean {
    if (!arrived || !isNewTitle(new Date(arrived.at).toISOString(), now)) {
        return false;
    }
    return !rows.some((row) => {
        const place = placeOf(row);
        return place !== null && compare(place, arrived) >= 0;
    });
}
