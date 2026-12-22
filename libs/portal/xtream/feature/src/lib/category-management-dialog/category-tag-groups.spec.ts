import { categoryTag, groupByTag } from './category-tag-groups';

describe('category tags (the old « Catégories à afficher »)', () => {
    it.each([
        ['|FR| ACTION', 'FR'],
        ['| eu | DAZN', 'EU'],
        ['Action [fr]', 'FR'],
        ['EN | Drama', 'EN'],
        ['[DE] - Krimi', 'DE'],
        ['UK: News', 'UK'],
        ['Nouveautés', null],
        ['Science-fiction', null],
        ['', null],
        // A dash with a space is a separator; glued, a compound word.
        ['FR - Action', 'FR'],
        ['AR- Films', 'AR'],
        ['FR -Action', 'FR'],
        ['DE – Krimi', 'DE'],
        ['FR-Action', 'FR'],
        ['Sci-Fi', null],
        ['SCI-FI', null],
        ['Hi-Fi', null],
        ['Hip-Hop', null],
        ['Docu-séries', null],
        // Accented letters, as the categories column reads them (C69 A).
        ['CINÉ - Classiques', 'CINÉ'],
    ])('reads the tag of « %s »', (name, tag) => {
        expect(categoryTag(name)).toBe(tag);
    });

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
});
