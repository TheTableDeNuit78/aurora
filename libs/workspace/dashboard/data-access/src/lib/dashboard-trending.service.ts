import { computed, Injectable, inject, signal } from '@angular/core';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
    groupTitleMatchesByKey,
    matchQueryTitles,
    pickTitleMatch,
    titleAliases,
} from '@iptvnator/services';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import type {
    CatalogTitleLookup,
    TmdbTrendingEntry,
} from '@iptvnator/services';
import { DashboardDataService } from './dashboard-data.service';
import { hiddenTitleLookup } from './dashboard-hidden-titles.util';
import { libraryRevision } from './dashboard-library-revision';

/** One trending card: a TMDB entry found in the library */
export interface DashboardTrendingItem extends TmdbTrendingEntry {
    /** Its confident match in an imported Xtream playlist */
    match: CatalogTitleMatch;
}

/**
 * TMDB's whole weekly page of each list (20 films, 20 series): the rail
 * searches them all, the most popular first, for the cards it keeps.
 */
export const TRENDING_SEARCHED = 40;
/** The cards the rail shows at most (TMDB's 18 before C486 B). */
export const TRENDING_SHOWN = 18;

/**
 * "Trending this week" dashboard rail data. Requires the TMDB opt-in and
 * the title matching: the Electron DB worker, or a phone's kept catalogs
 * (3R-TEL-ACCUEIL-TMDB-F5); hidden on a plain web page. Only the titles of
 * the library are shown — in French with « Français seulement », the
 * matcher's own rule — so every card opens its sheet (C486 B, Hugo, 10 Dec
 * 2026 at 15:44: « ne pas les mettre que des films français dans […]
 * tendances de la semaine »; before, a title not in the library opened an
 * empty search). Trending lists are cached for a day, and the title match
 * runs as ONE batched `matchTitles` call, fired only after the dashboard's
 * own data has loaded so it never competes for the worker.
 */
@Injectable({ providedIn: 'root' })
export class DashboardTrendingService {
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly data = inject(DashboardDataService);

    private readonly loaded = signal<{
        entries: TmdbTrendingEntry[];
        matches: CatalogTitleMatch[];
    }>({ entries: [], matches: [] });
    /**
     * The trending entries found in the library, in TMDB's order, at most
     * `TRENDING_SHOWN`. A match in an account being deleted, or gone, no
     * longer counts: the card finds the title in another account, or leaves
     * the rail for the next one found (3B-SUPPR-COMPTE-RAILS). So does a
     * title hidden by hand from Films or Series, until it is shown again
     * (3R-ACCUEIL-TMDB-TITRE-MASQUE-F3).
     */
    readonly items = computed<DashboardTrendingItem[]>(() => {
        const { entries, matches } = this.loaded();
        const present = matches.filter((match) =>
            this.data.isPresentSource(match.playlistId)
        );
        const grouped = groupTitleMatchesByKey(present);
        const isHidden = hiddenTitleLookup(
            present,
            this.data.hiddenTitleKeys()
        );
        const items: DashboardTrendingItem[] = [];
        for (const entry of entries) {
            if (items.length === TRENDING_SHOWN) break;
            const lookup = trendingLookup(entry);
            const match = isHidden(lookup)
                ? null
                : pickTitleMatch(lookup, grouped);
            if (match) items.push({ ...entry, match });
        }
        return items;
    });
    /** A first load runs: its waiting row may show (never for a retry). */
    readonly loading = signal(false);
    private running: Promise<void | 'failed'> | null = null;

    /** The `libraryRevision` the matches were read under. */
    private loadedRevision: string | null = null;

    get isAvailable(): boolean {
        return this.enrichment.isEnabled() && this.titleMatch.isAvailable;
    }

    /**
     * Runs once per app session on success, and again each time "Show
     * French content only" changes: the library matches were read under
     * the other value (the trending list itself is cached for a day); in
     * the phone app, also each time it kept new lists (3.51).
     * Empty or failed loads (TMDB temporarily unreachable, the library not
     * read) do NOT latch, so the rail is not hidden until an app restart:
     * they answer « failed », and the open Home asks again (a `retry`), as
     * the next visit does.
     */
    load(retry = false): Promise<void | 'failed'> {
        // Asked while it runs (the Home left, then opened again): the same
        // answer, so the page now open knows when it failed.
        this.running ??= this.loadUntilCurrent(retry);
        return this.running;
    }

    private async loadUntilCurrent(retry: boolean): Promise<void | 'failed'> {
        try {
            let revision = libraryRevision();
            let answer = await this.loadOnce(revision, retry);
            // It changed while this load ran: its matches are stale.
            while (
                this.loadedRevision === revision &&
                libraryRevision() !== revision
            ) {
                revision = libraryRevision();
                answer = await this.loadOnce(revision, false);
            }
            return answer;
        } finally {
            this.running = null;
        }
    }

    private async loadOnce(
        revision: string,
        retry: boolean
    ): Promise<void | 'failed'> {
        if (this.loadedRevision === revision || !this.isAvailable) {
            return;
        }
        this.loading.set(!retry);

        let read = false;
        try {
            const entries =
                await this.enrichment.getTrendingWeek(TRENDING_SEARCHED);
            const matches =
                entries.length > 0
                    ? await this.titleMatch.lookUpTitles(
                          matchQueryTitles(entries)
                      )
                    : null;
            if (matches) {
                this.loaded.set({ entries, matches });
                this.loadedRevision = revision;
                read = true;
            }
        } catch (error) {
            console.warn('Dashboard trending load failed:', error);
        } finally {
            this.loading.set(false);
        }
        return read ? undefined : 'failed';
    }
}

/** A trending entry as the library is searched for it. */
function trendingLookup(entry: TmdbTrendingEntry): CatalogTitleLookup {
    return {
        type: entry.mediaType === 'movie' ? 'movie' : 'series',
        // The original title too (« L'Odyssée » → « The Odyssey »).
        titles: titleAliases(entry),
        year: entry.year,
    };
}
