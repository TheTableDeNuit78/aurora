import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { TmdbCardTitleCandidate } from '@iptvnator/shared/interfaces';
import {
    TMDB_CARD_POSTER_BASE,
    type TmdbCardPosterHeard,
    TmdbCardPostersService,
} from './tmdb-card-posters.service';

// C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a card left on its letters
// takes the poster the French-names pass kept, asked once, all at once.
describe('TmdbCardPostersService', () => {
    const enabled = signal(true);
    let calls: TmdbCardTitleCandidate[][];
    let answer: (
        titles: readonly TmdbCardTitleCandidate[],
        heard: (posters: readonly TmdbCardPosterHeard[]) => void
    ) => Promise<void>;

    function setUp(): TmdbCardPostersService {
        const posters = TestBed.inject(TmdbCardPostersService);
        posters.install({
            enabled: () => enabled(),
            lookUp: (titles, heard) => {
                calls.push([...titles]);
                return answer(titles, heard);
            },
        });
        return posters;
    }

    beforeEach(() => {
        enabled.set(true);
        calls = [];
        answer = async (titles, heard) =>
            heard(
                titles.map((title) => [
                    title,
                    title.title === 'FR - Nemo (2003)' ? '/nemo.jpg' : null,
                ])
            );
    });

    afterEach(() => TestBed.resetTestingModule());

    it('a card drawn before the pass lends its source follows it', async () => {
        const posters = TestBed.inject(TmdbCardPostersService);
        const nemo = computed(() =>
            posters.posterOf('FR - Nemo (2003)', 'movie')
        );
        expect(nemo()).toBeUndefined();

        setUp();
        expect(nemo()).toBeUndefined();
        await Promise.resolve();
        await Promise.resolve();
        expect(nemo()).toBe(`${TMDB_CARD_POSTER_BASE}/nemo.jpg`);
    });

    it('asks every card of one render in one call, once, and the cards follow', async () => {
        const posters = setUp();
        const nemo = computed(() =>
            posters.posterOf('FR - Nemo (2003)', 'movie')
        );
        expect(nemo()).toBeUndefined();
        expect(posters.posterOf('FR - Dory (2016)', 'movie')).toBeUndefined();
        expect(posters.posterOf('FR - Nemo (2003)', 'series')).toBeUndefined();
        expect(calls).toEqual([]);

        await Promise.resolve();
        expect(calls).toEqual([
            [
                { title: 'FR - Nemo (2003)', type: 'movie' },
                { title: 'FR - Dory (2016)', type: 'movie' },
                { title: 'FR - Nemo (2003)', type: 'series' },
            ],
        ]);
        await Promise.resolve();
        expect(nemo()).toBe(`${TMDB_CARD_POSTER_BASE}/nemo.jpg`);
        expect(posters.posterOf('FR - Dory (2016)', 'movie')).toBeUndefined();
        // Known, a poster or none: never asked again this session.
        await Promise.resolve();
        expect(calls).toHaveLength(1);
    });

    it('waits for the pass on a title never judged, then takes its verdict', async () => {
        answer = async () => undefined;
        const posters = setUp();
        const arlo = computed(() =>
            posters.posterOf('FR - Arlo (2015)', 'movie')
        );
        expect(arlo()).toBeUndefined();
        await Promise.resolve();
        await Promise.resolve();
        expect(arlo()).toBeUndefined();
        expect(posters.posterOf('FR - Arlo (2015)', 'movie')).toBeUndefined();
        expect(calls).toHaveLength(1);

        posters.heard([
            {
                title: 'FR - Arlo (2015)',
                type: 'movie',
                tmdbId: 105864,
                name: 'Le Voyage d’Arlo',
                poster: '/arlo.jpg',
            },
            // No card asked for it: not kept.
            {
                title: 'FR - Autre (2015)',
                type: 'movie',
                tmdbId: 1,
                name: null,
                poster: '/autre.jpg',
            },
            // An old verdict without a poster says nothing of it.
            {
                title: 'FR - Arlo (2015)',
                type: 'series',
                tmdbId: 2,
                name: null,
            },
        ]);
        expect(arlo()).toBe(`${TMDB_CARD_POSTER_BASE}/arlo.jpg`);
        posters.posterOf('FR - Autre (2015)', 'movie');
        await Promise.resolve();
        expect(calls[1]).toEqual([
            { title: 'FR - Autre (2015)', type: 'movie' },
        ]);
    });

    it('draws nothing from TMDB with TMDB off, without the pass, or for a blank title', async () => {
        const posters = TestBed.inject(TmdbCardPostersService);
        expect(posters.posterOf('FR - Nemo (2003)', 'movie')).toBeUndefined();
        setUp();
        enabled.set(false);
        expect(posters.posterOf('FR - Nemo (2003)', 'movie')).toBeUndefined();
        enabled.set(true);
        expect(posters.posterOf('', 'movie')).toBeUndefined();
        expect(posters.posterOf(undefined, 'movie')).toBeUndefined();
        await Promise.resolve();
        expect(calls).toEqual([]);
    });

    it('forgets every poster when the TMDB cache is cleared, and asks again', async () => {
        const posters = setUp();
        posters.posterOf('FR - Nemo (2003)', 'movie');
        await Promise.resolve();
        await Promise.resolve();
        expect(posters.posterOf('FR - Nemo (2003)', 'movie')).toBe(
            `${TMDB_CARD_POSTER_BASE}/nemo.jpg`
        );
        posters.forget();
        expect(posters.posterOf('FR - Nemo (2003)', 'movie')).toBeUndefined();
        await Promise.resolve();
        expect(calls).toHaveLength(2);
    });

    it('drops an answer asked before the cache was cleared, even once asked again', async () => {
        const late: Array<(path: string) => void> = [];
        answer = (titles, heard) =>
            new Promise<void>((resolve) => {
                late.push((path) => {
                    heard(titles.map((title) => [title, path]));
                    resolve();
                });
            });
        const posters = setUp();
        posters.posterOf('FR - Nemo (2003)', 'movie');
        await Promise.resolve();
        posters.forget();
        posters.posterOf('FR - Nemo (2003)', 'movie');
        await Promise.resolve();
        expect(late).toHaveLength(2);
        late[0]('/old.jpg');
        await Promise.resolve();
        expect(posters.posterOf('FR - Nemo (2003)', 'movie')).toBeUndefined();
        late[1]('/new.jpg');
        await Promise.resolve();
        expect(posters.posterOf('FR - Nemo (2003)', 'movie')).toBe(
            `${TMDB_CARD_POSTER_BASE}/new.jpg`
        );
    });

    // The mobile app, 4.32: the phone app names the cards it draws.
    it('tells the phone app the cards drawn, with the poster only when TMDB gave it', () => {
        const page = globalThis as { AuroraPhone?: object };
        const posters = TestBed.inject(TmdbCardPostersService);
        const ask = jest.fn();
        const [title, type] = ['FR - Nemo (2003)', 'movie'] as const;
        const tmdb = 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/a.jpg';
        page.AuroraPhone = { tell: () => undefined };
        posters.drawn(title, type, tmdb);
        posters.followDrawn(ask);
        posters.drawn('', type, tmdb);
        expect(ask).not.toHaveBeenCalled();

        posters.drawn(title, type, tmdb);
        posters.drawn('FR - Dark', 'series', 'http://p.example/dark.jpg');
        posters.drawn(title, type, undefined);
        delete page.AuroraPhone;
        posters.drawn(title, type, tmdb);
        expect(ask.mock.calls).toEqual([
            [{ title, type, providerPoster: tmdb }],
            [{ title: 'FR - Dark', type: 'series', providerPoster: null }],
            [{ title, type, providerPoster: null }],
        ]);
    });

    it('asks the worker 200 titles at a time', async () => {
        const posters = setUp();
        for (let index = 0; index < 450; index++) {
            posters.posterOf(`FR - Synthetic ${index} (2020)`, 'movie');
        }
        await Promise.resolve();
        expect(calls.map((titles) => titles.length)).toEqual([200, 200, 50]);
    });
});
