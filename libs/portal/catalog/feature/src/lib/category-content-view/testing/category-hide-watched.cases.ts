import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    PortalCatalogHideWatched,
    PortalCatalogSortMode,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/** Companion cases share the existing catalog fixture without enlarging its suite. */
export function registerHideWatchedCases({
    getFixture,
    catalog,
    isPaginatedContentLoading,
    categoryItemCount,
    hasMore,
    contentSortMode,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    catalog: {
        provider: 'xtream' | 'stalker';
        hideWatched?: PortalCatalogHideWatched;
        paginatedContent: WritableSignal<unknown[]>;
    };
    isPaginatedContentLoading: WritableSignal<boolean>;
    categoryItemCount: WritableSignal<number>;
    hasMore: WritableSignal<boolean>;
    contentSortMode: WritableSignal<PortalCatalogSortMode | null>;
}) {
    /** Stalker's in-memory hide filter, as its facade hands it over. */
    const stalkerHideWatched = (
        enabled: WritableSignal<boolean>,
        overrides: Partial<PortalCatalogHideWatched> = {}
    ): PortalCatalogHideWatched => ({
        enabled,
        loadState: signal('ready'),
        hasSnapshot: signal(true),
        paused: signal(false),
        resumeVersion: signal(0),
        setEnabled: jest.fn((value: boolean) => enabled.set(value)),
        retryPositions: jest.fn(),
        continueLoading: jest.fn(),
        pauseAutomaticLoading: jest.fn(),
        ...overrides,
    });

    // C170 a (Hugo, 28 Nov 2026 at 21:44): « Masquer les films vus » left with
    // Affiner — Stalker's header keeps its sort list, and nothing turns it on.
    it('offers Stalker no « Hide watched movies » any more, and its count stays truthful', () => {
        const enabled = signal(false);
        catalog.provider = 'stalker';
        catalog.hideWatched = stalkerHideWatched(enabled);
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
        expect(catalog.hideWatched.setEnabled).not.toHaveBeenCalled();

        // Were the store's filter on, the count would still say what it hides.
        enabled.set(true);
        fixture.detectChanges();
        expect(fixture.componentInstance.categoryItemSubtitle()).toEqual({
            key: 'WORKSPACE.REFINE_HIDE_WATCHED_COUNT',
            params: { shown: 1, count: 100 },
        });
        catalog.paginatedContent.set([]);
    });

    it('exposes the progress retry without a snapshot', () => {
        catalog.provider = 'stalker';
        const loadState = signal<'error' | 'retrying'>('error');
        const retryPositions = jest.fn(() => loadState.set('retrying'));
        catalog.hideWatched = stalkerHideWatched(signal(false), {
            loadState,
            hasSnapshot: signal(false),
            retryPositions,
        });
        isPaginatedContentLoading.set(false);
        const fixture = getFixture();
        fixture.detectChanges();
        const notice = fixture.nativeElement.querySelector(
            '.catalog-progress-notice[role="alert"]'
        ) as HTMLElement;
        const button = notice.querySelector('button') as HTMLButtonElement;
        button.click();
        fixture.detectChanges();
        expect(retryPositions).toHaveBeenCalledTimes(1);
        expect(
            fixture.nativeElement.querySelector('.catalog-progress-notice')
        ).toBe(notice);
        expect(notice.getAttribute('aria-busy')).toBe('true');
        expect(button.disabled).toBe(true);
        loadState.set('error');
        fixture.detectChanges();
        expect(button.disabled).toBe(false);
    });

    it("sends the focus of the grid's clear button to the sort list on Stalker, which has no switch", async () => {
        const enabled = signal(true);
        catalog.provider = 'stalker';
        catalog.hideWatched = stalkerHideWatched(enabled);
        contentSortMode.set('date-desc');
        isPaginatedContentLoading.set(false);
        const fixture = getFixture();
        fixture.detectChanges();
        const gridHost = fixture.nativeElement.querySelector(
            'app-grid-list'
        ) as HTMLElement;
        const grid = fixture.debugElement.query(By.css('app-grid-list'))
            .componentInstance as { clearRefinement: { emit(): void } };
        // The grid's own « Show them again » leaves with its empty list.
        const clear = document.createElement('button');
        clear.className = 'grid-filter-clear';
        gridHost.appendChild(clear);
        clear.focus();
        grid.clearRefinement.emit();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(catalog.hideWatched.setEnabled).toHaveBeenCalledWith(false);
        expect(document.activeElement).toBe(
            fixture.nativeElement.querySelector(
                '[data-test-id="catalog-sort-select"]'
            )
        );
    });

    it('keeps source has-more separate from the paused automatic-loading gate', () => {
        catalog.hideWatched = {
            enabled: signal(true),
            loadState: signal('ready'),
            hasSnapshot: signal(true),
            paused: signal(true),
            resumeVersion: signal(0),
            setEnabled: jest.fn(),
            retryPositions: jest.fn(),
            continueLoading: jest.fn(),
            pauseAutomaticLoading: jest.fn(),
        };
        hasMore.set(true);
        isPaginatedContentLoading.set(false);
        getFixture().detectChanges();
        expect(getFixture().componentInstance.sourceHasMore()).toBe(true);
        expect(getFixture().componentInstance.infiniteHasMore()).toBe(false);
        const grid = getFixture().debugElement.query(By.css('app-grid-list'))
            .componentInstance as {
            sourceHasMore(): boolean;
            loadMorePaused(): boolean;
            continueLoading: { emit(): void };
        };
        expect(grid.sourceHasMore()).toBe(true);
        expect(grid.loadMorePaused()).toBe(true);
        grid.continueLoading.emit();
        expect(catalog.hideWatched.continueLoading).toHaveBeenCalledTimes(1);
    });
}
