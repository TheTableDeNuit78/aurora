import { foreignLeftCount, foreignLeftKey } from './category-foreign-left';

// 4-3 (C119 4; the old « Tout », CatalogBrowser.tsx:566-572): « All » says
// how many listed categories of another language stay unchecked.
describe('foreignLeft (4-3)', () => {
    it('counts the foreign ones still unchecked only', () => {
        expect(
            foreignLeftCount([
                { foreign: true, selected: false },
                { foreign: true, selected: true },
                { foreign: false, selected: false },
                { foreign: true, selected: false },
            ])
        ).toBe(2);
    });

    it('says nothing when none is left', () => {
        expect(foreignLeftKey(0)).toBeNull();
        expect(
            foreignLeftKey(
                foreignLeftCount([
                    { foreign: true, selected: true },
                    { foreign: false, selected: false },
                ])
            )
        ).toBeNull();
    });

    it('says one left in the singular', () => {
        expect(foreignLeftKey(1)).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_ONE'
        );
    });

    it('says several left in the plural', () => {
        expect(foreignLeftKey(2)).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_MANY'
        );
        expect(foreignLeftKey(3)).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_MANY'
        );
    });
});
