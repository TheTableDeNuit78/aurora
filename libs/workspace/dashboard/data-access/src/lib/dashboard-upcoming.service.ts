import { Injectable, computed, inject } from '@angular/core';
import { TmdbAiringService, TmdbEnrichmentService } from '@iptvnator/services';
import { localDay } from '@iptvnator/shared/tmdb';
import {
    DashboardDataService,
    type DashboardFavoriteItem,
    type GlobalRecentItem,
} from './dashboard-data.service';
import {
    askDashboardTmdb,
    buildDashboardTmdbAttempts,
    type DashboardTmdbAttempt,
} from './dashboard-tmdb-lookup.util';

/** Where the announced days stay, across launches. */
export const DASHBOARD_UPCOMING_STORAGE_KEY =
    'aurora:dashboard-upcoming-episodes';

/** « Cette semaine »: today and the six days after it. */
const WEEK_DAYS = 7;
/** His series asked about, the last watched first: one request each a day. */
const MAX_SERIES = 60;

/** A series he watches, or keeps in his favorites, as the home page has it. */
export type DashboardUpcomingSeries =
    | { readonly from: 'recent'; readonly item: GlobalRecentItem }
    | { readonly from: 'favorite'; readonly item: DashboardFavoriteItem };

/** What TMDB said of a series, the last day it was asked. */
export interface DashboardUpcomingAnswer {
    /** The local day it was asked: once a day is enough. */
    readonly asked: string;
    readonly tmdbId: number;
    /** The number he had chosen by hand (« Choisir dans TMDB »), if any. */
    readonly chosen?: number;
    /** The next episode; null when none is announced with its whole day. */
    readonly next: {
        readonly season: number;
        readonly episode: number;
        /** `YYYY-MM-DD`, its first airing in its country of origin. */
        readonly date: string;
    } | null;
}

/** By series: `playlist::series`. */
export type DashboardUpcomingAnswers = Readonly<
    Record<string, DashboardUpcomingAnswer>
>;

export interface DashboardUpcomingEpisode {
    readonly series: DashboardUpcomingSeries;
    readonly season: number;
    readonly episode: number;
    readonly date: string;
}

interface AskedSeries {
    readonly key: string;
    readonly series: DashboardUpcomingSeries;
    readonly lookup: DashboardTmdbAttempt;
}

function isAnswer(value: unknown): value is DashboardUpcomingAnswer {
    const answer = value as DashboardUpcomingAnswer | null;
    if (
        typeof answer?.asked !== 'string' ||
        !Number.isInteger(answer.tmdbId) ||
        answer.next === undefined
    ) {
        return false;
    }
    const { next } = answer;
    return (
        next === null ||
        (Number.isInteger(next.season) &&
            Number.isInteger(next.episode) &&
            typeof next.date === 'string')
    );
}

function readAnswers(): DashboardUpcomingAnswers {
    try {
        const stored: unknown = JSON.parse(
            localStorage.getItem(DASHBOARD_UPCOMING_STORAGE_KEY) ?? '{}'
        );
        const answers: Record<string, DashboardUpcomingAnswer> = {};
        for (const [key, answer] of Object.entries(stored ?? {})) {
            if (isAnswer(answer)) answers[key] = answer;
        }
        return answers;
    } catch {
        return {};
    }
}

/** Whether it is the answer for the show he means now: a choice since? No. */
function answersFor(
    answer: DashboardUpcomingAnswer | undefined,
    lookup: DashboardTmdbAttempt
): answer is DashboardUpcomingAnswer {
    const chosen = lookup.chosen ? lookup.tmdbId : undefined;
    return answer !== undefined && answer.chosen === chosen;
}

/** Whether `date` is `today` or one of the six days after it. */
function isThisWeek(date: string, today: string): boolean {
    const [year, month, day] = today.split('-').map(Number);
    const last = localDay(new Date(year, month - 1, day + WEEK_DAYS - 1));
    return date >= today && date <= last;
}

/**
 * Idea 77 (« Cette semaine dans tes séries »): the episodes TMDB announces
 * within the week, for the series of his history and of his favorites. Each
 * series is asked about once a day, one at a time, after the home page's own
 * reads (`injectDashboardUpcoming`); the day of its next episode is the one
 * its sheet says (`TmdbAiringService`). What is learned is kept for the next
 * visit to the home page: nothing moves under his eyes.
 */
@Injectable({ providedIn: 'root' })
export class DashboardUpcomingService {
    private readonly data = inject(DashboardDataService);
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly airing = inject(TmdbAiringService);

    private kept = readAnswers();
    private loading = false;

    /** His history and favorites are read: his series are known. */
    readonly ready = computed(
        () =>
            this.data.globalRecentLoaded() && this.data.globalFavoritesLoaded()
    );

    /** One entry per series of an account, the last watched first. */
    private readonly series = computed<readonly AskedSeries[]>(() => {
        const series = new Map<string, AskedSeries>();
        const add = (entry: DashboardUpcomingSeries) => {
            const { item } = entry;
            const key = `${item.playlist_id}::${item.xtream_id}`;
            if (series.size === MAX_SERIES || series.has(key)) return;
            const lookup = buildDashboardTmdbAttempts(item)[0];
            if (lookup?.mediaType !== 'tv') return;
            series.set(key, { key, series: entry, lookup });
        };
        for (const item of this.data.globalRecentVodItems()) {
            add({ from: 'recent', item });
        }
        for (const item of this.data.globalFavoriteItems()) {
            add({ from: 'favorite', item });
        }
        return [...series.values()];
    });

    /** Reads TMDB's state (a signal): turned off, the row goes at once. */
    get isAvailable(): boolean {
        return this.enrichment.isEnabled();
    }

    /** What is known now: the home page draws it as it was when it opened. */
    get answers(): DashboardUpcomingAnswers {
        return this.kept;
    }

    /**
     * The episodes of the week that starts `today`, by day; the same show in
     * two accounts is one episode, of the series watched last. None until his
     * history and his favorites are both read: the row comes in whole.
     */
    week(
        answers: DashboardUpcomingAnswers,
        today: string
    ): DashboardUpcomingEpisode[] {
        if (!this.ready()) return [];
        const shows = new Set<number>();
        const episodes: DashboardUpcomingEpisode[] = [];
        for (const { key, series, lookup } of this.series()) {
            const answer = answers[key];
            if (!answersFor(answer, lookup)) continue;
            const { next } = answer;
            if (!next || !isThisWeek(next.date, today)) continue;
            if (shows.has(answer.tmdbId)) continue;
            shows.add(answer.tmdbId);
            episodes.push({ series, ...next });
        }
        return episodes.sort((a, b) =>
            a.date === b.date ? 0 : a.date < b.date ? -1 : 1
        );
    }

    /** Whether a row is due before his series are read: its place is kept. */
    isExpected(answers: DashboardUpcomingAnswers, today: string): boolean {
        return (
            !this.ready() &&
            Object.values(answers).some(
                ({ next }) => next !== null && isThisWeek(next.date, today)
            )
        );
    }

    /**
     * Asks about each series not asked about today, one after the other. A
     * series TMDB does not answer for keeps what was known of it, and is
     * asked again at the next visit.
     */
    async load(): Promise<void> {
        if (this.loading) return;
        this.loading = true;
        try {
            const tried = new Set<string>();
            while (this.isAvailable) {
                const today = localDay(new Date());
                const next = this.series().find(({ key, lookup }) => {
                    const known = this.kept[key];
                    return (
                        !tried.has(key) &&
                        !(answersFor(known, lookup) && known.asked === today)
                    );
                });
                if (!next) return;
                tried.add(next.key);
                const answer = await this.ask(next.lookup, today);
                if (answer) this.keep(next.key, answer);
            }
        } finally {
            this.loading = false;
        }
    }

    private async ask(
        lookup: DashboardTmdbAttempt,
        asked: string
    ): Promise<DashboardUpcomingAnswer | null> {
        try {
            const show = await askDashboardTmdb(this.enrichment, lookup);
            const airing = show && (await this.airing.getAiring(show.id));
            if (!airing) return null;
            const { next } = airing;
            return {
                asked,
                tmdbId: show.id,
                ...(lookup.chosen ? { chosen: lookup.tmdbId } : {}),
                next: next?.date ? { ...next, date: next.date } : null,
            };
        } catch {
            return null;
        }
    }

    /** The answers of his series alone: one he no longer has is let go. */
    private keep(key: string, answer: DashboardUpcomingAnswer): void {
        const kept: Record<string, DashboardUpcomingAnswer> = {};
        for (const { key: known } of this.series()) {
            if (this.kept[known]) kept[known] = this.kept[known];
        }
        kept[key] = answer;
        this.kept = kept;
        try {
            localStorage.setItem(
                DASHBOARD_UPCOMING_STORAGE_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // No storage: known for this launch only.
        }
    }
}
