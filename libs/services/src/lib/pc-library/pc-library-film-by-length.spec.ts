import { TestBed } from '@angular/core/testing';
import { TmdbApiService } from '../tmdb/tmdb-api.service';
import { TmdbCacheService } from '../tmdb/tmdb-cache.service';
import {
    TMDB_MATCH_CACHE_TTL_MS,
    TMDB_NEGATIVE_MATCH_CACHE_TTL_MS,
} from '../tmdb/tmdb-config';
import { TmdbEnrichmentService } from '../tmdb/tmdb-enrichment.service';
import { TmdbRuntimeService } from '../tmdb/tmdb-runtime.service';
import { PcLibraryFilmByLength } from './pc-library-film-by-length';
import { pcLibraryKinOf } from './pc-library-title-kin';

interface Film {
    readonly id: number;
    readonly title: string;
    readonly original_title?: string;
    readonly release_date?: string;
    readonly runtime?: number;
}

describe('pcLibraryKinOf', () => {
    const kinOf = (
        file: string,
        title: string,
        original_title?: string,
        years: { file?: number; film?: string } = {}
    ) =>
        pcLibraryKinOf(
            { title: file, year: years.file },
            { title, original_title, release_date: years.film }
        );

    it.each([
        // The very name, however it is spelt.
        ['Rocky 4', 'Rocky IV', 'same'],
        ['L Arme Fatale 2', "L'Arme fatale 2", 'same'],
        ['Dumb and Dumber', 'Dumb & Dumber', 'same'],
        ['Tom et Jerry', 'Tom & Jerry', 'same'],
        ['Insidious 3', 'Insidious : Chapitre 3', 'same'],
        ['Insidious 2', 'Insidious: Chapter 2', 'same'],
        // A saga's first film bears no number, and none of its sequels is it.
        ['Rocky 1', 'Rocky', 'same'],
        ['Rocky I', 'Rocky', 'same'],
        ['Rocky 1', 'Rocky Balboa', null],
        // One name holds the other, by whole words.
        ['Rambo 4', 'John Rambo', 'kin'],
        ['Spiderman', 'The Amazing Spider-Man', 'kin'],
        ['Rocky 4 Version Longue', 'Rocky IV', 'kin'],
        ['Marvel Black Panther', 'Black Panther', 'kin'],
        ['Ring', 'Spring Breakers', null],
        ['Alien', 'Heat', null],
        // Another number is another film, and a sequel is not the first one.
        ['Rocky 4', 'Rocky III', null],
        ['Rocky 4', 'Rocky', null],
        ['21 Jump Street', '22 Jump Street', null],
        // Its number between words: they name it without it, all of them.
        [
            'Mission Impossible 4 Ghost Protocol',
            'Mission: Impossible - Ghost Protocol',
            'kin',
        ],
        ['Taken 2 Istanbul', 'Taken', null],
        ['2 Fast 2 Furious', 'Fast & Furious', null],
        ['21 Jump Street', 'Jump Street', null],
        // A letter alone is a number at the end or after « épisode » only.
        ['I Robot', 'Robot', 'kin'],
        [
            'Star Wars Episode IV',
            "Star Wars, épisode V : L'Empire contre-attaque",
            null,
        ],
        ['', 'Heat', null],
    ])('« %s » for « %s »: %s', (file, title, kin) => {
        expect(kinOf(file, title)).toBe(kin);
    });

    it('reads the original title too, whose number counts as much', () => {
        expect(kinOf('Die Hard', 'Piège de cristal', 'Die Hard')).toBe('same');
        expect(kinOf('Die Hard 3', 'Une journée en enfer', 'Die Hard 2')).toBe(
            null
        );
    });

    it('holds a written year to one year near', () => {
        const carrie = (film?: string) =>
            kinOf('Carrie', 'Carrie', undefined, { file: 2013, film });

        expect(carrie('2013-10-16')).toBe('same');
        expect(carrie('2012-12-31')).toBe('same');
        expect(carrie('1976-11-03')).toBeNull();
        expect(carrie('')).toBeNull();
        expect(carrie()).toBeNull();
    });
});

describe('PcLibraryFilmByLength', () => {
    const searchMovie = jest.fn();
    const getDetailsForMatch = jest.fn();
    const get = jest.fn();
    const set = jest.fn();
    const isFresh = jest.fn();
    let byLength: PcLibraryFilmByLength;

    /** TMDB proposes these films, each with its page. */
    const proposes = (...films: Film[]) => {
        searchMovie.mockResolvedValue(films);
        getDetailsForMatch.mockImplementation(
            async (_kind, id) => films.find((film) => film.id === id) ?? null
        );
    };
    const find = async (title: string, minutes: number, year?: number) =>
        (await byLength.find({ durationSeconds: minutes * 60, title, year }))
            ?.id ?? null;
    const read = () => getDetailsForMatch.mock.calls.map(([, id]) => id);

    beforeEach(() => {
        searchMovie.mockReset().mockResolvedValue([]);
        getDetailsForMatch.mockReset().mockResolvedValue(null);
        get.mockReset().mockResolvedValue(null);
        set.mockReset().mockResolvedValue(undefined);
        isFresh.mockReset().mockReturnValue(false);
        TestBed.configureTestingModule({
            providers: [
                { provide: TmdbApiService, useValue: { searchMovie } },
                { provide: TmdbCacheService, useValue: { get, isFresh, set } },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { getDetailsForMatch },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: { apiKey: () => 'key', appLanguage: () => 'fr' },
                },
            ],
        });
        byLength = TestBed.inject(PcLibraryFilmByLength);
    });

    it('finds the only film as long among those named alike, and keeps it', async () => {
        proposes(
            { id: 1, title: 'John Rambo', runtime: 92 },
            { id: 2, title: 'Rambo : Last Blood', runtime: 101 },
            { id: 3, title: 'Heat', runtime: 92 },
            { id: 4, title: 'Rambo, le documentaire' }
        );

        expect(await find('Rambo 4', 91)).toBe(1);
        expect(searchMovie.mock.calls).toEqual([
            ['Rambo 4', null, 'fr-FR', 'key'],
        ]);
        expect(getDetailsForMatch.mock.calls[0]).toEqual(['movie', 1]);
        expect(read()).toEqual([1, 2, 4]);
        expect(set.mock.calls).toEqual([
            [
                {
                    language: 'fr-FR',
                    lookupKey: 'title:rambo 4|year:|length:5460|v5',
                    mediaType: 'movie',
                    payload: null,
                    tmdbId: 1,
                },
            ],
        ]);
    });

    it('has no answer for two films as long, nor for a namesake of another length, and keeps that', async () => {
        proposes(
            { id: 1, title: 'John Rambo', runtime: 92 },
            { id: 2, title: 'Rambo : Last Blood', runtime: 90 }
        );
        expect(await find('Rambo 4', 91)).toBeNull();

        // « Taken » is a film: 94 minutes do not make it « Taken 2 ».
        proposes(
            { id: 5, title: 'Taken 2', runtime: 94 },
            { id: 6, title: 'Taken', runtime: 107 }
        );
        getDetailsForMatch.mockClear();
        expect(await find('Taken', 94)).toBeNull();
        expect(read()).toEqual([6]);
        expect(set.mock.calls.map(([{ tmdbId }]) => tmdbId)).toEqual([
            null,
            null,
        ]);
    });

    it('allows 3 minutes, and 10 to a longer cut whose year is written', async () => {
        proposes({
            id: 1,
            title: 'Aliens, le retour',
            original_title: 'Aliens',
            release_date: '1986-07-18',
            runtime: 137,
        });

        expect(await find('Aliens', 140)).toBe(1);
        expect(await find('Aliens', 134)).toBe(1);
        expect(await find('Aliens', 140.1)).toBeNull();
        expect(await find('Aliens', 147, 1986)).toBe(1);
        expect(get.mock.lastCall?.[1]).toBe(
            'title:aliens|year:1986|length:8820|v5'
        );
        expect(await find('Aliens', 147.1, 1986)).toBeNull();
        // Never asked with its year: TMDB would hide the film of the year before.
        expect(searchMovie.mock.calls.map(([, year]) => year)).toEqual(
            Array(5).fill(null)
        );
    });

    it("tells a saga's first film from a later one as long: the oldest, if it is the nearest", async () => {
        const halloween = { title: 'Halloween' };
        const first = {
            ...halloween,
            id: 1,
            release_date: '1978-10-25',
            runtime: 91,
        };
        const later = {
            ...halloween,
            id: 2,
            release_date: '2018-10-18',
            runtime: 93,
        };

        proposes(later, first);
        expect(await find('Halloween 1', 91)).toBe(1);
        expect(searchMovie.mock.calls[0][0]).toBe('Halloween');
        expect(await find('halloween i', 91)).toBe(1);
        // Nearer to the later one: which of the two is not known.
        expect(await find('Halloween 1', 93)).toBeNull();
        expect(await find('Halloween', 91)).toBeNull();

        // A day TMDB does not know is ''.
        for (const films of [
            [later, { ...first, release_date: '' }],
            [{ ...later, release_date: '' }, first],
        ]) {
            proposes(...films);
            expect(await find('Halloween 1', 91)).toBeNull();
        }
    });

    it('keeps no answer when TMDB fails or a page did not come', async () => {
        proposes({ id: 1, title: 'John Rambo', runtime: 92 });
        searchMovie.mockResolvedValue([
            { id: 1, title: 'John Rambo' },
            { id: 2, title: 'Rambo : Last Blood' },
        ]);
        expect(await find('Rambo 4', 91)).toBeNull();

        searchMovie.mockRejectedValue(new Error('offline'));
        await expect(find('Rambo 4', 91)).rejects.toThrow('offline');
        expect(set).not.toHaveBeenCalled();
    });

    it('reads all twenty films TMDB may propose: the last one may be as long too', async () => {
        const films = Array.from({ length: 20 }, (_, at) => ({
            id: at + 1,
            title: `Rambo ${'x'.repeat(at + 1)}`,
            runtime: at === 0 ? 91 : 200,
        }));
        proposes(...films);
        expect(await find('Rambo', 91)).toBe(1);

        proposes(...films.slice(0, 19), { ...films[19], runtime: 91 });
        expect(await find('Rambo', 91)).toBeNull();
    });

    it('asks again only once its kept answer is old: a film, 30 days; nothing, 7', async () => {
        proposes({ id: 1, title: 'John Rambo', runtime: 92 });
        isFresh.mockImplementation((row) => !!row);

        get.mockResolvedValue({ tmdbId: 1 });
        expect(await find('Rambo 4', 91)).toBe(1);
        get.mockResolvedValue({ tmdbId: null });
        expect(await find('Rambo 4', 91)).toBeNull();

        expect(get.mock.calls[0]).toEqual([
            'movie',
            'title:rambo 4|year:|length:5460|v5',
            'fr-FR',
        ]);
        expect(isFresh.mock.calls.map(([, kept]) => kept)).toEqual([
            TMDB_MATCH_CACHE_TTL_MS,
            TMDB_NEGATIVE_MATCH_CACHE_TTL_MS,
        ]);
        expect(searchMovie).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
    });
});
