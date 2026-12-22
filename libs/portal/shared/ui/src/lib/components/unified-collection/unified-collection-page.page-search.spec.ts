import { signal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import {
    CATALOG_LIST_SEARCH,
    CatalogListSearch,
} from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';

/**
 * Favourites' own field (C200 b, Hugo, 29 Nov 2026 at 18:05: « Q2, oui »):
 * while the bar's magnifier looks through the whole account, Favourites keep
 * « Rechercher dans cette liste… » for themselves, on the same `q`. History
 * keeps its « Filtrer… » alone, never a second field for the same `q`.
 */
describe('UnifiedCollectionPageComponent — the page’s own field (C200 b)', () => {
    const pageField = signal(true);
    const query = signal('dune');
    const input = jest.fn();
    const listSearch: CatalogListSearch = { query, input, pageField };
    const bed = unifiedCollectionPageBed(
        [],
        [{ provide: CATALOG_LIST_SEARCH, useValue: listSearch }]
    );
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;

    beforeEach(async () => {
        pageField.set(true);
        query.set('dune');
        fixture = await bed.setUp();
    });

    async function show(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.allItems.set([]);
        fixture.detectChanges();
    }

    const host = () => fixture.nativeElement as HTMLElement;
    const field = () =>
        host().querySelector<HTMLInputElement>(
            '.collection-header-actions [data-test-id="page-list-search"]'
        );

    it('gives Favourites the field while the bar looks through the account, and passes each keystroke on', async () => {
        await show();

        expect(field()?.value).toBe('dune');
        field()!.value = 'matrix';
        field()!.dispatchEvent(new Event('input'));
        expect(input).toHaveBeenCalledWith('matrix');

        pageField.set(false);
        fixture.detectChanges();
        expect(field()).toBeNull();
    });

    it('leaves History its own « Filtrer… » alone', async () => {
        fixture.componentRef.setInput('mode', 'recent');
        await show();

        expect(host().querySelector('.hist-search__box')).not.toBeNull();
        expect(
            host().querySelector('[data-test-id="page-list-search"]')
        ).toBeNull();
    });
});
