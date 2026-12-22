import { computed, Injectable, inject, signal } from '@angular/core';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
    contentLanguageRevision,
    groupTitleMatchesByKey,
    pickTitleMatch,
} from '@iptvnator/services';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import type { TmdbTrendingEntry } from '@iptvnator/services';
import { DashboardDataService } from './dashboard-data.service';

/** One trending card: TMDB entry + optional library match for navigation */
export interface DashboardTrendingItem extends TmdbTrendingEntry {
    /** Confident match in an imported Xtream playlist, when found */
    match: CatalogTitleMatch | null;
}

/**
 * "Trending this week" dashboard rail data. Requires the TMDB opt-in and
 * (for availability matching / navigation) the title matching: the Electron
 * DB worker, or a phone's kept catalogs (3R-TEL-ACCUEIL-TMDB-F5); hidden on
 * a plain web page. Trending lists are cached for a day, and the
 * title match runs as ONE batched `matchTitles` call, fired only after the
 * dashboard's own data has loaded so it never competes for the worker.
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
     * Trending entries with their library match. A match in an account
     * being deleted, or gone, no longer counts: the card stays a TMDB title,
     * or finds the title in another account (3B-SUPPR-COMPTE-RAILS).
     */
    readonly items = computed<DashboardTrendingItem[]>(() => {
        const { entries, matches } = this.loaded();
        const grouped = groupTitleMatchesByKey(
            matches.filter((match) =>
                this.data.isPresentSource(match.playlistId)
            )
        );
        return entries.map((entry) => ({
            ...entry,
            match: this.matchFor(entry, grouped),
        }));
    });
    readonly loading = signal(false);

    /** The "French content only" revision the matches were read under. */
    private loadedRevision: number | null = null;

    get isAvailable(): boolean {
        return this.enrichment.isEnabled() && this.titleMatch.isAvailable;
    }

    /**
     * Runs once per app session on success, and again each time "Show
     * French content only" changes: the library matches were read under
     * the other value (the trending list itself is cached for a day).
     * Empty or failed loads (TMDB temporarily unreachable) do NOT latch, so
     * the next dashboard visit retries instead of hiding the rail until an
     * app restart.
     */
    async load(): Promise<void> {
        const revision = contentLanguageRevision();
        if (
            this.loadedRevision === revision ||
            this.loading() ||
            !this.isAvailable
        ) {
            return;
        }
        this.loading.set(true);

        try {
            const entries = await this.enrichment.getTrendingWeek();
            if (entries.length === 0) {
                return;
            }

            const matches = await this.titleMatch.matchTitles(
                entries.map((entry) => entry.title)
            );
            this.loaded.set({ entries, matches });
            this.loadedRevision = revision;
        } catch (error) {
            console.warn('Dashboard trending load failed:', error);
        } finally {
            this.loading.set(false);
        }
        // The option changed while this load ran: its matches are stale.
        if (
            this.loadedRevision === revision &&
            contentLanguageRevision() !== revision
        ) {
            void this.load();
        }
    }

    private matchFor(
        entry: TmdbTrendingEntry,
        grouped: ReadonlyMap<string, CatalogTitleMatch[]>
    ): CatalogTitleMatch | null {
        return pickTitleMatch(
            {
                type: entry.mediaType === 'movie' ? 'movie' : 'series',
                titles: [entry.title],
                year: entry.year,
            },
            grouped
        );
    }
}
