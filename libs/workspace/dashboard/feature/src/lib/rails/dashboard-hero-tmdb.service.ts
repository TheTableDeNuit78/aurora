import { Injectable, inject } from '@angular/core';
import {
    FailedUntilBack,
    TmdbEnrichmentService,
    extractYear,
    tmdbBackdropUrl,
} from '@iptvnator/services';
import {
    DashboardTmdbAttempt,
    DashboardTmdbLookupItem,
    askDashboardTmdb,
    buildDashboardTmdbAttempts,
    dashboardTmdbLookupKey,
} from '@iptvnator/workspace/dashboard/data-access';

/** TMDB extras for the dashboard hero, patched in after first paint */
export interface DashboardHeroTmdbExtras {
    readonly backdropUrl: string | null;
    /** TMDB's best-voted wide image with no text on it, when it has one */
    readonly textlessBackdropUrl?: string | null;
    /**
     * The second best of those, when TMDB has two (C261: Films' and Series'
     * showcase fades to it at half time). Absent otherwise.
     */
    readonly secondBackdropUrl?: string;
    readonly rating: string | null;
    readonly genres: readonly string[];
    /** TMDB plot, in the enrichment language; null when TMDB has none */
    readonly overview: string | null;
    /** Release (movie) or first-air (series) year */
    readonly year: number | null;
    /**
     * A film's running time in minutes ("1 h 52" on the showcase, as the old
     * Aurora wrote it); null for a series, whose episodes each have theirs.
     */
    readonly runtimeMinutes?: number | null;
}

/** Everything the hero lookup reads off an activity row */
export type DashboardHeroTmdbItem = DashboardTmdbLookupItem;

const MAX_HERO_GENRES = 2;

/**
 * Best-effort TMDB extras for the hero slides (backdrop, rating, genres,
 * overview, year).
 * Goes through the enrichment facade, so items already opened in a detail
 * view resolve from the SQLite cache without network. Results are memoized
 * per lookup identity for the session — dashboard revisits skip the IPC
 * round-trip.
 *
 * The lookup attempts and their identity key are shared with the
 * recommendations rail (`dashboard-tmdb-lookup.util.ts`), so the two can
 * never disagree about how an activity row resolves to TMDB.
 */
@Injectable({ providedIn: 'root' })
export class DashboardHeroTmdbService {
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly memo = new Map<
        string,
        Promise<DashboardHeroTmdbExtras | null>
    >();
    private readonly answered = new Map<
        string,
        DashboardHeroTmdbExtras | null
    >();
    /** The lookups TMDB gave nothing for, by `lookupKey`. */
    private readonly unanswered = new FailedUntilBack();
    /** What TMDB could not be asked, by `keyFor`: no answer of its own. */
    private readonly notAsked = new Set<string>();

    /**
     * What TMDB answered in this session, by `keyFor`: a showcase opened
     * again starts from it, with nothing to wait for.
     */
    get answers(): ReadonlyMap<string, DashboardHeroTmdbExtras | null> {
        return this.answered;
    }

    /** Reactive when read inside a computed (settings signal underneath) */
    isEnabled(): boolean {
        return this.enrichment.isEnabled();
    }

    /**
     * Identity of the lookup for an item — the memo key, and the staleness
     * guard callers compare against while a request is in flight. The TMDB
     * language is part of it: the overview and genre names are localized,
     * so a language change must load them again. So does his own choice on
     * the title's sheet, as he makes it. And « nothing » heard while the
     * device had no network is no answer of TMDB's: once it is back, the key
     * changes and the title is asked again
     * (DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7). Reactive when read inside
     * a computed or effect (signals underneath).
     */
    keyFor(item: DashboardHeroTmdbItem): string {
        const key = this.lookupKey(item);
        const round = this.unanswered.round(key);
        return round ? `${key}//${round}` : key;
    }

    private lookupKey(item: DashboardHeroTmdbItem): string {
        return `${this.enrichment.language()}//${dashboardTmdbLookupKey(item)}`;
    }

    getExtras(
        item: DashboardHeroTmdbItem
    ): Promise<DashboardHeroTmdbExtras | null> {
        const attempts = buildDashboardTmdbAttempts(item);
        if (!this.enrichment.isEnabled() || attempts.length === 0) {
            return Promise.resolve(null);
        }

        const key = this.keyFor(item);
        const cached = this.memo.get(key);
        if (cached) {
            return cached;
        }

        const lookup = this.lookupKey(item);
        const pending = this.loadExtras(attempts, () =>
            this.notAsked.add(key)
        ).then((extras) => {
            this.answered.set(key, extras);
            if (!extras) this.unanswered.add(lookup);
            return extras;
        });
        this.memo.set(key, pending);
        return pending;
    }

    /**
     * The same, asked before a showcase is opened. TMDB's « nothing » is kept
     * like any answer: the title's place goes to the next with the click, not
     * once TMDB has said it again. With the line down « nothing » comes back
     * too: that one is not kept, the click asks again, and it is asked once
     * only before it.
     */
    async getExtrasAhead(
        item: DashboardHeroTmdbItem
    ): Promise<DashboardHeroTmdbExtras | null> {
        const key = this.keyFor(item);
        if (this.memo.has(key) || !this.enrichment.isEnabled()) {
            return this.getExtras(item);
        }
        if (this.notAsked.has(key)) {
            return null;
        }
        const extras = await this.getExtras(item);
        if (!extras && this.notAsked.has(key)) {
            this.memo.delete(key);
            this.answered.delete(key);
        }
        return extras;
    }

    private async loadExtras(
        attempts: readonly DashboardTmdbAttempt[],
        onUnanswered: () => void
    ): Promise<DashboardHeroTmdbExtras | null> {
        try {
            for (const attempt of attempts) {
                const details = await askDashboardTmdb(
                    this.enrichment,
                    attempt,
                    onUnanswered
                );
                if (details) {
                    return toHeroExtras(details);
                }
                // A number he chose is a title TMDB has: a failure too.
                if (attempt.chosen) onUnanswered();
            }

            return null;
        } catch (error) {
            console.warn('Dashboard hero TMDB extras failed:', error);
            onUnanswered();
            return null;
        }
    }
}

function toHeroExtras(details: {
    backdrop_path?: string | null;
    textless_backdrop_path?: string | null;
    textless_backdrop_path_2?: string | null;
    vote_average?: number;
    vote_count?: number;
    genres?: { name?: string }[];
    overview?: string;
    release_date?: string;
    first_air_date?: string;
    runtime?: number | null;
}): DashboardHeroTmdbExtras {
    const runtimeMinutes =
        typeof details.runtime === 'number' && details.runtime > 0
            ? Math.round(details.runtime)
            : null;
    const secondBackdropUrl = tmdbBackdropUrl(details.textless_backdrop_path_2);
    const rating =
        (details.vote_count ?? 0) > 0 && details.vote_average
            ? details.vote_average.toFixed(1)
            : null;

    return {
        backdropUrl: tmdbBackdropUrl(details.backdrop_path),
        textlessBackdropUrl: tmdbBackdropUrl(details.textless_backdrop_path),
        rating,
        genres: (details.genres ?? [])
            .map((genre) => genre.name)
            .filter((name): name is string => Boolean(name))
            .slice(0, MAX_HERO_GENRES),
        overview: details.overview?.trim() || null,
        year: extractYear(details.release_date ?? details.first_air_date),
        ...(runtimeMinutes ? { runtimeMinutes } : {}),
        ...(secondBackdropUrl ? { secondBackdropUrl } : {}),
    };
}
