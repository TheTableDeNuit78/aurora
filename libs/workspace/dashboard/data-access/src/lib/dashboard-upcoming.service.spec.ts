import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TmdbAiringService,
    TmdbEnrichmentService,
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import { DashboardDataService } from './dashboard-data.service';
import {
    DASHBOARD_UPCOMING_STORAGE_KEY,
    DashboardUpcomingService,
} from './dashboard-upcoming.service';

interface Row {
    playlist_id: string;
    xtream_id: number;
    title: string;
    type: 'series' | 'movie';
    source: 'xtream';
}

/** 23 December 2026, noon: « cette semaine » ends on the 29th. */
const TODAY = '2026-12-23';
const TOMORROW = '2026-12-24';

const row = (
    xtream_id: number,
    title: string,
    { playlist_id = 'a', type = 'series' }: Partial<Row> = {}
): Row => ({ playlist_id, xtream_id, title, type, source: 'xtream' });

// Idea 77 (IDEES-DEC-2026.md:806): « Cette semaine dans tes séries ».
describe('DashboardUpcomingService', () => {
    /** TMDB's shows by name: their number, the day of their next episode. */
    let shows: Record<string, { id: number; date: string | null }>;
    const recent = signal<Row[]>([]);
    const favorites = signal<Row[]>([]);
    const recentLoaded = signal(true);
    const favoritesLoaded = signal(true);
    const enabled = signal(true);
    let enrichTv: jest.Mock;
    let getDetailsForMatch: jest.Mock;
    let getAiring: jest.Mock;

    /** The app opened: what it knew comes back from the storage. */
    function launch(): DashboardUpcomingService {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalRecentVodItems: recent,
                        globalFavoriteItems: favorites,
                        globalRecentLoaded: recentLoaded,
                        globalFavoritesLoaded: favoritesLoaded,
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: enabled,
                        enrichTv,
                        getDetailsForMatch,
                    },
                },
                { provide: TmdbAiringService, useValue: { getAiring } },
            ],
        });
        return TestBed.inject(DashboardUpcomingService);
    }

    const week = (service: DashboardUpcomingService, today = TODAY) =>
        service
            .week(service.answers, today)
            .map(({ series, date }) => `${series.item.title} ${date}`);
    const asked = () =>
        enrichTv.mock.calls.map(([{ title }]: [{ title: string }]) => title);

    beforeEach(() => {
        jest.useFakeTimers({ now: new Date(2026, 11, 23, 12) });
        localStorage.clear();
        shows = {};
        recent.set([]);
        favorites.set([]);
        recentLoaded.set(true);
        favoritesLoaded.set(true);
        enabled.set(true);
        enrichTv = jest.fn(async ({ title }: { title: string }) =>
            shows[title] ? { id: shows[title].id } : null
        );
        getDetailsForMatch = jest.fn(async (_type: string, id: number) => ({
            id,
        }));
        getAiring = jest.fn(async (id: number) => {
            const show = Object.values(shows).find((item) => item.id === id);
            return {
                next: { season: 3, episode: 7, date: show?.date ?? null },
                country: 'US',
            };
        });
    });

    afterEach(() => jest.useRealTimers());

    it('gives the episodes of today and of the six days after it, by day', async () => {
        shows = {
            Yesterday: { id: 1, date: '2026-12-22' },
            'Sixth day': { id: 2, date: '2026-12-29' },
            'Seventh day': { id: 3, date: '2026-12-30' },
            Today: { id: 4, date: TODAY },
            'No day yet': { id: 5, date: null },
        };
        recent.set(Object.keys(shows).map((title, i) => row(i, title)));
        const service = launch();
        const opened = service.answers;

        await service.load();

        expect(week(service)).toEqual([
            'Today 2026-12-23',
            'Sixth day 2026-12-29',
        ]);
        expect(service.week(service.answers, TODAY)[0]).toMatchObject({
            season: 3,
            episode: 7,
        });
        // The next day, the week has moved by one.
        expect(week(service, TOMORROW)).toEqual([
            'Sixth day 2026-12-29',
            'Seventh day 2026-12-30',
        ]);
        // What the home page took when it opened did not change under it.
        expect(service.week(opened, TODAY)).toEqual([]);
    });

    it('takes his history, then his favorites: each series once, a show of two accounts once, no film', async () => {
        shows = {
            Dark: { id: 10, date: '2026-12-25' },
            'Dark 4K': { id: 10, date: '2026-12-25' },
            Silo: { id: 11, date: TOMORROW },
        };
        recent.set([row(1, 'Dark'), row(2, 'Dune', { type: 'movie' })]);
        favorites.set([
            row(3, 'Dark 4K', { playlist_id: 'b' }),
            row(1, 'Dark'),
            row(4, 'Silo'),
        ]);
        const service = launch();

        await service.load();

        expect(asked()).toEqual(['Dark', 'Dark 4K', 'Silo']);
        expect(
            service
                .week(service.answers, TODAY)
                .map(({ series }) => [series.from, series.item.title])
        ).toEqual([
            ['favorite', 'Silo'],
            ['recent', 'Dark'],
        ]);
    });

    it('asks about sixty series at most, the last watched first', async () => {
        recent.set(Array.from({ length: 40 }, (_, i) => row(i, `seen ${i}`)));
        favorites.set(
            Array.from({ length: 30 }, (_, i) => row(100 + i, `starred ${i}`))
        );

        await launch().load();

        expect(asked()).toHaveLength(60);
        expect(asked()[0]).toBe('seen 0');
        expect(asked()[59]).toBe('starred 19');
    });

    it('asks one at a time, once a day, even after a restart', async () => {
        shows = {
            Dark: { id: 10, date: '2026-12-25' },
            Silo: { id: 11, date: TOMORROW },
            Fallout: { id: 12, date: null },
        };
        recent.set([row(1, 'Dark'), row(2, 'Silo')]);
        let running = 0;
        let most = 0;
        const answer = enrichTv.getMockImplementation();
        enrichTv.mockImplementation(async (query) => {
            most = Math.max(most, ++running);
            // One starred meanwhile is asked about as well.
            favorites.set([row(3, 'Fallout')]);
            await Promise.resolve();
            running--;
            return answer?.(query);
        });
        const service = launch();

        await Promise.all([service.load(), service.load()]);
        await service.load();
        const again = launch();
        await again.load();

        expect(asked()).toEqual(['Dark', 'Silo', 'Fallout']);
        expect(most).toBe(1);
        expect(week(again)).toEqual(['Silo 2026-12-24', 'Dark 2026-12-25']);

        jest.setSystemTime(new Date(2026, 11, 24, 0, 5));
        await again.load();
        expect(asked()).toHaveLength(6);
    });

    it('keeps the day it knew when TMDB does not answer, and asks again at the next visit', async () => {
        shows = {
            Dark: { id: 10, date: '2026-12-25' },
            Silo: { id: 11, date: '2026-12-26' },
        };
        recent.set([row(1, 'Dark'), row(2, 'Silo')]);
        const service = launch();
        await service.load();

        jest.setSystemTime(new Date(2026, 11, 24, 12));
        shows['Silo'].date = '2026-12-27';
        getAiring.mockResolvedValueOnce(null);
        await service.load();
        expect(week(service, TOMORROW)).toEqual([
            'Dark 2026-12-25',
            'Silo 2026-12-27',
        ]);

        enrichTv.mockClear();
        enrichTv.mockRejectedValueOnce(new Error('offline'));
        await service.load();
        expect(week(service, TOMORROW)[0]).toBe('Dark 2026-12-25');
        await service.load();
        await service.load();
        expect(asked()).toEqual(['Dark', 'Dark']);
    });

    it('lets go of a series he no longer has, and of what the storage holds wrong', async () => {
        const known = {
            asked: TODAY,
            tmdbId: 10,
            next: { season: 1, episode: 2, date: TOMORROW },
        };
        localStorage.setItem(DASHBOARD_UPCOMING_STORAGE_KEY, '{ broken');
        expect(launch().answers).toEqual({});
        localStorage.setItem(
            DASHBOARD_UPCOMING_STORAGE_KEY,
            JSON.stringify({
                'a::1': known,
                'a::2': null,
                'a::3': { ...known, asked: 3 },
                'a::4': { ...known, next: { season: 1 } },
                'a::5': { asked: TODAY, tmdbId: 10 },
            })
        );
        const service = launch();
        expect(service.answers).toEqual({ 'a::1': known });

        shows = { Silo: { id: 11, date: null } };
        recent.set([row(9, 'Silo')]);
        await service.load();
        expect(service.answers).toEqual({
            'a::9': { asked: TODAY, tmdbId: 11, next: null },
        });
        expect(launch().answers).toEqual(service.answers);
    });

    it('keeps a place only while his series are read, and when a known day falls in the week', async () => {
        shows = { Dark: { id: 10, date: '2026-12-29' } };
        recent.set([row(1, 'Dark')]);
        await launch().load();
        favoritesLoaded.set(false);

        const service = launch();
        // Its history is there, its favorites are not: the row waits whole.
        expect(week(service)).toEqual([]);
        expect(service.isExpected(service.answers, TODAY)).toBe(true);
        expect(service.isExpected(service.answers, '2026-12-30')).toBe(false);

        favoritesLoaded.set(true);
        expect(service.isExpected(service.answers, TODAY)).toBe(false);
        expect(week(service)).toEqual(['Dark 2026-12-29']);
    });

    // DEFAUT-VITRINE-CHOIX-TMDB-F2: the day of the wrong show stayed.
    it('leaves the show he puts right by hand at once, and asks about his', async () => {
        const choose = (choice: TmdbMatchChoice | null) => {
            const key = tmdbMatchTitleKey('tv', 'Dark') as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            tellTmdbTitleChoice({
                mediaType: 'tv',
                title: 'Dark',
                choice,
            });
        };
        shows = {
            Dark: { id: 10, date: '2026-12-25' },
            'Dark, his': { id: 77, date: TOMORROW },
        };
        recent.set([row(1, 'Dark')]);
        const service = launch();
        await service.load();
        expect(week(service)).toEqual(['Dark 2026-12-25']);

        choose({ mode: 'manual', tmdbId: 77, title: 'Dark' });
        expect(week(service)).toEqual([]);
        await service.load();
        await service.load();
        expect(getDetailsForMatch.mock.calls).toEqual([['tv', 77]]);
        expect(week(launch())).toEqual(['Dark 2026-12-24']);

        // « Automatique »: the show of before, asked again the same day.
        choose(null);
        const again = launch();
        expect(week(again)).toEqual([]);
        await again.load();
        expect(week(again)).toEqual(['Dark 2026-12-25']);
        expect(asked()).toEqual(['Dark', 'Dark']);
    });

    it('asks nothing while TMDB is off', async () => {
        recent.set([row(1, 'Dark')]);
        enabled.set(false);

        await launch().load();

        expect(enrichTv).not.toHaveBeenCalled();
    });
});
