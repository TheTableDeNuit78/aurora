import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    CatalogShowcaseLayoutService,
    type PortalCatalogHideWatched,
    type PortalCatalogSortMode,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * Films' toolbar as the old Aurora's (T7a F4, `notes/ecrans-ancien/films.md`
 * § 2.2, capture 125202): the sort list first, the watch status beside it
 * (C170 a: Affiner's, now a list), "Refresh", "Categories", "Hide watched",
 * then the count at the far right — IPTVnator's functions, the old controls.
 * Registered inside the showcase block, its loader set.
 */
export function registerShowcaseToolbarCases({
    getFixture,
    render,
    query,
    catalog,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    render(): Promise<void>;
    query(selector: string): HTMLElement | null;
    catalog: {
        provider: 'xtream' | 'stalker';
        contentType: WritableSignal<string>;
        contentSortMode: WritableSignal<PortalCatalogSortMode | null>;
        setContentSortMode: jest.Mock;
        categoryItemCount: WritableSignal<number>;
        hideWatched: PortalCatalogHideWatched | undefined;
        supportsWatchStateFilter: boolean;
    };
}) {
    describe("its toolbar, the old Aurora's (F4)", () => {
        const enabled = signal(false);
        const hasSnapshot = signal(true);
        const setEnabled = jest.fn((value: boolean) => enabled.set(value));
        const button = (id: string) =>
            query(`[data-test-id="${id}"]`) as HTMLButtonElement | null;

        beforeEach(() => {
            enabled.set(false);
            hasSnapshot.set(true);
            setEnabled.mockClear();
            catalog.contentSortMode.set('date-desc');
            catalog.categoryItemCount.set(106174);
            catalog.hideWatched = {
                enabled,
                loadState: signal('ready'),
                hasSnapshot,
                paused: signal(false),
                resumeVersion: signal(0),
                setEnabled,
                retryPositions: jest.fn(),
                continueLoading: jest.fn(),
                pauseAutomaticLoading: jest.fn(),
            } as unknown as PortalCatalogHideWatched;
        });
        afterEach(() => {
            catalog.hideWatched = undefined;
        });

        it('lines up the sort list, the watch status, Refresh, Categories, the count last', async () => {
            catalog.supportsWatchStateFilter = true;
            await render();

            const header = query(
                '.catalog-showcase-header .category-content-header'
            );
            expect(header?.classList).toContain('catalog-toolbar');
            const controls = [
                query('[data-test-id="catalog-sort-select"]'),
                query('[data-test-id="catalog-watch-select"]'),
                button('catalog-refresh'),
                button('catalog-manage-categories'),
                query('[data-test-id="catalog-result-count"]'),
            ];
            for (const control of controls) {
                expect(control).not.toBeNull();
            }
            for (let i = 1; i < controls.length; i++) {
                const before = controls[i - 1];
                const after = controls[i];
                expect(
                    before &&
                        after &&
                        before.compareDocumentPosition(after) &
                            Node.DOCUMENT_POSITION_FOLLOWING
                ).toBeTruthy();
            }
            expect(
                Array.from(
                    header?.querySelectorAll('.catalog-toolbar__button span') ??
                        []
                ).map((label) => label.textContent?.trim())
            ).toEqual([
                'WORKSPACE.SHOWCASE_TOOLBAR.REFRESH',
                'WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES',
            ]);
            // The old toolbar (notes/ecrans-ancien/films.md:363): « Rafraîchir » draws `refresh`
            // (lucide RefreshCw), not `sync` (seen in the exe, 20 Nov 2026).
            expect(
                button('catalog-refresh')
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('refresh');
            // The page title names the list: the old toolbar had none.
            expect(query('.category-title')?.classList).toContain(
                'visually-hidden'
            );
            // The list and the button say the sort and the filter: no chip.
            expect(query('.sort-refinement-chip')).toBeNull();
            expect(
                query(
                    '[data-test-id="catalog-result-count"]'
                )?.textContent?.trim()
            ).toBe('WORKSPACE.SHOWCASE_TOOLBAR.RESULTS');
            expect(
                getFixture().componentInstance.toolbar.count().params
            ).toEqual({
                count: new Intl.NumberFormat('en').format(106174),
            });
            // « Affiner » left (C170 a, Hugo, 28 Nov 2026 at 21:35): its watch
            // status is the list beside the sort, its rating is gone.
            expect(query('.refine-action')).toBeNull();
            expect(query('.active-refinements')).toBeNull();
        });

        it('lists the sorts by their old names, the current one chosen, and sorts on a change', async () => {
            catalog.contentSortMode.set('name-asc');
            await render();

            const select = query(
                '[data-test-id="catalog-sort-select"]'
            ) as HTMLSelectElement;
            expect(select.getAttribute('aria-label')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.SORT'
            );
            expect(
                Array.from(select.options).map((option) => [
                    option.value,
                    option.textContent?.trim(),
                ])
            ).toEqual([
                ['date-desc', 'WORKSPACE.SORT_SELECT.NEWEST'],
                ['date-asc', 'WORKSPACE.SORT_SELECT.OLDEST'],
                ['name-asc', 'WORKSPACE.SORT_SELECT.NAME_ASC'],
                ['name-desc', 'WORKSPACE.SORT_SELECT.NAME_DESC'],
                ['rating-desc', 'WORKSPACE.SORT_SELECT.TOP_RATED'],
                ['rating-asc', 'WORKSPACE.SORT_SELECT.LOWEST_RATED'],
            ]);
            expect(select.value).toBe('name-asc');

            select.value = 'rating-desc';
            select.dispatchEvent(new Event('change'));
            expect(catalog.setContentSortMode).toHaveBeenCalledWith(
                'rating-desc'
            );
        });

        // The old Series page read « Mieux notées » (series.md, T7b): the
        // rating sorts agree with « séries », the others are Films' own.
        it('names the rating sorts for series in the series list', async () => {
            catalog.contentType.set('series');
            try {
                await render();
                const select = query(
                    '[data-test-id="catalog-sort-select"]'
                ) as HTMLSelectElement | null;
                expect(
                    Array.from(select?.options ?? []).map((option) =>
                        option.textContent?.trim()
                    )
                ).toEqual([
                    'WORKSPACE.SORT_SELECT.NEWEST',
                    'WORKSPACE.SORT_SELECT.OLDEST',
                    'WORKSPACE.SORT_SELECT.NAME_ASC',
                    'WORKSPACE.SORT_SELECT.NAME_DESC',
                    'WORKSPACE.SORT_SELECT.TOP_RATED_SERIES',
                    'WORKSPACE.SORT_SELECT.LOWEST_RATED_SERIES',
                ]);
            } finally {
                catalog.contentType.set('vod');
            }
        });

        it('runs the workspace’s Refresh and Categories, disabled until they are lent', async () => {
            const layout = TestBed.inject(CatalogShowcaseLayoutService);
            await render();
            expect(button('catalog-refresh')?.disabled).toBe(true);
            expect(button('catalog-manage-categories')?.disabled).toBe(true);
            // Named as the column's icon was: its visible "Categories" is
            // part of the name, and the old e2e still find it.
            expect(
                button('catalog-manage-categories')?.getAttribute('aria-label')
            ).toBe('WORKSPACE.CONTEXT.MANAGE_CATEGORIES');

            const refresh = jest.fn();
            const busy = signal(false);
            const manage = jest.fn();
            const giveBackRefresh = layout.lend('refresh', {
                run: refresh,
                enabled: signal(true),
                busy,
            });
            const giveBackManage = layout.lend('manageCategories', {
                run: manage,
                enabled: signal(true),
            });
            try {
                await render();
                button('catalog-refresh')?.click();
                button('catalog-manage-categories')?.click();
                expect(refresh).toHaveBeenCalledTimes(1);
                expect(manage).toHaveBeenCalledTimes(1);

                // The old "Maj…", spinning, while it runs.
                busy.set(true);
                await render();
                const running = button('catalog-refresh');
                expect(running?.disabled).toBe(true);
                expect(running?.classList).toContain('is-busy');
                expect(running?.getAttribute('aria-busy')).toBe('true');
                expect(
                    running?.querySelector('span')?.textContent?.trim()
                ).toBe('WORKSPACE.SHOWCASE_TOOLBAR.REFRESHING');
            } finally {
                giveBackRefresh();
                giveBackManage();
            }
        });

        // C69 A (Hugo, 18 Nov 2026 at 14:00; films.md § 2.2, item 4): the
        // old « Catégories (N) », lit as a filter on while some are masked.
        it('reads « Categories (N) », lit, while the column masks some', async () => {
            const layout = TestBed.inject(CatalogShowcaseLayoutService);
            const count = signal<number | null>(null);
            const giveBack = layout.lend('manageCategories', {
                run: jest.fn(),
                enabled: signal(true),
                count,
            });
            const categories = () => button('catalog-manage-categories');
            try {
                await render();
                expect(categories()?.classList).not.toContain('is-on');
                expect(
                    categories()?.querySelector('span')?.textContent?.trim()
                ).toBe('WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES');

                count.set(12);
                await render();
                expect(categories()?.classList).toContain('is-on');
                expect(
                    categories()?.querySelector('span')?.textContent?.trim()
                ).toBe('WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES_SHOWN');
                expect(
                    getFixture().componentInstance.toolbar.categoriesShown()
                ).toBe(12);
                // Its name stays the column's, as the old e2e find it.
                expect(categories()?.getAttribute('aria-label')).toBe(
                    'WORKSPACE.CONTEXT.MANAGE_CATEGORIES'
                );
            } finally {
                giveBack();
            }
        });

        // « Masquer les vus » left (Hugo, 29 Nov 2026 at 03:05: « je ne veux
        // plus les voir, que ce soit dans séries, films ou autre »).
        it("offers no Hide watched even where IPTVnator's filter is there", async () => {
            await render();
            expect(button('catalog-hide-watched')).toBeNull();
            expect(button('catalog-refresh')).not.toBeNull();
            expect(query('.hide-watched-chip')).toBeNull();
            hasSnapshot.set(false);
            await render();
            expect(button('catalog-hide-watched')).toBeNull();
            expect(setEnabled).not.toHaveBeenCalled();
        });

        it('has no Hide watched where IPTVnator has no such filter', async () => {
            catalog.hideWatched = undefined;
            await render();
            expect(button('catalog-hide-watched')).toBeNull();
            expect(button('catalog-refresh')).not.toBeNull();
        });

        // Series has the showcase too (T7b): a Stalker portal keeps
        // IPTVnator's page.
        it("keeps IPTVnator's header outside the showcase", async () => {
            catalog.provider = 'stalker';
            try {
                await render();
                const header = query('.category-content-header');
                expect(header?.classList).not.toContain('catalog-toolbar');
                // Its header keeps the sort list, where Affiner held it
                // (C170 a): no chip, no Refine, no « Hide watched ».
                expect(
                    query(
                        '[data-test-id="catalog-header-controls"] [data-test-id="catalog-sort-select"]'
                    )
                ).not.toBeNull();
                expect(query('[data-test-id="catalog-refresh"]')).toBeNull();
                expect(query('.sort-refinement-chip')).toBeNull();
                expect(query('.refine-action')).toBeNull();
                expect(button('catalog-hide-watched')).toBeNull();
                expect(query('.category-title')?.classList).not.toContain(
                    'visually-hidden'
                );
                expect(
                    query('.category-subtitle')?.getAttribute('data-test-id')
                ).toBeNull();
            } finally {
                catalog.provider = 'xtream';
            }
        });
    });
}
