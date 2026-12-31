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
    hasMore,
    isAppending,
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
    hasMore: WritableSignal<boolean>;
    isAppending: WritableSignal<boolean>;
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

        // C348 a: the provider's own paging, with no « Masquer les vus » gate
        // left between it and the scroll (Xtream, Stalker and M3U alike).
        it('asks the facade once at the bottom, never while a page comes, nor when none is left', async () => {
            const infiniteFixture = createInfiniteFixture();
            categoryItemCount.set(12);
            catalog.paginatedContent.set([{ xtream_id: 1, title: 'A' }]);
            hasMore.set(true);
            infiniteFixture.detectChanges();
            const grid = infiniteFixture.nativeElement.querySelector(
                'app-grid-list'
            ) as HTMLElement;
            const scrollTo = (scrollTop: number) => {
                Object.defineProperties(grid, {
                    scrollHeight: { configurable: true, value: 2000 },
                    clientHeight: { configurable: true, value: 600 },
                    scrollTop: { configurable: true, value: scrollTop },
                });
                grid.dispatchEvent(new Event('scroll'));
            };
            const nextTask = () =>
                new Promise((resolve) => setTimeout(resolve, 0));
            scrollTo(0);
            flushAnimationFrames();
            await nextTask();
            catalog.loadMore.mockClear();

            scrollTo(1400);
            await nextTask();
            expect(catalog.loadMore).toHaveBeenCalledTimes(1);
            scrollTo(1390);
            await nextTask();
            expect(catalog.loadMore).toHaveBeenCalledTimes(1);

            isAppending.set(true);
            infiniteFixture.detectChanges();
            scrollTo(0);
            scrollTo(1400);
            await nextTask();
            expect(catalog.loadMore).toHaveBeenCalledTimes(1);

            isAppending.set(false);
            hasMore.set(false);
            infiniteFixture.detectChanges();
            flushAnimationFrames();
            scrollTo(0);
            scrollTo(1400);
            await nextTask();
            expect(catalog.loadMore).toHaveBeenCalledTimes(1);

            hasMore.set(true);
            infiniteFixture.detectChanges();
            scrollTo(0);
            scrollTo(1400);
            await nextTask();
            expect(catalog.loadMore).toHaveBeenCalledTimes(2);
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

        /** The page's own lead (its title), as tall as a case says it. */
        function leadOf(grid: HTMLElement): HTMLElement {
            return grid.querySelector(
                '[data-test-id="catalog-showcase-lead"]'
            ) as HTMLElement;
        }

        it('starts the new list right under the title when the reset key changes', () => {
            const infiniteFixture = createInfiniteFixture();
            contentSortMode.set('date-desc');
            infiniteFixture.detectChanges();

            const grid = infiniteFixture.nativeElement.querySelector(
                'app-grid-list'
            ) as HTMLElement;
            const scrollTo = jest.fn();
            Object.defineProperties(grid, {
                scrollTo: { configurable: true, value: scrollTo },
                scrollTop: { configurable: true, value: 420 },
            });
            leadOf(grid).getBoundingClientRect = () =>
                ({ bottom: 100 - 420 }) as DOMRect;

            contentSortMode.set('name-asc');
            infiniteFixture.detectChanges();

            expect(scrollTo).toHaveBeenCalledWith({ top: 100 });
        });

        // 3R-FILMS-CATEGORIE-OUVERTE-AU-MILIEU-F5: « Tout » and a category
        // are routes of their own. The page is left 2400 px down, its offset
        // saved in the name of the list just picked; the next page gives it
        // back, on the phone's boxes (the lead 559 px tall). No frame runs
        // before it is left: a list the page saw is placed as it is drawn.
        function nextPageAfter(picked: 'nothing' | 'unseen' | 'seen'): {
            leftAt: number;
            shownAt: number;
        } {
            const drawn = (page: ComponentFixture<unknown>, start: number) => {
                const grid = page.nativeElement.querySelector(
                    'app-grid-list'
                ) as HTMLElement;
                let top = start;
                Object.defineProperties(grid, {
                    scrollTop: { configurable: true, get: () => top },
                    scrollTo: {
                        configurable: true,
                        value: (to: ScrollToOptions) => (top = to.top ?? top),
                    },
                });
                leadOf(grid).getBoundingClientRect = () =>
                    ({ bottom: 559 - top }) as DOMRect;
                return grid;
            };
            catalog.saveScrollPosition.mockClear();
            catalog.consumeSavedScrollPosition.mockReturnValue(null);
            contentSortMode.set('date-desc');
            const left = TestBed.createComponent(CategoryContentViewComponent);
            left.detectChanges();
            drawn(left, 2400).dispatchEvent(new Event('scroll'));
            if (picked !== 'nothing') contentSortMode.set('name-asc');
            if (picked !== 'unseen') left.detectChanges();
            left.destroy();
            const [saved] = catalog.saveScrollPosition.mock.lastCall as [
                number,
            ];
            rafCallbacks.length = 0;

            catalog.consumeSavedScrollPosition.mockReturnValue(saved);
            const next = TestBed.createComponent(CategoryContentViewComponent);
            next.detectChanges();
            const grid = drawn(next, 0);
            flushAnimationFrames();
            const shownAt = grid.scrollTop;
            next.destroy();
            return { leftAt: saved, shownAt };
        }

        it('starts under the filters a list picked as the page went, never as far down as the old one', () => {
            createInfiniteFixture().destroy();

            // The route came before the page heard of the pick.
            expect(nextPageAfter('unseen')).toEqual({
                leftAt: 2400,
                shownAt: 559,
            });
        });

        it('gives a list back where it was: the same one, or one placed before any frame ran', () => {
            createInfiniteFixture().destroy();
            const same = { leftAt: 2400, shownAt: 2400 };

            expect(nextPageAfter('nothing')).toEqual(same);
            expect(nextPageAfter('seen')).toEqual({
                leftAt: 559,
                shownAt: 559,
            });
            expect(nextPageAfter('nothing')).toEqual(same);
        });
    });
}
