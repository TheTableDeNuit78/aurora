import type { TmdbPersonSearchResult } from '@iptvnator/services';
import { peopleToShow } from './people-to-show';

/** TMDB's answers of 23 Dec 2026, cut down to what the rule reads. */
function person(
    name: string,
    popularity: number,
    votes: number,
    photo = true
): TmdbPersonSearchResult {
    return {
        id: 1,
        name,
        popularity,
        profile_path: photo ? '/photo.jpg' : null,
        known_for: [
            { id: 1, title: 'A small one', vote_count: 12 },
            { id: 2, name: 'The best known', vote_count: votes },
        ],
    };
}

const STATHAM = person('Jason Statham', 10.3, 10623);
const DE_FUNES = person('Louis de Funès', 2.3, 1111);
const CAGE = person('Nicolas Cage', 7.9, 7858);

function shown(
    term: string,
    people: TmdbPersonSearchResult[],
    found: string[] = []
): string[] {
    return peopleToShow(term, people, found).map(({ name }) => name);
}

/** « La Cage 1 », « La Cage 2 »…: titles with the word, not the person. */
const titlesWith = (word: string, count: number) =>
    Array.from({ length: count }, (_, index) => `La ${word} ${index + 1}`);

describe('peopleToShow (idea 116)', () => {
    it.each([
        ['jason statham', STATHAM],
        ['Jason STATHAM', STATHAM],
        // The last word only begun: the photo is there before the last letter.
        ['jason sta', STATHAM],
        ['louis de funes', DE_FUNES],
        ['samuel l jackson', person('Samuel L. Jackson', 9.7, 31636)],
        ['jean paul belmondo', person('Jean-Paul Belmondo', 1.5, 2310)],
        // Little known elsewhere: his whole name is enough.
        ['lino ventura', person('Lino Ventura', 1.4, 807)],
    ])('shows the person whose name is typed: « %s »', (term, wanted) => {
        // However many titles hold the name: it is still theirs.
        const found = titlesWith(term, 9);
        expect(shown(term, [wanted], found)).toEqual([wanted.name]);
    });

    it.each([
        ['nolan', person('Christopher Nolan', 9.5, 42366)],
        ['de funes', DE_FUNES],
        ['leonardo di', person('Leonardo DiCaprio', 8.4, 41107)],
        ['zendaya', person('Zendaya', 15.8, 21000)],
    ])('shows them by a part of it: « %s »', (term, wanted) => {
        expect(shown(term, [wanted])).toEqual([wanted.name]);
    });

    it('shows nobody for a first name alone, half a surname, or a name without a photo or a known title', () => {
        expect(shown('lucy', [person('Lucy Liu', 4.8, 19928)])).toEqual([]);
        expect(shown('statha', [STATHAM])).toEqual([]);
        expect(
            shown('harry potter', [person('Harry Potter', 0.1, 900, false)])
        ).toEqual([]);
        expect(
            shown('jason statham', [person('Jason Statham', 0.1, 99)])
        ).toEqual([]);
        expect(shown('ventura', [person('Lino Ventura', 1.4, 807)])).toEqual(
            []
        );
    });

    it('shows nobody for a word of his titles or of his channels', () => {
        const blade = [person('Victoria Blade', 0.5, 13137)];
        expect(shown('blade', blade, ['FR - Blade (1998)'])).toEqual([]);
        expect(
            shown('blade', blade, ['Blade Runner', 'Blade Trinity'])
        ).toEqual([]);

        const disney = [person('Walt Disney', 1.8, 8277)];
        expect(shown('disney', disney)).toEqual(['Walt Disney']);
        expect(
            shown('disney', disney, ['FR - DISNEY+ CINEMA', 'DISNEY JUNIOR'])
        ).toEqual([]);
    });

    it('takes more of his titles beside the name of someone looked for a lot', () => {
        expect(shown('cage', [CAGE], titlesWith('Cage', 6))).toEqual([
            'Nicolas Cage',
        ]);
        expect(shown('cage', [CAGE], titlesWith('Cage', 7))).toEqual([]);
        // The same title twice, or one about them, is no other use of it.
        expect(
            shown(
                'cage',
                [CAGE],
                [
                    ...titlesWith('Cage', 6),
                    'FR - La Cage 6',
                    'Nicolas Cage : un talent en or massif',
                ]
            )
        ).toEqual(['Nicolas Cage']);
        expect(
            shown(
                'de funes',
                [DE_FUNES],
                ['Louis de Funès intime', 'Louis de Funès, le rire éternel']
            )
        ).toEqual(['Louis de Funès']);
    });

    it('puts the one looked for first, three at most, no far cousin', () => {
        expect(
            shown('eastwood', [
                person('Jayne Eastwood', 1.7, 4888),
                person('Scott Eastwood', 2.9, 22757),
                person('Clint Eastwood', 7.3, 12105),
            ])
        ).toEqual(['Clint Eastwood', 'Scott Eastwood']);
        // By the votes too: Dove's popularity alone would put her first.
        expect(
            shown('cameron', [
                person('Dove Cameron', 3.8, 2619),
                person('James Cameron', 3.1, 35278),
            ])
        ).toEqual(['James Cameron', 'Dove Cameron']);
        expect(
            shown('chaplin', [
                person('Ben Chaplin', 1.3, 7605),
                person('Charlie Chaplin', 2.1, 4321),
                person('Geraldine Chaplin', 2.2, 13265),
                person('Oona Chaplin', 3, 9020),
            ])
        ).toEqual(['Oona Chaplin', 'Geraldine Chaplin', 'Charlie Chaplin']);
    });
});
