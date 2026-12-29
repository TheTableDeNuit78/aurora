import {
    Component,
    input,
    signal,
    type Signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, ReplaySubject, of } from 'rxjs';
import { InfiniteScrollDirective } from '@iptvnator/portal/shared/ui';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import {
    CATALOG_LIST_SEARCH,
    CATALOG_SHOWCASE,
    type CatalogListSearch,
    type CatalogShowcaseLoader,
    PORTAL_CATALOG_DETAIL_COMPONENT,
    PORTAL_CATALOG_FACADE,
    PortalCatalogSortMode,
    PortalWatchStateFilter,
    PortalCatalogPositionsLoad,
} from '@iptvnator/portal/shared/util';
import { CATALOG_PAGE_PARTS } from './catalog-page-parts';
import { CategoryContentViewComponent } from './category-content-view.component';
import { registerFeaturedCases } from './testing/category-featured.cases';
import { registerPositionsLoadCases } from './testing/category-positions-load.cases';
import { registerInfiniteScrollCases } from './testing/category-infinite-scroll.cases';
import { registerDetailLeaveCases } from './testing/category-detail-leave.cases';
import { registerListBackCases } from './testing/category-list-back.cases';
import { registerPageEntranceCases } from './testing/category-page-entrance.cases';
import { SettingsStore } from '@iptvnator/services';
import { createFakeCoverSizeSettings } from './testing/category-catalog-pills.cases';
import { registerShowcaseCases } from './testing/category-showcase.cases';
import { MockGridListComponent } from './testing/mock-grid-list.test-stubs';

@Component({
    selector: 'app-playlist-error-view',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    // The host's « Réessayer » is projected into the error (C531 6/n).
    template: '<ng-content />',
})
class MockPlaylistErrorViewComponent {
    readonly title = input('');
    readonly description = input('');
    readonly showActionButtons = input(true);
    readonly viewType = input('');
}

@Component({
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class MockDetailComponent {
    readonly providerOnly = input(false);
}

describe('CategoryContentViewComponent', () => {
    let fixture: ComponentFixture<CategoryContentViewComponent>;
    let router: {
        navigate: jest.Mock;
        currentNavigation: jest.Mock;
        serializeUrl: jest.Mock;
    };
    const paramMap$ = new ReplaySubject(1);
    const queryParamMap$ = new ReplaySubject(1);
    const isPaginatedContentLoading = signal(true);
    const categoryItemCount = signal(0);
    const contentSortMode = signal<PortalCatalogSortMode | null>(null);
    const watchStateFilter = signal<PortalWatchStateFilter>(null);
    const watchFilterLoadState = signal<'idle' | 'loading' | 'ready' | 'error'>(
        'ready'
    );
    const selectedItem = signal<Record<string, unknown> | null>(null);
    const hasMore = signal(false);
    const isAppending = signal(false);
    const appendError = signal(false);
    const contentError = signal(false);
    const routeReady = signal(true);
    const playlist = signal<{ id: string } | null>(null);
    // What the app hands the page for the old Aurora's Films showcase: none
    // unless a case says so (`registerShowcaseCases`).
    const showcase: { loader: CatalogShowcaseLoader | null } = {
        loader: null,
    };
    // The list's own field the shell hands the page (C61 1 B): none unless a
    // case says so.
    const listSearch: { value: CatalogListSearch | null } = { value: null };
    const settings = createFakeCoverSizeSettings();
    const catalog = {
        routeReady,
        provider: 'xtream' as 'xtream' | 'stalker',
        contentType: signal('vod'),
        selectedCategory: signal({ id: 1 }),
        paginatedContent: signal<unknown[]>([]),
        catalogTitles: signal<readonly object[]>([]),
        selectedCategoryTitle: signal<string | null>('Movies'),
        categoryItemCount,
        selectedItem,
        hasMore,
        isAppending,
        appendError,
        contentError,
        retryContent: jest.fn(),
        contentSortMode,
        supportsRatingSort: true,
        positionsLoad: undefined as PortalCatalogPositionsLoad | undefined,
        supportsWatchStateFilter: false,
        watchStateFilter,
        watchFilterLoadState,
        setWatchStateFilter: jest.fn(),
        retryWatchFilterPositions: jest.fn(),
        playlist,
        isPaginatedContentLoading,
        initialize: jest.fn(),
        searchQuery: undefined as Signal<string> | undefined,
        setSearchQuery: jest.fn(),
        clearSelectedItem: jest.fn(),
        loadMore: jest.fn(),
        retryAppend: jest.fn(),
        saveScrollPosition: jest.fn(),
        consumeSavedScrollPosition: jest.fn().mockReturnValue(null),
        setContentSortMode: jest.fn(),
        selectItem: jest.fn().mockReturnValue(null),
        refreshSnapshotSelection: jest.fn(),
        getItemProgress: jest.fn().mockReturnValue({}),
    };

    beforeEach(async () => {
        settings.reset();
        catalog.positionsLoad = undefined;
        routeReady.set(true);
        catalog.contentType.set('vod');
        catalog.supportsWatchStateFilter = false;
        watchStateFilter.set(null);
        watchFilterLoadState.set('ready');
        catalog.setWatchStateFilter.mockReset();
        catalog.retryWatchFilterPositions.mockReset();
        playlist.set(null);
        catalog.selectedCategoryTitle.set('Movies');
        window.history.replaceState({}, '', window.location.href);
        catalog.provider = 'xtream';
        selectedItem.set(null);
        isPaginatedContentLoading.set(true);
        categoryItemCount.set(0);
        contentSortMode.set(null);
        catalog.supportsRatingSort = true;
        hasMore.set(false);
        isAppending.set(false);
        appendError.set(false);
        contentError.set(false);
        catalog.retryContent.mockClear();
        catalog.initialize.mockClear();
        catalog.setSearchQuery.mockClear();
        catalog.loadMore.mockClear();
        catalog.retryAppend.mockClear();
        catalog.saveScrollPosition.mockClear();
        catalog.consumeSavedScrollPosition.mockClear();
        catalog.consumeSavedScrollPosition.mockReturnValue(null);
        catalog.setContentSortMode.mockClear();
        catalog.selectItem.mockClear();
        catalog.selectItem.mockReturnValue(null);
        catalog.refreshSnapshotSelection.mockClear();
        catalog.getItemProgress.mockReset();
        catalog.getItemProgress.mockReturnValue({});
        router = {
            navigate: jest.fn(),
            // Where the page came from as it is built (S2-13): nowhere.
            currentNavigation: jest.fn(() => null),
            serializeUrl: jest.fn((url: unknown) => String(url)),
        };
        paramMap$.next(convertToParamMap({}));
        queryParamMap$.next(convertToParamMap({}));

        await TestBed.configureTestingModule({
            imports: [CategoryContentViewComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) =>
                            key === 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
                                ? 'Fetching playlist data from source...'
                                : key,
                        get: (key: string) =>
                            of(
                                key === 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
                                    ? 'Fetching playlist data from source...'
                                    : key
                            ),
                        stream: (key: string) =>
                            of(
                                key === 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
                                    ? 'Fetching playlist data from source...'
                                    : key
                            ),
                        onLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: PORTAL_CATALOG_FACADE,
                    useValue: catalog,
                },
                {
                    provide: PORTAL_CATALOG_DETAIL_COMPONENT,
                    useValue: MockDetailComponent,
                },
                {
                    provide: CATALOG_SHOWCASE,
                    useFactory: () => showcase.loader,
                },
                {
                    provide: CATALOG_LIST_SEARCH,
                    useFactory: () => listSearch.value,
                },
                { provide: SettingsStore, useValue: settings },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        paramMap: paramMap$.asObservable(),
                        queryParamMap: queryParamMap$.asObservable(),
                        snapshot: {
                            params: {},
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: router,
                },
            ],
        })
            .overrideComponent(CategoryContentViewComponent, {
                set: {
                    imports: [
                        // The featured title and the cards' menu (C73 B).
                        CATALOG_PAGE_PARTS,
                        NgComponentOutlet,
                        NgTemplateOutlet,
                        InfiniteScrollDirective,
                        MockGridListComponent,
                        MockPlaylistErrorViewComponent,
                        MatIcon,
                        MatButtonModule,
                        MatMenuModule,
                        MatTooltip,
                        MenuItemRadioCheckDirective,
                        MenuItemRadioDirective,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(CategoryContentViewComponent);
    });

    afterEach(() => {
        window.history.replaceState({}, '', window.location.href);
    });

    it('renders a first-page failure and retries the same catalog without showing zero items', () => {
        catalog.provider = 'stalker';
        isPaginatedContentLoading.set(false);
        contentError.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('app-grid-list')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('[role="alert"]')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.category-subtitle')
                ?.textContent
        ).toContain('PORTALS.CATALOG_LOAD_ERROR.TITLE');
        (
            fixture.nativeElement.querySelector(
                '.catalog-load-error button'
            ) as HTMLButtonElement
        ).click();
        expect(catalog.retryContent).toHaveBeenCalledTimes(1);
        contentError.set(false);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('app-grid-list')
        ).not.toBeNull();
    });

    it('shows loading copy in the subtitle instead of 0 items while xtream content is still warming up', () => {
        fixture.detectChanges();

        const subtitle = fixture.nativeElement.querySelector(
            '.category-subtitle'
        ) as HTMLElement | null;

        expect(catalog.initialize).toHaveBeenCalledWith(null);
        expect(subtitle?.textContent?.trim()).toBe(
            'Fetching playlist data from source...'
        );
    });

    registerFeaturedCases({
        getFixture: () => fixture,
        getRouter: () => router,
        catalog,
        isPaginatedContentLoading,
        watchStateFilter,
        queryParamMap$,
    });

    // 5-FILMS-F3: every card had a new object at each page more, and the grid,
    // which keeps a card's labels by object, worked them all out again.
    it('keeps the object of each card already there, unless its progress moved', () => {
        const cards = () => {
            fixture.detectChanges();
            const grid = fixture.debugElement.query(By.css('app-grid-list'))
                .componentInstance as MockGridListComponent;
            return grid.items() ?? [];
        };
        const titles = [
            { xtream_id: 1, title: 'A' },
            { xtream_id: 2, title: 'B' },
        ];
        isPaginatedContentLoading.set(false);
        catalog.paginatedContent.set(titles);
        const [first, second] = cards();
        expect(first).toEqual(titles[0]);

        catalog.paginatedContent.set([...titles, { xtream_id: 3, title: 'C' }]);
        const more = cards();
        expect(more).toHaveLength(3);
        expect(more[0]).toBe(first);
        expect(more[1]).toBe(second);

        catalog.getItemProgress.mockImplementation(
            (item: { xtream_id: number }) =>
                item.xtream_id === 2 ? { progress: 40 } : {}
        );
        catalog.paginatedContent.set([...titles]);
        const moved = cards();
        expect(moved[0]).toBe(first);
        expect(moved[1]).toEqual({ ...titles[1], progress: 40 });
        catalog.paginatedContent.set([]);
    });

    it('counts items with the translated singular and plural keys', () => {
        isPaginatedContentLoading.set(false);
        categoryItemCount.set(1);
        fixture.detectChanges();

        const subtitle = () =>
            (
                fixture.nativeElement.querySelector(
                    '.category-subtitle'
                ) as HTMLElement | null
            )?.textContent?.trim();

        expect(subtitle()).toBe('WORKSPACE.CONTEXT.ITEM_COUNT_ONE');

        categoryItemCount.set(3);
        fixture.detectChanges();

        expect(subtitle()).toBe('WORKSPACE.CONTEXT.ITEM_COUNT_OTHER');
    });

    // Idea 65 (Hugo, 22 Dec 2026, #2548): one button per platform, and a
    // line that never gives the count of a list still growing as its last.
    it('offers the platforms, chooses one, and says what TMDB is at', () => {
        const NETFLIX = { key: 'netflix', label: 'Netflix' };
        const chosen = signal<typeof NETFLIX | null>(null);
        const searching = signal(false);
        const failed = signal(false);
        const more = signal(false);
        const options = signal<(typeof NETFLIX)[]>([]);
        const choose = jest.fn((key: string | null) =>
            chosen.set(key === null ? null : NETFLIX)
        );
        Object.assign(catalog, {
            platforms: { options, chosen, searching, failed, more, choose },
        });
        try {
            isPaginatedContentLoading.set(false);
            categoryItemCount.set(3);
            fixture.detectChanges();
            const page = fixture.nativeElement as HTMLElement;
            const buttons = () =>
                Array.from(
                    page.querySelectorAll<HTMLButtonElement>(
                        '[data-test-id="catalog-platforms"] button'
                    )
                );
            const line = () => {
                fixture.detectChanges();
                return page
                    .querySelector('.category-subtitle')
                    ?.textContent?.trim();
            };
            // TMDB off, or not answering yet: nothing on the page.
            expect(buttons()).toEqual([]);

            options.set([NETFLIX]);
            fixture.detectChanges();
            const pressed = () =>
                buttons().map((button) => [
                    button.textContent?.trim(),
                    button.getAttribute('aria-pressed'),
                ]);
            expect(pressed()).toEqual([
                ['WORKSPACE.PLATFORMS.ALL', 'true'],
                ['Netflix', 'false'],
            ]);
            // The buttons alone, no line naming where they come from (#3068).
            expect(
                page
                    .querySelector('[data-test-id="catalog-platforms"]')
                    ?.textContent?.replace(/\s+/g, ' ')
                    .trim()
            ).toBe('WORKSPACE.PLATFORMS.ALL Netflix');
            const every = fixture.componentInstance.gridResetKey();
            const ownEmptyList = () =>
                fixture.debugElement
                    .query(By.directive(MockGridListComponent))
                    .componentInstance.emptyTemplate() !== null;
            expect(ownEmptyList()).toBe(false);

            buttons()[1].click();
            expect(choose).toHaveBeenLastCalledWith('netflix');
            expect(line()).toBe('WORKSPACE.CONTEXT.ITEM_COUNT_OTHER');
            // Nothing of it here: said so without a showcase too.
            expect(ownEmptyList()).toBe(true);
            expect(pressed().map(([, on]) => on)).toEqual(['false', 'true']);
            // Another list: the grid starts from its top.
            expect(fixture.componentInstance.gridResetKey()).not.toBe(every);

            more.set(true);
            expect(line()).toBe('WORKSPACE.CONTEXT.ITEM_COUNT_MORE');
            searching.set(true);
            isPaginatedContentLoading.set(true);
            expect(line()).toBe('WORKSPACE.PLATFORMS.SEARCHING');
            searching.set(false);
            isPaginatedContentLoading.set(false);
            failed.set(true);
            contentError.set(true);
            expect(line()).toBe('WORKSPACE.PLATFORMS.ERROR_TITLE');

            buttons()[0].click();
            expect(choose).toHaveBeenLastCalledWith(null);
        } finally {
            delete (catalog as { platforms?: unknown }).platforms;
        }
    });

    it('forwards query-param search updates to the catalog facade when supported', () => {
        fixture.detectChanges();
        catalog.setSearchQuery.mockClear();

        queryParamMap$.next(
            convertToParamMap({
                q: 'matrix',
            })
        );

        expect(catalog.setSearchQuery).toHaveBeenCalledWith('matrix');
    });

    it('preserves route search after category initialization resets the store filter', () => {
        let search = '';
        catalog.initialize.mockImplementation(() => {
            search = '';
        });
        catalog.setSearchQuery.mockImplementation((query: string) => {
            search = query;
        });
        queryParamMap$.next(convertToParamMap({ q: 'matrix' }));
        paramMap$.next(convertToParamMap({ categoryId: '5' }));
        fixture.detectChanges();
        expect(search).toBe('matrix');
    });

    // C170 a (Hugo, 28 Nov 2026 at 21:35 and 21:44): Affiner is gone, with its
    // minimum rating and its chips; the sort list and the watch status beside
    // it are the header's only refinements, here as in the showcase's bar.
    it('puts the sort list and the watch status side by side, with no Refine, chip or rating', () => {
        catalog.supportsWatchStateFilter = true;
        contentSortMode.set('date-desc');
        categoryItemCount.set(12);
        fixture.detectChanges();

        const controls = fixture.nativeElement.querySelector(
            '[data-test-id="catalog-header-controls"]'
        ) as HTMLElement | null;
        expect(
            Array.from(controls?.querySelectorAll('select') ?? [], (list) =>
                list.getAttribute('data-test-id')
            )
        ).toEqual(['catalog-sort-select', 'catalog-watch-select']);
        for (const gone of [
            '.refine-action',
            '.active-refinements',
            '.refinement-chip',
            '.sort-refinement-chip',
            '.rating-refinement-chip',
            '.watch-refinement-chip',
        ]) {
            expect(fixture.nativeElement.querySelector(gone)).toBeNull();
        }
        expect(document.body.textContent).not.toContain(
            'WORKSPACE.REFINE_RATING_SECTION'
        );
        expect(document.body.textContent).not.toContain(
            'WORKSPACE.FILTER_RATING_ANY'
        );
    });

    it('shows the active sort in its list and sends a new one to the store', () => {
        contentSortMode.set('name-desc');
        categoryItemCount.set(12);
        fixture.detectChanges();

        const list = fixture.nativeElement.querySelector(
            '[data-test-id="catalog-sort-select"]'
        ) as HTMLSelectElement;
        expect(list.getAttribute('aria-label')).toBe(
            'WORKSPACE.SHOWCASE_TOOLBAR.SORT'
        );
        expect(
            Array.from(list.options, (option) => [
                option.value,
                option.selected,
            ])
        ).toEqual([
            ['date-desc', false],
            ['date-asc', false],
            ['name-asc', false],
            ['name-desc', true],
            ['rating-desc', false],
            ['rating-asc', false],
        ]);
        // No watch status without the capability: the sort list stays alone.
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="catalog-watch-select"]'
            )
        ).toBeNull();

        list.value = 'date-asc';
        list.dispatchEvent(new Event('change'));
        expect(catalog.setContentSortMode).toHaveBeenCalledWith('date-asc');
    });

    it('drops the rating sort rows when the provider cannot sort by rating', () => {
        catalog.supportsRatingSort = false;
        contentSortMode.set('date-desc');
        categoryItemCount.set(12);
        fixture.detectChanges();

        const list = fixture.nativeElement.querySelector(
            '[data-test-id="catalog-sort-select"]'
        ) as HTMLSelectElement;
        expect(Array.from(list.options, (option) => option.value)).toEqual([
            'date-desc',
            'date-asc',
            'name-asc',
            'name-desc',
        ]);
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): a card the pointer rests on, or pressed, asks the provider for
    // its sheet; a provider that cannot (no `prefetchItem`) is not asked.
    it('asks the provider for the sheet of the card the pointer rests on', () => {
        fixture.detectChanges();
        const grid = fixture.debugElement.query(By.css('app-grid-list'))
            .componentInstance as MockGridListComponent;
        expect(() =>
            grid.itemPrefetch.emit({ item: { xtream_id: 41 }, urgent: false })
        ).not.toThrow();

        const prefetchItem = jest.fn();
        Object.assign(catalog, { prefetchItem });
        try {
            grid.itemPrefetch.emit({ item: { xtream_id: 42 }, urgent: false });
            grid.itemPrefetch.emit({ item: { xtream_id: 43 }, urgent: true });
            expect(prefetchItem.mock.calls).toEqual([
                [{ xtream_id: 42 }, false],
                [{ xtream_id: 43 }, true],
            ]);
            expect(catalog.selectItem).not.toHaveBeenCalled();
        } finally {
            delete (catalog as { prefetchItem?: unknown }).prefetchItem;
        }
    });

    it('preserves query params when navigating from an item to Xtream details', () => {
        catalog.selectItem.mockReturnValue(['42']);
        fixture.detectChanges();

        fixture.componentInstance.onItemClick({
            xtream_id: 42,
        });

        expect(router.navigate).toHaveBeenCalledWith(['42'], {
            relativeTo: expect.any(Object),
            queryParamsHandling: 'preserve',
        });
    });

    it('waits for the destination portal before initializing and consuming a Stalker handoff', () => {
        catalog.provider = 'stalker';
        routeReady.set(false);
        const item = { id: '42', name: 'Destination movie' };
        window.history.replaceState(
            { openStalkerItem: item },
            '',
            window.location.href
        );
        paramMap$.next(convertToParamMap({ categoryId: '5' }));
        fixture.detectChanges();
        expect(catalog.initialize).not.toHaveBeenCalled();
        expect(catalog.selectItem).not.toHaveBeenCalled();
        expect(window.history.state.openStalkerItem).toEqual(item);

        routeReady.set(true);
        catalog.contentType.set('vod');
        catalog.supportsWatchStateFilter = false;
        watchStateFilter.set(null);
        watchFilterLoadState.set('ready');
        catalog.setWatchStateFilter.mockReset();
        catalog.retryWatchFilterPositions.mockReset();
        fixture.detectChanges();
        expect(catalog.initialize).toHaveBeenCalledWith('5');
        expect(catalog.selectItem).toHaveBeenCalledWith(item);
        expect(window.history.state.openStalkerItem).toBeUndefined();

        routeReady.set(false);
        fixture.detectChanges();
        routeReady.set(true);
        catalog.contentType.set('vod');
        catalog.supportsWatchStateFilter = false;
        watchStateFilter.set(null);
        watchFilterLoadState.set('ready');
        catalog.setWatchStateFilter.mockReset();
        catalog.retryWatchFilterPositions.mockReset();
        fixture.detectChanges();
        expect(catalog.initialize).toHaveBeenCalledTimes(1);
    });

    it('reinitializes a reused category route when the ready playlist changes', () => {
        catalog.provider = 'stalker';
        playlist.set({ id: 'a' });
        paramMap$.next(convertToParamMap({ categoryId: '5' }));
        fixture.detectChanges();
        routeReady.set(false);
        fixture.detectChanges();
        const item = { id: '42', name: 'Movie from B' };
        window.history.replaceState(
            { openStalkerItem: item },
            '',
            window.location.href
        );
        playlist.set({ id: 'b' });
        fixture.detectChanges();
        expect(catalog.initialize).toHaveBeenCalledTimes(1);
        routeReady.set(true);
        catalog.contentType.set('vod');
        catalog.supportsWatchStateFilter = false;
        watchStateFilter.set(null);
        watchFilterLoadState.set('ready');
        catalog.setWatchStateFilter.mockReset();
        catalog.retryWatchFilterPositions.mockReset();
        fixture.detectChanges();
        expect(catalog.initialize).toHaveBeenCalledTimes(2);
        expect(catalog.selectItem).toHaveBeenCalledWith(item);
    });

    it('hands provider-only presentation to the exact Stalker item after consuming navigation state', async () => {
        const item = { id: '42', category_id: 'vod' };
        catalog.provider = 'stalker';
        catalog.selectItem.mockImplementation((selected) => {
            selectedItem.set(selected);
            return null;
        });
        window.history.replaceState(
            {
                detailPresentation: 'provider-only',
                openStalkerItem: item,
                preserved: 'value',
            },
            '',
            window.location.href
        );

        fixture.detectChanges();
        await fixture.whenStable();

        const detail = fixture.debugElement.query(
            By.directive(MockDetailComponent)
        ).componentInstance as MockDetailComponent;
        expect(catalog.selectItem).toHaveBeenCalledWith(item);
        expect(catalog.refreshSnapshotSelection).toHaveBeenCalled();
        expect(detail.providerOnly()).toBe(true);
        expect(window.history.state).toEqual({ preserved: 'value' });
    });

    it('retires a return marker that outlived its handoff item', async () => {
        // Leaving the entry with the browser's own Back never runs a back
        // affordance, so nothing retired the contract; a Forward replay lands
        // here with the marker but no handoff item and no open detail.
        catalog.provider = 'stalker';
        window.history.replaceState(
            {
                stalkerReturnTo: '/workspace/global-favorites',
                stalkerReturnByHistory: '42',
                preserved: 'value',
            },
            '',
            window.location.href
        );

        fixture.detectChanges();
        await fixture.whenStable();

        expect(window.history.state).toEqual({ preserved: 'value' });
    });

    it('leaves a plain stalkerReturnTo handoff alone', async () => {
        // The dashboard handoff sets no history-back marker and keeps its
        // pre-existing re-navigating behaviour.
        catalog.provider = 'stalker';
        window.history.replaceState(
            { stalkerReturnTo: '/workspace/dashboard' },
            '',
            window.location.href
        );

        fixture.detectChanges();
        await fixture.whenStable();

        expect(window.history.state).toEqual({
            stalkerReturnTo: '/workspace/dashboard',
        });
    });

    it('keeps the return marker while the handoff detail is being opened', async () => {
        const item = { id: '42', category_id: 'vod' };
        catalog.provider = 'stalker';
        catalog.selectItem.mockImplementation((selected) => {
            selectedItem.set(selected);
            return null;
        });
        window.history.replaceState(
            {
                openStalkerItem: item,
                stalkerReturnTo: '/workspace/global-favorites',
                stalkerReturnByHistory: '42',
            },
            '',
            window.location.href
        );

        fixture.detectChanges();
        await fixture.whenStable();

        // The contract must survive arrival — the back affordance consumes it.
        expect(window.history.state).toEqual({
            stalkerReturnTo: '/workspace/global-favorites',
            stalkerReturnByHistory: '42',
        });
    });

    it('does not retain the consumed provider-only presentation across identity, regular-open, or route changes', async () => {
        const item = { id: '42', category_id: 'vod' };
        catalog.provider = 'stalker';
        catalog.selectItem.mockImplementation((selected) => {
            selectedItem.set(selected);
            return null;
        });
        window.history.replaceState(
            {
                detailPresentation: 'provider-only',
                openStalkerItem: item,
            },
            '',
            window.location.href
        );
        fixture.detectChanges();
        await fixture.whenStable();

        selectedItem.set({ id: '99', category_id: 'vod' });
        await fixture.whenStable();
        let detail = fixture.debugElement.query(
            By.directive(MockDetailComponent)
        ).componentInstance as MockDetailComponent;
        expect(detail.providerOnly()).toBe(false);

        fixture.componentInstance.onItemClick(item);
        await fixture.whenStable();
        detail = fixture.debugElement.query(By.directive(MockDetailComponent))
            .componentInstance as MockDetailComponent;
        expect(detail.providerOnly()).toBe(false);

        window.history.replaceState({}, '', window.location.href);
        paramMap$.next(convertToParamMap({ categoryId: 'another-category' }));
        selectedItem.set(item);
        await fixture.whenStable();
        detail = fixture.debugElement.query(By.directive(MockDetailComponent))
            .componentInstance as MockDetailComponent;
        expect(detail.providerOnly()).toBe(false);
    });

    describe('movie watch refinements', () => {
        const enableWatchFilter = () => {
            catalog.supportsWatchStateFilter = true;
            isPaginatedContentLoading.set(false);
            catalog.setWatchStateFilter.mockImplementation((value) =>
                watchStateFilter.set(value)
            );
        };
        /** The toolbar's watch status list (C170 a), or null. */
        const watchList = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="catalog-watch-select"]'
            ) as HTMLSelectElement | null;

        it.each(['series', 'live'])(
            'offers no watch status list for %s even with a capability',
            (type) => {
                enableWatchFilter();
                catalog.contentType.set(type);
                contentSortMode.set('date-desc');
                watchStateFilter.set('watched');
                fixture.detectChanges();
                expect(watchList()).toBeNull();
            }
        );

        it('requires the optional capability and setter, without leaking watch UI to Stalker', () => {
            catalog.provider = 'stalker';
            contentSortMode.set('date-desc');
            watchStateFilter.set('watched');
            fixture.detectChanges();
            expect(watchList()).toBeNull();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="catalog-sort-select"]'
                )
            ).not.toBeNull();
        });

        it('hides watch choices when a capability has no setter', () => {
            enableWatchFilter();
            const setter = catalog.setWatchStateFilter;
            Reflect.set(catalog, 'setWatchStateFilter', undefined);
            try {
                watchStateFilter.set('watched');
                fixture.detectChanges();
                expect(watchList()).toBeNull();
                expect(fixture.componentInstance.watchFilter.canFilter()).toBe(
                    false
                );
            } finally {
                catalog.setWatchStateFilter = setter;
            }
        });

        it('offers four named choices, « All movies » first, with the active watch status selected', () => {
            enableWatchFilter();
            watchStateFilter.set('in-progress');
            fixture.detectChanges();
            const list = watchList() as HTMLSelectElement;
            expect(list.getAttribute('aria-label')).toBe(
                'WORKSPACE.REFINE_WATCH_SECTION'
            );
            expect(
                Array.from(list.options, (option) => [
                    option.value,
                    option.selected,
                    option.textContent?.trim(),
                ])
            ).toEqual([
                ['', false, 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL'],
                ['unwatched', false, 'WORKSPACE.REFINE_WATCH_UNWATCHED'],
                ['in-progress', true, 'WORKSPACE.REFINE_WATCH_IN_PROGRESS'],
                ['watched', false, 'WORKSPACE.REFINE_WATCH_WATCHED'],
            ]);

            list.value = 'watched';
            list.dispatchEvent(new Event('change'));
            expect(catalog.setWatchStateFilter).toHaveBeenLastCalledWith(
                'watched'
            );
            fixture.detectChanges();
            list.value = '';
            list.dispatchEvent(new Event('change'));
            expect(catalog.setWatchStateFilter).toHaveBeenLastCalledWith(null);
        });

        it.each([
            [null, false],
            ['unwatched', true],
            ['in-progress', true],
            ['watched', true],
        ] as const)(
            'lights the watch list for %s: %s — no chip, no count',
            (status, lit) => {
                enableWatchFilter();
                contentSortMode.set('name-asc');
                watchStateFilter.set(status);
                fixture.detectChanges();
                expect(watchList()?.classList.contains('is-on')).toBe(lit);
                expect(
                    fixture.nativeElement.querySelector(
                        '.watch-refinement-chip, .refine-count'
                    )
                ).toBeNull();
            }
        );

        it('clears only the watch status from its empty result, and its focus goes to the watch list', async () => {
            enableWatchFilter();
            watchStateFilter.set('watched');
            fixture.detectChanges();
            const clear = fixture.nativeElement.querySelector(
                '.watch-filter-clear'
            ) as HTMLButtonElement;
            expect(clear).not.toBeNull();
            clear.focus();
            clear.click();
            fixture.detectChanges();
            await fixture.whenStable();
            expect(catalog.setWatchStateFilter).toHaveBeenCalledWith(null);
            expect(document.activeElement).toBe(watchList());
        });

        it.each(['loading', 'error'] as const)(
            'keeps category Retry ahead of a %s watch filter and restores filter feedback after recovery',
            (state) => {
                enableWatchFilter();
                watchStateFilter.set('unwatched');
                watchFilterLoadState.set(state);
                contentError.set(true);
                fixture.detectChanges();
                expect(
                    fixture.componentInstance.categoryItemSubtitle().key
                ).toBe('PORTALS.CATALOG_LOAD_ERROR.TITLE');
                expect(
                    fixture.nativeElement.querySelector('.watch-filter-state')
                ).toBeNull();
                expect(
                    fixture.nativeElement.querySelector('app-grid-list')
                ).toBeNull();
                (
                    fixture.nativeElement.querySelector(
                        '.catalog-load-error button'
                    ) as HTMLButtonElement
                ).click();
                expect(catalog.retryContent).toHaveBeenCalledTimes(1);
                expect(
                    catalog.retryWatchFilterPositions
                ).not.toHaveBeenCalled();

                contentError.set(false);
                fixture.detectChanges();
                expect(
                    fixture.nativeElement.querySelector('.catalog-load-error')
                ).toBeNull();
                expect(
                    fixture.nativeElement.querySelector('.watch-filter-state')
                ).not.toBeNull();
                expect(
                    fixture.componentInstance.categoryItemSubtitle().key
                ).toBe(
                    state === 'error'
                        ? 'WORKSPACE.REFINE_WATCH_ERROR_TITLE'
                        : 'WORKSPACE.REFINE_WATCH_LOADING'
                );
                expect(watchStateFilter()).toBe('unwatched');
            }
        );

        it.each(['idle', 'loading', 'error'] as const)(
            'keeps the header and its lists, and suppresses false counts, empty grids and appends while history is %s',
            (state) => {
                enableWatchFilter();
                watchStateFilter.set('unwatched');
                watchFilterLoadState.set(state);
                hasMore.set(true);
                fixture.detectChanges();
                expect(
                    fixture.nativeElement.querySelector('.category-title')
                ).not.toBeNull();
                expect(watchList()).not.toBeNull();
                expect(
                    fixture.nativeElement.querySelector('app-grid-list')
                ).toBeNull();
                expect(fixture.nativeElement.textContent).not.toContain(
                    'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER'
                );
                expect(fixture.nativeElement.textContent).not.toContain(
                    'WORKSPACE.REFINE_WATCH_EMPTY_TITLE'
                );
                expect(fixture.nativeElement.textContent).toContain(
                    state === 'error'
                        ? 'WORKSPACE.REFINE_WATCH_ERROR_TITLE'
                        : 'WORKSPACE.REFINE_WATCH_LOADING'
                );
                fixture.componentInstance.onLoadMore();
                fixture.componentInstance.onRetryAppend();
                expect(catalog.loadMore).not.toHaveBeenCalled();
                expect(catalog.retryAppend).not.toHaveBeenCalled();
            }
        );

        it('offers history retry and clear recovery', () => {
            enableWatchFilter();
            watchStateFilter.set('watched');
            watchFilterLoadState.set('error');
            fixture.detectChanges();
            const buttons = [
                ...fixture.nativeElement.querySelectorAll(
                    '.watch-filter-state button'
                ),
            ] as HTMLButtonElement[];
            expect(buttons).toHaveLength(2);
            buttons[0]?.click();
            expect(catalog.retryWatchFilterPositions).toHaveBeenCalledTimes(1);
            buttons[1]?.click();
            expect(catalog.setWatchStateFilter).toHaveBeenCalledWith(null);
        });

        it('shows the watch-specific empty result only when history and catalog are ready', () => {
            enableWatchFilter();
            watchStateFilter.set('watched');
            isPaginatedContentLoading.set(true);
            fixture.detectChanges();
            expect(fixture.nativeElement.textContent).not.toContain(
                'WORKSPACE.REFINE_WATCH_EMPTY_TITLE'
            );
            isPaginatedContentLoading.set(false);
            fixture.detectChanges();
            expect(fixture.nativeElement.textContent).toContain(
                'WORKSPACE.REFINE_WATCH_EMPTY_TITLE'
            );
            expect(fixture.nativeElement.textContent).toContain(
                'WORKSPACE.REFINE_WATCH_EMPTY_DESCRIPTION'
            );
            expect(
                fixture.nativeElement.querySelector('app-grid-list')
            ).toBeNull();
            categoryItemCount.set(7);
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector('app-grid-list')
            ).not.toBeNull();
            expect(
                fixture.componentInstance.categoryItemSubtitle().params
            ).toEqual({ count: 7 });
        });

        it('keeps normal catalog states when no status is active even if history failed', () => {
            enableWatchFilter();
            watchFilterLoadState.set('error');
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector('app-grid-list')
            ).not.toBeNull();
            expect(
                fixture.nativeElement.querySelector('.watch-filter-state')
            ).toBeNull();
        });

        it('changes the reset identity for a new status but not a repeated selection', () => {
            enableWatchFilter();
            fixture.detectChanges();
            const initial = fixture.componentInstance.gridResetKey();
            categoryItemCount.set(2);
            fixture.detectChanges();
            const grid = fixture.nativeElement.querySelector('app-grid-list');
            const scrollTo = jest.fn();
            Object.defineProperty(grid, 'scrollTo', { value: scrollTo });
            watchStateFilter.set('in-progress');
            fixture.detectChanges();
            const filtered = fixture.componentInstance.gridResetKey();
            expect(filtered).not.toBe(initial);
            expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
            scrollTo.mockClear();
            watchStateFilter.set('in-progress');
            fixture.detectChanges();
            expect(fixture.componentInstance.gridResetKey()).toBe(filtered);
            expect(scrollTo).not.toHaveBeenCalled();
        });

        it('does not consume a saved scroll position until active-filter history becomes ready', () => {
            enableWatchFilter();
            watchStateFilter.set('unwatched');
            watchFilterLoadState.set('loading');
            fixture.detectChanges();
            expect(catalog.consumeSavedScrollPosition).not.toHaveBeenCalled();
            watchFilterLoadState.set('error');
            fixture.detectChanges();
            expect(catalog.consumeSavedScrollPosition).not.toHaveBeenCalled();
            watchFilterLoadState.set('ready');
            categoryItemCount.set(2);
            fixture.detectChanges();
            expect(catalog.consumeSavedScrollPosition).toHaveBeenCalledTimes(1);
        });
    });

    // C61 1 B (Hugo, 18 Nov 2026 at 12:55): the old « Rechercher dans cette
    // liste… » heads the header on Xtream's Films and Series — the bar now
    // searches the whole account; elsewhere the bar still filters the list.
    describe('its own search of the list', () => {
        const query = signal('matrix');
        const input = jest.fn();
        const field = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="catalog-list-search"]'
            ) as HTMLInputElement | null;

        beforeAll(() => {
            listSearch.value = { query, input };
        });
        afterAll(() => {
            listSearch.value = null;
        });
        beforeEach(() => {
            query.set('matrix');
            input.mockClear();
            isPaginatedContentLoading.set(false);
        });

        it('heads the header with the field, holding the list term', () => {
            fixture.detectChanges();

            const header = fixture.nativeElement.querySelector(
                '.category-content-header'
            ) as HTMLElement;
            expect(
                header.firstElementChild?.matches('.catalog-list-search')
            ).toBe(true);
            expect(
                header.classList.contains(
                    'category-content-header--list-search'
                )
            ).toBe(true);
            expect(field()?.type).toBe('search');
            expect(field()?.value).toBe('matrix');
            expect(field()?.placeholder).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.SEARCH_LIST'
            );
            expect(field()?.getAttribute('aria-label')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.SEARCH_LIST'
            );

            query.set('alien');
            fixture.detectChanges();
            expect(field()?.value).toBe('alien');
        });

        it('hands each keystroke, and Escape clearing it, to the list search', () => {
            fixture.detectChanges();
            const box = field() as HTMLInputElement;

            box.value = 'dune';
            box.dispatchEvent(new Event('input'));
            box.value = '';
            box.dispatchEvent(new Event('search'));

            expect(input.mock.calls).toEqual([['dune'], ['']]);
            expect(catalog.setSearchQuery).not.toHaveBeenCalledWith('dune');
        });

        it('leaves a term landing late in the address to the shell', () => {
            fixture.detectChanges();
            catalog.setSearchQuery.mockClear();

            // `am` was being written while `ame` was typed.
            queryParamMap$.next(convertToParamMap({ q: 'am' }));
            fixture.detectChanges();

            expect(catalog.setSearchQuery).not.toHaveBeenCalled();
        });

        it('gives a newly opened category the term of the address', () => {
            // The store forgot its own as the category opened.
            catalog.searchQuery = signal('');
            try {
                queryParamMap$.next(convertToParamMap({ q: 'matrix' }));
                paramMap$.next(convertToParamMap({ categoryId: '5' }));
                fixture.detectChanges();

                expect(catalog.setSearchQuery).toHaveBeenLastCalledWith(
                    'matrix'
                );
            } finally {
                catalog.searchQuery = undefined;
            }
        });

        it('has none on Stalker, where the bar still searches the list', () => {
            catalog.provider = 'stalker';
            fixture = TestBed.createComponent(CategoryContentViewComponent);
            fixture.detectChanges();

            expect(field()).toBeNull();
            expect(
                fixture.nativeElement.querySelector(
                    '.category-content-header--list-search'
                )
            ).toBeNull();
        });
    });

    it('has no field when the shell gives none', () => {
        isPaginatedContentLoading.set(false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="catalog-list-search"]'
            )
        ).toBeNull();
    });

    registerInfiniteScrollCases({
        getFixture: () => fixture,
        getRouter: () => router,
        catalog,
        isPaginatedContentLoading,
        categoryItemCount,
        contentSortMode,
        hasMore,
        isAppending,
        queryParamMap$,
    });
    registerDetailLeaveCases({
        getFixture: () => fixture,
        catalog,
        isPaginatedContentLoading,
    });
    registerListBackCases({
        getFixture: () => fixture,
        catalog,
        isPaginatedContentLoading,
    });
    registerPositionsLoadCases({
        getFixture: () => fixture,
        catalog,
        isPaginatedContentLoading,
        categoryItemCount,
        contentSortMode,
    });
    registerShowcaseCases({
        getFixture: () => fixture,
        showcase,
        catalog,
        playlist,
        isPaginatedContentLoading,
        hasMore,
        queryParamMap$,
    });
    registerPageEntranceCases({
        getFixture: () => fixture,
        getRouter: () => router,
        catalog,
    });
});
