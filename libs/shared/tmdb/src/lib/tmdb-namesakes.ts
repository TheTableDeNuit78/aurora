import { TmdbMediaType } from '@iptvnator/shared/interfaces';
import {
    parseProviderTmdbId,
    partedByPoster,
    pickConfidentMatch,
    resultYear,
    tmdbPosterFile,
    yearEvidenceTier,
} from './tmdb-matcher';
import { TmdbSearchResult } from './tmdb.types';

/**
 * C204 part c (Hugo, 29 Nov 2026 at 18:48: « c, puis d en série 3 b »):
 * namesakes the title and the year cannot part — three 2026 films called
 * « The Odyssey » — are parted in Hugo's order: the provider's sheet, then
 * its poster, else nothing (« plutôt rien qu'un faux »). Pure and stateless,
 * so the card and the sheet can lean on the same answer.
 */

/** What a provider's `get_vod_info` sheet says about its film. */
export interface ProviderSheetFacts {
    tmdbId: number | null;
    directors: string[];
    durationSecs: number | null;
    posterFile: string | null;
}

/** What TMDB's own file of one namesake says (its director crew, runtime). */
export interface NamesakeDetails {
    directors: string[];
    runtimeMinutes: number | null;
}

export type NamesakeDetailsLookup = (
    tmdbId: number
) => Promise<NamesakeDetails | null>;

/** Two stated lengths further apart than this contradict each other. */
const STATED_LENGTHS_SLACK_SECS = 60;

/** A provider's length and TMDB's runtime this close describe one film. */
const RUNTIME_SLACK_SECS = 3 * 60;

const CLOCK_LENGTH = /^\s*(\d{1,3}):([0-5]?\d):([0-5]?\d)\s*$/;

/**
 * The candidates {@link pickConfidentMatch} leaves tied in its strongest
 * year tier: one when it would take that one alone, several when only a
 * poster could part them, none when it finds nothing. Its own rules, not a
 * copy: the title test is the matcher's answer for a lone result asked
 * without a year (that result when its title matches, else null), and the
 * year tiers are its `yearEvidenceTier`.
 */
export function tiedNamesakes(
    results: readonly TmdbSearchResult[] | null | undefined,
    query: { title: string; year: number | null },
    mediaType: TmdbMediaType
): TmdbSearchResult[] {
    const sameTitle = (results ?? []).filter(
        (result) =>
            pickConfidentMatch(
                [result],
                { title: query.title, year: null },
                mediaType
            ) === result
    );
    const wantedYear = query.year;
    if (wantedYear === null) {
        return sameTitle;
    }
    const ranked = sameTitle
        .map((result) => ({
            result,
            tier: yearEvidenceTier(
                resultYear(result, mediaType),
                wantedYear,
                mediaType
            ),
        }))
        .filter(
            (
                candidate
            ): candidate is { result: TmdbSearchResult; tier: number } =>
                candidate.tier !== null
        );
    if (ranked.length === 0) {
        return [];
    }
    const bestTier = Math.min(...ranked.map((candidate) => candidate.tier));
    return ranked
        .filter((candidate) => candidate.tier === bestTier)
        .map((candidate) => candidate.result);
}

/**
 * The facts of a provider's `get_vod_info` sheet (its `info` object) that
 * can part namesakes. Only `tmdb_id`, `director`, `duration`,
 * `duration_secs`, `movie_image` and `cover_big` are read — never
 * `kinopoisk_url`, which on the real English « The Odyssey » sheet names
 * Nolan's film under a documentary. An empty or unreadable sheet gives empty
 * facts, never an exception.
 */
export function providerSheetFacts(info: unknown): ProviderSheetFacts {
    const sheet: Record<string, unknown> =
        info !== null && typeof info === 'object'
            ? (info as Record<string, unknown>)
            : {};
    return {
        tmdbId: parseProviderTmdbId(scalar(sheet['tmdb_id'])),
        directors: statedNames(scalar(sheet['director'])),
        durationSecs: statedLength(
            scalar(sheet['duration']),
            scalar(sheet['duration_secs'])
        ),
        posterFile:
            tmdbPosterFile(text(sheet['movie_image'])) ??
            tmdbPosterFile(text(sheet['cover_big'])),
    };
}

function scalar(value: unknown): string | number | null {
    return typeof value === 'string' || typeof value === 'number'
        ? value
        : null;
}

function text(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

/** « Christopher Nolan, Emma Thomas » → both names. */
function statedNames(value: string | number | null): string[] {
    return typeof value === 'string'
        ? value
              .split(',')
              .map((name) => name.trim())
              .filter((name) => name.length > 0)
        : [];
}

/**
 * The film's length in seconds, from its « hh:mm:ss » clock or its
 * `duration_secs`. Both stated and further apart than a minute — the
 * English « The Odyssey » sheet says « 02:53:00 » and « 76 » — neither can
 * be trusted: null rather than a length that might be the wrong one.
 */
function statedLength(
    clock: string | number | null,
    seconds: string | number | null
): number | null {
    const fromClock = clockSeconds(clock);
    const fromSeconds = positiveSeconds(seconds);
    if (fromClock !== null && fromSeconds !== null) {
        return Math.abs(fromClock - fromSeconds) <= STATED_LENGTHS_SLACK_SECS
            ? fromSeconds
            : null;
    }
    return fromClock ?? fromSeconds;
}

function clockSeconds(value: string | number | null): number | null {
    const found = typeof value === 'string' ? value.match(CLOCK_LENGTH) : null;
    if (!found) {
        return null;
    }
    const seconds =
        Number(found[1]) * 3600 + Number(found[2]) * 60 + Number(found[3]);
    return seconds > 0 ? seconds : null;
}

function positiveSeconds(value: string | number | null): number | null {
    const seconds = Math.round(Number(value));
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/**
 * Parts namesakes in Hugo's order:
 * (a) the provider's own `tmdb_id` is one of them: that one, without a
 *     single request;
 * (b) else TMDB's file of each, asked once: the only namesake the sheet's
 *     director and length agree with;
 * (c) else a poster of the provider's — the card's, the sheet's — when it
 *     is TMDB's file of exactly one of them;
 * (d) else null: rather nothing than a wrong film.
 * A lookup that fails or knows nothing counts as no agreement; this never
 * throws. A lone candidate has nothing to part: it is returned as it is,
 * as {@link pickConfidentMatch} would.
 */
export async function partNamesakes(
    tied: readonly TmdbSearchResult[] | null | undefined,
    facts: ProviderSheetFacts,
    detailsOf: NamesakeDetailsLookup,
    providerPoster?: string | null
): Promise<TmdbSearchResult | null> {
    const namesakes = distinctById(tied);
    if (namesakes.length <= 1) {
        return namesakes.length === 1 ? namesakes[0] : null;
    }
    const named = namesakes.find((result) => result.id === facts.tmdbId);
    if (named) {
        return named;
    }
    const agreeing = await agreeingNamesakes(namesakes, facts, detailsOf);
    if (agreeing.length === 1) {
        return agreeing[0];
    }
    return partedByPosters(namesakes, [
        tmdbPosterFile(providerPoster),
        facts.posterFile,
    ]);
}

function distinctById(
    results: readonly TmdbSearchResult[] | null | undefined
): TmdbSearchResult[] {
    const seen = new Set<number>();
    return (results ?? []).filter((result) => {
        if (seen.has(result.id)) {
            return false;
        }
        seen.add(result.id);
        return true;
    });
}

/** The namesakes the sheet agrees with; no request when it states nothing. */
async function agreeingNamesakes(
    namesakes: TmdbSearchResult[],
    facts: ProviderSheetFacts,
    detailsOf: NamesakeDetailsLookup
): Promise<TmdbSearchResult[]> {
    const directors = foldedNames(facts.directors);
    const lengthSecs =
        typeof facts.durationSecs === 'number' && facts.durationSecs > 0
            ? facts.durationSecs
            : null;
    if (directors.length === 0 && lengthSecs === null) {
        return [];
    }
    const details = await Promise.all(
        namesakes.map((result) => settledDetails(detailsOf, result.id))
    );
    return namesakes.filter((_, index) =>
        agrees(details[index], directors, lengthSecs)
    );
}

/** TMDB's file of one namesake, or null when the lookup fails in any way. */
function settledDetails(
    detailsOf: NamesakeDetailsLookup,
    tmdbId: number
): Promise<NamesakeDetails | null> {
    return Promise.resolve()
        .then(() => detailsOf(tmdbId))
        .then(
            (details) => details ?? null,
            () => null
        );
}

/**
 * A namesake agrees with the sheet when one fact at least matches TMDB's
 * file and none contradicts it: a director named on both sides must be
 * shared, a length known on both sides must be within three minutes.
 */
function agrees(
    details: NamesakeDetails | null,
    directors: string[],
    lengthSecs: number | null
): boolean {
    if (!details) {
        return false;
    }
    const theirs = foldedNames(details.directors);
    const director =
        directors.length > 0 && theirs.length > 0
            ? theirs.some((name) => directors.includes(name))
            : null;
    const runtime = details.runtimeMinutes;
    const length =
        lengthSecs !== null && typeof runtime === 'number' && runtime > 0
            ? Math.abs(lengthSecs - runtime * 60) <= RUNTIME_SLACK_SECS
            : null;
    return (
        director !== false &&
        length !== false &&
        (director === true || length === true)
    );
}

function foldedNames(names: unknown): string[] {
    return Array.isArray(names)
        ? names
              .filter((name): name is string => typeof name === 'string')
              .map(foldedName)
              .filter((name) => name.length > 0)
        : [];
}

/** « Agnès VARDA » and « agnes varda » are one name. */
function foldedName(name: string): string {
    return name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * The namesake the provider's posters belong to; null when none is TMDB's
 * file of exactly one of them, or when they point at two different films.
 */
function partedByPosters(
    namesakes: readonly TmdbSearchResult[],
    posterFiles: (string | null)[]
): TmdbSearchResult | null {
    const picks = posterFiles
        .map((file) => partedByPoster(namesakes, file))
        .filter((pick): pick is TmdbSearchResult => pick !== null);
    return picks.length > 0 && picks.every((pick) => pick.id === picks[0].id)
        ? picks[0]
        : null;
}
