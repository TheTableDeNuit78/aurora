import { EpgArchiveDownloadService } from '@iptvnator/ui/epg';
import { EpgArchiveCopyService } from '@iptvnator/ui/epg';
import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { Subject, of } from 'rxjs';
import {
    CATALOG_LIST_SEARCH,
    CatalogShowcaseLayoutService,
    LIVE_CATEGORIES_POPOVER,
    LiveLayoutSidebarStateService,
    liveSidebarStateStorageKey,
} from '@iptvnator/portal/shared/util';
import {
    ChannelListHiddenStateComponent,
    GridListComponent,
    LIVE_TILES_VIEW_STORAGE_KEY,
} from '@iptvnator/portal/shared/ui';
import {
    EpgQueueService,
    FavoritesService,
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import { EpgListViewComponent, EpgTimelineComponent } from '@iptvnator/ui/epg';
import { WebPlayerViewComponent } from '@iptvnator/ui/playback';
import { PortalChannelsListComponent } from '../portal-channels-list/portal-channels-list.component';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import {
    StubEpgTimelineComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';
import { provideEmptyLiveTileEpgQueue } from './live-tile-epg.test-fixture';

/**
 * The channels header while the shell's categories rail is folded: the
 * category dropdown, the show-categories chevron and the collapse-all
 * chevron. Split from `live-stream-layout.component.spec.ts`, which sits at
 * the spec line cap; the harness here renders no player, no EPG and no
 * channel list.
 */

@Component({
    selector: 'app-portal-channels-list',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubPortalChannelsListComponent {
    readonly sortMode = input('server');
    readonly channelsOverride = input<unknown[] | null>(null);
    readonly searchTermInput = input('');
    readonly fullscreenPanelCopy = input(false);
    readonly revealRequest = input<unknown>(null);
    readonly startingIds = input<ReadonlySet<string> | null>(null);
    readonly filteredChannels = signal<unknown[]>([]);
    readonly playClicked = output<unknown>();
    readonly playbackRequested = output<unknown>();
}

@Component({
    selector: 'app-channel-list-hidden-state',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '<div data-test-id="hidden-state-stub"></div>',
})
class StubChannelListHiddenStateComponent {
    readonly restore = output<void>();
}

@Component({
    selector: 'app-grid-list',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubGridListComponent {
    readonly items = input<unknown[]>([]);
    readonly isLoading = input(false);
    readonly searchTerm = input('');
    readonly variant = input('poster');
    readonly type = input<string>();
    readonly auroraTiles = input(false);
    readonly listRows = input(false);
    readonly firstScreenFirst = input(false);
    readonly filling = signal(false);
    readonly countryScope = input<readonly object[] | null>(null);
    readonly countryLanguage = input('en');
    readonly favoriteIds = input<ReadonlySet<string> | null>(null);
    readonly favoriteToggled = output<unknown>();
    readonly startingIds = input<ReadonlySet<string> | null>(null);
    readonly tilePrograms = input<ReadonlyMap<
        string,
        { program: { title: string } }
    > | null>(null);
    readonly tilesPassing = input<unknown>(null);
    /** Direct's category names, for the 4K badge (Hugo, 27 Nov 2026). */
    readonly categoryNames = input<ReadonlyMap<string, string> | null>(null);
    /** What a channel really sent when it was watched here (idea 50). */
    readonly seenQuality = input<((id: number) => string | null) | null>(null);
    readonly visibleItemsChange = output<Record<string, unknown>[]>();
    readonly itemClicked = output<unknown>();
}

describe('LiveStreamLayoutComponent sidebar levels', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let service: LiveLayoutSidebarStateService;
    const categoriesPopover = {
        open: jest.fn(),
        close: jest.fn(),
        showCategoriesPanel: jest.fn(),
    };
    const selectedCategoryId = signal<number | null>(1);
    const emptyList = signal<unknown[]>([]);
    const xtreamStore = {
        getCategoriesBySelectedType: signal([
            { category_id: 1, category_name: 'News' },
        ]),
        liveCategories: signal([{ category_id: 1, category_name: 'News' }]),
        getCategoryItemCounts: signal(new Map<number, number>([[1, 7]])),
        getPaginatedContent: emptyList,
        hasMoreContent: signal(false),
        epgItems: emptyList,
        currentEpgItem: signal(null),
        isLoadingEpg: signal(false),
        selectedTypeContentLoading: signal(false),
        selectedTypeContentReady: signal(true),
        selectedCategoryId,
        selectedContentType: signal('live'),
        // No selected item: the content area shows the empty state, so the
        // header is the only thing under test.
        selectedItem: signal(null),
        currentPlaylist: signal({ _id: 'pl-1', title: 'Playlist' }),
        liveStreams: emptyList,
        isContentInitialized: signal(true),
        selectItemsFromSelectedCategory: jest.fn((): unknown[] => []),
        constructStreamUrl: jest.fn(() => ''),
        setSelectedItem: jest.fn(),
        setSelectedCategory: jest.fn(),
        loadMoreContent: jest.fn(),
        setLiveSortMode: jest.fn(),
        // C63 A: the whole account, for the header.
        liveRootContent: jest.fn((): unknown[] => []),
    };
    // The shell's list search (C70 A): the field's term and its keystrokes.
    const listSearch = { query: signal(''), input: jest.fn() };

    function query<T extends HTMLElement>(selector: string): T | null {
        return fixture.nativeElement.querySelector(selector);
    }

    // C63 A (Hugo, 18 Nov 2026 at 12:55): a category alone keeps Direct's
    // page; the channels list on the left comes with a channel that plays.
    function playChannel(): void {
        xtreamStore.constructStreamUrl.mockReturnValue(
            'https://example.com/live.ts'
        );
        fixture.componentInstance.playLive(
            { xtream_id: 11, title: 'News 1', category_id: '1' },
            true
        );
    }

    beforeEach(async () => {
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
        categoriesPopover.open.mockClear();
        categoriesPopover.close.mockClear();
        categoriesPopover.showCategoriesPanel.mockClear();
        selectedCategoryId.set(1);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([]);
        xtreamStore.liveRootContent.mockReturnValue([]);
        xtreamStore.constructStreamUrl.mockReturnValue('');
        listSearch.query.set('');
        listSearch.input.mockClear();

        await TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                LiveStreamLayoutComponent,
                NoopAnimationsModule,
            ],
            providers: [
                provideEmptyLiveTileEpgQueue(),
                // « Compte plein »: this app reads the account, start at once.
                {
                    provide: AccountFullCheckService,
                    useValue: {
                        holds: () => true,
                        confirmStart: async () => true,
                        askChannelAhead: () => false,
                    },
                },
                {
                    provide: EpgArchiveDownloadService,
                    useValue: { start: jest.fn() },
                },
                {
                    provide: EpgArchiveCopyService,
                    useValue: { copy: jest.fn() },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({}),
                        },
                        queryParamMap: of(convertToParamMap({})),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        events: new Subject().asObservable(),
                        navigate: jest.fn(),
                    },
                },
                { provide: XtreamStore, useValue: xtreamStore },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: jest.fn(() => of([])) },
                },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        resolveCatchupUrl: jest.fn(),
                        constructAutoLiveTsUrl: jest.fn(() => ''),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: false,
                        isElectron: false,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: LIVE_CATEGORIES_POPOVER,
                    useValue: categoriesPopover,
                },
                { provide: CATALOG_LIST_SEARCH, useValue: listSearch },
            ],
        })
            .overrideComponent(LiveStreamLayoutComponent, {
                remove: {
                    imports: [
                        ChannelListHiddenStateComponent,
                        EpgListViewComponent,
                        EpgTimelineComponent,
                        GridListComponent,
                        PortalChannelsListComponent,
                        TranslatePipe,
                        WebPlayerViewComponent,
                    ],
                },
                add: {
                    imports: [
                        StubChannelListHiddenStateComponent,
                        StubGridListComponent,
                        // C63 A: the list comes with a playing channel, so
                        // the player (and the guide's panel) render too.
                        StubEpgTimelineComponent,
                        StubWebPlayerViewComponent,
                        StubPortalChannelsListComponent,
                        MockPipe(TranslatePipe, (value: string) => value),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        service = TestBed.inject(LiveLayoutSidebarStateService);
        service.setState('portal', 'expanded');
    });

    afterEach(() => {
        service.setState('portal', 'expanded');
        fixture.destroy();
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
    });

    // V: Direct opened from Films — no category, no search, nothing
    // playing — tells the shell as it is created, so every field its
    // showcase reads must exist by then (18 Nov 2026 at 20:11: one declared
    // below it broke the page in the real app).
    // C70 A (Hugo, 18 Nov 2026 at 20:05; direct.md:361-364): in a
    // category, the old « Rechercher dans cette liste… » heads the list on
    // the left, under its header.
    it("heads a category's channel list with the list's field", () => {
        listSearch.query.set('bein');
        playChannel();
        fixture.detectChanges();

        const header = query('.sidebar .sidebar-header');
        expect(header?.nextElementSibling?.tagName.toLowerCase()).toBe(
            'app-live-list-search'
        );
        const field = query<HTMLInputElement>(
            '.sidebar [data-test-id="catalog-list-search"]'
        );
        expect(field?.value).toBe('bein');
        // The list follows the field, never the address (none here).
        const list = fixture.debugElement.query(
            By.directive(StubPortalChannelsListComponent)
        ).componentInstance as StubPortalChannelsListComponent;
        expect(list.searchTermInput()).toBe('bein');
        listSearch.query.set('');
        fixture.detectChanges();
        expect(list.searchTermInput()).toBe('');
        if (field) {
            field.value = 'canal';
            field.dispatchEvent(new Event('input'));
        }
        expect(listSearch.input).toHaveBeenCalledWith('canal');
    });

    // C70 A: under an account notice the page keeps IPTVnator's layout, with
    // no toolbar; the field still heads the tiles there.
    it('keeps the field over the tiles when a notice takes the toolbar away', () => {
        selectedCategoryId.set(null);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const notice = {};
        layout.showNotice(notice, true);

        fixture.detectChanges();

        expect(query('app-live-showcase-toolbar')).toBeNull();
        const field = query('.live-all-items-content > app-live-list-search');
        expect(field?.nextElementSibling?.tagName.toLowerCase()).toBe(
            'app-grid-list'
        );
        layout.showNotice(notice, false);
    });

    // 20 Nov 2026 (00:25): folded, the categories took the old toolbar away
    // with Films' column, the field alone left; the old app's bar was whole.
    it('keeps the old toolbar whole over the tiles with the categories folded', async () => {
        selectedCategoryId.set(null);
        service.hideCategories('portal');
        fixture.detectChanges();
        await fixture.whenStable();

        const bar = query(
            '.live-all-items-content > app-live-showcase-toolbar'
        );
        expect(bar).not.toBeNull();
        for (const part of [
            'catalog-list-search',
            'live-sort-select',
            'live-refresh',
            'live-manage-categories',
            'live-result-count',
        ]) {
            expect(
                bar?.querySelector(`[data-test-id="${part}"]`)
            ).not.toBeNull();
        }
        expect(
            query('.live-all-items-content > app-live-list-search')
        ).toBeNull();
    });

    it('opens with no category and tells the shell as it is created', () => {
        fixture.destroy();
        selectedCategoryId.set(null);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        layout.active.set(false);

        fixture = TestBed.createComponent(LiveStreamLayoutComponent);

        expect(layout.active()).toBe(true);
        fixture.detectChanges();
        expect(layout.active()).toBe(true);
    });

    // The shell never folds the column of a showcase: hidden with the list
    // (the bar's button, Ctrl+B), it stayed beside the tiles
    // (3R-DIRECT-XTREAM-LISTE-MASQUEE-COLONNE-RESTE-F4, 20 Dec 2026).
    it('gives the column up with every panel hidden, and takes it back', () => {
        selectedCategoryId.set(null);
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        fixture.detectChanges();
        expect(layout.active()).toBe(true);

        service.collapse('portal');
        fixture.detectChanges();
        expect(layout.active()).toBe(false);
        expect(query('.live-all-items-content--showcase')).toBeNull();
        expect(
            query('.live-all-items-content > app-live-showcase-toolbar')
        ).not.toBeNull();

        service.expand('portal');
        fixture.detectChanges();
        expect(layout.active()).toBe(true);
    });

    // A phone folds no column: its categories are a page, the showcase's own
    // (`.category-page`), and a list hidden on a Stalker portal stays hidden.
    it('keeps the phone’s categories page with every panel hidden', () => {
        // jsdom has none: put back by leaving again.
        globalThis.matchMedia = ((media: string) => ({
            matches: media === PHONE_UPRIGHT_MEDIA,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof globalThis.matchMedia;
        try {
            fixture.destroy();
            selectedCategoryId.set(null);
            service.collapse('portal');
            fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            fixture.detectChanges();

            expect(fixture.componentInstance.phone()).toBe(true);
            expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
                true
            );
            // The head scrolls inside the grid there; its way back does not.
            expect(query('.sidebar-restore')).not.toBeNull();
        } finally {
            Reflect.deleteProperty(globalThis, 'matchMedia');
        }
    });

    it('keeps the plain category heading while the rail is expanded', () => {
        playChannel();
        fixture.detectChanges();

        expect(query('[data-test-id="live-category-dropdown"]')).toBeNull();
        expect(query('[data-test-id="live-show-categories"]')).toBeNull();
        expect(query('.category-heading')?.textContent).toContain('News');
    });

    it('keeps the plain heading for a search-only rail with no selected category', () => {
        selectedCategoryId.set(null);
        service.hideCategories('portal');
        fixture.detectChanges();

        // No category and no search term: the layout renders no rail at all.
        expect(query('.sidebar')).toBeNull();
        expect(query('[data-test-id="live-category-dropdown"]')).toBeNull();
    });

    it('offers the way back from the "All Items" grid while the rail is folded, and only then', () => {
        selectedCategoryId.set(null);
        fixture.detectChanges();
        expect(query('[data-test-id="live-show-categories"]')).toBeNull();

        service.hideCategories('portal');
        fixture.detectChanges();

        const button = query<HTMLButtonElement>(
            '[data-test-id="live-show-categories"]'
        );
        expect(button).not.toBeNull();
        expect(query('.category-content-header--rail-folded')).not.toBeNull();
        expect(button?.getAttribute('aria-label')).toBe(
            'LAYOUT.SHOW_CATEGORIES'
        );

        button?.click();
        expect(categoriesPopover.showCategoriesPanel).toHaveBeenCalledTimes(1);

        service.collapse('portal');
        fixture.detectChanges();
        expect(query('[data-test-id="live-show-categories"]')).toBeNull();
        expect(query('.sidebar-restore')).not.toBeNull();
        // The header's title starts clear of the floating handle.
        expect(query('.live-page-header--restore')).not.toBeNull();

        service.showCategories('portal');
        fixture.detectChanges();
        expect(query('.sidebar-restore')).toBeNull();
        expect(query('.live-page-header--restore')).toBeNull();
    });

    it('keeps the same show-categories button, and its focus, across the loading to ready swap', async () => {
        xtreamStore.selectedTypeContentLoading.set(true);
        selectedCategoryId.set(null);
        fixture.detectChanges();
        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        const button = query('[data-test-id="live-show-categories"]');
        expect(button).not.toBeNull();
        expect(query('.live-loading-content')).not.toBeNull();
        expect(document.activeElement).toBe(button);

        xtreamStore.selectedTypeContentLoading.set(false);
        fixture.detectChanges();

        expect(query('.live-all-items-content')).not.toBeNull();
        expect(query('[data-test-id="live-show-categories"]')).toBe(button);
        expect(document.activeElement).toBe(button);
        xtreamStore.selectedTypeContentLoading.set(false);
    });

    it('hands focus to the "All Items" show-categories button when the rail folds', async () => {
        selectedCategoryId.set(null);
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    // C63 A: a playing channel keeps the list, so clearing the category no
    // longer swaps it for the tiles — the dropdown and its focus stay put.
    it('keeps the dropdown, and its focus, when the category scope clears while a channel plays', async () => {
        playChannel();
        fixture.detectChanges();
        service.hideCategories('portal');
        fixture.detectChanges();
        await fixture.whenStable();
        const dropdown = query<HTMLButtonElement>(
            '[data-test-id="live-category-dropdown"]'
        );
        // Closing the popover restores focus to its trigger before clearing.
        dropdown?.focus();
        expect(document.activeElement).toBe(dropdown);

        selectedCategoryId.set(null);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(query('[data-test-id="live-category-dropdown"]')).toBe(dropdown);
        expect(dropdown?.textContent).toContain('PORTALS.ALL_ITEMS');
        expect(document.activeElement).toBe(dropdown);
    });

    // C63 A (T12 D5): with nothing playing, a category keeps Direct's page —
    // the header over the whole account, the bar, the grid of its tiles.
    it('keeps the header, the bar and the tiles in a category until a channel plays', () => {
        xtreamStore.liveRootContent.mockReturnValue([{}, {}, {}]);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([{}]);
        fixture.detectChanges();

        expect(query('.sidebar')).toBeNull();
        const header = fixture.debugElement.query(
            By.css('app-live-page-header')
        );
        expect(header.componentInstance.channels()).toHaveLength(3);
        const bar = fixture.debugElement.query(
            By.css('app-live-showcase-toolbar')
        );
        expect(bar.componentInstance.count()).toBe(1);
        expect(query('.live-all-items-content app-grid-list')).not.toBeNull();

        playChannel();
        fixture.detectChanges();

        expect(query('.sidebar')).not.toBeNull();
        expect(query('.category-heading')?.textContent).toContain('News');
        expect(query('app-live-page-header')).toBeNull();
    });

    // C88 A: a runtime with no provider guide (this harness, the web build)
    // gives the tiles no programme, whatever the queue says.
    it('gives the tiles no programme where the app has no provider guide', () => {
        xtreamStore.liveRootContent.mockReturnValue([{}]);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([{}]);
        fixture.detectChanges();
        const grid = fixture.debugElement.query(
            By.css('.live-all-items-content app-grid-list')
        ).componentInstance as StubGridListComponent;
        expect(grid.tilePrograms()).toBeNull();

        grid.visibleItemsChange.emit([{ xtream_id: 7, title: 'TF1' }]);
        const start = Math.floor(Date.now() / 1000) - 600;
        TestBed.inject(EpgQueueService).epgResult$.next({
            streamId: 7,
            items: [
                {
                    title: 'Le Journal',
                    start_timestamp: String(start),
                    stop_timestamp: String(start + 3600),
                } as EpgItem,
            ],
        });
        fixture.detectChanges();
        expect(grid.tilePrograms()).toBeNull();
    });

    // C63 A: the grid starts over with each category, as Films' does.
    it("restarts the tiles' window with each category", () => {
        const component = fixture.componentInstance;
        expect(component.liveRootResetKey()).toBe('live-root:1');
        selectedCategoryId.set(null);
        expect(component.liveRootResetKey()).toBe('live-root:');
    });

    // Each category opens its tiles at their top, as Films' grid does
    // (`category-content-view.component.ts`, `scrollGridToTop`): the grid
    // kept its 4 084px from one category to the next (20 Nov 2026, 00:15).
    it("opens each category's tiles, and each sort, at their top", () => {
        xtreamStore.liveRootContent.mockReturnValue([{}]);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([{}]);
        fixture.detectChanges();
        const grid = query<HTMLElement>('#live-channel-tiles');
        expect(grid).not.toBeNull();
        const scrollTo = jest.fn();
        Object.defineProperty(grid, 'scrollTo', {
            configurable: true,
            value: scrollTo,
        });
        fixture.detectChanges();
        expect(scrollTo).not.toHaveBeenCalled();

        selectedCategoryId.set(2);
        fixture.detectChanges();
        expect(scrollTo).toHaveBeenCalledWith({ top: 0 });

        scrollTo.mockClear();
        selectedCategoryId.set(null);
        fixture.detectChanges();
        expect(scrollTo).toHaveBeenCalledTimes(1);

        scrollTo.mockClear();
        fixture.componentInstance.setLiveChannelSortMode('name-desc');
        fixture.detectChanges();
        expect(scrollTo).toHaveBeenCalledWith({ top: 0 });

        scrollTo.mockClear();
        fixture.detectChanges();
        expect(scrollTo).not.toHaveBeenCalled();
    });

    // direct.md § 6 point 5: the bar's « Vue liste » lays the channels out
    // one per row, kept for Direct's next visit, opened at their top as the
    // old grid was on a new view (`CatalogBrowser.tsx:1296-1300`).
    it('lays the channels out one per row from the bar, kept for the next visit, at their top', () => {
        xtreamStore.liveRootContent.mockReturnValue([{}]);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([{}]);
        fixture.detectChanges();
        const grid = fixture.debugElement.query(
            By.css('.live-all-items-content app-grid-list')
        ).componentInstance as StubGridListComponent;
        expect(grid.listRows()).toBe(false);
        expect(query('[data-test-id="live-size-toggle"]')).not.toBeNull();
        const scrollTo = jest.fn();
        Object.defineProperty(query('#live-channel-tiles'), 'scrollTo', {
            configurable: true,
            value: scrollTo,
        });

        try {
            query<HTMLButtonElement>(
                '[data-test-id="live-view-list"]'
            )?.click();
            fixture.detectChanges();

            expect(grid.listRows()).toBe(true);
            expect(localStorage.getItem(LIVE_TILES_VIEW_STORAGE_KEY)).toBe(
                'list'
            );
            expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
            // The sizes are the tiles' only.
            expect(query('[data-test-id="live-size-toggle"]')).toBeNull();

            query<HTMLButtonElement>(
                '[data-test-id="live-view-grid"]'
            )?.click();
            fixture.detectChanges();
            expect(grid.listRows()).toBe(false);
        } finally {
            localStorage.removeItem(LIVE_TILES_VIEW_STORAGE_KEY);
        }
    });

    // D798 of the old Aurora: the country at the end of a name is weighed
    // against the whole account, not the category on screen (« TF1 (BE) »
    // may sit in another), and written in the app's language.
    it("gives the tiles the account's channels and the language for the country at the end of a name", () => {
        const account = [
            { name: 'FR: TF1 (FR)' },
            { name: 'BE: TF1 (BE)' },
            { name: 'FR: M6' },
        ];
        xtreamStore.liveRootContent.mockReturnValue(account);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([
            account[0],
        ]);
        fixture.detectChanges();
        const grid = fixture.debugElement.query(
            By.css('.live-all-items-content app-grid-list')
        ).componentInstance as StubGridListComponent;

        expect(grid.countryScope()).toEqual(account);
        expect(grid.countryLanguage()).toBe('en');
    });

    // C63 A: on the tiles, the way back to the folded rail stays the same
    // button, with its focus, as a category opens.
    it("keeps the tiles' show-categories button, and its focus, as a category opens", async () => {
        selectedCategoryId.set(null);
        service.hideCategories('portal');
        fixture.detectChanges();
        await fixture.whenStable();
        const button = query<HTMLButtonElement>('.all-items-show-categories');
        button?.focus();
        expect(document.activeElement).toBe(button);

        selectedCategoryId.set(1);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(query('.all-items-show-categories')).toBe(button);
        expect(document.activeElement).toBe(button);
    });

    it('leaves focus alone when the category scope clears after the user leaves the controls', async () => {
        playChannel();
        fixture.detectChanges();
        service.hideCategories('portal');
        fixture.detectChanges();
        await fixture.whenStable();
        const showButton = query<HTMLButtonElement>(
            '[data-test-id="live-show-categories"]'
        );
        expect(document.activeElement).toBe(showButton);
        showButton?.blur();
        await fixture.whenStable();

        selectedCategoryId.set(null);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(document.activeElement).toBe(document.body);
    });

    it('counts the "All Items" entry like a category in the channels header', () => {
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([
            {},
            {},
            {},
        ]);
        selectedCategoryId.set(null);
        fixture.detectChanges();
        expect(fixture.componentInstance.sidebarItemCount()).toBe(3);

        selectedCategoryId.set(1);
        fixture.detectChanges();
        expect(fixture.componentInstance.sidebarItemCount()).toBe(7);
    });

    it('turns the heading into a category dropdown that opens the shell popover', () => {
        playChannel();
        service.hideCategories('portal');
        fixture.detectChanges();

        const dropdown = query<HTMLButtonElement>(
            '[data-test-id="live-category-dropdown"]'
        );
        expect(dropdown).not.toBeNull();
        expect(dropdown?.textContent).toContain('News');
        expect(dropdown?.textContent).toContain('7');
        expect(dropdown?.getAttribute('aria-label')).toBe(
            'LAYOUT.CHOOSE_CATEGORY'
        );
        expect(query('.category-heading')).toBeNull();

        dropdown?.click();

        expect(categoriesPopover.open).toHaveBeenCalledWith(dropdown);
    });

    it('asks the shell to restore the rail from the show-categories button', () => {
        playChannel();
        service.hideCategories('portal');
        fixture.detectChanges();

        query<HTMLButtonElement>(
            '[data-test-id="live-show-categories"]'
        )?.click();

        expect(categoriesPopover.showCategoriesPanel).toHaveBeenCalledTimes(1);
    });

    it('collapses both rails from the header chevron and comes back to the same level', () => {
        playChannel();
        service.hideCategories('portal');
        fixture.detectChanges();

        query<HTMLButtonElement>(
            '.sidebar-header [aria-label="LAYOUT.HIDE_PANELS"]'
        )?.click();
        fixture.detectChanges();

        expect(service.stateOf('portal')()).toBe('collapsed');
        expect(query('.sidebar')?.classList).toContain('sidebar-collapsed');
        const restore = query<HTMLButtonElement>('.sidebar-restore');
        expect(restore?.getAttribute('aria-label')).toBe('LAYOUT.SHOW_PANELS');

        restore?.click();

        expect(service.stateOf('portal')()).toBe('categories-hidden');
    });

    it('picks focus up on the show-categories button when the rail folds and focus was lost', async () => {
        playChannel();
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('leaves focus alone when a control still owns it', async () => {
        playChannel();
        fixture.detectChanges();
        const sort = query<HTMLButtonElement>(
            '.sidebar-header [aria-label="CHANNELS.SORT_CHANNELS"]'
        );
        sort?.focus();

        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(sort);
    });

    it('hands focus to the floating restore handle at player-only and back to show-categories on expand', async () => {
        playChannel();
        service.hideCategories('portal');
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        service.collapse('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
        expect(document.activeElement).toBe(query('.sidebar-restore'));

        // The handle is removed with the expand, so focus is lost again.
        service.expand('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('hands focus to show-categories when the first category selection folds the rail on the live root', async () => {
        selectedCategoryId.set(null);
        service.hideCategories('portal');
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        // The category button the user activated is inert now: focus lost.
        selectedCategoryId.set(1);
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('shows the floating restore button at player-only even without a selected category, and hides it when expanded', () => {
        selectedCategoryId.set(null);
        service.collapse('portal');
        fixture.detectChanges();
        expect(query('.sidebar-restore')).not.toBeNull();

        selectedCategoryId.set(1);
        service.expand('portal');
        fixture.detectChanges();
        expect(query('.sidebar-restore')).toBeNull();
    });

    it('persists the channels sidebar width under a dedicated storage key', () => {
        // The shell context panel (category sidebar) is visible at the same
        // time as this sidebar and persists its width under the shared
        // "sidebar-width" key. Reusing that key here makes the two panels
        // overwrite each other's stored width across reloads.
        playChannel();
        fixture.detectChanges();

        expect(query('.sidebar')?.getAttribute('storageKey')).toBe(
            'live-channels-sidebar-width'
        );
    });

    it('marks the folded channels rail inert at player-only', () => {
        playChannel();
        service.collapse('portal');
        fixture.detectChanges();

        expect(query('.sidebar')?.hasAttribute('inert')).toBe(true);

        service.expand('portal');
        fixture.detectChanges();

        expect(query('.sidebar')?.hasAttribute('inert')).toBe(false);
    });

    it('answers Cmd/Ctrl+B with the same nested toggle', () => {
        service.hideCategories('portal');
        fixture.detectChanges();

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })
        );
        expect(service.stateOf('portal')()).toBe('collapsed');
        // Kept down, the keys toggle once (3R-TOUCHE-TENUE-DIRECT-F7).
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'b',
                ctrlKey: true,
                repeat: true,
            })
        );
        expect(service.stateOf('portal')()).toBe('collapsed');

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', metaKey: true })
        );
        expect(service.stateOf('portal')()).toBe('categories-hidden');
    });

    // C64 A: Direct's one sort, the grid's too — the kept one as it opens,
    // then each new choice, kept for the next visit.
    it('gives the grid the channel sort, the kept one first, then each new one', () => {
        const sortKey = 'xtream-live-channel-sort-mode';
        fixture.destroy();
        xtreamStore.setLiveSortMode.mockClear();
        localStorage.setItem(sortKey, 'name-desc');
        try {
            fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            const component = fixture.componentInstance;
            fixture.detectChanges();
            expect(component.liveChannelSortMode()).toBe('name-desc');
            expect(xtreamStore.setLiveSortMode.mock.calls).toEqual([
                ['name-desc'],
            ]);

            component.setLiveChannelSortMode('server');
            expect(xtreamStore.setLiveSortMode).toHaveBeenLastCalledWith(
                'server'
            );
            expect(localStorage.getItem(sortKey)).toBe('server');
        } finally {
            localStorage.removeItem(sortKey);
        }
    });
});
