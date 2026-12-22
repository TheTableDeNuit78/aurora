import { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { convertToParamMap, ParamMap } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { InfiniteScrollDirective } from '@iptvnator/portal/shared/ui';
import { PortalCatalogSortMode } from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * The page's infinite scroll (moved out of the page's spec as it was, to
 * keep that suite under the line ceiling): companion cases that share its
 * catalog fixture.
 */
export function registerInfiniteScrollCases({
    getFixture,
    getRouter,
    catalog,
    isPaginatedContentLoading,
    categoryItemCount,
    contentSortMode,
    queryParamMap$,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    getRouter(): { navigate: jest.Mock };
    catalog: {
        paginatedContent: WritableSignal<unknown[]>;
        loadMore: jest.Mock;
        saveScrollPosition: jest.Mock;
        consumeSavedScrollPosition: jest.Mock;
    };
    isPaginatedContentLoading: WritableSignal<boolean>;
    categoryItemCount: WritableSignal<number>;
    contentSortMode: WritableSignal<PortalCatalogSortMode | null>;
    queryParamMap$: ReplaySubject<ParamMap | unknown>;
}) {
    describe('infinite scroll mode', () => {
        let rafCallbacks: FrameRequestCallback[];

        beforeEach(() => {
            rafCallbacks = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback: FrameRequestCallback) => {
                    rafCallbacks.push(callback);
                    return rafCallbacks.length;
                }
            );
            jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
                () => undefined
            );
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        function createInfiniteFixture(): ComponentFixture<CategoryContentViewComponent> {
            // The outer fixture shares ApplicationRef: an app-wide tick would
            // run its ngOnInit and let it consume the same query params.
            getFixture().destroy();
            isPaginatedContentLoading.set(false);
            return TestBed.createComponent(CategoryContentViewComponent);
        }

        function flushAnimationFrames(): void {
            while (rafCallbacks.length) {
                const callback = rafCallbacks.shift();
                callback?.(0);
            }
        }

        it('renders no paginator and delegates loadMore to the facade', () => {
            const infiniteFixture = createInfiniteFixture();
            categoryItemCount.set(12);
            catalog.paginatedContent.set([{ xtream_id: 1, title: 'A' }]);

            infiniteFixture.detectChanges();

            expect(
                infiniteFixture.nativeElement.querySelector('mat-paginator')
            ).toBeNull();

            infiniteFixture.componentInstance.onLoadMore();
            expect(catalog.loadMore).toHaveBeenCalledTimes(1);
        });

        it('asks for the next page two poster rows ahead of the bottom', () => {
            const infiniteFixture = createInfiniteFixture();
            categoryItemCount.set(12);
            catalog.paginatedContent.set([{ xtream_id: 1, title: 'A' }]);

            infiniteFixture.detectChanges();

            const directive = infiniteFixture.debugElement
                .query(By.directive(InfiniteScrollDirective))
                .injector.get(InfiniteScrollDirective);
            // The append is deferred past the key press's frame: the lead keeps
            // a row below the focus while the next page renders.
            expect(directive.infiniteThresholdPx()).toBe(640);
        });

        it('strips a stale page query param instead of paging', () => {
            const infiniteFixture = createInfiniteFixture();
            queryParamMap$.next(convertToParamMap({ page: '3' }));

            infiniteFixture.detectChanges();

            expect(getRouter().navigate).toHaveBeenCalledWith(
                [],
                expect.objectContaining({
                    queryParams: { page: null },
                    replaceUrl: true,
                })
            );
        });

        it('saves the grid scroll position before opening a detail', () => {
            const infiniteFixture = createInfiniteFixture();
            infiniteFixture.detectChanges();
            const grid = infiniteFixture.nativeElement.querySelector(
                'app-grid-list'
            ) as HTMLElement;
            Object.defineProperty(grid, 'scrollTop', {
                configurable: true,
                value: 333,
            });

            infiniteFixture.componentInstance.onItemClick({ xtream_id: 42 });

            expect(catalog.saveScrollPosition).toHaveBeenCalledWith(333);
        });

        it('saves the offset the grid last reported when it is destroyed detached', () => {
            const infiniteFixture = createInfiniteFixture();
            infiniteFixture.detectChanges();
            const grid = infiniteFixture.nativeElement.querySelector(
                'app-grid-list'
            ) as HTMLElement;
            // A detached element reports scrollTop 0, as in a browser.
            Object.defineProperty(grid, 'scrollTop', {
                configurable: true,
                get: () => (grid.isConnected ? 420 : 0),
            });
            grid.dispatchEvent(new Event('scroll'));

            // The view's DOM leaves the document before ngOnDestroy runs.
            infiniteFixture.nativeElement.remove();
            infiniteFixture.destroy();

            expect(catalog.saveScrollPosition).toHaveBeenCalledWith(420);
        });

        it('consumes a saved scroll position once the list is rendered', () => {
            catalog.consumeSavedScrollPosition.mockReturnValue(500);
            const infiniteFixture = createInfiniteFixture();

            infiniteFixture.detectChanges();

            expect(catalog.consumeSavedScrollPosition).toHaveBeenCalledTimes(1);

            const grid = infiniteFixture.nativeElement.querySelector(
                'app-grid-list'
            ) as HTMLElement;
            const scrollTo = jest.fn();
            Object.defineProperty(grid, 'scrollTo', {
                configurable: true,
                value: scrollTo,
            });

            flushAnimationFrames();

            expect(scrollTo).toHaveBeenCalledWith({ top: 500 });
        });

        it('scrolls the grid to the top when the reset key changes', () => {
            const infiniteFixture = createInfiniteFixture();
            contentSortMode.set('date-desc');
            infiniteFixture.detectChanges();

            const grid = infiniteFixture.nativeElement.querySelector(
                'app-grid-list'
            ) as HTMLElement;
            const scrollTo = jest.fn();
            Object.defineProperty(grid, 'scrollTo', {
                configurable: true,
                value: scrollTo,
            });

            contentSortMode.set('name-asc');
            infiniteFixture.detectChanges();

            expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
        });
    });
}
