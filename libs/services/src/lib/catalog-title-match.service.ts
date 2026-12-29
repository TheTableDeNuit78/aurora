import { Injectable } from '@angular/core';
import {
    CatalogTitleMatch,
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
} from '@iptvnator/shared/interfaces';

/** What one caller is looking for, in catalog-match terms */
export interface CatalogTitleLookup {
    readonly type: 'movie' | 'series';
    /**
     * Title aliases to try, most-trusted first. Usually a single title; a
     * caller that also knows an original-language title passes it second,
     * since a catalog often names an item in its original language while
     * the app language localizes the TMDB title.
     */
    readonly titles: readonly string[];
    /** Release year, or null when unknown — unknown never rejects a row */
    readonly year: number | null;
}

/**
 * EVERY match per `type:exactNormalizedTitle`, in the order the worker
 * returned them.
 *
 * Deliberately not collapsed to one row per key: the year that decides
 * between same-titled rows belongs to the LOOKUP, which this function
 * cannot see. A catalog holding both "Dune 1984" and "Dune 2021" would
 * otherwise keep whichever arrived first, and a 2021 lookup would then
 * fail its year check with the right row already discarded — rendering
 * as "not in your library" for a movie the library does hold.
 */
export function groupTitleMatchesByKey(
    matches: readonly CatalogTitleMatch[]
): Map<string, CatalogTitleMatch[]> {
    const grouped = new Map<string, CatalogTitleMatch[]>();
    for (const match of matches) {
        const key = `${match.type}:${normalizeTitleKeys(match.queryTitle).exact}`;
        const rows = grouped.get(key);
        if (rows) {
            rows.push(match);
        } else {
            grouped.set(key, [match]);
        }
    }
    return grouped;
}

/** A row that may be the title looked up, and the year it states. */
export interface CompatibleTitleMatch {
    readonly row: CatalogTitleMatch;
    readonly year: number | null;
}

/** Every row a lookup may resolve to, in the order of its aliases. */
export function compatibleTitleMatches(
    lookup: CatalogTitleLookup,
    grouped: ReadonlyMap<string, CatalogTitleMatch[]>
): CompatibleTitleMatch[] {
    const compatible: CompatibleTitleMatch[] = [];
    const seenKeys = new Set<string>();
    for (const title of lookup.titles) {
        const key = `${lookup.type}:${normalizeTitleKeys(title).exact}`;
        // Aliases routinely normalize to one key (TMDB repeats the title
        // as original_title for English-language items). Re-scanning it
        // cannot change the pick, so this only skips the wasted pass.
        if (seenKeys.has(key)) {
            continue;
        }
        seenKeys.add(key);
        for (const row of grouped.get(key) ?? []) {
            const year = matchedRowYear(row);
            if (titleYearsCompatible(lookup.year, year)) {
                compatible.push({ row, year });
            }
        }
    }
    return compatible;
}

/**
 * The catalog row this lookup should resolve to, or null.
 *
 * Aliases are tried in order, but ranking is by EVIDENCE across all of
 * them at once — a bad hit under the first alias must not veto a good one
 * under the second. A row whose stripped year IS the lookup's wins: that
 * is positive evidence for this exact film, while an untagged row merely
 * fails to contradict one ("Dune" could be either cut, so resolving a
 * 2021 lookup to it when "Dune 2021" also exists throws better evidence
 * away). Untagged rows come next — the only tier reachable when the
 * lookup's own year is unknown — then anything else year-compatible.
 * Alias order survives as the tiebreaker within a tier.
 */
export function pickTitleMatch(
    lookup: CatalogTitleLookup,
    grouped: ReadonlyMap<string, CatalogTitleMatch[]>
): CatalogTitleMatch | null {
    const compatible = compatibleTitleMatches(lookup, grouped);
    const best =
        (lookup.year !== null
            ? compatible.find((hit) => hit.year === lookup.year)
            : undefined) ??
        compatible.find((hit) => hit.year === null) ??
        compatible[0];
    return best?.row ?? null;
}

/**
 * The release year a matched row states. The worker and the phone's matcher
 * report none for an exact hit, the bracketed tag being outside the key: so
 * « FR - The Duel (2024) » answered the 2016 « The Duel » on an actor's page
 * (Woody Harrelson, in Hugo's base, 10 Dec 2026), a risk each original-title
 * alias adds. A trailing year that is part of the name (« Blade Runner
 * 2049 ») is no tag — the portal index's rule (tmdb-similar.util.ts).
 */
function matchedRowYear(row: CatalogTitleMatch): number | null {
    if (row.trailingYear !== null || !row.catalogTitle) {
        return row.trailingYear;
    }
    const tag = releaseTagYear(row.catalogTitle);
    return tag === normalizeTitleKeys(row.catalogTitle).trailingYear
        ? null
        : tag;
}

/** A TMDB title as the library is searched for it. */
export interface TitleWithOriginal {
    readonly title: string;
    /** TMDB's original title; absent, empty or equal to `title` adds nothing */
    readonly originalTitle?: string | null;
}

/**
 * The aliases of one TMDB title, the app's language first: a provider often
 * names a film in its original language (« FR - The Odyssey (2026) » for
 * TMDB's « L'Odyssée » — Hugo, 10 Dec 2026 at 15:00: « Et quand je tape
 * moi-même le nom en anglais, il le trouve. Donc on a toujours un problème
 * sur les noms anglais-français des films et séries »). An original title
 * that normalizes like the title (« Avengers: Doomsday » for « Avengers :
 * Doomsday », « BLEACH ») would only cost the worker one more search.
 */
export function titleAliases(item: TitleWithOriginal): string[] {
    const original = item.originalTitle?.trim();
    return original &&
        normalizeTitleKeys(original).exact !==
            normalizeTitleKeys(item.title).exact
        ? [item.title, original]
        : [item.title];
}

/**
 * The titles one batched `matchTitles` call looks up: each item's aliases,
 * item by item, so the first items keep their place under the worker's
 * `TITLE_MATCH_TITLE_LIMIT`. A loop, not flatMap: the web app compiles
 * these libs against es2018.
 */
export function matchQueryTitles(
    items: readonly TitleWithOriginal[]
): string[] {
    const titles: string[] = [];
    for (const item of items) {
        titles.push(...titleAliases(item));
    }
    return titles;
}

/**
 * Titles per `DB_MATCH_TITLES` request. The DB worker answers one request
 * at a time and runs an FTS query per title, longer for a common word on a
 * large catalog; a whole rail's batch in one request held every other read
 * (the dashboard's playback positions among them) behind it for up to a
 * minute and a half. Small requests, sent one after another, let those
 * reads in between. Ten: each request also prepares its query and the
 * French rule, and ten titles now hold the worker no longer than five did
 * (5-TITRES-TMDB-UN-PAR-UN-F1).
 */
export const TITLE_MATCH_REQUEST_SIZE = 10;

/** Distinct titles matched per call: the worker's MAX_TITLES_PER_REQUEST. */
export const TITLE_MATCH_TITLE_LIMIT = 200;

/**
 * 3R-TEL-ACCUEIL-TMDB-F5: a phone's own matcher, over the catalogs its PC
 * sent and it keeps, by the worker's rule. Answers the distinct titles it is
 * given, in their order.
 */
export type LocalTitleMatcher = (
    titles: readonly string[]
) => Promise<CatalogTitleMatch[]>;

let local: {
    readonly match: LocalTitleMatcher;
    readonly isAvailable: () => boolean;
} | null = null;

/**
 * Set at a phone's startup (`provideHostedTmdb`), never on the PC, whose
 * worker always answers first; `null` takes it away. `isAvailable`, read at
 * each use: whether the device may have catalogs to match now (a page its
 * PC serves).
 */
export function setLocalTitleMatcher(
    matcher: LocalTitleMatcher | null,
    isAvailable: () => boolean = () => true
): void {
    local = matcher ? { match: matcher, isAvailable } : null;
}

function hasWorker(): boolean {
    return (
        typeof window !== 'undefined' &&
        typeof window.electron?.dbMatchTitles === 'function'
    );
}

/**
 * Cross-playlist title matching via the Electron DB worker
 * (`DB_MATCH_TITLES`, trigram FTS over all imported Xtream playlists), in
 * requests of TITLE_MATCH_REQUEST_SIZE titles; on a phone, by its own
 * matcher over the catalogs it keeps (`setLocalTitleMatcher`).
 * `isAvailable` gates the actor page's "All portals" scope and the home
 * page's TMDB rails.
 */
@Injectable({ providedIn: 'root' })
export class CatalogTitleMatchService {
    get isAvailable(): boolean {
        return hasWorker() || (local !== null && local.isAvailable());
    }

    /** The rows found; a lookup that failed answers none too. */
    async matchTitles(titles: string[]): Promise<CatalogTitleMatch[]> {
        return (await this.lookUpTitles(titles)) ?? [];
    }

    /**
     * As `matchTitles`, but `null` when the library could not be read: that
     * says nothing of what it holds, and the caller may ask again.
     */
    async lookUpTitles(titles: string[]): Promise<CatalogTitleMatch[] | null> {
        if (!this.isAvailable || titles.length === 0) {
            return [];
        }

        // The worker dedupes and caps each request; doing both here first
        // keeps the overall cap and the result order of one big request.
        const unique = [
            ...new Set(
                titles.filter(
                    (title) => typeof title === 'string' && title.trim() !== ''
                )
            ),
        ].slice(0, TITLE_MATCH_TITLE_LIMIT);
        if (!hasWorker() && local) {
            try {
                return await local.match(unique);
            } catch (error) {
                console.warn('Title matching on this device failed:', error);
                return null;
            }
        }
        const matches: CatalogTitleMatch[] = [];
        for (
            let start = 0;
            start < unique.length;
            start += TITLE_MATCH_REQUEST_SIZE
        ) {
            try {
                matches.push(
                    ...(await window.electron.dbMatchTitles(
                        unique.slice(start, start + TITLE_MATCH_REQUEST_SIZE)
                    ))
                );
            } catch (error) {
                // All or nothing, as with one request.
                console.warn('Cross-playlist title matching failed:', error);
                return null;
            }
        }
        return matches;
    }
}
