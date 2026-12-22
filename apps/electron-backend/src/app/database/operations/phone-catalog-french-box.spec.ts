import {
    isFrenchContentOnlyFilterActive,
    setFrenchContentOnlyFilter,
} from '../content-language-filter';
import { alsoInFrenchCategory } from './also-in-french';
import { getGlobalRecentlyAdded } from './content.operations';
import {
    getPhoneCatalogCategories,
    getPhoneRecentlyAdded,
} from './phone-catalog.operations';

jest.mock('./content.operations', () => ({
    getGlobalRecentlyAdded: jest.fn(),
}));
jest.mock('./also-in-french', () => ({ alsoInFrenchCategory: jest.fn() }));

// 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the PC's rule as if « French only » were ticked
// or not, whatever its box — read here, in the test's own process (the SQLite
// essays, `phone-recently-added.sqlite.spec.ts`, run in a child one).
afterEach(() => setFrenchContentOnlyFilter(false));

describe('the phone catalog under the rule asked, whatever the PC box', () => {
    it.each([
        [false, true],
        [true, false],
    ])(
        'box %s, rule asked %s: the newest read under the rule, the box back after',
        (box, french) => {
            setFrenchContentOnlyFilter(box);
            const rows = [{ id: 1 }];
            const seen: boolean[] = [];
            (getGlobalRecentlyAdded as jest.Mock).mockImplementation(() => {
                seen.push(isFrenchContentOnlyFilterActive());
                return rows;
            });
            const db = {} as never;
            expect(getPhoneRecentlyAdded(db, 'series', 48, french)).toBe(rows);
            expect(getGlobalRecentlyAdded).toHaveBeenCalledWith(
                db,
                'series',
                48,
                'xtream'
            );
            expect(seen).toEqual([french]);
            expect(isFrenchContentOnlyFilterActive()).toBe(box);
        }
    );

    it('marks the categories as with the box ticked, the box back after', async () => {
        setFrenchContentOnlyFilter(false);
        const seen: boolean[] = [];
        (alsoInFrenchCategory as jest.Mock).mockImplementation(() => {
            seen.push(isFrenchContentOnlyFilterActive());
            return Promise.resolve(null);
        });
        const query = {
            from: () => query,
            where: () => query,
            orderBy: async () => [],
        };
        const db = { select: () => query } as never;
        await expect(
            getPhoneCatalogCategories(db, 'playlist-1', 'movies')
        ).resolves.toEqual([]);
        expect(seen).toEqual([true]);
        expect(isFrenchContentOnlyFilterActive()).toBe(false);
    });
});
