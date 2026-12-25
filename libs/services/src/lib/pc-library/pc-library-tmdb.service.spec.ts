import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbCacheService } from '../tmdb/tmdb-cache.service';
import { TmdbCollectionService } from '../tmdb/tmdb-collection.service';
import { TmdbEnrichmentService } from '../tmdb/tmdb-enrichment.service';
import { PcLibraryFilmByLength } from './pc-library-film-by-length';
import { pcLibraryTitleForms } from './pc-library-title-forms';
import type { PcLibraryTmdbTitle } from './pc-library-tmdb-page';
import {
    PcLibraryTmdbService,
    withPcLibraryPoster,
} from './pc-library-tmdb.service';

const IMAGES = 'https://image.tmdb.org/t/p';
const MISS_KEPT_MS = 5 * 60 * 1000;

const film = (title: string, more: Partial<PcLibraryTmdbTitle> = {}) =>
    ({ kind: 'film', key: title, title, ...more }) as PcLibraryTmdbTitle;
const DUNE = film('Dune', { year: 2021, tmdbId: 438631 });
const DUNE_PAGE = {
    id: 438631,
    title: 'Dune : Première partie',
    original_title: 'Dune',
    release_date: '2021-09-15',
    overview: ' Paul Atréides part pour Arrakis. ',
    poster_path: '/dune.jpg',
    backdrop_path: '/sable.jpg',
    runtime: 155,
    vote_average: 7.78,
    vote_count: 12000,
    genres: [{ id: 878, name: 'Science-Fiction' }],
    credits: {
        cast: [{ id: 1, name: 'Timothée Chalamet', character: 'Paul' }],
    },
};

describe('PcLibraryTmdbService', () => {
    const enabled = signal(true);
    const language = signal('fr-FR');
    const clears = signal(0);
    const enrichMovie = jest.fn();
    const enrichTv = jest.fn();
    const getSeason = jest.fn();
    const findByLength = jest.fn();
    const getCollection = jest.fn();
    let service: PcLibraryTmdbService;

    /** Everything asked is answered, told and drawn. */
    const settle = (ms = 500) => jest.advanceTimersByTimeAsync(ms);
    const asked = () => enrichMovie.mock.calls.map(([query]) => query.title);

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
        enabled.set(true);
        language.set('fr-FR');
        clears.set(0);
        enrichMovie.mockReset().mockResolvedValue(null);
        enrichTv.mockReset().mockResolvedValue(null);
        getSeason.mockReset().mockResolvedValue(null);
        findByLength.mockReset().mockResolvedValue(null);
        getCollection.mockReset().mockResolvedValue(null);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        enrichMovie,
                        enrichTv,
                        getSeason,
                        isEnabled: enabled,
                        language,
                    },
                },
                { provide: TmdbCacheService, useValue: { clears } },
                {
                    provide: TmdbCollectionService,
                    useValue: { getCollection },
                },
                {
                    provide: PcLibraryFilmByLength,
                    useValue: { find: findByLength },
                },
            ],
        });
        service = TestBed.inject(PcLibraryTmdbService);
    });

    afterEach(() => jest.useRealTimers());

    it("asks a film by its .nfo's number, its title and its year, once for its card, its sheet and its other file", async () => {
        enrichMovie.mockResolvedValue(DUNE_PAGE);
        const sheet = service.detail(DUNE);
        // What is known of it asks nothing.
        expect(service.known(DUNE)).toBeNull();
        await settle();
        expect(enrichMovie).not.toHaveBeenCalled();

        expect(sheet()).toBeNull();
        expect(service.poster(DUNE)).toBeNull();
        expect(service.poster({ ...DUNE, key: 'dune-4k' })).toBeNull();
        await settle();

        expect(enrichMovie.mock.calls).toEqual([
            [{ tmdbId: 438631, title: 'Dune', year: 2021 }],
        ]);
        expect(service.poster(DUNE)).toBe(`${IMAGES}/w500/dune.jpg`);
        expect(sheet()).toEqual({
            tmdbId: 438631,
            title: 'Dune : Première partie',
            originalTitle: 'Dune',
            year: 2021,
            posterUrl: `${IMAGES}/w500/dune.jpg`,
            backdropUrl: `${IMAGES}/w1280/sable.jpg`,
            plot: 'Paul Atréides part pour Arrakis.',
            rating: 7.8,
            genres: ['Science-Fiction'],
            cast: [
                expect.objectContaining({
                    tmdbPersonId: 1,
                    name: 'Timothée Chalamet',
                    role: 'Paul',
                }),
            ],
            durationMinutes: 155,
        });
        expect(service.known(DUNE)).toBe(sheet());
    });

    it('asks a name TMDB does not know by its other spellings, in turn, until one is known', async () => {
        enrichMovie.mockImplementation(async ({ title }) =>
            title === 'Fast & Furious 5' ? DUNE_PAGE : null
        );
        const five = film('Fast and Furious 5', { year: 2011, tmdbId: 7 });
        service.poster(five);
        expect(service.year(five)).toBe(2011);
        service.poster(film('Zodiac'));
        await settle();

        expect(service.poster(five)).toBe(`${IMAGES}/w500/dune.jpg`);
        expect(service.year(five)).toBe(2021);
        expect(enrichMovie.mock.calls).toEqual([
            [{ tmdbId: 7, title: 'Fast and Furious 5', year: 2011 }],
            [{ title: 'Zodiac' }],
            [{ title: 'Fast & Furious 5', year: 2011 }],
        ]);
    });

    it('tells a film its name did not by its length, and takes no poster away when the length comes later', async () => {
        const five = film('Transformers 5');
        const measured = { ...five, durationSeconds: 8_940 };
        // Its .nfo tells the film: no other is looked for by its length.
        const numbered = { ...measured, key: 'nfo', tmdbId: 7 };
        service.poster(five);
        service.poster(numbered);
        await settle();
        expect(service.waiting(five)).toBe(false);
        expect(service.waiting(numbered)).toBe(false);
        expect(findByLength).not.toHaveBeenCalled();

        findByLength.mockResolvedValue(DUNE_PAGE);
        // Its sheet keeps the place of what may still come.
        expect(service.waiting(measured)).toBe(true);
        expect(service.poster(measured)).toBeNull();
        expect(service.poster(numbered)).toBeNull();
        await settle();
        expect(findByLength.mock.calls).toEqual([
            [{ durationSeconds: 8_940, title: 'Transformers 5' }],
        ]);
        expect(service.waiting(measured)).toBe(false);
        expect(service.poster(measured)).toBe(`${IMAGES}/w500/dune.jpg`);
        expect(service.known(measured)?.tmdbId).toBe(438631);
        expect(service.known(five)).toBeNull();

        enrichMovie.mockReset().mockResolvedValue(DUNE_PAGE);
        service.poster(DUNE);
        // Known by its name: its length is never asked.
        service.poster(film('Brazil', { durationSeconds: 8_580 }));
        await settle();
        const longer = { ...DUNE, durationSeconds: 9_300 };
        expect(service.poster(longer)).toBe(`${IMAGES}/w500/dune.jpg`);
        expect(service.waiting(longer)).toBe(false);
        await settle();
        expect(enrichMovie).toHaveBeenCalledTimes(2);
        expect(findByLength).toHaveBeenCalledTimes(1);
    });

    it.each<[string, number | undefined, string[]]>([
        [
            'Fast and Furious 5',
            undefined,
            ['Fast & Furious 5', 'Fast and Furious V', 'Fast & Furious V'],
        ],
        ['Asterix et Obelix', undefined, ['Asterix & Obelix']],
        ['Scream III', undefined, ['Scream 3']],
        ['Rocky 2', 1979, ['Rocky II']],
        ['Iron Man I', 2008, ['Iron Man']],
        [
            'Star Wars Episode VII X',
            2015,
            ['Star Wars Episode VII 10', 'Star Wars X'],
        ],
        // Nothing proves these without a year.
        ['Iron Man I', undefined, []],
        ['Star Wars Episode VIII The Last Jedi', undefined, []],
        // A number that is the name, and a word that only looks like one.
        ['Vendredi 13', undefined, []],
        ['Andor', 2022, []],
    ])('spells « %s » (%s) otherwise: %j', (title, year, forms) => {
        expect(pcLibraryTitleForms(title, year)).toEqual(forms);
    });

    it('asks a series once, then the seasons of the disk alone, and leaves out a name that is only a number', async () => {
        enrichTv.mockResolvedValue({
            id: 95396,
            name: 'Severance : Dissociation',
            original_name: 'Severance',
            first_air_date: '2022-02-17',
            poster_path: '/severance.jpg',
            seasons: [{ season_number: 1 }, { season_number: 2 }],
        });
        getSeason.mockResolvedValue({
            episodes: [
                {
                    episode_number: 1,
                    name: 'Bonnes nouvelles de l’enfer',
                    overview: 'Mark monte en grade.',
                    still_path: '/bureau.jpg',
                },
                { episode_number: 2, name: 'Épisode 2' },
            ],
        });
        const series = { ...film('Severance'), kind: 'series' as const };
        const sheet = service.detail({ ...series, seasons: [2] });
        sheet();
        await settle();
        // Its page is here, its season is not yet: the page shows.
        expect(sheet()).toMatchObject({
            originalTitle: 'Severance',
            posterUrl: `${IMAGES}/w500/severance.jpg`,
            year: 2022,
        });
        await settle();

        expect(sheet()?.episodes).toEqual({
            S02E01: {
                title: 'Bonnes nouvelles de l’enfer',
                plot: 'Mark monte en grade.',
                stillUrl: `${IMAGES}/w300/bureau.jpg`,
            },
            S02E02: {},
        });
        expect(enrichTv).toHaveBeenCalledTimes(1);
        expect(getSeason.mock.calls).toEqual([[95396, 2]]);

        // Another title's answer draws nothing again on this sheet.
        const shown = sheet();
        service.poster(DUNE);
        await settle();
        expect(sheet()).toBe(shown);

        // The disk's seasons not told: every one TMDB lists.
        service.detail(series)();
        await settle();
        expect(getSeason.mock.calls).toEqual([
            [95396, 2],
            [95396, 1],
        ]);
    });

    it('asks a few titles together, those on screen first, and never the ones scrolled past', async () => {
        let going = 0;
        let most = 0;
        enrichMovie.mockImplementation(async () => {
            most = Math.max(most, ++going);
            await new Promise((done) => setTimeout(done, 200));
            going -= 1;
            return null;
        });
        const disk = Array.from({ length: 1000 }, (_, at) => film(`F${at}`));
        const screen = (from: number) => disk.slice(from, from + 20);
        /** The grid draws its cards again at each answer. */
        const look = async (from: number, turns: number) => {
            for (let turn = 0; turn < turns; turn += 1) {
                screen(from).forEach((title) => service.poster(title));
                await settle(100);
            }
        };

        // A thousand cards fly by, then the scroll stops on the 600th.
        for (let from = 0; from < 1000; from += 20) {
            screen(from).forEach((title) => service.poster(title));
        }
        await look(600, 30);

        const names = asked();
        expect(most).toBe(4);
        for (const { title } of screen(600)) expect(names).toContain(title);
        // Those on their way when the scroll stopped, and no other.
        expect(names.length).toBeLessThanOrEqual(20 + 8);

        // A sheet opened over cards still waiting goes before them.
        enrichMovie.mockClear();
        screen(100).forEach((title) => service.poster(title));
        service.detail(DUNE)();
        await settle(10);
        expect(asked()[0]).toBe('Dune');
    });

    it('gives a film its saga, asked behind the cards drawn, and the saga whole', async () => {
        const saga = { id: 726871, name: 'Dune - Saga' };
        enrichMovie.mockImplementation(async ({ title }) => ({
            ...DUNE_PAGE,
            belongs_to_collection: title === 'Dune' ? saga : null,
        }));
        const disk = Array.from({ length: 12 }, (_, at) => film(`F${at}`));
        [DUNE, ...disk].forEach((title) => service.film(title));
        disk.slice(6).forEach((title) => service.poster(title));
        await settle(10);
        // Read by « Sagas » first, and still after the six cards.
        expect(asked().slice(0, 6).sort()).toEqual([
            'F10',
            'F11',
            'F6',
            'F7',
            'F8',
            'F9',
        ]);
        await settle();
        expect(service.film(DUNE)).toMatchObject({ saga, tmdbId: 438631 });
        expect(service.film(disk[0])?.saga).toBeUndefined();

        // On its way, then not to be had: a saga nobody could read.
        expect(service.saga(saga)).toBeUndefined();
        await settle();
        expect(service.saga(saga)).toBeNull();
        const whole = { ...saga, parts: [] };
        getCollection.mockResolvedValue(whole);
        globalThis.dispatchEvent(new Event('online'));
        service.saga(saga);
        await settle();
        expect(service.saga(saga)).toBe(whole);
        expect(getCollection.mock.calls).toEqual([[saga], [saga]]);
    });

    it('asks a title without an answer again only later, or once the internet is back', async () => {
        const read = async () => {
            service.poster(DUNE);
            await settle();
        };
        enrichMovie.mockRejectedValueOnce(new Error('offline'));
        expect(service.waiting(DUNE)).toBe(true);
        await read();
        // Its sheet waits for an answer, not for a page that never comes.
        expect(service.waiting(DUNE)).toBe(false);
        await read();
        expect(enrichMovie).toHaveBeenCalledTimes(1);

        await settle(MISS_KEPT_MS);
        await read();
        expect(enrichMovie).toHaveBeenCalledTimes(2);

        enrichMovie.mockResolvedValue(DUNE_PAGE);
        globalThis.dispatchEvent(new Event('online'));
        await read();
        expect(service.poster(DUNE)).toBe(`${IMAGES}/w500/dune.jpg`);

        await settle(MISS_KEPT_MS);
        globalThis.dispatchEvent(new Event('online'));
        await read();
        expect(enrichMovie).toHaveBeenCalledTimes(3);
    });

    it('asks nothing with TMDB off, and starts anew in another language or with an emptied cache', async () => {
        enabled.set(false);
        enrichMovie.mockResolvedValue(DUNE_PAGE);
        const sheet = service.detail(DUNE);
        expect(sheet()).toBeNull();
        expect(service.waiting(DUNE)).toBe(false);
        await settle();
        expect(enrichMovie).not.toHaveBeenCalled();

        for (const change of [
            () => enabled.set(true),
            () => language.set('en-US'),
            () => clears.set(1),
        ]) {
            enrichMovie.mockClear();
            change();
            expect(sheet()).toBeNull();
            expect(service.waiting(DUNE)).toBe(true);
            await settle();
            expect(enrichMovie).toHaveBeenCalledTimes(1);
            expect(sheet()?.title).toBe('Dune : Première partie');
        }
    });

    it('reads the poster of a card when it is drawn, the picture beside the file first', async () => {
        const card = (beside?: string) =>
            withPcLibraryPoster(
                { title: 'Dune (2021)' },
                () => beside ?? service.poster(DUNE)
            );
        enrichMovie.mockResolvedValue(DUNE_PAGE);

        const [own, bare] = [card('http://127.0.0.1/dune.jpg'), card()];
        await settle();
        expect(own.poster_url).toBe('http://127.0.0.1/dune.jpg');
        await settle();
        expect(enrichMovie).not.toHaveBeenCalled();

        expect(bare.poster_url).toBeUndefined();
        await settle();
        expect(bare.poster_url).toBe(`${IMAGES}/w500/dune.jpg`);
    });
});
