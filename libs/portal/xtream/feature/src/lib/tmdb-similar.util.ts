import {
    NormalizedTitleKeys,
    TmdbRecommendation,
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
} from '@iptvnator/shared/interfaces';

/**
 * Matches TMDB recommendations against the provider catalog so the
 * "Similar" rail only shows titles the user can actually play.
 *
 * Matching is two-tier: TMDB titles are canonical (a trailing year is part
 * of the title — "Blade Runner 2049"), provider titles are dirty (a
 * trailing year is usually a release tag — "The Matrix 1999"). The exact
 * normalized forms are compared first — a bracketed release tag
 * ("(2022)") must not contradict the TMDB year either —; the provider's
 * year-stripped form only counts when the stripped year does not
 * contradict the TMDB year.
 */

export interface SimilarCatalogItem {
    id: number;
    categoryId: string;
    title: string;
    posterUrl: string | null;
    /** TMDB release year of the recommendation that matched. */
    year: number | null;
}

/** Catalog rows vary by source (API vs DB) — fields are read structurally */
type CatalogStream = object;

function field(stream: CatalogStream, key: string): unknown {
    return (stream as Record<string, unknown>)[key];
}

function streamId(stream: CatalogStream): number | null {
    const candidate =
        field(stream, 'xtream_id') ??
        field(stream, 'stream_id') ??
        field(stream, 'series_id') ??
        field(stream, 'id');
    const parsed = Number(candidate);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function streamTitle(stream: CatalogStream): string {
    const title = field(stream, 'name') ?? field(stream, 'title');
    return typeof title === 'string' ? title : '';
}

function streamPoster(stream: CatalogStream): string | null {
    const poster =
        field(stream, 'stream_icon') ??
        field(stream, 'cover') ??
        field(stream, 'poster_url');
    return typeof poster === 'string' && poster !== '' ? poster : null;
}

/**
 * Each catalog's title keys, normalized once (C145 d, 26 Nov 2026). The
 * Similar and saga rails of a sheet walk the whole catalog; normalizing
 * every title again took 41 ms of a reopened film's first image on Hugo's
 * provider (Chromium trace of 26 Nov at 03:58: `similarItems`), now that
 * the sheet opens with its TMDB part. A walk fills the keys it reads; a new
 * catalog array starts over. `warmed`: how far the idle warm-up went.
 */
interface CatalogTitleKeys {
    readonly keys: (NormalizedTitleKeys | undefined)[];
    /**
     * Each key, exact or base → its rows among the first `warmed`, in the
     * catalog's order. Kept too (23 Dec 2026): walking Hugo's 106,174 films
     * for the Similar rail took 14 ms of a kept sheet's first image, and each
     * actor's page built an index of them all, 50 to 70 ms.
     */
    readonly rows: Map<string, number | number[]>;
    warmed: number;
}

const catalogTitleKeys = new WeakMap<
    readonly CatalogStream[],
    CatalogTitleKeys
>();

function titleKeysOf(streams: readonly CatalogStream[]): CatalogTitleKeys {
    let kept = catalogTitleKeys.get(streams);
    if (!kept) {
        kept = {
            keys: new Array(streams.length),
            rows: new Map(),
            warmed: 0,
        };
        catalogTitleKeys.set(streams, kept);
    }
    return kept;
}

function titleKeysAt(
    streams: readonly CatalogStream[],
    kept: CatalogTitleKeys,
    index: number
): NormalizedTitleKeys {
    return (kept.keys[index] ??= normalizeTitleKeys(
        streamTitle(streams[index])
    ));
}

function fileRow(kept: CatalogTitleKeys, key: string, row: number): void {
    const rows = kept.rows.get(key);
    if (rows === undefined) {
        kept.rows.set(key, row);
    } else if (typeof rows === 'number') {
        kept.rows.set(key, [rows, row]);
    } else {
        rows.push(row);
    }
}

/** Normalizes and files the rows from `warmed` to `end`. */
function fileRows(
    streams: readonly CatalogStream[],
    kept: CatalogTitleKeys,
    end: number
): void {
    for (let index = kept.warmed; index < end; index += 1) {
        const keys = titleKeysAt(streams, kept, index);
        if (!keys.exact) {
            continue;
        }
        fileRow(kept, keys.exact, index);
        // The base tier only exists for titles that carried a year tag
        if (keys.base !== keys.exact) {
            fileRow(kept, keys.base, index);
        }
    }
    kept.warmed = end;
}

function filedRows(kept: CatalogTitleKeys, key: string): readonly number[] {
    const rows = kept.rows.get(key);
    if (rows === undefined) {
        return [];
    }
    return typeof rows === 'number' ? [rows] : rows;
}

/** The rows filed under one of `wanted`, in the catalog's order. */
function rowsFiledUnder(
    kept: CatalogTitleKeys,
    wanted: Iterable<string>
): number[] {
    const filed = new Set<number>();
    for (const key of wanted) {
        for (const row of filedRows(kept, key)) {
            filed.add(row);
        }
    }
    return [...filed].sort((a, b) => a - b);
}

/** Titles normalized between two looks at the time left. */
const WARM_STEP = 64;

/**
 * Normalizes and files the catalog's titles ahead while `timeLeft()` (ms)
 * leaves more than 1 ms; true once every title is.
 */
export function warmCatalogTitleKeys(
    streams: readonly CatalogStream[],
    timeLeft: () => number
): boolean {
    const kept = titleKeysOf(streams);
    while (kept.warmed < streams.length) {
        if (timeLeft() <= 1) return false;
        fileRows(
            streams,
            kept,
            Math.min(streams.length, kept.warmed + WARM_STEP)
        );
    }
    return true;
}

interface IdleScheduler {
    request(work: (timeLeft: () => number) => void): number;
    cancel(handle: number): void;
}

/** The browser's idle time; without it, 8 ms slices between tasks. */
const browserIdle: IdleScheduler = {
    request: (work) =>
        typeof requestIdleCallback === 'function'
            ? requestIdleCallback((deadline) =>
                  work(() => deadline.timeRemaining())
              )
            : (setTimeout(() => {
                  const end = performance.now() + 8;
                  work(() => end - performance.now());
              }) as unknown as number),
    cancel: (handle) =>
        typeof cancelIdleCallback === 'function'
            ? cancelIdleCallback(handle)
            : clearTimeout(handle),
};

/**
 * Normalizes the catalogs' titles when the app is idle, one after the
 * other, so a sheet's first image never waits for them. Returns the stop.
 */
export function warmCatalogTitleKeysWhenIdle(
    catalogs: readonly (readonly CatalogStream[])[],
    idle: IdleScheduler = browserIdle
): () => void {
    let handle: number | null = null;
    let next = 0;
    const step = (timeLeft: () => number) => {
        handle = null;
        while (next < catalogs.length) {
            if (!warmCatalogTitleKeys(catalogs[next], timeLeft)) {
                handle = idle.request(step);
                return;
            }
            next += 1;
        }
    };
    if (catalogs.some((streams) => streams.length)) {
        handle = idle.request(step);
    }
    return () => {
        if (handle !== null) idle.cancel(handle);
        handle = null;
        next = catalogs.length;
    };
}

/**
 * The year a catalog row's release TAG states when its EXACT key matched:
 * the bracketed one ("FR - Le temps des secrets (2022)"), which
 * `normalizeTitleKeys` strips with the brackets. A bare trailing year is
 * part of an exact title ("Blade Runner 2049") and says nothing. The
 * Stalker Similar rail applies the same rule (`stalker-similar.service.ts`).
 */
function exactTierTagYear(
    title: string,
    trailingYear: number | null
): number | null {
    const tag = releaseTagYear(title);
    return tag === trailingYear ? null : tag;
}

export interface CatalogMatch {
    id: number;
    categoryId: string;
    /** When the provider added the row, as it writes it. */
    added?: string | number;
}

/**
 * Two-tier catalog index for per-title availability checks (actor page
 * filmography): the catalog and its filed rows. EVERY row is kept per key, in
 * catalog order: the year that decides between "Dune (1984)" and "Dune
 * (2021)" belongs to the lookup, which the index cannot see
 * (`catalog-title-match.service.ts` keeps them all for the same reason).
 */
export interface CatalogTitleIndex {
    readonly streams: readonly CatalogStream[];
    readonly kept: CatalogTitleKeys;
}

/** Files what the idle warm-up has not reached yet: nothing, most often. */
export function buildCatalogTitleIndex(
    streams: readonly CatalogStream[]
): CatalogTitleIndex {
    const kept = titleKeysOf(streams);
    fileRows(streams, kept, streams.length);
    return { streams, kept };
}

/** Null without an id or a category: no sheet to open. */
function catalogMatch(stream: CatalogStream): CatalogMatch | null {
    const id = streamId(stream);
    const categoryId =
        field(stream, 'category_id') ?? field(stream, 'categoryId');
    if (id === null || categoryId === undefined || categoryId === null) {
        return null;
    }
    const added = field(stream, 'added');
    return {
        id,
        categoryId: String(categoryId),
        ...(typeof added === 'string' || typeof added === 'number'
            ? { added }
            : {}),
    };
}

/**
 * The rows a TMDB title (canonical — never year-stripped) names, those whose
 * year does not contradict the TMDB year, exact tier first. An exact hit is
 * judged by its bracketed release tag, so "Le temps des secrets (2022)" never
 * claims the 2007 TV film; a base hit by the year tag it lost, so "Blade
 * Runner" (1982) never claims the catalog's "Blade Runner 2049".
 */
function* rowsOfTitle(
    { streams, kept }: CatalogTitleIndex,
    title: string,
    year?: number | null
): Generator<CatalogStream> {
    const wanted = normalizeTitleKeys(title).exact;
    const rows = wanted ? filedRows(kept, wanted) : [];
    for (const exactTier of [true, false]) {
        for (const row of rows) {
            const keys = titleKeysAt(streams, kept, row);
            if ((keys.exact === wanted) !== exactTier) {
                continue;
            }
            const rowYear = exactTier
                ? exactTierTagYear(streamTitle(streams[row]), keys.trailingYear)
                : keys.trailingYear;
            if (titleYearsCompatible(year, rowYear)) {
                yield streams[row];
            }
        }
    }
}

/** The first row of a TMDB title that opens a sheet (`rowsOfTitle`). */
export function lookupCatalogTitle(
    index: CatalogTitleIndex,
    title: string,
    year?: number | null
): CatalogMatch | null {
    for (const stream of rowsOfTitle(index, title, year)) {
        const match = catalogMatch(stream);
        if (match) return match;
    }
    return null;
}

/** The ids of every copy of a TMDB title (« 4K », « VOSTFR »…), idea 65. */
export function lookupCatalogRows(
    index: CatalogTitleIndex,
    title: string,
    year?: number | null
): number[] {
    return [...rowsOfTitle(index, title, year)]
        .map(streamId)
        .filter((id) => id !== null);
}

/**
 * Offers one catalog row to the wanted titles (key → recommendation); true
 * when a title still without a row takes it. The row's keys are normalized
 * already; its provider title is only read on a key hit.
 */
function claimRow(
    wanted: ReadonlyMap<string, TmdbRecommendation>,
    hits: Map<string, CatalogStream>,
    stream: CatalogStream,
    keys: NormalizedTitleKeys
): boolean {
    // Exact tier: a bracketed release tag must not contradict the
    // recommendation's year — otherwise this row is another film of
    // that name, and a later row may still be the right one
    const exactRecommendation = wanted.get(keys.exact);
    if (
        exactRecommendation &&
        !hits.has(keys.exact) &&
        titleYearsCompatible(
            exactRecommendation.year,
            exactTierTagYear(streamTitle(stream), keys.trailingYear)
        )
    ) {
        hits.set(keys.exact, stream);
        return true;
    }
    // Base tier: provider title carried a year tag — only match when
    // that year does not contradict the recommendation's year
    if (keys.base === keys.exact || hits.has(keys.base)) {
        return false;
    }
    const recommendation = wanted.get(keys.base);
    if (
        recommendation &&
        titleYearsCompatible(recommendation.year, keys.trailingYear)
    ) {
        hits.set(keys.base, stream);
        return true;
    }
    return false;
}

/**
 * TMDB's original titles, the fallback of a French title that finds no row
 * (C294: the catalog files El Camino as "EN - El Camino: A Breaking Bad
 * Movie", TMDB's French title is "El Camino : Un film Breaking Bad").
 * An original title that is some recommendation's French title is left out
 * — the French match primes —, and two recommendations never share one.
 */
interface OriginalTitleKeys {
    /** Original title key → its recommendation */
    byKey: Map<string, TmdbRecommendation>;
    /** French title key (`wanted`) → original title key */
    ofWanted: Map<string, string>;
}

function originalTitleKeys(
    wanted: ReadonlyMap<string, TmdbRecommendation>
): OriginalTitleKeys {
    const byKey = new Map<string, TmdbRecommendation>();
    const ofWanted = new Map<string, string>();
    for (const [key, recommendation] of wanted) {
        const originalKey = recommendation.originalTitle
            ? normalizeTitleKeys(recommendation.originalTitle).exact
            : '';
        if (
            originalKey &&
            !wanted.has(originalKey) &&
            !byKey.has(originalKey)
        ) {
            byKey.set(originalKey, recommendation);
            ofWanted.set(key, originalKey);
        }
    }
    return { byKey, ofWanted };
}

/**
 * `excludeIds`: catalog rows another rail of the sheet already shows (S2-16:
 * the saga's films leave « Similaires »); left out before `limit` counts, so
 * the rail still fills up. A recommendation's `originalTitle` is only looked
 * up when its French `title` finds no row (`originalTitleKeys`).
 */
export function matchRecommendationsToCatalog(
    recommendations: readonly TmdbRecommendation[] | undefined,
    streams: readonly CatalogStream[],
    options: {
        excludeId?: number;
        excludeIds?: ReadonlySet<number>;
        limit?: number;
    } = {}
): SimilarCatalogItem[] {
    if (!recommendations?.length || !streams.length) {
        return [];
    }

    // Wanted keys are the EXACT normalized TMDB titles
    const wanted = new Map<string, TmdbRecommendation>();
    for (const recommendation of recommendations) {
        const key = normalizeTitleKeys(recommendation.title).exact;
        if (key && !wanted.has(key)) {
            wanted.set(key, recommendation);
        }
    }
    const originals = originalTitleKeys(wanted);

    // Single pass over the rows that can answer: those filed under a wanted
    // title, then each row the warm-up has not reached — a catalog can hold
    // a hundred thousand. Stop as soon as every wanted title has a
    // candidate. An original title never delays the stop: it only serves a
    // French title that found no row.
    const catalogHits = new Map<string, CatalogStream>();
    const originalHits = new Map<string, CatalogStream>();
    const kept = titleKeysOf(streams);
    const filed = rowsFiledUnder(kept, [
        ...wanted.keys(),
        ...originals.byKey.keys(),
    ]);
    const left = streams.length - kept.warmed;
    for (let turn = 0; turn < filed.length + left; turn += 1) {
        const index =
            turn < filed.length
                ? filed[turn]
                : kept.warmed + turn - filed.length;
        if (catalogHits.size >= wanted.size) {
            break;
        }
        const stream = streams[index];
        const keys = titleKeysAt(streams, kept, index);
        if (!keys.exact || claimRow(wanted, catalogHits, stream, keys)) {
            continue;
        }
        // A row titled like a French title never goes to an original one
        if (
            originals.byKey.size > 0 &&
            !wanted.has(keys.exact) &&
            !wanted.has(keys.base)
        ) {
            claimRow(originals.byKey, originalHits, stream, keys);
        }
    }

    const limit = options.limit ?? 12;
    const seenIds = new Set<number>();
    const matched: SimilarCatalogItem[] = [];

    for (const [key, recommendation] of wanted) {
        if (matched.length >= limit) {
            break;
        }
        const originalKey = originals.ofWanted.get(key);
        const stream =
            catalogHits.get(key) ??
            (originalKey === undefined
                ? undefined
                : originalHits.get(originalKey));
        if (!stream) {
            continue;
        }
        const id = streamId(stream);
        const categoryId =
            field(stream, 'category_id') ?? field(stream, 'categoryId');
        if (
            id === null ||
            id === options.excludeId ||
            options.excludeIds?.has(id) ||
            seenIds.has(id) ||
            categoryId === undefined ||
            categoryId === null
        ) {
            continue;
        }
        seenIds.add(id);
        matched.push({
            id,
            categoryId: String(categoryId),
            title: streamTitle(stream),
            posterUrl: recommendation.posterUrl ?? streamPoster(stream),
            year: recommendation.year ?? null,
        });
    }

    return matched;
}
