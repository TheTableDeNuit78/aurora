import { mapPersonFilmography, mapPersonProfile } from './tmdb-person';
import { TmdbPersonDetails } from './tmdb.types';

const person: TmdbPersonDetails = {
    id: 287,
    name: 'Brad Pitt',
    biography: 'Bio text',
    birthday: '1963-12-18',
    place_of_birth: 'Shawnee, Oklahoma, USA',
    profile_path: '/pitt.jpg',
    combined_credits: {
        cast: [
            {
                id: 550,
                media_type: 'movie',
                title: 'Fight Club',
                release_date: '1999-10-15',
                poster_path: '/fc.jpg',
                character: 'Tyler Durden',
            },
            {
                id: 550,
                media_type: 'movie',
                title: 'Fight Club',
                release_date: '1999-10-15',
            },
            {
                id: 1104,
                media_type: 'tv',
                name: 'Friends',
                first_air_date: '1994-09-22',
                character: 'Will Colbert',
            },
            { id: 999, media_type: 'movie', title: 'Undated Movie' },
            { id: 42, title: 'No media type' },
            { id: 43, media_type: 'movie', title: '   ' },
        ],
        crew: [
            {
                id: 16869,
                media_type: 'movie',
                title: 'Legends of the Fall',
                release_date: '1994-12-16',
                job: 'Producer',
            },
            {
                id: 1422,
                media_type: 'movie',
                title: 'The Departed',
                release_date: '2006-10-05',
                job: 'Director',
            },
            {
                // Directed a title he also starred in — acting credit wins
                id: 550,
                media_type: 'movie',
                title: 'Fight Club',
                release_date: '1999-10-15',
                job: 'Director',
            },
        ],
    },
};

describe('mapPersonProfile', () => {
    it('maps the person with a full profile photo URL', () => {
        expect(mapPersonProfile(person)).toEqual({
            tmdbId: 287,
            name: 'Brad Pitt',
            biography: 'Bio text',
            birthday: '1963-12-18',
            deathday: null,
            placeOfBirth: 'Shawnee, Oklahoma, USA',
            photoUrl: 'https://image.tmdb.org/t/p/w185/pitt.jpg',
            // The actor sheet's « Devant la caméra depuis 1994 · 3 rôles ·
            // 2 réalisations », counted on every credit, not the capped list.
            career: { since: 1994, roles: 3, directed: 2 },
        });
    });

    it('counts a career only from usable credits', () => {
        expect(mapPersonProfile({ id: 1, name: 'Nobody' }).career).toEqual({
            since: null,
            roles: 0,
            directed: 0,
        });
    });

    // Hugo, TESTS.md, 20 Nov 2026: « tout est sur une ligne » — the sheet
    // keeps TMDB's paragraphs, without its stray spacing.
    it('keeps the paragraphs of the biography and drops the stray spacing', () => {
        expect(
            mapPersonProfile({
                id: 1,
                biography:
                    '  First line.  \r\nStill the first.\r\n\r\n\r\n \r\nSecond.\rThird.\n\n',
            }).biography
        ).toBe('First line.\nStill the first.\n\nSecond.\nThird.');
        expect(mapPersonProfile({ id: 1 }).biography).toBe('');
    });

    it('says when the biography is not in the language asked', () => {
        expect(
            mapPersonProfile({
                id: 1,
                biography: 'Born in Lyon.',
                aurora_biography_language: 'en',
            })
        ).toMatchObject({
            biography: 'Born in Lyon.',
            biographyLanguage: 'en',
        });
        for (const aurora_biography_language of ['', undefined]) {
            expect(
                mapPersonProfile({ id: 1, aurora_biography_language })
            ).not.toHaveProperty('biographyLanguage');
        }
    });
});

describe('mapPersonFilmography', () => {
    it('deduplicates, drops unusable credits and sorts newest first', () => {
        const credits = mapPersonFilmography(person);

        expect(credits.map((credit) => credit.tmdbId)).toEqual([
            1422, 550, 1104, 999,
        ]);
        expect(credits[1]).toEqual({
            tmdbId: 550,
            mediaType: 'movie',
            title: 'Fight Club',
            year: 1999,
            posterUrl: 'https://image.tmdb.org/t/p/w500/fc.jpg',
            character: 'Tyler Durden',
            crewJob: null,
        });
        expect(credits[2].mediaType).toBe('tv');
        // Undated entries sort last
        expect(credits[3].year).toBeNull();
    });

    it('includes directing credits from the crew, acting wins the dedup', () => {
        const credits = mapPersonFilmography(person);

        // Directed-only title carries the role separately from character,
        // so the UI can render it through a translated label
        const departed = credits.find((credit) => credit.tmdbId === 1422);
        expect(departed).toEqual({
            tmdbId: 1422,
            mediaType: 'movie',
            title: 'The Departed',
            year: 2006,
            posterUrl: null,
            character: null,
            crewJob: 'Director',
        });

        // Non-director crew jobs (Producer) are not part of the filmography
        expect(
            credits.find((credit) => credit.tmdbId === 16869)
        ).toBeUndefined();

        // Fight Club was acted AND directed — the acting credit wins
        const fightClub = credits.find((credit) => credit.tmdbId === 550);
        expect(fightClub?.character).toBe('Tyler Durden');
        expect(fightClub?.crewJob).toBeNull();
    });

    it('handles a person without credits', () => {
        expect(mapPersonFilmography({ id: 1 })).toEqual([]);
    });

    // The actor sheet's « les plus connus d'abord (popularité TMDB) »
    // (notes/maquettes-validees/fiche-acteur.html, frame 2) sorts on it.
    it("keeps TMDB's popularity when it gives a number", () => {
        const credits = mapPersonFilmography({
            id: 2,
            combined_credits: {
                cast: [
                    {
                        id: 1,
                        media_type: 'movie',
                        title: 'A',
                        popularity: 41.5,
                    },
                    { id: 2, media_type: 'tv', name: 'B', popularity: 0 },
                    { id: 3, media_type: 'movie', title: 'C' },
                    {
                        id: 4,
                        media_type: 'movie',
                        title: 'D',
                        popularity: Number.NaN,
                    },
                ],
            },
        });
        const byId = new Map(credits.map((credit) => [credit.tmdbId, credit]));
        expect(byId.get(1)?.popularity).toBe(41.5);
        expect(byId.get(2)?.popularity).toBe(0);
        expect(byId.get(3)).not.toHaveProperty('popularity');
        expect(byId.get(4)).not.toHaveProperty('popularity');
    });

    // A5 (fiche-acteur.html, frame 1): the sheet the viewer came from stays
    // behind, with « 2e nom de l'affiche » — TMDB's `order` and backdrop.
    it('keeps the billing and the backdrop of each credit TMDB gives', () => {
        const cast = [
            {
                id: 1,
                media_type: 'movie',
                title: 'A',
                order: 1,
                backdrop_path: '/a.jpg',
            },
            { id: 2, media_type: 'tv', name: 'B', order: 0 },
            { id: 3, media_type: 'movie', title: 'C', order: -1 },
            { id: 4, media_type: 'movie', title: 'D', backdrop_path: null },
        ];
        const crew = [
            {
                id: 5,
                media_type: 'movie',
                title: 'E',
                job: 'Director',
                order: 3,
                backdrop_path: '/e.jpg',
            },
        ];
        const credits = mapPersonFilmography({
            id: 9,
            combined_credits: { cast, crew },
        });
        const byId = new Map(credits.map((credit) => [credit.tmdbId, credit]));

        expect(byId.get(1)?.billing).toBe(2);
        expect(byId.get(1)?.backdropUrl).toMatch(/\/a\.jpg$/);
        expect(byId.get(2)?.billing).toBe(1);
        expect(byId.get(3)).not.toHaveProperty('billing');
        expect(byId.get(4)).not.toHaveProperty('backdropUrl');
        // The billing is a cast order: a director is not « on the poster ».
        expect(byId.get(5)).not.toHaveProperty('billing');
        expect(byId.get(5)?.backdropUrl).toMatch(/\/e\.jpg$/);
    });

    // « tout les films et series qu'il a fait » (Hugo, 17 Nov 2026 at
    // 13:22): a page may ask for every credit, not the 80 newest.
    it('returns every credit when asked for no cap', () => {
        const cast = Array.from({ length: 90 }, (_, index) => ({
            id: index + 1,
            media_type: 'movie',
            title: `Film ${index + 1}`,
            release_date: `${1930 + index}-01-01`,
        }));
        const person = { id: 3, combined_credits: { cast } };
        expect(mapPersonFilmography(person)).toHaveLength(80);
        expect(
            mapPersonFilmography(person, Number.POSITIVE_INFINITY)
        ).toHaveLength(90);
    });
});
