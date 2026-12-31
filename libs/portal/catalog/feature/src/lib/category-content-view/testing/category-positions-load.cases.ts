import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import {
    PortalCatalogPositionsLoad,
    PortalCatalogSortMode,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

type LoadState = ReturnType<PortalCatalogPositionsLoad['loadState']>;

/**
 * The banner of Stalker's saved-positions read, the only part of « Masquer
 * les vus » that lived on (C348 a): companion cases sharing the catalog's
 * fixture without enlarging its suite.
 */
export function registerPositionsLoadCases({
    getFixture,
    catalog,
    isPaginatedContentLoading,
    categoryItemCount,
    contentSortMode,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    catalog: {
        provider: 'xtream' | 'stalker';
        positionsLoad?: PortalCatalogPositionsLoad;
        paginatedContent: WritableSignal<unknown[]>;
    };
    isPaginatedContentLoading: WritableSignal<boolean>;
    categoryItemCount: WritableSignal<number>;
    contentSortMode: WritableSignal<PortalCatalogSortMode | null>;
}) {
    /** Stalker's positions read, as its facade hands it over. */
    const stalkerPositionsLoad = (
        loadState: WritableSignal<LoadState>,
        retryPositions: () => void = jest.fn()
    ): PortalCatalogPositionsLoad => ({ loadState, retryPositions });
    const notice = (role: 'alert' | 'status') =>
        getFixture().nativeElement.querySelector(
            `.catalog-progress-notice[role="${role}"]`
        ) as HTMLElement | null;

    // C170 a (Hugo, 28 Nov 2026 at 21:44): « Masquer les films vus » left with
    // Affiner — Stalker's header keeps its sort list, and nothing turns it on.
    it('offers Stalker no « Hide watched movies » any more, and its count stays truthful', () => {
        catalog.provider = 'stalker';
        catalog.positionsLoad = stalkerPositionsLoad(signal('ready'));
        contentSortMode.set('date-desc');
        isPaginatedContentLoading.set(false);
        categoryItemCount.set(100);
        catalog.paginatedContent.set([{ id: 2 }]);
        const fixture = getFixture();
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        expect(
            page.querySelector('[data-test-id="catalog-sort-select"]')
        ).not.toBeNull();
        for (const gone of [
            '.refine-action',
            '.hide-watched-chip',
            '[data-test-id="catalog-hide-watched"]',
        ]) {
            expect(page.querySelector(gone)).toBeNull();
        }
        expect(document.querySelector('[role="menuitemcheckbox"]')).toBeNull();
        // The count says the category's titles, none hidden.
        expect(fixture.componentInstance.categoryItemSubtitle()).toEqual({
            key: 'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER',
            params: { count: 100 },
        });
        catalog.paginatedContent.set([]);
    });

    it('exposes the progress retry without a snapshot', () => {
        catalog.provider = 'stalker';
        const loadState = signal<LoadState>('error');
        const retryPositions = jest.fn(() => loadState.set('retrying'));
        catalog.positionsLoad = stalkerPositionsLoad(loadState, retryPositions);
        isPaginatedContentLoading.set(false);
        const fixture = getFixture();
        fixture.detectChanges();
        const alert = notice('alert') as HTMLElement;
        const button = alert.querySelector('button') as HTMLButtonElement;
        button.click();
        fixture.detectChanges();
        expect(retryPositions).toHaveBeenCalledTimes(1);
        expect(notice('alert')).toBe(alert);
        expect(alert.getAttribute('aria-busy')).toBe('true');
        expect(button.disabled).toBe(true);
        loadState.set('error');
        fixture.detectChanges();
        expect(button.disabled).toBe(false);
    });

    it('says the watch history is loading, then nothing once it is read', () => {
        catalog.provider = 'stalker';
        const loadState = signal<LoadState>('loading');
        catalog.positionsLoad = stalkerPositionsLoad(loadState);
        isPaginatedContentLoading.set(false);
        const fixture = getFixture();
        fixture.detectChanges();
        expect(notice('status')?.textContent?.trim()).toBe(
            'WORKSPACE.REFINE_WATCH_LOADING'
        );
        expect(notice('alert')).toBeNull();
        // On the toolbar's row: above the grid, the bar covered it.
        expect(
            notice('status')?.parentElement?.matches('.catalog-toolbar')
        ).toBe(true);
        loadState.set('ready');
        fixture.detectChanges();
        expect(notice('status')).toBeNull();
        expect(notice('alert')).toBeNull();
    });

    it('shows no banner where the provider reads no positions', () => {
        catalog.provider = 'xtream';
        catalog.positionsLoad = undefined;
        isPaginatedContentLoading.set(false);
        getFixture().detectChanges();
        expect(notice('status')).toBeNull();
        expect(notice('alert')).toBeNull();
    });
}
