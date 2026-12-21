import {
    foldSearchText,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';

/**
 * One episode found by the sheet's search, with the season it sits in:
 * `null` in a flat collection, where the season is only a grouping key.
 */
export interface EpisodeSearchMatch {
    seasonKey: string;
    season: number | null;
    episode: XtreamSerieEpisode;
}

/** As many as the old sheet listed: enough for any code, not a wall. */
export const EPISODE_SEARCH_LIMIT = 60;

/** A word alone names no episode: the seasons stay as they are. */
const LONE_WORD = /^(?:e|ep|episode|s|saison|season)$/;
/** « s2e4 », « 1x03 », « e01 », « ep 1 », « saison 2 episode 4 ». */
const EPISODE_CODE =
    /^(?:(?:s|saison|season)?(\d{1,3}))?(?:e|x|ep|episode)(\d{1,4})$/;
/** A number alone: that episode, in every season. */
const EPISODE_NUMBER = /^(\d{1,4})$/;

/** Lower case, without accents: « Épisode » finds « episode ». */
export function foldEpisodeSearch(value: string): string {
    return foldSearchText(value).normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * Idea 23 (CHOISIES.md:108): an episode found in every season of the sheet
 * — by a code (`e01`, `1x03`, `s2e4`, `ep 1`, `saison 2 épisode 4`), by a
 * number, or by a word of its title, accents ignored. `null` when the query
 * names nothing yet (under two letters, or a word alone such as
 * « épisode »): the sheet then shows its seasons as before. Seasons in their
 * order (`seasonKeys`), episodes in theirs; 60 at most. A word is looked for
 * in the name the row writes (`seriesTitle`: see {@link shownName}).
 */
export function searchEpisodes(
    seasons: Readonly<Record<string, readonly XtreamSerieEpisode[]>>,
    seasonKeys: readonly string[],
    query: string,
    seriesTitle: string | null | undefined = '',
    limit = EPISODE_SEARCH_LIMIT
): EpisodeSearchMatch[] | null {
    const folded = foldEpisodeSearch(query).trim();
    const compact = folded.replace(/\s+/g, '');
    if (compact.length < 2 || LONE_WORD.test(compact)) return null;
    const code = EPISODE_CODE.exec(compact);
    const number = code ? null : EPISODE_NUMBER.exec(compact);
    const wantedSeason = code?.[1] !== undefined ? Number(code[1]) : null;
    const wantedEpisode = code
        ? Number(code[2])
        : number
          ? Number(number[1])
          : null;

    const matches: EpisodeSearchMatch[] = [];
    for (const seasonKey of seasonKeys) {
        for (const episode of seasons[seasonKey] ?? []) {
            if (matches.length >= limit) return matches;
            const season = seasonNumber(seasonKey, episode);
            const episodeNumber = Number(episode.episode_num);
            // A whole code or number names its episode only (« e1 » is not
            // E10 to E19); a code still being typed (« 1x », « s01 ») finds
            // every episode it can become.
            const byNumber =
                wantedEpisode !== null
                    ? episodeNumber === wantedEpisode &&
                      (wantedSeason === null || season === wantedSeason)
                    : episodeCodes(season, episodeNumber).some((written) =>
                          written.includes(compact)
                      );
            if (
                byNumber ||
                foldEpisodeSearch(shownName(episode, seriesTitle)).includes(
                    folded
                )
            ) {
                matches.push({ seasonKey, season, episode });
            }
        }
    }
    return matches;
}

/**
 * The name the row writes beside its number (`EpisodeItemComponent.ownName`):
 * without the series' name the provider repeats in every title, nor the code
 * that only repeats the number. Defect (k), the exe on 23 Nov 2026: in
 * « Claws S01E09 Ambroisie », shown « Ambroisie », « claws » or « la » found
 * all 40 episodes of Claws. No series name known: the title as written.
 */
function shownName(
    episode: XtreamSerieEpisode,
    seriesTitle: string | null | undefined
): string {
    return episodeOwnName(
        episode.title,
        seriesTitle,
        episode.seasonUnknown ? null : episode.season,
        episode.episode_num
    );
}

function seasonNumber(
    seasonKey: string,
    episode: XtreamSerieEpisode
): number | null {
    if (episode.seasonUnknown) return null;
    const fromKey = Number(seasonKey);
    if (Number.isInteger(fromKey)) return fromKey;
    const fromEpisode = Number(episode.season);
    return Number.isInteger(fromEpisode) ? fromEpisode : null;
}

/** How a code is typed while it is being typed: « s01e0 », « 1x ». */
function episodeCodes(season: number | null, episode: number): string[] {
    const pad = (value: number) => String(value).padStart(2, '0');
    if (season === null) return [`e${pad(episode)}`, `e${episode}`];
    return [
        `s${pad(season)}e${pad(episode)}`,
        `s${season}e${episode}`,
        `${season}x${pad(episode)}`,
        `${season}x${episode}`,
    ];
}
