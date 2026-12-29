import { rankSearchCandidates } from './xtream-content-operation-steps';

// C144 a (Hugo, 25 Nov 2026 at 16:22: « C144A »): a search finds a title by
// its French name too; when the provider's names fill the 50 places, up to 10
// are kept for the titles only their French name finds.
describe('rankSearchCandidates with French names', () => {
    const own = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
            id: index,
            title: `Synthetic ${index}`,
        }));
    const frenchOnly = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
            id: 1000 + index,
            title: `FR - Hidden ${index} (2020)`,
        }));
    const scores = (count: number, best = 0) =>
        new Map(
            frenchOnly(count).map((item, index) => [
                item.title,
                best + count - index,
            ])
        );

    it('ranks as before without any French name', () => {
        const candidates = [...own(70), ...frenchOnly(3)];
        expect(rankSearchCandidates(candidates, 'Synthetic')).toEqual(own(50));
        expect(
            rankSearchCandidates(candidates, 'Synthetic', new Map())
        ).toEqual(own(50));
    });

    it('puts the French-named titles after the own names, the best first', () => {
        const ranked = rankSearchCandidates(
            [...frenchOnly(3), ...own(5)],
            'Synthetic',
            scores(3)
        );
        expect(ranked.map((item) => item.id)).toEqual([
            0, 1, 2, 3, 4, 1002, 1001, 1000,
        ]);
    });

    it('keeps their places when the own names fill the list', () => {
        const three = rankSearchCandidates(
            [...own(60), ...frenchOnly(3)],
            'Synthetic',
            scores(3)
        );
        expect(three).toHaveLength(50);
        expect(three.slice(0, 47)).toEqual(own(47));
        expect(three.slice(47).map((item) => item.id)).toEqual([
            1002, 1001, 1000,
        ]);

        const fifteen = rankSearchCandidates(
            [...own(60), ...frenchOnly(15)],
            'Synthetic',
            scores(15)
        );
        expect(fifteen).toHaveLength(50);
        expect(fifteen.slice(0, 40)).toEqual(own(40));
        expect(fifteen.slice(40).map((item) => item.id)).toEqual([
            1014, 1013, 1012, 1011, 1010, 1009, 1008, 1007, 1006, 1005,
        ]);
    });

    // Idea 118: the rule itself, on a real base, in
    // title-sources-hidden-copies.sqlite.spec.ts.
    it('gives the places of the copies left out to the next titles', () => {
        type Row = { id: number; title: string };
        const film = ({ title }: Row) =>
            title.replace(' 4K', '').replace('Hidden', 'Synthetic');
        const onePerFilm = jest.fn(
            (rows: readonly Row[], limit: number, beside: readonly Row[]) => {
                const seen = new Set(beside.map(film));
                return rows
                    .filter(
                        (row) => !seen.has(film(row)) && seen.add(film(row))
                    )
                    .slice(0, limit);
            }
        );
        const twice = own(70).flatMap((row) => [
            row,
            { id: 100 + row.id, title: `${row.title} 4K` },
        ]);
        expect(
            rankSearchCandidates(twice, 'Synthetic', new Map(), onePerFilm)
        ).toEqual(own(50));

        // Titles found by their French name: the copy of the 1st leaves. The
        // copy of the 45th stays, that place goes to the French names.
        const copies = [
            { id: 1000, title: 'Hidden 45' },
            { id: 1001, title: 'Hidden 1' },
        ];
        const others = Array.from({ length: 12 }, (_, index) => ({
            id: 1100 + index,
            title: `Hidden ${1100 + index}`,
        }));
        const rank = (french: Row[]) =>
            rankSearchCandidates(
                [...own(60), ...french],
                'Synthetic',
                new Map(french.map(({ title }, index) => [title, index])),
                onePerFilm
            );
        const full = rank([...copies, ...others]);
        expect(full.slice(0, 41)).toEqual([...own(40), copies[0]]);
        expect(full).toHaveLength(50);
        expect(full).not.toContainEqual(copies[1]);
        // Fewer French names than places: the 45th is there, once, and the
        // place its copy leaves goes to the 50th.
        expect(rank(copies)).toEqual(own(50));
    });

    // Idea 117 (« M6 »): the rule itself, in short-search-term.util.spec.ts.
    it('keeps, for two letters, the names they start: the whole word, the others, then the French names', () => {
        const titles = [
            'Jobs',
            'JO - AMMAN TV',
            'EN - Joker',
            'FR - Jo',
            'EN - Lucky',
        ];
        const ranked = (french: [string, number][]) =>
            rankSearchCandidates(
                titles.map((title) => ({ title })),
                'jo',
                new Map(french)
            ).map(({ title }) => title);

        expect(ranked([])).toEqual(['FR - Jo', 'Jobs', 'EN - Joker']);
        // « JO - AMMAN TV » too, when it is its French name that starts so.
        expect(
            ranked([
                ['EN - Lucky', 0],
                ['JO - AMMAN TV', 1],
            ])
        ).toEqual([
            'FR - Jo',
            'Jobs',
            'EN - Joker',
            'EN - Lucky',
            'JO - AMMAN TV',
        ]);
    });

    it('counts a title its own name finds once, among its own', () => {
        const both = { id: 7, title: 'Synthetic Both' };
        const ranked = rankSearchCandidates(
            [both, ...own(2)],
            'Synthetic',
            new Map([['Synthetic Both', 0]])
        );
        expect(ranked).toEqual([both, ...own(2)]);
    });
});
