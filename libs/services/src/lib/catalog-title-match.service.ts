import { Injectable } from '@angular/core';
import {
    CatalogTitleMatch,
    normalizeTitleKeys,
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
    const compatible: CatalogTitleMatch[] = [];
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
            if (titleYearsCompatible(lookup.year, row.trailingYear)) {
                compatible.push(row);
            }
        }
    }

    return (
        (lookup.year !== null
            ? compatible.find((row) => row.trailingYear === lookup.year)
            : undefined) ??
        compatible.find((row) => row.trailingYear === null) ??
        compatible[0] ??
        null
    );
}

/**
 * Titles per `DB_MATCH_TITLES` request. The DB worker answers one request
 * at a time and runs a ranked FTS query per title, a second or more for a
 * common word on a large catalog; a whole rail's batch in one request held
 * every other read (the dashboard's playback positions among them) behind
 * it for up to a minute and a half. Small requests, sent one after
 * another, let those reads in between.
 */
export const TITLE_MATCH_REQUEST_SIZE = 5;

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

    async matchTitles(titles: string[]): Promise<CatalogTitleMatch[]> {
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
                // As the worker's: an empty answer is a failed lookup.
                console.warn('Title matching on this device failed:', error);
                return [];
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
                // All or nothing, as with one request: callers treat an
                // empty answer as a failed lookup they may run again.
                console.warn('Cross-playlist title matching failed:', error);
                return [];
            }
        }
        return matches;
    }
}
