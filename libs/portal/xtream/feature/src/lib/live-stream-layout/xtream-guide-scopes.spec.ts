import { xtreamGuideGroupScopes } from './xtream-guide-scopes';

const categories = [
    { category_id: '10', category_name: 'DISNEY+ PPV' },
    { category_id: '7', category_name: 'FRANCE' },
    { category_id: '11', category_name: 'NETFLIX 24/7' },
    { id: 8, name: 'BELGIQUE' },
];

// C84 A: the guide's « Chaînes affichées » follows Direct's column.
describe('xtreamGuideGroupScopes', () => {
    it('keeps the provider order with the streaming platforms last', () => {
        expect(xtreamGuideGroupScopes(categories, 'server')).toEqual([
            { id: '7', label: 'FRANCE', kind: 'group' },
            { id: '8', label: 'BELGIQUE', kind: 'group' },
            { id: '10', label: 'DISNEY+ PPV', kind: 'group' },
            { id: '11', label: 'NETFLIX 24/7', kind: 'group' },
        ]);
    });

    it('sorts by name first, as the column does, the platforms still last', () => {
        const ids = (mode: 'name-asc' | 'name-desc') =>
            xtreamGuideGroupScopes(categories, mode).map((scope) => scope.id);
        expect(ids('name-asc')).toEqual(['8', '7', '10', '11']);
        expect(ids('name-desc')).toEqual(['7', '8', '11', '10']);
    });
});
