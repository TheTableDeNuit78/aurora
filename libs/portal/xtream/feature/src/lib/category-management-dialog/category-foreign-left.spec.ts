import {
    FOREIGN_LEFT_MS,
    foreignLeftCount,
    sayForeignLeft,
} from './category-foreign-left';

// 4-3 (C119 4; the old « Tout », CatalogBrowser.tsx:566-572): « All » says
// how many listed categories of another language stay unchecked.
describe('sayForeignLeft (4-3)', () => {
    const open = jest.fn();
    const snackBar = { open };
    const translate = {
        instant: (key: string, params?: { count?: number }) =>
            params?.count === undefined ? key : `${key}:${params.count}`,
    };

    beforeEach(() => open.mockClear());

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
        sayForeignLeft(
            [
                { foreign: true, selected: true },
                { foreign: false, selected: false },
            ],
            snackBar,
            translate
        );
        expect(open).not.toHaveBeenCalled();
    });

    it('says one left in the singular', () => {
        sayForeignLeft(
            [{ foreign: true, selected: false }],
            snackBar,
            translate
        );
        expect(open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_ONE:1',
            'CLOSE',
            { duration: FOREIGN_LEFT_MS }
        );
    });

    it('says several left with their number, long enough to read', () => {
        sayForeignLeft(
            [
                { foreign: true, selected: false },
                { foreign: true, selected: false },
                { foreign: true, selected: false },
            ],
            snackBar,
            translate
        );
        expect(open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_MANY:3',
            'CLOSE',
            { duration: FOREIGN_LEFT_MS }
        );
        expect(FOREIGN_LEFT_MS).toBeGreaterThan(3000);
    });
});
