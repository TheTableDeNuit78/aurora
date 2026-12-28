import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import {
    PcLibraryService,
    PcLibraryTmdbService,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type {
    AuroraPcFilm,
    PcLibraryContents,
    PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    injectPcFilmCards,
    injectPcLibraryCards,
} from './dashboard-pc-film-cards';

/** The PC goes away as the phone fetches the row's code. */
let mockPcGone = false;
jest.mock('./dashboard-pc-library-cards', () => {
    if (mockPcGone) throw new Error('Failed to fetch the module');
    return jest.requireActual('./dashboard-pc-library-cards');
});

const film = (id: number, extra: Partial<AuroraPcFilm> = {}): AuroraPcFilm => ({
    id,
    playlistId: 'remote-1',
    contentType: 'vod',
    xtreamId: id,
    categoryId: 101,
    title: `Film ${id}`,
    ...extra,
});
const episode = (id: number, series: number) =>
    film(id, {
        contentType: 'episode',
        categoryId: 103,
        title: `Episode ${id}`,
        posterUrl: `http://synthetic.invalid/${series}.jpg`,
        series: { xtreamId: series, title: `Series ${series}` },
    });

/** The Home, as far as this row goes. */
@Component({ template: '' })
class HomeComponent {
    readonly row = injectPcFilmCards();
}

describe('« Sur ton PC » (idea 137)', () => {
    const films = signal<readonly AuroraPcFilm[]>([]);
    /** Whether the PC answered. */
    const refresh = jest.fn(() => Promise.resolve(true));
    let home: ComponentFixture<HomeComponent>;
    /** The page has checked its PC's server; null: nobody listens. */
    let checked: (() => void) | null = null;

    beforeEach(() => {
        jest.useFakeTimers();
        refresh.mockReset().mockResolvedValue(true);
    });

    afterEach(() => {
        home.destroy();
        jest.useRealTimers();
    });

    function cards(available = true) {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PcFilmsService,
                    useValue: {
                        available: () => available,
                        films,
                        refresh,
                        onChecked: (listener: () => void) => {
                            checked = listener;
                            return () => (checked = null);
                        },
                    },
                },
            ],
        });
        home = TestBed.createComponent(HomeComponent);
        return home.componentInstance.row;
    }

    it('one finished while the Home is open comes by itself; a PC away, then back, is asked again', async () => {
        films.set([]);
        const row = cards();
        await jest.advanceTimersByTimeAsync(14_999);
        expect(refresh).toHaveBeenCalledTimes(1);

        refresh.mockImplementationOnce(async () => {
            films.set([film(7)]);
            return true;
        });
        await jest.advanceTimersByTimeAsync(1);
        expect(refresh).toHaveBeenCalledTimes(2);
        expect(row().map(({ title }) => title)).toEqual(['Film 7']);

        // The PC sleeps: the row goes; checked again, it is asked at once.
        refresh.mockImplementationOnce(async () => {
            films.set([]);
            return false;
        });
        await jest.advanceTimersByTimeAsync(15_000);
        expect(row()).toEqual([]);
        checked?.();
        expect(refresh).toHaveBeenCalledTimes(4);

        home.destroy();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(refresh).toHaveBeenCalledTimes(4);
        expect(checked).toBeNull();
    });

    it('asks nothing on the PC itself, nor on a page no PC serves', async () => {
        cards(false);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('asks the PC when the Home opens, and shows what it has as it comes', () => {
        films.set([]);
        const row = cards();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(row()).toEqual([]);

        // A film and a series may have the same number, two accounts too.
        films.set([
            episode(40, 7),
            film(7, { posterUrl: 'http://synthetic.invalid/film.jpg' }),
            episode(41, 7),
            film(7, { playlistId: 'remote-2' }),
        ]);
        expect(row()).toEqual([
            {
                id: 'pc:remote-1/series/7',
                title: 'Series 7',
                imageUrl: 'http://synthetic.invalid/7.jpg',
                icon: 'tv',
                contentType: 'series',
                link: [
                    '/workspace',
                    'xtreams',
                    'remote-1',
                    'series',
                    '103',
                    '7',
                ],
            },
            {
                id: 'pc:remote-1/movie/7',
                title: 'Film 7',
                imageUrl: 'http://synthetic.invalid/film.jpg',
                icon: 'movie',
                contentType: 'movie',
                link: ['/workspace', 'xtreams', 'remote-1', 'vod', '101', '7'],
            },
            expect.objectContaining({ id: 'pc:remote-2/movie/7' }),
        ]);
    });

    it('stops at 24 cards, as every other row', () => {
        films.set(Array.from({ length: 30 }, (_, i) => film(i + 1)));

        expect(cards()().map(({ title }) => title)).toEqual(
            Array.from({ length: 24 }, (_, i) => `Film ${i + 1}`)
        );
    });
});

@Component({ template: '' })
class HomeOfFilesComponent {
    readonly row = injectPcLibraryCards();
}

describe('« Mes fichiers » on the phone (Hugo, 25 Dec 2026)', () => {
    const contents = signal<PcLibraryContents | null>(null);
    const load = jest.fn(() => Promise.resolve(true));
    /** TMDB's, which comes after the row. */
    const found = signal<string | null>(null);
    const poster = jest.fn(({ key }: PcLibraryTmdbTitle) =>
        key === 'Dune' ? found() : null
    );
    let home: ComponentFixture<HomeOfFilesComponent>;

    const file = (
        id: string,
        modifiedAt: number,
        extra: Partial<PcLibraryFile> = {}
    ): PcLibraryFile => ({
        id,
        kind: 'film',
        title: id,
        sizeBytes: 1,
        modifiedAt,
        playsHere: true,
        ...extra,
    });
    const holds = (...files: PcLibraryFile[]) =>
        contents.set({ files, folders: [], reading: false });
    const left = (at: number, positionSeconds: number) => ({
        place: { at, durationSeconds: 100, positionSeconds },
    });

    beforeEach(() => {
        jest.useFakeTimers();
        load.mockReset().mockResolvedValue(true);
        contents.set(null);
        found.set(null);
        poster.mockClear();
    });

    afterEach(() => {
        home.destroy();
        jest.useRealTimers();
    });

    function cards(onPhone = true) {
        TestBed.configureTestingModule({
            providers: [
                { provide: PcLibraryService, useValue: { contents, load } },
                {
                    provide: PcFilmsService,
                    useValue: {
                        available: () => onPhone,
                        onChecked: () => () => undefined,
                    },
                },
                { provide: PcLibraryTmdbService, useValue: { poster } },
            ],
        });
        home = TestBed.createComponent(HomeOfFilesComponent);
        return home.componentInstance.row;
    }

    // Its code did not come: asked again with the PC's films. Once it came it
    // is kept, for every test after it: seen here, before them all, whatever
    // their order (the night's is drawn at random).
    beforeAll(async () => {
        jest.useFakeTimers();
        mockPcGone = true;
        const row = cards();
        await jest.advanceTimersByTimeAsync(14_999);
        expect(load).not.toHaveBeenCalled();
        mockPcGone = false;
        await jest.advanceTimersByTimeAsync(1);
        expect(load).toHaveBeenCalledTimes(1);
        expect(row()).toEqual([]);
        home.destroy();
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('shows a card a film and one a series, the last watched or added first, each to its sheet', async () => {
        const row = cards();
        await jest.advanceTimersByTimeAsync(0);
        expect(load).toHaveBeenCalledTimes(1);
        expect(row()).toEqual([]);

        /** Its date, read each time the disk is sorted. */
        const sorted = jest.fn(() => 10);
        holds(
            {
                ...file('Alien', 0, { posterUrl: 'http://192.168.1.20/alien' }),
                get modifiedAt() {
                    return sorted();
                },
            },
            // Watched to its end: it does not come back to the front.
            file('Brazil', 5, left(90, 99)),
            file('Dune', 1, {
                ...left(40, 50),
                durationSeconds: 9300,
                tmdbId: 438631,
                year: 2021,
            }),
            file('e1', 20, {
                kind: 'episode',
                seriesTitle: 'Dark',
                season: 1,
                episode: 1,
            }),
            file('e2', 30, {
                kind: 'episode',
                seriesTitle: 'Dark',
                season: 1,
                episode: 2,
            })
        );
        const sheet = (key: string) => [
            '/workspace',
            'downloads',
            'files',
            key,
        ];
        expect(row()).toEqual([
            {
                id: 'pc-library:Dune',
                title: 'Dune',
                imageUrl: undefined,
                icon: 'movie',
                contentType: 'movie',
                link: sheet('Dune'),
                watchProgress: 50,
            },
            {
                id: 'pc-library:serie-dark',
                title: 'Dark',
                imageUrl: undefined,
                icon: 'tv',
                contentType: 'series',
                link: sheet('serie-dark'),
                watchProgress: null,
            },
            expect.objectContaining({
                title: 'Alien',
                imageUrl: 'http://192.168.1.20/alien',
                watchProgress: null,
            }),
            expect.objectContaining({ title: 'Brazil', watchProgress: null }),
        ]);

        // Alien has its picture on the disk: nothing is asked for it.
        expect(poster.mock.calls.map(([{ key }]) => key)).toEqual([
            'Dune',
            'serie-dark',
            'Brazil',
        ]);
        expect(poster.mock.calls[0][0]).toEqual({
            kind: 'film',
            key: 'Dune',
            title: 'Dune',
            year: 2021,
            tmdbId: 438631,
            // The film's own, not the one of the place he left it at.
            durationSeconds: 9300,
        });
        sorted.mockClear();
        found.set('https://image.tmdb.org/t/p/w500/dune.jpg');
        expect(row().map(({ imageUrl }) => imageUrl)).toEqual([
            'https://image.tmdb.org/t/p/w500/dune.jpg',
            undefined,
            'http://192.168.1.20/alien',
            undefined,
        ]);
        // A poster that comes does not sort the disk again.
        expect(sorted).not.toHaveBeenCalled();

        poster.mockClear();
        holds(...Array.from({ length: 30 }, (_, i) => file(`F${i}`, i)));
        expect(row()).toHaveLength(24);
        expect(row()[0].title).toBe('F29');
        // Only for the cards of the row, never for the whole disk.
        expect(poster).toHaveBeenCalledTimes(24);
    });

    it('goes when the PC stops answering, and comes back with it', async () => {
        holds(file('Dune', 1));
        cards();
        await jest.advanceTimersByTimeAsync(0);
        home.destroy();
        home = TestBed.createComponent(HomeOfFilesComponent);
        const { row } = home.componentInstance;
        // Known from the page before: there at once.
        expect(row()).toHaveLength(1);

        load.mockResolvedValue(false);
        await jest.advanceTimersByTimeAsync(15_000);
        expect(row()).toEqual([]);

        load.mockResolvedValue(true);
        await jest.advanceTimersByTimeAsync(15_000);
        expect(row()).toHaveLength(1);
    });

    it('has no row on the PC, whose Downloads have their tab', async () => {
        holds(file('Dune', 1));
        const row = cards(false);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(row()).toEqual([]);
        expect(load).not.toHaveBeenCalled();

        // Nor its code: one plain import and the PC's Home waits for it.
        const readAtStart = readdirSync(__dirname).filter(
            (name) =>
                /(?<!\.spec)\.ts$/.test(name) &&
                name !== 'dashboard-pc-library-cards.ts' &&
                /^import (?!type )[^;]*(dashboard-pc-library-cards|services\/pc-library)';/m.test(
                    readFileSync(join(__dirname, name), 'utf8')
                )
        );
        expect(readAtStart).toEqual([]);
    });
});
