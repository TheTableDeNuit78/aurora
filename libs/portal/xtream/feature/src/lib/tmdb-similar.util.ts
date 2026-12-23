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
    warmed: number;
}

const catalogTitleKeys = new WeakMap<
    readonly CatalogStream[],
    CatalogTitleKeys
>();

function titleKeysOf(streams: readonly CatalogStream[]): CatalogTitleKeys {
    let kept = catalogTitleKeys.get(streams);
    if (!kept) {
        kept = { keys: new Array(streams.length), warmed: 0 };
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

/** Titles normalized between two looks at the time left. */
const WARM_STEP = 64;

/**
 * Normalizes the catalog's titles ahead while `timeLeft()` (ms) leaves more
 * than 1 ms; true once every title is.
 */
export function warmCatalogTitleKeys(
    streams: readonly CatalogStream[],
    timeLeft: () => number
): boolean {
    const kept = titleKeysOf(streams);
    while (kept.warmed < streams.length) {
        if (timeLeft() <= 1) return false;
        const end = Math.min(streams.length, kept.warmed + WARM_STEP);
        for (let index = kept.warmed; index < end; index += 1) {
            titleKeysAt(streams, kept, index);
        }
        kept.warmed = end;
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
}

interface IndexedCatalogEntry extends CatalogMatch {
    /** The provider title as written — its release tag is read on a hit only */
    title: string;
    /** Year tag stripped from the provider title, null without one */
    trailingYear: number | null;
}

/**
 * Two-tier catalog index for per-title availability checks (actor page
 * filmography). EVERY row is kept per key, in catalog order: the
 * year that decides between "Dune (1984)" and "Dune (2021)" belongs to the
 * lookup, which the index cannot see (`catalog-title-match.service.ts`
 * keeps them all for the same reason).
 */
export interface CatalogTitleIndex {
    exact: Map<string, IndexedCatalogEntry[]>;
    base: Map<string, IndexedCatalogEntry[]>;
}

function addEntry(
    tier: Map<string, IndexedCatalogEntry[]>,
    key: string,
    entry: IndexedCatalogEntry
): void {
    const rows = tier.get(key);
    if (rows) {
        rows.push(entry);
    } else {
        tier.set(key, [entry]);
    }
}

export function buildCatalogTitleIndex(
    streams: readonly CatalogStream[]
): CatalogTitleIndex {
    const exact = new Map<string, IndexedCatalogEntry[]>();
    const base = new Map<string, IndexedCatalogEntry[]>();
    const kept = titleKeysOf(streams);
    for (let index = 0; index < streams.length; index += 1) {
        const stream = streams[index];
        const title = streamTitle(stream);
        const keys = titleKeysAt(streams, kept, index);
        if (!keys.exact) {
            continue;
        }
        const id = streamId(stream);
        const categoryId =
            field(stream, 'category_id') ?? field(stream, 'categoryId');
        if (id === null || categoryId === undefined || categoryId === null) {
            continue;
        }
        const entry: IndexedCatalogEntry = {
            id,
            categoryId: String(categoryId),
            title,
            trailingYear: keys.trailingYear,
        };
        addEntry(exact, keys.exact, entry);
        // The base tier only exists for titles that carried a year tag
        if (keys.base !== keys.exact) {
            addEntry(base, keys.base, entry);
        }
    }
    return { exact, base };
}

/**
 * Looks up a TMDB title (canonical — never year-stripped) in the catalog
 * index: the first row whose year does not contradict the TMDB year, exact
 * tier first. An exact hit is judged by its bracketed release tag, so
 * "Le temps des secrets (2022)" never claims the 2007 TV film; a base hit
 * by the year tag it lost, so "Blade Runner" (1982) never claims the
 * catalog's "Blade Runner 2049".
 */
export function lookupCatalogTitle(
    index: CatalogTitleIndex,
    title: string,
    year?: number | null
): CatalogMatch | null {
    const wanted = normalizeTitleKeys(title).exact;
    if (!wanted) {
        return null;
    }
    return (
        index.exact
            .get(wanted)
            ?.find((entry) =>
                titleYearsCompatible(
                    year,
                    exactTierTagYear(entry.title, entry.trailingYear)
                )
            ) ??
        index.base
            .get(wanted)
            ?.find((entry) => titleYearsCompatible(year, entry.trailingYear)) ??
        null
    );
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

    // Single pass over the catalog; stop as soon as every wanted title has
    // a candidate — catalogs can hold tens of thousands of rows. Their
    // keys are normalized once per catalog (`catalogTitleKeys`). An
    // original title never delays the stop: it only serves a French title
    // that found no row.
    const catalogHits = new Map<string, CatalogStream>();
    const originalHits = new Map<string, CatalogStream>();
    const kept = titleKeysOf(streams);
    for (let index = 0; index < streams.length; index += 1) {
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
