import { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { convertToParamMap, ParamMap } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { InfiniteScrollDirective } from '@iptvnator/portal/shared/ui';
import { PortalCatalogSortMode } from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';
import { MockGridListComponent } from './mock-grid-list.test-stubs';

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

        // 3R-FILMS-CATEGORIE-OUVERTE-AU-MILIEU-F5: « Tout » and a category
        // are routes of their own. The page is left 2400 px down, its offset
        // saved in the name of the list just picked; the next page gives it
        // back, on the phone's boxes (the lead 559 px tall).
        function nextPageAfter(
            picked: 'nothing' | 'unseen' | 'seen, its frame to come' | 'placed'
        ): number {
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
                const lead = document.createElement('div');
                lead.setAttribute('data-test-id', 'catalog-showcase-lead');
                lead.getBoundingClientRect = () =>
                    ({ bottom: 559 - top }) as DOMRect;
                grid.append(lead);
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
            if (picked === 'placed') flushAnimationFrames();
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
            return shownAt;
        }

        it('starts under the filters a list picked as the page went, never as far down as the old one', () => {
            createInfiniteFixture().destroy();

            // The route came before the page heard of the pick, or before
            // the frame that would have placed the list.
            expect(nextPageAfter('unseen')).toBe(559);
            expect(nextPageAfter('seen, its frame to come')).toBe(559);
        });

        it('gives a list back where it was: the same one, or one the page had placed', () => {
            createInfiniteFixture().destroy();

            expect(nextPageAfter('nothing')).toBe(2400);
            expect(nextPageAfter('placed')).toBe(559);
            expect(nextPageAfter('nothing')).toBe(2400);
        });

        // 4-12-RETOUR-REGLAGES-F4: the page noted its title at the top — when
        // a scroll ended, or when a card opened —, then was destroyed
        // (Settings); back on it, that title comes back, or the px when its
        // card is not there.
        function backOnThePage(
            notedAt: number,
            titleDrawn: boolean,
            notedBy: 'scrollend' | 'card' = 'scrollend'
        ) {
            catalog.consumeSavedScrollPosition.mockReturnValue(null);
            const left = createInfiniteFixture();
            left.detectChanges();
            const leftGrid = left.debugElement.query(
                By.directive(MockGridListComponent)
            );
            (
                leftGrid.componentInstance as MockGridListComponent
            ).reportedTopTitle = {
                key: '42',
                layout: '4x190',
                fromLine: -42,
            };
            Object.defineProperty(leftGrid.nativeElement, 'scrollTop', {
                configurable: true,
                value: notedAt,
            });
            if (notedBy === 'card') {
                left.componentInstance.onItemClick({ xtream_id: 42 });
            } else {
                leftGrid.nativeElement.dispatchEvent(new Event('scrollend'));
            }
            left.destroy();

            catalog.consumeSavedScrollPosition.mockReturnValue(500);
            const back = TestBed.createComponent(CategoryContentViewComponent);
            back.detectChanges();
            const grid = back.debugElement.query(
                By.directive(MockGridListComponent)
            );
            const mock = grid.componentInstance as MockGridListComponent;
            mock.titleDrawn = titleDrawn;
            const scrollTo = jest.fn();
            Object.defineProperty(grid.nativeElement, 'scrollTo', {
                configurable: true,
                value: scrollTo,
            });
            flushAnimationFrames();
            return { back, mock, scrollTo };
        }

        it('brings the title at the top back, not the px (4-12-RETOUR-REGLAGES-F4)', () => {
            const { mock, scrollTo } = backOnThePage(500, true);

            expect(mock.restoredTopTitles).toEqual([
                { key: '42', layout: '4x190', fromLine: -42, scrollTop: 500 },
            ]);
            expect(scrollTo).not.toHaveBeenCalled();
        });

        it('restores the px without the title’s card, and past a title noted at another offset', () => {
            const gone = backOnThePage(500, false);
            expect(gone.mock.restoredTopTitles).toHaveLength(1);
            expect(gone.scrollTo).toHaveBeenCalledWith({ top: 500 });
            gone.back.destroy();

            // Noted at 480, the offset saved at 500: not where the title was.
            const elsewhere = backOnThePage(480, true);
            expect(elsewhere.mock.restoredTopTitles).toEqual([]);
            expect(elsewhere.scrollTo).toHaveBeenCalledWith({ top: 500 });
        });

        it('notes the title at the top when a card opens, a scroll ended or not', () => {
            const { mock, scrollTo } = backOnThePage(500, true, 'card');

            expect(mock.restoredTopTitles).toEqual([
                { key: '42', layout: '4x190', fromLine: -42, scrollTop: 500 },
            ]);
            expect(scrollTo).not.toHaveBeenCalled();
        });

        // 3R-E2E-A11Y-RETOUR-FICHE-HAUTEUR-226-F2: the title at the top is
        // kept, not the focused card — that one came back cut under the
        // sticky header; the grid is asked to show it whole, after the scroll,
        // when its focus ring shows (back by the keyboard). jsdom reads
        // `:focus-visible` as `:focus`: the way back by the mouse says no.
        function backFromADetail(savedKey: string, ring = true) {
            catalog.consumeSavedScrollPosition.mockReturnValue(500);
            const back = createInfiniteFixture();
            back.detectChanges();
            const grid = back.debugElement.query(
                By.directive(MockGridListComponent)
            );
            const mock = grid.componentInstance as MockGridListComponent;
            const card = document.createElement('button');
            card.dataset['catalogFocusKey'] = '42';
            grid.nativeElement.append(card);
            if (!ring) {
                const matches = card.matches.bind(card);
                jest.spyOn(card, 'matches').mockImplementation(
                    (selector: string) =>
                        selector !== ':focus-visible' && matches(selector)
                );
            }
            const order: string[] = [];
            Object.defineProperty(grid.nativeElement, 'scrollTo', {
                configurable: true,
                value: () => order.push('scroll'),
            });
            jest.spyOn(mock, 'revealCard').mockImplementation((shown) => {
                order.push('reveal');
                mock.revealedCards.push(shown);
            });
            window.history.replaceState(
                {
                    ...window.history.state,
                    catalogReturnFocus: {
                        url: window.location.href,
                        key: savedKey,
                    },
                },
                ''
            );
            flushAnimationFrames();
            return { back, mock, card, order };
        }

        it('hands the card the focus came back to to the grid, once scrolled back', () => {
            const { mock, card, order } = backFromADetail('42');

            expect(document.activeElement).toBe(card);
            expect(mock.revealedCards).toEqual([card]);
            expect(order).toEqual(['scroll', 'reveal']);
        });

        it('asks nothing of the grid when the card is gone from the list', () => {
            const { mock, order } = backFromADetail('41');

            expect(mock.revealedCards).toEqual([]);
            expect(order).toEqual(['scroll']);
        });

        it('leaves the title at its place when the card has its focus but no ring (back by the mouse)', () => {
            const { mock, card, order } = backFromADetail('42', false);

            expect(document.activeElement).toBe(card);
            expect(mock.revealedCards).toEqual([]);
            expect(order).toEqual(['scroll']);
        });
    });
}
