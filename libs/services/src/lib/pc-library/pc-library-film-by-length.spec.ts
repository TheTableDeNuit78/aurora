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
import { pcLibraryKinOf, pcLibraryMayBe } from './pc-library-title-kin';

interface Film {
    readonly id: number;
    readonly title: string;
    readonly original_title?: string;
    readonly release_date?: string;
    readonly runtime?: number;
    readonly belongs_to_collection?: { readonly name: string };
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
        // A part is a number, however it is written, unless another one is there.
        ['Reliques Partie 2', 'Reliques : 2ème partie', 'same'],
        ['Reliques 1re partie', 'Reliques : 1ère partie', 'same'],
        ['Reliques Partie 1', 'Reliques : 2ème partie', null],
        ['Dune Partie 1', 'Dune : Première partie', 'same'],
        ['Dune 2', 'Dune : Deuxième partie', 'kin'],
        ['Dune 2', 'Dune : Première partie', null],
        ['Twilight 1', 'Twilight, chapitre 4 : 1re partie', null],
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

describe('pcLibraryMayBe', () => {
    /** The years of the films a file may be, in a saga whose films are given. */
    const saga = (
        name: string,
        ...films: [title: string, year: number, original?: string][]
    ) => {
        const mayBe = pcLibraryMayBe(
            films.map(([title, year, original_title]) => ({
                original_title,
                release_date: `${year}-06-01`,
                title,
            })),
            `${name} - Saga`
        );
        return (title: string, year?: number) =>
            mayBe({ title, year }).map(({ release_date }) =>
                Number(release_date.slice(0, 4))
            );
    };

    it('doubts the film of that name or number, else every film the file may be', () => {
        const saw = saga(
            'Saw',
            ['Saw', 2004],
            ['Saw II', 2005],
            ['Saw 3D : Chapitre final', 2010, 'Saw 3D']
        );
        expect(saw('Saw')).toEqual([2004]);
        expect(saw('Saw 1')).toEqual([2004]);
        expect(saw('Saw 2')).toEqual([2005]);
        expect(saw('Chainsaw')).toEqual([]);

        const starWars = saga(
            'Star Wars',
            ['La Guerre des étoiles', 1977, 'Star Wars'],
            ["L'Empire contre-attaque", 1980, 'The Empire Strikes Back'],
            ['Star Wars, épisode I - La Menace fantôme', 1999],
            ["Star Wars, épisode II - L'Attaque des clones", 2002]
        );
        expect(starWars('Star Wars 1')).toEqual([1977, 1999]);
        expect(starWars('Star Wars Episode II')).toEqual([2002]);
        expect(starWars("Star Wars 5 L'Empire contre-attaque")).toEqual([1980]);

        // The saga's name alone, or a part of it.
        const jones = saga(
            'Indiana Jones',
            ["Les Aventuriers de l'arche perdue", 1981],
            ['Indiana Jones et le Temple maudit', 1984]
        );
        expect(jones('Indiana Jones 1')).toEqual([1981, 1984]);
        const narnia = saga(
            'Le Monde de Narnia',
            ['Le Monde de Narnia : Le Lion', 2005],
            ['Le Monde de Narnia, chapitre 2 : Le Prince Caspian', 2008],
            ["Le Monde de Narnia : L'Odyssée", 2010]
        );
        expect(narnia('Narnia 1')).toEqual([2005, 2010]);

        // The number of a half is not its place in the saga.
        const potter = saga(
            'Harry Potter',
            ["Harry Potter à l'école des sorciers", 2001],
            [
                'Harry Potter et les Reliques de la mort : 1ère partie',
                2010,
                'Harry Potter and the Deathly Hallows: Part 1',
            ],
            [
                'Harry Potter et les Reliques de la mort : 2ème partie',
                2011,
                'Harry Potter and the Deathly Hallows: Part 2',
            ]
        );
        expect(potter('Harry Potter 1')).toEqual([2001, 2010, 2011]);
        expect(potter('Harry Potter 7')).toEqual([2001, 2010, 2011]);
        expect(
            potter('Harry Potter et les Reliques de la mort Partie 2')
        ).toEqual([2011]);
        const twilight = saga(
            'Twilight',
            ['Twilight, chapitre 1 : Fascination', 2008, 'Twilight'],
            [
                'Twilight, chapitre 4 : Révélation, 1re partie',
                2011,
                'The Twilight Saga: Breaking Dawn - Part 1',
            ]
        );
        expect(twilight('Twilight 1')).toEqual([2008]);
        expect(twilight('Twilight 4')).toEqual([2011]);
        const godfather = saga(
            'Le Parrain',
            ['Le Parrain', 1972, 'The Godfather'],
            ['Le Parrain, 2e partie', 1974, 'The Godfather Part II'],
            ['Le Parrain, 3e partie', 1990, 'The Godfather Part III']
        );
        expect(godfather('Le Parrain 1')).toEqual([1972]);
        expect(godfather('Le Parrain 2')).toEqual([1974]);

        const bond = saga('James Bond', ['Casino Royale', 2006]);
        expect(bond('James Bond Casino Royale')).toEqual([2006]);
        expect(bond('James Bond Casino Royale', 1967)).toEqual([]);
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
                    lookupKey: 'title:rambo 4|year:|length:5460|v6',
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
            'title:aliens|year:1986|length:8820|v6'
        );
        expect(await find('Aliens', 147.1, 1986)).toBeNull();
        // Never asked with its year: TMDB would hide the film of the year before.
        expect(searchMovie.mock.calls.map(([, year]) => year)).toEqual(
            Array(5).fill(null)
        );
    });

    it('takes the only film whose name the file says whole, whatever its length', async () => {
        const saga = { belongs_to_collection: { name: 'Star Wars - Saga' } };
        const empire = {
            ...saga,
            id: 1891,
            title: "L'Empire contre-attaque",
            original_title: 'The Empire Strikes Back',
            release_date: '1980-05-20',
            runtime: 124,
        };
        proposes(
            { id: 1, title: 'Star Wars', runtime: 127 },
            empire,
            {
                ...saga,
                id: 1893,
                title: 'Star Wars, épisode I - La Menace fantôme',
                original_title: 'Star Wars: Episode I - The Phantom Menace',
                release_date: '1999-05-19',
                runtime: 133,
            },
            {
                ...saga,
                id: 1894,
                title: "Star Wars, épisode II - L'Attaque des clones",
                original_title: 'Star Wars: Episode II - Attack of the Clones',
                release_date: '2002-05-15',
                runtime: 132,
            }
        );
        const file = 'Star Wars L Empire Contre Attaque';

        // Hugo's three files: 11, 22 and 28 seconds past what a length allows.
        expect(await find('Star Wars La Menace Fantome', 8171 / 60)).toBe(1893);
        expect(await find(file, 7642 / 60)).toBe(1891);
        expect(
            await find('Star Wars L Attaque Des Clones', 8548 / 60, 2001)
        ).toBe(1894);
        expect(
            await find('Star Wars Episode 1 La Menace Fantome', 8171 / 60)
        ).toBe(1893);

        proposes({
            ...empire,
            belongs_to_collection: { name: 'Star Wars Collection' },
        });
        expect(await find('Star Wars The Empire Strikes Back', 200)).toBe(1891);

        // Two said whole: the length tells them apart.
        proposes(empire, {
            ...saga,
            id: 2,
            title: "Star Wars, épisode V - L'Empire contre-attaque",
            runtime: 128,
        });
        expect(await find(file, 129)).toBe(2);
        expect(await find(file, 200)).toBeNull();

        // So does it for a namesake the saga does not hold.
        const royale = { title: 'Casino Royale' };
        proposes(
            {
                ...royale,
                belongs_to_collection: { name: 'James Bond - Saga' },
                id: 36557,
                runtime: 144,
            },
            { ...royale, id: 12208, runtime: 131 }
        );
        expect(await find('James Bond Casino Royale', 131)).toBe(12208);
        expect(await find('James Bond Casino Royale', 144)).toBe(36557);
        expect(await find('James Bond Casino Royale', 200)).toBeNull();
    });

    it.each([
        // In no saga, or in another one.
        ['Star Wars L Empire Contre Attaque', "L'Empire contre-attaque", ''],
        [
            'Star Wars L Empire Contre Attaque',
            "L'Empire contre-attaque",
            'Indiana Jones - Saga',
        ],
        // Other words than the saga's and the film's.
        ['Marvel Black Panther', 'Black Panther', 'Black Panther - Saga'],
        // A number that is a word of the name, or all that tells the film.
        ['Les Fantastiques', 'Les 4 Fantastiques', 'Les 4 Fantastiques - Saga'],
        ['Insidious', 'Insidious : Chapitre 3', 'Insidious - Saga'],
    ])(
        'holds « %s » to the length of « %s », in « %s »',
        async (file, title, name) => {
            proposes({
                belongs_to_collection: { name },
                id: 1,
                runtime: 100,
                title,
            });
            expect(await find(file, 100)).toBe(1);
            expect(await find(file, 110)).toBeNull();
        }
    );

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
            'title:rambo 4|year:|length:5460|v6',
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
