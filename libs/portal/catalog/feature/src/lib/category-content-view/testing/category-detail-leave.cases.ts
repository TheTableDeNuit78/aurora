import { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CategoryContentViewComponent } from '../category-content-view.component';
import {
    MockGridListComponent,
    titlePutBackTwice,
} from './mock-grid-list.test-stubs';

/**
 * The page leaving for a detail (3R-RETOUR-FICHE-TITRE-DU-HAUT-DECALE-F2),
 * apart from the infinite scroll's cases to keep each file under the line
 * ceiling; they share the page's catalog fixture.
 *
 * A card opened at the bottom of the list (8250), the next page came before
 * the page left — the scroll anchoring moved the offset to 8354, a scroll
 * with no `scrollend`. The film's sheet selects its item only once its
 * answer comes: the page leaving saved 8354 over 8250, the title noted at
 * 8250 no longer matched, and the px came back, the card cut under the
 * header (1 traced run in 12, 21 Dec 2026).
 */
export function registerDetailLeaveCases({
    getFixture,
    catalog,
    isPaginatedContentLoading,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    catalog: {
        saveScrollPosition: jest.Mock;
        consumeSavedScrollPosition: jest.Mock;
        initialize: jest.Mock;
        selectedItem: WritableSignal<Record<string, unknown> | null>;
    };
    isPaginatedContentLoading: WritableSignal<boolean>;
}) {
    describe('leaving for a detail', () => {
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

        function createPage(): ComponentFixture<CategoryContentViewComponent> {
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

        function leaveForASheet(then: 'anchoring' | 'scroll ended') {
            const left = createPage();
            left.detectChanges();
            const leftGrid = left.debugElement.query(
                By.directive(MockGridListComponent)
            );
            (
                leftGrid.componentInstance as MockGridListComponent
            ).reportedTopTitle = { key: '42', layout: '4x190', fromLine: -42 };
            let offset = 8250;
            // A detached element reports scrollTop 0, as in a browser.
            Object.defineProperty(leftGrid.nativeElement, 'scrollTop', {
                configurable: true,
                get: () => (leftGrid.nativeElement.isConnected ? offset : 0),
            });
            catalog.saveScrollPosition.mockClear();
            left.componentInstance.onItemClick({ xtream_id: 42 });
            offset = 8354;
            leftGrid.nativeElement.dispatchEvent(new Event('scroll'));
            if (then === 'scroll ended') {
                leftGrid.nativeElement.dispatchEvent(new Event('scrollend'));
            }
            // The view's DOM leaves the document before ngOnDestroy runs.
            left.nativeElement.remove();
            left.destroy();

            const saves = catalog.saveScrollPosition.mock.calls.map(
                ([top]: unknown[]) => top
            );
            catalog.consumeSavedScrollPosition.mockReturnValue(
                saves[saves.length - 1]
            );
            const back = TestBed.createComponent(CategoryContentViewComponent);
            back.detectChanges();
            const grid = back.debugElement.query(
                By.directive(MockGridListComponent)
            );
            const mock = grid.componentInstance as MockGridListComponent;
            mock.titleDrawn = true;
            const scrollTo = jest.fn();
            Object.defineProperty(grid.nativeElement, 'scrollTo', {
                configurable: true,
                value: scrollTo,
            });
            flushAnimationFrames();
            return { saves, mock, scrollTo };
        }

        it('keeps the offset saved with the opened card when the next page moves it before the page leaves', () => {
            const { saves, mock, scrollTo } = leaveForASheet('anchoring');

            expect(saves).toEqual([8250]);
            expect(mock.restoredTopTitles).toEqual(titlePutBackTwice(8250));
            expect(scrollTo).not.toHaveBeenCalled();
        });

        it('saves the offset again when a scroll ended after the card opened, with its title', () => {
            const { saves, mock, scrollTo } = leaveForASheet('scroll ended');

            expect(saves).toEqual([8250, 8354]);
            expect(mock.restoredTopTitles).toEqual(titlePutBackTwice(8354));
            expect(scrollTo).not.toHaveBeenCalled();
        });

        // 5-TEL-ONGLETS-LENTS-F5, 5-TEL-RETOUR-DE-FICHE-LENT-F5: on a phone,
        // the router keeps the page out of the document, and puts the very
        // same back. Its list is set up again at the first check only: told
        // that it returns, the store is still on the section left.
        it('kept aside, gives its list its place back as a page made anew does, each time', () => {
            const page = createPage();
            const element: HTMLElement = page.nativeElement;
            page.detectChanges();
            const grid = page.debugElement.query(
                By.directive(MockGridListComponent)
            );
            const mock = grid.componentInstance as MockGridListComponent;
            mock.reportedTopTitle = {
                key: '42',
                layout: '4x190',
                fromLine: -42,
            };
            mock.titleDrawn = true;
            Object.defineProperty(grid.nativeElement, 'scrollTop', {
                configurable: true,
                get: () => (element.isConnected ? 8250 : 0),
            });
            flushAnimationFrames();
            catalog.consumeSavedScrollPosition.mockReturnValue(8250);

            for (const round of [1, 2]) {
                page.componentInstance.onItemClick({ xtream_id: 42 });
                element.remove();
                page.componentInstance.routeAside();
                catalog.selectedItem.set({ id: '42' });
                catalog.selectedItem.set(null);
                catalog.initialize.mockClear();
                mock.restoredTopTitles.length = 0;

                page.componentInstance.routeBack();
                expect(catalog.initialize).not.toHaveBeenCalled();
                document.body.appendChild(element);
                page.detectChanges();
                flushAnimationFrames();

                expect([round, catalog.initialize.mock.calls]).toEqual([
                    round,
                    [[null]],
                ]);
                expect(mock.restoredTopTitles).toEqual(titlePutBackTwice(8250));
            }

            // Nothing kept of its list any more: the top, as on a page made
            // anew, never the place the grid would return to by itself.
            const scrollTo = jest.fn();
            Object.defineProperty(grid.nativeElement, 'scrollTo', {
                configurable: true,
                value: scrollTo,
            });
            grid.nativeElement.dispatchEvent(new Event('scroll'));
            element.remove();
            page.componentInstance.routeAside();
            catalog.consumeSavedScrollPosition.mockReturnValue(null);
            page.componentInstance.routeBack();
            document.body.appendChild(element);
            page.detectChanges();
            flushAnimationFrames();
            expect(scrollTo.mock.calls).toEqual([[{ top: 0 }], [{ top: 0 }]]);
        });

        it('gone while it was kept aside, saves no offset: out of the document, it reads 0', () => {
            const page = createPage();
            page.detectChanges();
            page.nativeElement.remove();
            page.componentInstance.routeAside();
            catalog.saveScrollPosition.mockClear();
            page.destroy();

            expect(catalog.saveScrollPosition).not.toHaveBeenCalled();
        });

        it('saves its own offset on leaving once a sheet opened in the page gave its offset back (Stalker)', () => {
            const page = createPage();
            page.detectChanges();
            let offset = 500;
            // The grid the page shows now (a sheet in the page may swap it).
            const gridAtOffset = () => {
                const grid = page.debugElement.query(
                    By.directive(MockGridListComponent)
                ).nativeElement as HTMLElement;
                Object.defineProperty(grid, 'scrollTop', {
                    configurable: true,
                    get: () => (grid.isConnected ? offset : 0),
                });
                Object.defineProperty(grid, 'scrollTo', {
                    configurable: true,
                    value: jest.fn(),
                });
                return grid;
            };
            gridAtOffset();
            page.componentInstance.onItemClick({ xtream_id: 42 });
            catalog.selectedItem.set({ id: '42' });
            page.detectChanges();
            catalog.consumeSavedScrollPosition.mockReturnValue(500);
            catalog.selectedItem.set(null);
            page.detectChanges();
            const grid = gridAtOffset();
            flushAnimationFrames();

            // Left by a tab in the middle of a scroll: no `scrollend` yet.
            offset = 650;
            grid.dispatchEvent(new Event('scroll'));
            catalog.saveScrollPosition.mockClear();
            page.nativeElement.remove();
            page.destroy();

            expect(catalog.saveScrollPosition).toHaveBeenCalledWith(650);
        });
    });
}
