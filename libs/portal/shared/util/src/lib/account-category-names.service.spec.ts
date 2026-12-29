import {
    AccountCategoryNamesService,
    categoryNamesListing,
} from './account-category-names.service';
import { noteKeptTitlesChanged, setKeptTitles } from './kept-titles';

type Row = { id: number; name: string; xtream_id: number };

// D1202 (21 Nov 2026): a screen without the account's lists (the home page)
// reads the names of its categories from the database, so a title whose name
// tells no language wears the one its category names, as the old app's cards
// did (`categories-connues.ts`, `useNomDeCategorie`).
describe('AccountCategoryNamesService', () => {
    const bridge = window.electron as unknown as Record<string, unknown>;
    let answers: Array<{
        account: string;
        type: string;
        resolve: (rows: Row[]) => void;
        reject: (error: unknown) => void;
    }>;

    beforeEach(() => {
        answers = [];
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                dbGetAllCategories: jest.fn(
                    (account: string, type: string) =>
                        new Promise<Row[]>((resolve, reject) =>
                            answers.push({ account, type, resolve, reject })
                        )
                ),
            },
        });
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: bridge,
        });
    });

    const flush = () => new Promise((resolve) => setTimeout(resolve));

    it('names nothing where there is no database to read', () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {},
        });
        expect(
            new AccountCategoryNamesService().names('p1', 'a', 'movie')
        ).toBeNull();
    });

    // 4.35: the phone's Home, « Le Samouraï » of « FR - Policier ».
    it('on a phone, reads the categories it keeps, again once they change and while none is kept', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: undefined,
        });
        let kept: { id: string; name: string }[] | null = null;
        const categories = jest.fn(
            async (_account: string, _kind: 'movie' | 'series') => kept
        );
        setKeptTitles({
            available: () => true,
            shownUnder: () => 'true',
            countries: async () => null,
            categories,
        });
        try {
            const names = new AccountCategoryNamesService();
            const policier = () => names.names('p1', 'a', 'movie')?.get('216');
            expect(policier()).toBeUndefined();
            await flush();
            kept = [{ id: '216', name: 'FR - Policier' }];
            policier();
            await flush();
            expect(policier()).toBe('FR - Policier');
            expect(categories.mock.calls).toEqual([
                ['p1', 'movie'],
                ['p1', 'movie'],
            ]);

            kept = [{ id: '216', name: 'NL - Politie' }];
            noteKeptTitlesChanged();
            expect(policier()).toBe('FR - Policier');
            await flush();
            expect(policier()).toBe('NL - Politie');
        } finally {
            setKeptTitles(null);
        }
    });

    it("names nothing until the account is read, then each category by its row's id, asked once per kind", async () => {
        const names = new AccountCategoryNamesService();

        expect(names.names('p1', 'a', 'movie')?.size).toBe(0);
        expect(names.names('p1', 'a', 'movie')?.size).toBe(0);
        expect(answers.map(({ account, type }) => [account, type])).toEqual([
            ['p1', 'movies'],
        ]);

        // A title's `category_id` holds the row's id, never the provider's
        // (« FR - Policier »: 48 and 216, measured by the fenêtre 5 at 22:19).
        answers[0].resolve([
            { id: 48, name: 'FR - Policier', xtream_id: 216 },
            { id: 49, name: 'VOD | Drame', xtream_id: 217 },
        ]);
        await flush();
        const read = names.names('p1', 'a', 'movie');
        expect(read?.get('48')).toBe('FR - Policier');
        expect(read?.get('49')).toBe('VOD | Drame');
        expect(read?.has('216')).toBe(false);
        expect(answers).toHaveLength(1);

        // The series' categories are a list of their own.
        expect(names.names('p1', 'a', 'series')?.size).toBe(0);
        expect(answers.map(({ type }) => type)).toEqual(['movies', 'series']);
    });

    it('reads again when the account is refreshed, keeping the last names meanwhile', async () => {
        const names = new AccountCategoryNamesService();
        names.names('p1', 'a', 'movie');
        answers[0].resolve([{ id: 48, name: 'FR - Policier', xtream_id: 216 }]);
        await flush();

        expect(names.names('p1', 'b', 'movie')?.get('48')).toBe(
            'FR - Policier'
        );
        expect(answers).toHaveLength(2);

        answers[1].resolve([{ id: 48, name: 'QC | Policier', xtream_id: 216 }]);
        await flush();
        expect(names.names('p1', 'b', 'movie')?.get('48')).toBe(
            'QC | Policier'
        );
        expect(answers).toHaveLength(2);
    });

    it('never lets an older answer replace a newer one', async () => {
        const names = new AccountCategoryNamesService();
        names.names('p1', 'a', 'movie');
        names.names('p1', 'b', 'movie');
        expect(answers).toHaveLength(2);

        answers[1].resolve([{ id: 1, name: 'FR - New', xtream_id: 1 }]);
        await flush();
        answers[0].resolve([{ id: 1, name: 'DE - Old', xtream_id: 1 }]);
        await flush();
        expect(names.names('p1', 'b', 'movie')?.get('1')).toBe('FR - New');
        expect(answers).toHaveLength(2);
    });

    it('reads each account on its own', async () => {
        const names = new AccountCategoryNamesService();
        names.names('p1', 'a', 'movie');
        names.names('p2', 'a', 'movie');
        expect(answers.map(({ account }) => account)).toEqual(['p1', 'p2']);

        answers[1].resolve([{ id: 1, name: 'FR - P2 only', xtream_id: 1 }]);
        await flush();
        expect(names.names('p1', 'a', 'movie')?.size).toBe(0);
        expect(names.names('p2', 'a', 'movie')?.get('1')).toBe('FR - P2 only');
    });

    it('names nothing after a failed read, and asks again only once the account changes', async () => {
        const names = new AccountCategoryNamesService();
        names.names('p1', 'a', 'movie');
        answers[0].reject(new Error('worker gone'));
        await flush();

        expect(names.names('p1', 'a', 'movie')?.size).toBe(0);
        expect(answers).toHaveLength(1);
        names.names('p1', 'b', 'movie');
        expect(answers).toHaveLength(2);
    });
});

// The categories of an account change with its lists: on a refresh, else
// its import. The French-only option hides none of them from this read.
describe('categoryNamesListing', () => {
    it("names an account's last refresh, else its import", () => {
        expect(categoryNamesListing({ importDate: 1, updateDate: 2 })).toBe(
            categoryNamesListing({ updateDate: 2 })
        );
        expect(categoryNamesListing({ importDate: 1 })).not.toBe(
            categoryNamesListing({ importDate: 1, updateDate: 2 })
        );
        expect(categoryNamesListing({})).toBe('');
    });
});
