import { markPcCatalogRows } from '../../data-sources/pc-catalog-rows';
import {
    frenchOnlyCategories,
    frenchOnlyStreams,
} from './with-selection-french-only';
import type {
    XtreamSelectionCategory,
    XtreamSelectionItem,
} from './with-selection.models';

// 3R-TEL-LANGUE-CONTENU-F5 (8 Dec 2026): "Show French content only" off the
// desktop database — the phone, a browser — by the PC's rule
// (`frenchContentCondition`): a row stays unless its category or its title is
// of another language, or the listening heard it in French.

const frenchOnly = frenchOnlyStreams;
const titres = (rows: readonly { title?: string }[]) =>
    rows.map((row) => row.title);

describe('frenchOnlyStreams', () => {
    const items = [
        { title: 'FR - Le film', category_id: '1' },
        { title: 'EN - The movie', category_id: '1' },
        { title: 'Inception', category_id: '2' },
        { title: 'Dans une catégorie anglaise', category_id: '3' },
    ];
    const categories = [
        { category_id: '1', category_name: 'FR - Action' },
        { category_id: '2', category_name: '4K' },
        { category_id: '3', category_name: 'EN - Action' },
    ];

    it('keeps the French rows and those without a language, ticked', () => {
        // réglage coché : ni « EN - The movie », ni le titre de la catégorie « EN - Action »
        expect(titres(frenchOnly(items, categories, true))).toEqual([
            'FR - Le film',
            'Inception',
        ]);
    });

    it('keeps every row, the same array, unticked', () => {
        // décoché : tout
        expect(frenchOnly(items, categories, false)).toBe(items);
    });

    it('keeps a row heard in French, even of a category of another language', () => {
        // un titre entendu en français reste, même dans « EN - Action »
        expect(
            titres(
                frenchOnly(
                    items,
                    categories,
                    true,
                    (i) => i.title === 'Dans une catégorie anglaise'
                )
            )
        ).toEqual(['FR - Le film', 'Inception', 'Dans une catégorie anglaise']);
    });

    it('asks the listening about a leaving row only', () => {
        const asked: (string | undefined)[] = [];
        frenchOnly(items, categories, true, (i) => {
            asked.push(i.title);
            return false;
        });
        expect(asked).toEqual([
            'EN - The movie',
            'Dans une catégorie anglaise',
        ]);
    });

    it('gives the same array when nothing leaves', () => {
        const french = [items[0], items[2]];
        expect(frenchOnly(french, categories, true)).toBe(french);
    });

    it('reads a title from `name` and a category by `id` and `name`, as the store holds them', () => {
        const rows: XtreamSelectionItem[] = [
            { name: '|DE| Das Boot', category_id: 7 },
            { name: 'VF - La Haine', category_id: 7 },
            { name: 'Le Mépris', category_id: 8 },
        ];
        const lists: XtreamSelectionCategory[] = [
            { id: 7, name: 'Films' },
            { id: 8, name: 'NL - Films' },
        ];
        expect(frenchOnly(rows, lists, true).map((row) => row.name)).toEqual([
            'VF - La Haine',
        ]);
    });

    it('leaves the rows of the PC’s catalog as they are: the PC filtered them, with its exceptions', () => {
        // A category Hugo shows by hand on the PC (C40 B) and its titles.
        const shownByHand = { category_id: '9', category_name: 'EN - Drama' };
        const film = { title: 'EN - The Crown', category_id: '9' };
        markPcCatalogRows([shownByHand, film]);
        const rows = [film, { title: 'EN - Other', category_id: '2' }];
        expect(
            titres(frenchOnly(rows, [...categories, shownByHand], true))
        ).toEqual(['EN - The Crown']);
    });
});

describe('frenchOnlyCategories', () => {
    const categories: XtreamSelectionCategory[] = [
        { category_id: '1', category_name: 'FR - Action' },
        { category_id: '2', category_name: '4K' },
        { category_id: '3', category_name: 'EN - Action' },
        { category_id: '4', category_name: 'Nouveautés' },
        { id: 5, name: '|DE| Krimi' },
    ];

    it('lists no category of another language, ticked', () => {
        expect(
            frenchOnlyCategories(categories, true).map(
                (c) => c.category_name ?? c.name
            )
        ).toEqual(['FR - Action', '4K', 'Nouveautés']);
    });

    it('lists them all, the same array, unticked', () => {
        expect(frenchOnlyCategories(categories, false)).toBe(categories);
    });

    it('gives the same array when none leaves', () => {
        const french = [categories[0], categories[1], categories[3]];
        expect(frenchOnlyCategories(french, true)).toBe(french);
    });

    it('keeps a category of the PC’s catalog: Hugo showed it by hand there', () => {
        const shownByHand = { category_id: '6', category_name: 'EN - Comedy' };
        markPcCatalogRows([shownByHand]);
        expect(frenchOnlyCategories([shownByHand], true)).toEqual([
            shownByHand,
        ]);
    });
});
