import {
    NormalizedTitleKeys,
    TmdbRecommendation,
    isMarkedCopy,
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
} from '@iptvnator/shared/interfaces';
import {
    CatalogStream,
    CatalogTitleKeys,
    field,
    filedRows,
    fileRows,
    rowsFiledUnder,
    streamTitle,
    titleKeysAt,
    titleKeysOf,
} from './catalog-title-keys.util';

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

function streamId(stream: CatalogStream): number | null {
    const candidate =
        field(stream, 'xtream_id') ??
        field(stream, 'stream_id') ??
        field(stream, 'series_id') ??
        field(stream, 'id');
    const parsed = Number(candidate);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function streamPoster(stream: CatalogStream): string | null {
    const poster =
        field(stream, 'stream_icon') ??
        field(stream, 'cover') ??
        field(stream, 'poster_url');
    return typeof poster === 'string' && poster !== '' ? poster : null;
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
 * Runner" (1982) never claims the catalog's "Blade Runner 2049". The copies
 * marked « HQ » come after all the others (`isMarkedCopy`).
 */
function* rowsOfTitle(
    { streams, kept }: CatalogTitleIndex,
    title: string,
    year?: number | null
): Generator<CatalogStream> {
    const wanted = normalizeTitleKeys(title).exact;
    const rows = wanted ? filedRows(kept, wanted) : [];
    const marked: CatalogStream[] = [];
    for (const exactTier of [true, false]) {
        for (const row of rows) {
            const keys = titleKeysAt(streams, kept, row);
            if ((keys.exact === wanted) !== exactTier) {
                continue;
            }
            const name = streamTitle(streams[row]);
            const rowYear = exactTier
                ? exactTierTagYear(name, keys.trailingYear)
                : keys.trailingYear;
            if (!titleYearsCompatible(year, rowYear)) {
                continue;
            }
            if (isMarkedCopy(name)) {
                marked.push(streams[row]);
            } else {
                yield streams[row];
            }
        }
    }
    yield* marked;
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
    const offer = (stream: CatalogStream, keys: NormalizedTitleKeys): void => {
        if (claimRow(wanted, catalogHits, stream, keys)) {
            return;
        }
        // A row titled like a French title never goes to an original one
        if (
            originals.byKey.size > 0 &&
            !wanted.has(keys.exact) &&
            !wanted.has(keys.base)
        ) {
            claimRow(originals.byKey, originalHits, stream, keys);
        }
    };
    const canAnswer = ({ exact, base }: NormalizedTitleKeys) =>
        wanted.has(exact) ||
        wanted.has(base) ||
        originals.byKey.has(exact) ||
        originals.byKey.has(base);
    // Offered once no plain copy is left to come (`isMarkedCopy`).
    const marked: [CatalogStream, NormalizedTitleKeys][] = [];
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
        if (!keys.exact) {
            continue;
        }
        if (canAnswer(keys) && isMarkedCopy(streamTitle(stream))) {
            marked.push([stream, keys]);
        } else {
            offer(stream, keys);
        }
    }
    for (const [stream, keys] of marked) {
        offer(stream, keys);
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
