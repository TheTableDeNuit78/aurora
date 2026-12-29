import { readTmdbCollection } from './tmdb-collection';

describe('readTmdbCollection (idea 20, the saga of a film)', () => {
    it('lists the films in the order they came out, as recommendations', () => {
        expect(
            readTmdbCollection({
                id: 10,
                name: 'Star Wars - Saga',
                parts: [
                    {
                        id: 3,
                        title: 'Le Retour du Jedi',
                        release_date: '1983-05-25',
                        poster_path: '/jedi.jpg',
                    },
                    {
                        id: 1,
                        title: 'La Guerre des étoiles',
                        release_date: '1977-05-25',
                        poster_path: '/a.jpg',
                    },
                    {
                        id: 2,
                        title: "L'Empire contre-attaque",
                        release_date: '1980-05-20',
                        poster_path: null,
                    },
                ],
            })
        ).toEqual({
            id: 10,
            name: 'Star Wars - Saga',
            parts: [
                {
                    tmdbId: 1,
                    title: 'La Guerre des étoiles',
                    year: 1977,
                    posterUrl: 'https://image.tmdb.org/t/p/w500/a.jpg',
                },
                {
                    tmdbId: 2,
                    title: "L'Empire contre-attaque",
                    year: 1980,
                    posterUrl: null,
                },
                {
                    tmdbId: 3,
                    title: 'Le Retour du Jedi',
                    year: 1983,
                    posterUrl: 'https://image.tmdb.org/t/p/w500/jedi.jpg',
                },
            ],
        });
    });

    it('puts a film with no day last, in TMDB order, and drops a film with no title', () => {
        const { parts } = readTmdbCollection({
            id: 10,
            parts: [
                { id: 4, title: 'Annoncé B' },
                { id: 2, title: 'Deuxième', release_date: '2004-01-01' },
                { id: 5, title: '  ' },
                { id: 3, title: 'Annoncé A', release_date: '' },
                { id: 1, original_title: 'First', release_date: '2001-01-01' },
            ],
        });
        expect(parts.map((part) => part.tmdbId)).toEqual([1, 2, 4, 3]);
        expect(parts[0].title).toBe('First');
    });

    it('names the saga from belongs_to_collection when the answer has no name', () => {
        expect(readTmdbCollection({ id: 10 }, 'Alien - Saga')).toEqual({
            id: 10,
            name: 'Alien - Saga',
            parts: [],
        });
        expect(readTmdbCollection({ id: 10, name: ' ' }).name).toBeNull();
    });
});
