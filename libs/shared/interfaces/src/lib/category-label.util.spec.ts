import { categoryLabel, stripCategoryLabel } from './category-label.util';

describe('categoryLabel — one reading for the column and the dialog (C310)', () => {
    it.each([
        // The column's prefixes (C69 A).
        ['FR - Action', 'FR'],
        ['en | Drama', 'EN'],
        ['|EU| DAZN Sport', 'EU'],
        [' | AR | Kids', 'AR'],
        ['| eu | DAZN', 'EU'],
        ['UK: News', 'UK'],
        ['4K • Nature', '4K'],
        ['NETFLIX - Films', 'NETFLIX'],
        ['CINÉ - Classiques', 'CINÉ'],
        ['SPORT: Football', 'SPORT'],
        // The dialog's tags (C112).
        ['|FR| ACTION', 'FR'],
        ['EN | Drama', 'EN'],
        ['Action [fr]', 'FR'],
        ['[DE] - Krimi', 'DE'],
        ['AR- Films', 'AR'],
        ['FR -Action', 'FR'],
        ['DE – Krimi', 'DE'],
        ['FR-Action', 'FR'],
        // Hugo's provider: the end between brackets wins over the start.
        ['VOD - ACTION [FR]', 'FR'],
        ['SRS - NETFLIX [MULTISUB]', 'MULTISUB'],
        ['|FR| VOD - Kids', 'FR'],
        // No label: a plain name, a dash inside a word, a long start.
        ['Nouveautés', null],
        ['Action', null],
        ['Science-fiction', null],
        ['Sci-Fi', null],
        ['SCI-FI', null],
        ['Hi-Fi', null],
        ['Hip-Hop', null],
        ['Docu-séries', null],
        ['Action & Mystery', null],
        ['A very long label - Drama', null],
        ['4K UHD', null],
        ['', null],
    ])('reads the label of « %s »', (name, label) => {
        expect(categoryLabel(name)).toBe(label);
    });

    it.each([
        ['FR - Action', 'Action'],
        ['|EU| DAZN Sport', 'DAZN Sport'],
        // The group is "FR": "VOD - Kids" says more than "Kids".
        ['|FR| VOD - Kids', 'VOD - Kids'],
        ['VOD - ACTION [FR]', 'VOD - ACTION'],
        ['[DE] - Krimi', 'Krimi'],
        ['FR-Action', 'Action'],
        ['FR -Action', 'Action'],
        // Never an empty name.
        ['FR - ', 'FR - '],
        ['[FR]', '[FR]'],
        ['Action', 'Action'],
    ])('shows « %s » as « %s » under its label', (name, shown) => {
        expect(stripCategoryLabel(name)).toBe(shown);
    });
});
