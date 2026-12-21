import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CatalogShowcaseCategories,
    CatalogShowcaseLayoutService,
} from './catalog-showcase';

/**
 * T-CATEGORIES-PASTILLES (Hugo, 7 Dec 2026 at 21:10, #2184: « termine aussi
 * toute la maquette du téléphone »): on a phone held upright, the workspace
 * lends the Films page its categories column as a row of pills. The page
 * cannot import the workspace; it reads what is lent here.
 */
describe('CatalogShowcaseLayoutService: the categories lent as pills', () => {
    let layout: CatalogShowcaseLayoutService;

    function categories(): CatalogShowcaseCategories {
        const items = signal([
            { id: '1', label: 'News' },
            { id: '2', label: 'Sports' },
        ]);
        return {
            items,
            chosenId: signal<string | null>(null),
            count: signal(2),
            choose: jest.fn(),
            openList: jest.fn(),
        };
    }

    beforeEach(() => {
        TestBed.resetTestingModule();
        layout = TestBed.inject(CatalogShowcaseLayoutService);
    });

    it('lends nothing until a lender lends', () => {
        expect(layout.categories()).toBeNull();
    });

    it('lends the categories, and its function takes them back', () => {
        const lent = categories();
        const giveBack = layout.lendCategories(lent);
        expect(layout.categories()).toBe(lent);
        expect(
            layout
                .categories()
                ?.items()
                .map((category) => category.id)
        ).toEqual(['1', '2']);

        giveBack();
        expect(layout.categories()).toBeNull();
    });

    it("never takes back a newer lender's categories", () => {
        const first = categories();
        const second = categories();
        const giveBackFirst = layout.lendCategories(first);
        const giveBackSecond = layout.lendCategories(second);

        giveBackFirst();
        expect(layout.categories()).toBe(second);
        giveBackSecond();
        expect(layout.categories()).toBeNull();
    });

    it('leaves the commands alone', () => {
        const giveBack = layout.lendCategories(categories());
        expect(layout.manageCategories()).toBeNull();
        expect(layout.refresh()).toBeNull();
        giveBack();
    });
});
