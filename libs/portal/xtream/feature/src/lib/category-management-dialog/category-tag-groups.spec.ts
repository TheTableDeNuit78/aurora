import { groupByTag } from './category-tag-groups';

describe('category tags (the old « Catégories à afficher »)', () => {
    // How a name's tag reads: `category-label.util.spec.ts` (C310).

    it('puts the fullest group first and the untagged last, each in its list’s order', () => {
        const list = [
            'Nouveautés',
            'Cinéma',
            'Documentaires',
            'EN | Drama',
            '|FR| B',
            '|FR| A',
        ].map((name) => ({ name }));
        expect(
            groupByTag(list).map(({ tag, items }) => [
                tag,
                items.map((item) => item.name),
            ])
        ).toEqual([
            ['FR', ['|FR| B', '|FR| A']],
            // A tag alone joins the untagged (the column's rule, C69 A).
            [null, ['Nouveautés', 'Cinéma', 'Documentaires', 'EN | Drama']],
        ]);
        expect(groupByTag([])).toEqual([]);
    });

    it('gives one untagged group when no tag is shared', () => {
        const list = ['Action', 'EN | Drama', 'Sci-Fi'].map((name) => ({
            name,
        }));
        expect(groupByTag(list)).toEqual([{ tag: null, items: list }]);
    });

    it('lists by the label the column groups by, its long starts too (C310)', () => {
        // Before, the dialog read only a code of 2 to 4 letters at the start:
        // « NETFLIX - Films » was a group in the column, untagged here.
        const list = [
            'NETFLIX - Films',
            'VOD - ACTION [FR]',
            'NETFLIX - Séries',
            'VOD - DRAME [FR]',
            'Nouveautés',
        ].map((name) => ({ name }));
        expect(
            groupByTag(list).map(({ tag, items }) => [
                tag,
                items.map((item) => item.name),
            ])
        ).toEqual([
            ['NETFLIX', ['NETFLIX - Films', 'NETFLIX - Séries']],
            ['FR', ['VOD - ACTION [FR]', 'VOD - DRAME [FR]']],
            [null, ['Nouveautés']],
        ]);
    });
});
