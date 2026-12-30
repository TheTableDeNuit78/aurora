import {
    createShortTermRank,
    rankedByShortTerm,
} from './short-search-term.util';

// Idea 117 (Hugo, 23 Dec 2026 at 00:18: « serie 3 puis 5 puis les 62 idees »):
// « M6 », « W9 », « C8 » in the search. The titles are a real catalogue's.
describe('short search term (idea 117)', () => {
    const rank = (title: string, term: string) =>
        createShortTermRank(term)?.(title);

    it('finds a name by its first word, then by the start of a longer one', () => {
        for (const title of [
            'FR - M6 HEVC',
            'FR - M6',
            '|FR| M6 FHD ◉',
            'M6+',
        ]) {
            expect([title, rank(title, 'm6')]).toEqual([title, 0]);
        }
        expect(rank('FR - TF1 HEVC', 'tf')).toBe(1);
        expect(rank('FR - Ça (2017)', 'ca')).toBe(0);
        expect(rank('FR - CANAL+ SPORT', 'ça')).toBe(1);
        expect(rank("FR - L'Été", 'l e')).toBeUndefined();
    });

    it('never finds by the inside of a name, nor by its language label', () => {
        expect(rank('FR - GEM6 TV', 'm6')).toBeNull();
        expect(rank('AR - Deliver Us (2023)', 'us')).toBeNull();
        expect(rank('FR - DAZN 1 FHD', 'fr')).toBeNull();
        expect(rank('FR - FRANCE 2', 'fr')).toBe(1);
        // « l'homme » is not a name in « lh ».
        expect(rank("FR - L'Homme", 'lh')).toBeNull();
    });

    it('leaves a longer term to its own rule, and one letter finds nothing', () => {
        expect(createShortTermRank('m6 m')).toBeNull();
        expect(createShortTermRank('tf1')).toBeNull();
        // Two Korean letters are six once decomposed, as the titles are.
        expect(createShortTermRank('서울')).toBeNull();
        for (const term of ["l'", 'm ', 'c+', '--', '']) {
            expect([term, rank('Mission', term)]).toEqual([term, null]);
        }
        expect(rank('FR - M6 MUSIC', 'M6 ')).toBe(0);
    });

    it('puts the very names first, each group in the order of the rows', () => {
        const rows = [
            { id: 1, name: 'FR - Jobs (2013)' },
            { id: 2, name: 'FR - Le Fils à Jo (2010)' },
            { id: 3, name: 'FR - Jo (1972)' },
            { id: 4, name: 'JO - AMMAN TV' },
            { id: 5, name: 'FR - Joe' },
            { id: 6, name: 'FR - Jo et moi' },
        ];
        const found = (term: string) =>
            rankedByShortTerm(rows, term, (row) => row.name);

        expect(found('jo').map((row) => row.id)).toEqual([3, 6, 1, 5]);
        expect(found('job')).toBe(rows);
    });
});
