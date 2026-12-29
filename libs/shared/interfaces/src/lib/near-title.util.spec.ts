import { nearestTitles, nearTitleRounds } from './near-title.util';
import { searchTextForms } from './search-text-fold.util';

// Idea 115 (Hugo's list of December 2026): « tu tapes « intersteler »,
// « star warz » ou « oppenhaimer », et le bon film sort, sous « Rien d'exact,
// peut-être : » ».

/** Titles as an account writes them, a few that look like one another. */
const TITLES = [
    'FR - Interstellar (2014)',
    'FR - Oppenheimer (2023)',
    'FR - Matrix Reloaded (2003)',
    'FR - Matrix (1999)',
    'FR - Bamboo (2024)',
    'FR - Rambo (1982)',
    'FR - Rocky 2 (1979)',
    'FR - Rocky 3 (1982)',
    'Star Wars (1977)',
    'FR - Spider-Man (2002)',
    'FR - John Wick (2014)',
    'FR - Avatar (2009)',
    'FR - Astérix & Obélix : Mission Cléopâtre (2002)',
    'FR - Le Seigneur des anneaux : Le Retour du roi (2003)',
    'FR - Le Fabuleux Destin d’Amélie Poulain (2001)',
    'FR - L’Homme de Rio (1964)',
    'FR - TF1 HD',
    'FR - Jason Bourne (2016)',
];

/** A title as the lists in memory are folded, its glued form beside it. */
function fold(title: string): string {
    const { spaced, glued } = searchTextForms(title);
    return `${spaced}\n${glued}`;
}

/** What a search nothing answered shows, as the phone reads its lists. */
function near(term: string, titles: readonly string[] = TITLES): string[] {
    for (const { mayBe, scoreOf } of nearTitleRounds(term)) {
        const held = titles.filter((title) => mayBe(fold(title)));
        const rows = nearestTitles(held, scoreOf);
        if (rows.length > 0)
            return rows.map((title) =>
                title.replace(/^FR - | \(\d{4}\)$/g, '')
            );
    }
    return [];
}

describe('the titles nearest to a mistyped one', () => {
    it.each([
        ['a letter forgotten', 'intersteler', ['Interstellar']],
        ['a letter changed', 'oppenhaimer', ['Oppenheimer']],
        ['two letters swapped', 'jonh wick', ['John Wick']],
        ['a letter too many', 'avatarr', ['Avatar']],
        ['a letter forgotten in a short word', 'avatr', ['Avatar']],
        ['two typos in a long word', 'intresteller', ['Interstellar']],
        ['three of them', 'entresteller', ['Interstellar']],
        ['one in each word', 'jonh wikc', ['John Wick']],
        [
            'two swapped in the middle of a longer one',
            'poluain',
            ['Le Fabuleux Destin d’Amélie Poulain'],
        ],
        [
            'a word written right beside it',
            'le siegneur des anneaux',
            ['Le Seigneur des anneaux : Le Retour du roi'],
        ],
    ])('finds the title despite %s', (_, term, titles) => {
        expect(near(term)).toEqual(titles);
    });

    it('reads two words as one, accents and apostrophes left out', () => {
        expect(near('starwars')).toEqual(['Star Wars']);
        expect(near('spidermann')).toEqual(['Spider-Man']);
        expect(near('amelei')).toEqual(['Le Fabuleux Destin d’Amélie Poulain']);
        expect(near('lhommme')).toEqual(['L’Homme de Rio']);
    });

    it('lets a little word lack, and takes the last word for one still typed', () => {
        expect(near('asterix et obelixe')).toEqual([
            'Astérix & Obélix : Mission Cléopâtre',
        ]);
        expect(near('intrestel')).toEqual(['Interstellar']);
        // Only the last one.
        expect(near('fabul poulian')).toEqual([]);
    });

    it('puts the nearest first: the typos, the first letter, then the words not typed', () => {
        expect(near('martix')).toEqual(['Matrix', 'Matrix Reloaded']);
        expect(near('ramboo')).toEqual(['Rambo', 'Bamboo']);
        // Its year is no word of a title.
        expect(near('martix', ['Matrix Reloaded', 'Matrix (1999)'])).toEqual([
            'Matrix',
            'Matrix Reloaded',
        ]);
        // One typo more than the best is another title.
        expect(near('roky 2')).toEqual(['Rocky 2']);
    });

    it('proposes nothing for what is not there', () => {
        for (const term of ['omar sy', 'jason statham', 'zorglub', 'wick zz'])
            expect(near(term)).toEqual([]);
        // Nor for a number, nor for a word too short to say which it is.
        for (const term of ['tf2', '2013', 'm6', 'zz', '', ' - '])
            expect(nearTitleRounds(term)).toEqual([]);
    });

    it('asks the title index for what its own reading of a title keeps', () => {
        for (const term of ['intresteller', 'avatr', 'jonh wick', 'lhommme']) {
            for (const { pieces, mayBe } of nearTitleRounds(term)) {
                const folded = TITLES.map(fold);
                const held = (title: string) =>
                    pieces.every((group) =>
                        group.some((piece) => title.includes(piece))
                    );
                expect(folded.filter(mayBe)).toEqual(folded.filter(held));
                // The index holds three letters at least, and no « any letter ».
                expect(
                    pieces.flat().filter((p) => !/^\w{3,}$/.test(p))
                ).toEqual([]);
            }
        }
    });

    it('asks for more typos only once one a word finds nothing', () => {
        expect(nearTitleRounds('avatr')).toHaveLength(1);
        const [one, three] = nearTitleRounds('entresteller');
        const title = 'FR - Interstellar (2014)';
        expect(one.scoreOf(title)).toBeNull();
        expect(three.scoreOf(title)?.typos).toBeGreaterThan(2);
    });
});
