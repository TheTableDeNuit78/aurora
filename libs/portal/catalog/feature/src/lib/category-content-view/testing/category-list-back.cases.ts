import { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CategoryContentViewComponent } from '../category-content-view.component';
import {
    MockGridListComponent,
    titlePutBackTwice,
} from './mock-grid-list.test-stubs';

/**
 * Back on the page — from a sheet, a tab or Settings —: its list at the place
 * it was left, then the focus (moved out of the infinite scroll's cases as
 * they were, to keep that file under the line ceiling). They share the page's
 * catalog fixture.
 */
export function registerListBackCases({
    getFixture,
    catalog,
    isPaginatedContentLoading,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    catalog: { consumeSavedScrollPosition: jest.Mock };
    isPaginatedContentLoading: WritableSignal<boolean>;
}) {
    describe('back on the page', () => {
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

        // 5-FICHE-QUITTEE-LISTE-REVIENT-F3: the offset came two frames after
        // the list, the top of the page painted meanwhile. The page as the
        // browser first paints it is the one this render leaves.
        it('has the list at its place, under its header, in the render that draws it: no frame shows the top first', () => {
            const scrolls: { to: unknown; line: string }[] = [];
            // The page's own header, 97.5px high; jsdom lays nothing out.
            jest.spyOn(
                Element.prototype,
                'getBoundingClientRect'
            ).mockImplementation(function (this: Element) {
                const height = this.matches('.catalog-showcase-header')
                    ? 97.5
                    : 0;
                return { height } as DOMRect;
            });
            const scrollTo = jest.fn(function (this: HTMLElement, to: unknown) {
                scrolls.push({
                    to,
                    line: this.style.getPropertyValue('--catalog-header-block'),
                });
            });
            Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
                configurable: true,
                value: scrollTo,
            });
            try {
                catalog.consumeSavedScrollPosition.mockReturnValue(500);
                const back = createInfiniteFixture();
                back.detectChanges();

                expect(
                    catalog.consumeSavedScrollPosition
                ).toHaveBeenCalledTimes(1);
                // No frame has run yet.
                expect(scrolls).toEqual([{ to: { top: 500 }, line: '97.5px' }]);

                // And again two frames later, at the same place.
                flushAnimationFrames();
                expect(scrolls).toEqual([
                    { to: { top: 500 }, line: '97.5px' },
                    { to: { top: 500 }, line: '97.5px' },
                ]);
                expect(rafCallbacks).toHaveLength(0);
            } finally {
                Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
            }
        });

        // 4-12-RETOUR-REGLAGES-F4: the page noted its title at the top — when
        // a scroll ended, or when a card opened —, then was destroyed
        // (Settings); back on it, that title comes back, or the px when its
        // card is not there.
        function backOnThePage(
            notedAt: number,
            titleDrawn: boolean,
            notedBy: 'scrollend' | 'card' = 'scrollend',
            endedAt: number | null = null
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
            if (endedAt !== null) {
                // The first placing's own scroll ends, before the second.
                mock.reportedTopTitle = {
                    key: '42',
                    layout: '4x190',
                    fromLine: -42,
                };
                Object.defineProperty(grid.nativeElement, 'scrollTop', {
                    configurable: true,
                    value: endedAt,
                });
                grid.nativeElement.dispatchEvent(new Event('scrollend'));
            }
            flushAnimationFrames();
            return { back, mock, scrollTo };
        }

        it('brings the title at the top back, not the px (4-12-RETOUR-REGLAGES-F4)', () => {
            const { mock, scrollTo } = backOnThePage(500, true);

            expect(mock.restoredTopTitles).toEqual(titlePutBackTwice(500));
            expect(scrollTo).not.toHaveBeenCalled();
        });

        // 5-FICHE-QUITTEE-LISTE-REVIENT-F3: the rows above get their real
        // height as the title comes back: 54px from the offset saved, where
        // its scroll ends and notes it. The px would come back over it.
        it('puts the same title back the second time, its scroll ended elsewhere', () => {
            const { mock, scrollTo } = backOnThePage(
                500,
                true,
                'scrollend',
                554
            );

            expect(mock.restoredTopTitles).toEqual(titlePutBackTwice(500));
            expect(scrollTo).not.toHaveBeenCalled();
        });

        it('restores the px without the title’s card, and past a title noted at another offset', () => {
            const gone = backOnThePage(500, false);
            expect(gone.mock.restoredTopTitles).toEqual(titlePutBackTwice(500));
            expect(gone.scrollTo).toHaveBeenCalledWith({ top: 500 });
            gone.back.destroy();

            // Noted at 480, the offset saved at 500: not where the title was.
            const elsewhere = backOnThePage(480, true);
            expect(elsewhere.mock.restoredTopTitles).toEqual([]);
            expect(elsewhere.scrollTo).toHaveBeenCalledWith({ top: 500 });
        });

        it('notes the title at the top when a card opens, a scroll ended or not', () => {
            const { mock, scrollTo } = backOnThePage(500, true, 'card');

            expect(mock.restoredTopTitles).toEqual(titlePutBackTwice(500));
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
