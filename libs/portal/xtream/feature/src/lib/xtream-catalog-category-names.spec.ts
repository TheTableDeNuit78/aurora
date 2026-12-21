import { signal } from '@angular/core';
import {
    createXtreamCatalogCategoryNames,
    createXtreamLiveCategoryNames,
} from './xtream-catalog-category-names';

// The 4K badge of Direct (Hugo, 27 Nov 2026 at 12:45): a channel wears « 4K »
// when its category says it, read by the id its `category_id` holds.
describe('createXtreamLiveCategoryNames', () => {
    it("names Direct's categories by their stored id, and by the provider's", () => {
        const liveCategories = signal<readonly object[]>([
            { id: 12, xtream_id: 300, name: '|AR| BEIN SPORTS 4K' },
            { category_id: '5', category_name: '4K UHD' },
        ]);
        const names = createXtreamLiveCategoryNames({ liveCategories });
        expect(names()).toEqual(
            new Map([
                ['12', '|AR| BEIN SPORTS 4K'],
                ['5', '4K UHD'],
            ])
        );

        liveCategories.set([]);
        expect(names()).toBeNull();
    });
});

// D1202 (21 Nov 2026): a card without a language tag wears its category's, so
// the grid is told each category's name by the id its titles carry.
describe('createXtreamCatalogCategoryNames', () => {
    // The desktop's rows: `id` is what a title's `category_id` holds.
    const filmCategories = [
        { id: 48, xtream_id: 216, name: 'FR - Policier' },
        { id: 42, xtream_id: 210, name: 'Documentaires' },
    ];
    // The provider's, on the web: `category_id` is.
    const seriesCategories = [
        { category_id: '7', category_name: 'SÉRIES | QC' },
        { category_id: '8', category_name: 'EU | GERMANY SERIES' },
    ];

    function setup(type: string | null) {
        const contentType = signal<string | null>(type);
        const store = {
            currentPlaylist: signal<{ id?: string } | null>({ id: 'p1' }),
            vodCategories: signal<readonly object[]>(filmCategories),
            vodCategoriesPlaylistId: signal<string | null>('p1'),
            serialCategories: signal<readonly object[]>(seriesCategories),
        };
        const names = createXtreamCatalogCategoryNames(contentType, store);
        return { contentType, store, names };
    }

    it("names Films' categories by their stored id, and Series' by the provider's", () => {
        const { contentType, names } = setup('vod');
        expect(names()).toEqual(
            new Map([
                ['48', 'FR - Policier'],
                ['42', 'Documentaires'],
            ])
        );

        contentType.set('series');
        expect(names()).toEqual(
            new Map([
                ['7', 'SÉRIES | QC'],
                ['8', 'EU | GERMANY SERIES'],
            ])
        );
    });

    it("names no film category while the store still holds another account's", () => {
        const { store, names } = setup('vod');
        store.vodCategoriesPlaylistId.set('p0');
        expect(names()).toBeNull();

        store.vodCategoriesPlaylistId.set('p1');
        expect(names()?.get('48')).toBe('FR - Policier');
    });

    it('is null with nothing to read: Direct, no type, or no category yet', () => {
        expect(setup('live').names()).toBeNull();
        expect(setup(null).names()).toBeNull();

        const { store, names } = setup('series');
        store.serialCategories.set([]);
        expect(names()).toBeNull();
    });

    it('skips a category without an id or a name', () => {
        const { store, names } = setup('series');
        store.serialCategories.set([
            { category_name: 'Sans id' },
            { category_id: '9', category_name: '' },
            { category_id: '10', category_name: 'VOD | QC | Films' },
        ]);
        expect(names()).toEqual(new Map([['10', 'VOD | QC | Films']]));
    });
});
