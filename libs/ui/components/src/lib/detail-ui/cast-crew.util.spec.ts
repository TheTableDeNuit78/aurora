import {
    buildCastCrewEntries,
    castMembersFromNames,
    personInitials,
    splitPeopleNames,
} from './cast-crew.util';

describe('splitPeopleNames', () => {
    it('splits on commas and semicolons and drops duplicates', () => {
        expect(splitPeopleNames('Mara Venn, Elias Shore; mara venn, ')).toEqual(
            ['Mara Venn', 'Elias Shore']
        );
        expect(splitPeopleNames(undefined)).toEqual([]);
    });
});

describe('buildCastCrewEntries', () => {
    it('lists the director first and dedupes a director who also acts', () => {
        const entries = buildCastCrewEntries(
            [
                {
                    name: 'Russell Crowe',
                    character: 'Henry Murray',
                    profileUrl: 'a.jpg',
                    tmdbPersonId: 1,
                },
                { name: 'Janus Metz', profileUrl: null },
                { name: 'Mark Camacho', profileUrl: null },
            ],
            [{ name: 'Janus Metz', profileUrl: null, tmdbPersonId: 7 }],
            'Director'
        );
        expect(entries.map((entry) => [entry.name, entry.role])).toEqual([
            ['Janus Metz', 'Director'],
            ['Russell Crowe', 'Henry Murray'],
            ['Mark Camacho', null],
        ]);
        expect(entries[0].key).toBe('p7');
        expect(entries[2].initials).toBe('MC');
    });

    it("words TMDB's role words in the app's language, the name kept (S2-16)", () => {
        const cast = [
            {
                name: 'Philippe Caubère',
                character: 'Uncle Jules',
                profileUrl: null,
            },
            {
                name: 'Nathalie Roussel',
                character: 'Self (voice)',
                profileUrl: null,
            },
        ];
        const roles = (language?: string) =>
            buildCastCrewEntries(cast, [], 'Réalisation', language).map(
                (entry) => entry.role
            );
        expect(roles('fr')).toEqual([
            'Oncle Jules',
            'Dans son propre rôle (voix)',
        ]);
        expect(roles('en')).toEqual(['Uncle Jules', 'Self (voice)']);
        expect(roles()).toEqual(['Uncle Jules', 'Self (voice)']);
    });

    // Idea 116: the search finds people by their name alone.
    it('keeps two people of one name, each with the title they are known for, as it is written', () => {
        const found = [
            ['Steve McQueen', 'La Grande Évasion', 13565],
            ['Steve McQueen', 'Uncle Jules', 72983],
        ] as const;
        const entries = buildCastCrewEntries(
            found.map(([name, knownFor, tmdbPersonId]) => ({
                name,
                knownFor,
                tmdbPersonId,
                profileUrl: null,
            })),
            [],
            'Réalisation',
            'fr'
        );
        expect(entries.map(({ key, name, role }) => [key, name, role])).toEqual(
            [
                ['p13565', 'Steve McQueen', 'La Grande Évasion'],
                ['p72983', 'Steve McQueen', 'Uncle Jules'],
            ]
        );
    });

    it('wraps provider names without photos', () => {
        expect(castMembersFromNames(['A B'])).toEqual([
            { name: 'A B', profileUrl: null },
        ]);
    });
});

describe('personInitials', () => {
    it('takes the first and last initials', () => {
        expect(personInitials('Aleksandr Samoylenko Jr.')).toBe('AJ');
        expect(personInitials('Cher')).toBe('C');
        expect(personInitials('')).toBe('');
    });
});
