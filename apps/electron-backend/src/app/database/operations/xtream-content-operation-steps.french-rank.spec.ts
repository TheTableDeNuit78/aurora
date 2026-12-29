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
