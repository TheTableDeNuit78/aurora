import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type {
    PortalCatalogSortMode,
    PortalCatalogWatchedTitles,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';
import { MockGridListComponent } from './mock-grid-list.test-stubs';

/**
 * C109 1 (Hugo, 24 Nov 2026 at 13:31) gave Xtream's Films and Series the old
 * « Masquer les vus »; it left (Hugo, 29 Nov 2026 at 03:05: « je ne veux plus
 * les voir, que ce soit dans séries, films ou autre »): a finished title stays
 * in its list. The provider's whole-list filter stays wired to the grid.
 * Registered inside the showcase block, its loader set.
 */
export function registerWatchedTitlesCases({
    catalog,
}: {
    catalog: {
        contentType: WritableSignal<string>;
        categoryItemCount: WritableSignal<number>;
        contentSortMode: WritableSignal<PortalCatalogSortMode | null>;
    };
}) {
    const facade = catalog as {
        watchedTitles?: PortalCatalogWatchedTitles;
    };

    describe('no « Masquer les vus » (Hugo, 29 Nov 2026 at 03:05)', () => {
        const count = signal(0);
        const enabled = signal(false);
        const emptied = signal(false);
        const setEnabled = jest.fn((value: boolean) => enabled.set(value));
        let own: ComponentFixture<CategoryContentViewComponent>;
        const host = () => own.nativeElement as HTMLElement;
        const find = (id: string) =>
            host().querySelector<HTMLButtonElement>(`[data-test-id="${id}"]`);
        const button = () => find('catalog-hide-watched');
        const render = async () => {
            own.detectChanges();
            await own.whenStable();
            own.detectChanges();
        };

        beforeEach(async () => {
            count.set(0);
            enabled.set(false);
            emptied.set(false);
            setEnabled.mockClear();
            facade.watchedTitles = {
                supported: signal(true),
                count,
                enabled,
                emptied,
                setEnabled,
            };
            catalog.categoryItemCount.set(3);
            // The sort list, where the focus goes once the button is gone.
            catalog.contentSortMode.set('date-desc');
            own = TestBed.createComponent(CategoryContentViewComponent);
            document.body.appendChild(host());
            await render();
        });

        afterEach(() => {
            host().remove();
            facade.watchedTitles = undefined;
            catalog.contentType.set('vod');
            catalog.contentSortMode.set(null);
        });

        it('is offered neither in Films nor in Series, finished titles or not', async () => {
            for (const finished of [0, 2]) {
                count.set(finished);
                for (const type of ['vod', 'series']) {
                    catalog.contentType.set(type);
                    await render();
                    // The cover sizes are there: the toolbar is drawn.
                    expect(find('catalog-size-toggle')).not.toBeNull();
                    expect(button()).toBeNull();
                    expect(host().textContent).not.toContain(
                        'WORKSPACE.SHOWCASE_TOOLBAR.HIDE_WATCHED'
                    );
                }
            }
            expect(setEnabled).not.toHaveBeenCalled();
        });

        it("starts the grid again at its top when the provider's filter changes, with no chip nor refinement", async () => {
            count.set(2);
            await render();
            const key = own.componentInstance.gridResetKey();
            enabled.set(true);
            await render();
            expect(own.componentInstance.gridResetKey()).not.toBe(key);
            expect(host().querySelector('.hide-watched-chip')).toBeNull();
            expect(own.componentInstance.watchFilter.active()).toBe(false);
            expect(own.componentInstance.hideWatched.supported()).toBe(false);
            expect(find('catalog-result-count')?.textContent).toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS'
            );
        });

        it('is not on Direct, whose titles are never finished', async () => {
            (facade.watchedTitles as { supported: unknown }).supported =
                signal(false);
            count.set(2);
            enabled.set(true);
            await render();
            expect(own.componentInstance.hideWatched.toolbar.on()).toBe(false);
        });

        it('lets the grid say that every title is finished, and shows them again', async () => {
            const grid = () =>
                own.debugElement.query(By.directive(MockGridListComponent))
                    .componentInstance as MockGridListComponent;
            count.set(3);
            enabled.set(true);
            await render();
            // An empty category, or a rating no title reaches: not its doing.
            catalog.categoryItemCount.set(0);
            await render();
            expect(grid().refinementActive()).toBe(false);

            emptied.set(true);
            await render();
            expect(grid().refinementActive()).toBe(true);
            expect(grid().refinementEmptyKey()).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.WATCHED_HIDDEN'
            );
            expect(grid().refinementClearKey()).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.WATCHED_SHOW'
            );
            // The showcase, the title and the toolbar stay where they are.
            const sort = () => find('catalog-sort-select');
            expect(
                host().querySelector('.catalog-showcase-lead')
            ).not.toBeNull();
            expect(
                host().querySelector('app-grid-list')?.contains(sort())
            ).toBe(true);
            expect(button()).toBeNull();

            // Its button leaves with the empty list: the focus goes to the
            // header's sort list, « Masquer les vus » being gone.
            const clear = document.createElement('button');
            clear.className = 'grid-filter-clear';
            host().querySelector('app-grid-list')?.appendChild(clear);
            clear.focus();
            grid().clearRefinement.emit();
            emptied.set(false);
            await render();
            expect(setEnabled).toHaveBeenLastCalledWith(false);
            expect(grid().refinementActive()).toBe(false);
            expect(sort()).not.toBeNull();
            expect(document.activeElement).toBe(sort());
        });
    });
}
