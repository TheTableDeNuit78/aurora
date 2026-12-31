import { WritableSignal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import { convertToParamMap, ParamMap } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { PortalWatchStateFilter } from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * The every-item grid: its title, then Aurora's featured title above it
 * (Films — B, Hugo, 17 Nov 2026, point 8), on the catalog suite's own
 * fixture: kept apart so the suite stays under the file-length budget.
 */
export function registerFeaturedCases({
    getFixture,
    getRouter,
    catalog,
    isPaginatedContentLoading,
    watchStateFilter,
    queryParamMap$,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    getRouter(): { navigate: jest.Mock };
    catalog: {
        contentType: WritableSignal<string>;
        paginatedContent: WritableSignal<unknown[]>;
        selectedCategoryTitle: WritableSignal<string | null>;
        selectItem: jest.Mock;
        supportsWatchStateFilter: boolean;
    };
    isPaginatedContentLoading: WritableSignal<boolean>;
    watchStateFilter: WritableSignal<PortalWatchStateFilter>;
    queryParamMap$: ReplaySubject<ParamMap> | ReplaySubject<unknown>;
}) {
    // IPTVnator's own case for the every-item grid, moved here unchanged and
    // in the same order: the suite had reached its file-length budget.
    it('titles the every-item grid with the translated label', () => {
        catalog.selectedCategoryTitle.set(null);
        getFixture().detectChanges();

        const title = getFixture().nativeElement.querySelector(
            '.category-title'
        ) as HTMLElement | null;

        expect(title?.textContent?.trim()).toBe('PORTALS.ALL_ITEMS');
    });

    describe("Aurora's featured title above the grid (Films — B)", () => {
        const featuredBox = () =>
            getFixture().nativeElement.querySelector(
                'app-grid-list [data-test-id="catalog-featured"]'
            ) as HTMLElement | null;
        const now = Math.floor(Date.now() / 1000);

        beforeEach(() => {
            catalog.selectedCategoryTitle.set(null);
            catalog.paginatedContent.set([
                {
                    xtream_id: 1,
                    category_id: 5,
                    title: 'Old',
                    cover: 'a.jpg',
                    added: now - 30 * 86_400,
                },
                {
                    xtream_id: 2,
                    category_id: 5,
                    title: 'Dune (2021)',
                    cover: 'b.jpg',
                    added: now - 86_400,
                    rating: '8.1',
                },
            ]);
        });

        afterEach(() => {
            // The facade stub is shared: the next tests start from an empty page.
            catalog.paginatedContent.set([]);
        });

        it('keeps its box while the first page loads, then features the newest title with artwork', () => {
            const fixture = getFixture();
            fixture.detectChanges();
            expect(featuredBox()).not.toBeNull();
            expect(featuredBox()?.querySelector('h3')).toBeNull();

            isPaginatedContentLoading.set(false);
            fixture.detectChanges();

            expect(
                featuredBox()?.querySelector('h3')?.textContent?.trim()
            ).toBe('Dune (2021)');
            expect(featuredBox()?.textContent).toContain(
                'WORKSPACE.DASHBOARD.HERO_RECENTLY_ADDED'
            );
            expect(featuredBox()?.textContent).toContain('2021');
            expect(featuredBox()?.textContent).toContain('8.1');
            expect(
                featuredBox()?.querySelector('img')?.getAttribute('src')
            ).toBe('b.jpg');
        });

        it('opens the featured title like a click on its card', () => {
            isPaginatedContentLoading.set(false);
            catalog.selectItem.mockReturnValue(['5', '2']);
            getFixture().detectChanges();

            (
                featuredBox()?.querySelector(
                    '[data-test-id="catalog-featured-open"]'
                ) as HTMLButtonElement
            ).click();

            expect(catalog.selectItem).toHaveBeenCalledWith(
                expect.objectContaining({ xtream_id: 2 })
            );
            expect(getRouter().navigate).toHaveBeenCalledWith(
                ['5', '2'],
                expect.objectContaining({ queryParamsHandling: 'preserve' })
            );
        });

        // C145 d2: « Détails » pressed asks the provider for the featured
        // title's sheet at once — the click that opens it comes on release.
        it('asks the provider for the featured sheet when « Détails » is pressed', () => {
            isPaginatedContentLoading.set(false);
            const prefetchItem = jest.fn();
            Object.assign(catalog, { prefetchItem });
            try {
                getFixture().detectChanges();
                const press = new Event('pointerdown');
                Object.defineProperty(press, 'button', { value: 0 });
                Object.defineProperty(press, 'isPrimary', { value: true });
                featuredBox()
                    ?.querySelector('[data-test-id="catalog-featured-open"]')
                    ?.dispatchEvent(press);

                expect(prefetchItem).toHaveBeenCalledWith(
                    expect.objectContaining({ xtream_id: 2 }),
                    true
                );
                expect(catalog.selectItem).not.toHaveBeenCalled();
            } finally {
                delete (catalog as { prefetchItem?: unknown }).prefetchItem;
            }
        });

        it('stays out of a category, a search, a refinement, live TV and an empty list', () => {
            const fixture = getFixture();
            isPaginatedContentLoading.set(false);
            // The page's one refinement left (C170 a): the watch status. The
            // capability is the facade's, read once: set before the render.
            catalog.supportsWatchStateFilter = true;

            catalog.selectedCategoryTitle.set('Action');
            fixture.detectChanges();
            expect(featuredBox()).toBeNull();
            catalog.selectedCategoryTitle.set(null);

            watchStateFilter.set('unwatched');
            fixture.detectChanges();
            expect(featuredBox()).toBeNull();
            watchStateFilter.set(null);
            fixture.detectChanges();
            expect(featuredBox()).not.toBeNull();

            catalog.contentType.set('live');
            fixture.detectChanges();
            expect(featuredBox()).toBeNull();
            catalog.contentType.set('series');
            fixture.detectChanges();
            expect(featuredBox()).not.toBeNull();

            catalog.paginatedContent.set([]);
            fixture.detectChanges();
            expect(featuredBox()).toBeNull();

            (queryParamMap$ as ReplaySubject<ParamMap>).next(
                convertToParamMap({ q: 'dune' })
            );
            catalog.paginatedContent.set([{ xtream_id: 3, title: 'Dune' }]);
            fixture.detectChanges();
            expect(featuredBox()).toBeNull();
        });
    });
}
