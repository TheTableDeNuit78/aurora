import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    OpenedSheetsService,
    PortalCatalogSortMode,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import {
    type PositionsLoadState,
    XtreamPlaylistData,
    XtreamSheetPrefetch,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { PlatformTitlesService } from './platforms/platform-titles.service';
import {
    XTREAM_CATALOG_SORT_STATE,
    XtreamCatalogFacadeService,
} from './xtream-catalog-facade.service';

const PLAYLIST_ONE: XtreamPlaylistData = {
    id: 'playlist-1',
    name: 'Playlist One',
    title: 'Playlist One',
    serverUrl: 'http://localhost:3000',
    username: 'user',
    password: 'secret',
    type: 'xtream',
};

const PLAYLIST_TWO: XtreamPlaylistData = {
    ...PLAYLIST_ONE,
    id: 'playlist-2',
    name: 'Playlist Two',
    title: 'Playlist Two',
};

describe('XtreamCatalogFacadeService', () => {
    const sheetPrefetch = { prefetch: jest.fn() };
    const platformTitles = {
        available: () => true,
        platforms: async () => [{ key: 'netflix', label: 'Netflix', ids: [8] }],
        titles: jest.fn(),
    };
    const platformFilter = signal<{
        key: string;
        ranks: ReadonlyMap<number, number>;
    } | null>(null);
    let service: XtreamCatalogFacadeService;
    const contentType = signal<'live' | 'vod' | 'series'>('vod');
    const selectedCategory = signal<Record<string, unknown> | null>({
        id: 11,
        name: 'Movies',
    });
    const selectedCategoryId = signal<number | null>(11);
    const paginatedContent = signal<Record<string, unknown>[]>([
        { xtream_id: 1, title: 'A' },
    ]);
    const selectedCategoryItems = signal<Record<string, unknown>[]>([
        { xtream_id: 1, title: 'A' },
        { xtream_id: 2, title: 'B' },
    ]);
    const selectedItem = signal<Record<string, unknown> | null>(null);
    const hasMoreContent = signal(false);
    const isPaginatedContentLoading = signal(false);
    const contentSortMode = signal<PortalCatalogSortMode>('date-desc');
    const watchStateFilter = signal<PortalWatchStateFilter>(null);
    const positionsLoadState = signal<PositionsLoadState>('idle');
    const positionsPlaylistId = signal<string | null>(null);
    const currentPlaylist = signal<XtreamPlaylistData | null>(PLAYLIST_ONE);
    const mergeDuplicatesState = signal({ vod: false, series: false });
    const visibleTitles = {
        live: [{ xtream_id: 3 }],
        vod: [{ xtream_id: 1 }],
        series: [{ xtream_id: 7 }],
    };

    const xtreamStore = {
        selectedContentType: contentType,
        getSelectedCategory: selectedCategory,
        selectedCategoryId,
        getPaginatedContent: paginatedContent,
        selectItemsFromSelectedCategory: selectedCategoryItems,
        getVisibleContentByType: () => (type: keyof typeof visibleTitles) =>
            visibleTitles[type],
        selectedItem,
        hasMoreContent,
        isPaginatedContentLoading,
        contentSortMode,
        currentPlaylist,
        watchStateFilter,
        positionsLoadState,
        positionsPlaylistId,
        setWatchStateFilter: jest.fn((value: PortalWatchStateFilter) =>
            watchStateFilter.set(value)
        ),
        loadAllPositions: jest.fn().mockResolvedValue(undefined),
        setCategorySearchTerm: jest.fn(),
        categorySearchTerm: signal('dune'),
        setSelectedItem: jest.fn((item: Record<string, unknown> | null) => {
            selectedItem.set(item);
        }),
        setSelectedCategory: jest.fn((categoryId: number | null) => {
            selectedCategoryId.set(categoryId);
        }),
        mergeDuplicates: mergeDuplicatesState,
        setMergeDuplicates: jest.fn((type: 'vod' | 'series', value: boolean) =>
            mergeDuplicatesState.update((merge) => ({
                ...merge,
                [type]: value,
            }))
        ),
        loadMoreContent: jest.fn(),
        saveCatalogScrollState: jest.fn(),
        consumeCatalogScrollState: jest.fn().mockReturnValue(null),
        setContentSortMode: jest.fn((mode: PortalCatalogSortMode) => {
            contentSortMode.set(mode);
        }),
        hasSeriesProgress: jest.fn().mockReturnValue(false),
        getProgressPercent: jest.fn().mockReturnValue(40),
        seriesPositions: signal(new Map<number, PlaybackPositionData[]>()),
        vodStreams: signal<object[]>([]),
        serialStreams: signal<object[]>([]),
        visibleCount: signal(50),
        platformFilter,
        setPlatformFilter: (next: ReturnType<typeof platformFilter>) =>
            platformFilter.set(next),
    };

    beforeEach(() => {
        localStorage.removeItem('xtream-category-sort-mode');
        contentType.set('vod');
        watchStateFilter.set(null);
        positionsLoadState.set('idle');
        positionsPlaylistId.set(null);
        xtreamStore.setWatchStateFilter.mockClear();
        selectedCategory.set({ id: 11, name: 'Movies' });
        selectedCategoryId.set(11);
        paginatedContent.set([{ xtream_id: 1, title: 'A' }]);
        selectedCategoryItems.set([
            { xtream_id: 1, title: 'A' },
            { xtream_id: 2, title: 'B' },
        ]);
        selectedItem.set(null);
        hasMoreContent.set(false);
        isPaginatedContentLoading.set(false);
        contentSortMode.set('date-desc');
        currentPlaylist.set(PLAYLIST_ONE);
        platformFilter.set(null);

        xtreamStore.loadAllPositions.mockClear();
        xtreamStore.setCategorySearchTerm.mockClear();
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        xtreamStore.loadMoreContent.mockClear();
        xtreamStore.saveCatalogScrollState.mockClear();
        xtreamStore.consumeCatalogScrollState.mockClear();
        xtreamStore.setContentSortMode.mockClear();
        xtreamStore.hasSeriesProgress.mockClear();
        xtreamStore.getProgressPercent.mockClear();

        TestBed.configureTestingModule({
            providers: [
                XtreamCatalogFacadeService,
                {
                    provide: XtreamStore,
                    useValue: xtreamStore,
                },
                { provide: XtreamSheetPrefetch, useValue: sheetPrefetch },
                { provide: PlatformTitlesService, useValue: platformTitles },
            ],
        });

        service = TestBed.inject(XtreamCatalogFacadeService);
    });

    /** Lets TMDB's promises land, then the effects they wake. */
    const settle = async () => {
        for (let turn = 0; turn < 3; turn += 1) {
            await Promise.resolve();
            TestBed.tick();
        }
    };

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): a card of Films or Series asks its sheet ahead; Live, nothing.
    it("asks a film's or a series' sheet ahead, never a channel's", () => {
        sheetPrefetch.prefetch.mockClear();
        service.prefetchItem({ xtream_id: 42, category_id: '5' }, false);
        contentType.set('series');
        service.prefetchItem({ xtream_id: '7' }, true);
        contentType.set('live');
        service.prefetchItem({ xtream_id: 3 }, true);
        contentType.set('vod');
        service.prefetchItem({ title: 'no id' }, true);

        expect(sheetPrefetch.prefetch.mock.calls).toEqual([
            [{ kind: 'vod', id: 42 }, false],
            [{ kind: 'series', id: '7' }, true],
        ]);
    });

    // Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): Films and Series hand
    // their grid the sheets opened on the account shown, each its own kind.
    it("gives each screen its account's opened sheets, none to Live", () => {
        localStorage.clear();
        const sheets = TestBed.inject(OpenedSheetsService);
        sheets.markOpened('playlist-1', 'movie', 1);
        sheets.markOpened('playlist-1', 'series', 7);
        sheets.markOpened('playlist-2', 'movie', 2);
        const ids = () => [...(service.openedIds() ?? [])];

        expect(ids()).toEqual(['1']);
        contentType.set('series');
        expect(ids()).toEqual(['7']);
        contentType.set('live');
        expect(service.openedIds()).toBeNull();
        contentType.set('vod');
        currentPlaylist.set(PLAYLIST_TWO);
        expect(ids()).toEqual(['2']);
        // A sheet opened meanwhile: the grid follows.
        sheets.markOpened('playlist-2', 'movie', 3);
        expect(ids()).toEqual(['2', '3']);
    });

    it('titles a selected category and leaves the every-item title to the view', () => {
        expect(service.selectedCategoryTitle()).toBe('Movies');

        selectedCategoryId.set(null);
        selectedCategory.set({ id: 0, name: '' });

        expect(service.selectedCategoryTitle()).toBeNull();
    });

    it.each(['vod', 'series'] as const)(
        'titles a raw PWA %s category without relying on the desktop shape',
        (type) => {
            contentType.set(type);
            selectedCategory.set({
                category_id: '11',
                category_name: 'Международное кино · Culture & cinéma',
                parent_id: 0,
            });

            expect(service.selectedCategoryTitle()).toBe(
                'Международное кино · Culture & cinéma'
            );
        }
    );

    it('preserves normalized title precedence and the all-items fallback', () => {
        selectedCategory.set({ name: 'Desktop', category_name: 'Provider' });
        expect(service.selectedCategoryTitle()).toBe('Desktop');
        selectedCategory.set({ title: 'Legacy', category_name: 'Provider' });
        expect(service.selectedCategoryTitle()).toBe('Legacy');
        selectedCategoryId.set(null);
        expect(service.selectedCategoryTitle()).toBeNull();
    });

    it('delegates category search to the Xtream store', () => {
        service.setSearchQuery('matrix');

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith(
            'matrix'
        );
    });

    it('tells the page the term its list is filtered by', () => {
        expect(service.searchQuery()).toBe('dune');
    });

    it('exposes store-driven windowed content, hasMore, and category counts', () => {
        expect(service.paginatedContent()).toEqual([
            { xtream_id: 1, title: 'A' },
        ]);
        expect(service.hasMore()).toBe(false);
        expect(service.categoryItemCount()).toBe(2);

        paginatedContent.set([
            { xtream_id: 3, title: 'C' },
            { xtream_id: 4, title: 'D' },
        ]);
        selectedCategoryItems.set([
            { xtream_id: 3, title: 'C' },
            { xtream_id: 4, title: 'D' },
            { xtream_id: 5, title: 'E' },
        ]);
        hasMoreContent.set(true);

        expect(service.paginatedContent()).toEqual([
            { xtream_id: 3, title: 'C' },
            { xtream_id: 4, title: 'D' },
        ]);
        expect(service.hasMore()).toBe(true);
        expect(service.categoryItemCount()).toBe(3);
    });

    // 5-FILMS-F3: the very array the store keeps, by which the showcase knows
    // that the catalogue changed.
    it("hands the page the account's titles of the screen shown", () => {
        expect(service.catalogTitles()).toBe(visibleTitles.vod);
        contentType.set('series');
        expect(service.catalogTitles()).toBe(visibleTitles.series);
    });

    it('delegates loadMore and the scroll-position handoff to the store', () => {
        service.loadMore();
        expect(xtreamStore.loadMoreContent).toHaveBeenCalledTimes(1);

        service.saveScrollPosition(420);
        expect(xtreamStore.saveCatalogScrollState).toHaveBeenCalledWith(420);

        xtreamStore.consumeCatalogScrollState.mockReturnValueOnce(420);
        expect(service.consumeSavedScrollPosition()).toBe(420);
        expect(service.consumeSavedScrollPosition()).toBeNull();

        // In-memory appends never surface async tail states.
        expect(service.isAppending()).toBe(false);
        expect(service.appendError()).toBe(false);
    });

    // Idea 65: TMDB's titles come in parts, the page's own load and error
    // states say so, and the platform's order leaves no sort to choose.
    it('tells the page a platform on its way, its failure, and lets it go for an order asked', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        platformTitles.titles.mockRejectedValue(new Error('429'));
        TestBed.tick();
        await settle();

        service.platforms.choose('netflix');
        expect(service.contentSortMode()).toBeNull();
        expect(service.isAppending()).toBe(true);
        expect(service.isPaginatedContentLoading()).toBe(false);
        selectedCategoryItems.set([]);
        expect(service.isAppending()).toBe(false);
        expect(service.isPaginatedContentLoading()).toBe(true);

        await settle();
        expect(service.isPaginatedContentLoading()).toBe(false);
        expect(service.contentError()).toBe(true);
        service.retryContent();
        expect(service.contentError()).toBe(false);
        await settle();
        selectedCategoryItems.set([{ xtream_id: 1, title: 'A' }]);
        expect(service.appendError()).toBe(true);
        service.retryAppend();
        expect(service.appendError()).toBe(false);
        expect(platformTitles.titles).toHaveBeenCalledTimes(3);

        // Back from a sheet, the platform stays; « Nouveautés » drops it.
        service.initialize('42');
        expect(service.platforms.chosen()?.key).toBe('netflix');
        history.replaceState({ [XTREAM_CATALOG_SORT_STATE]: 'date-desc' }, '');
        service.initialize('42');
        expect(platformFilter()).toBeNull();
        expect(service.contentSortMode()).toBe('date-desc');
        history.replaceState(null, '');
    });

    // APK-MOBILE.md, 4.46: the phone app keeps what narrows the list, and
    // gives it back to the page opened after Android closed it.
    it('says what narrows its list, and takes it back without writing an order of the user’s', async () => {
        platformTitles.titles.mockResolvedValue({ titles: [], more: false });
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        service.initialize('42');
        const whole = { sort: 'name-asc', watch: null, platform: null };
        expect(service.refinements()).toEqual(whole);

        const kept = {
            sort: 'rating-desc',
            watch: 'unwatched',
            platform: 'netflix',
        } as const;
        service.restoreRefinements(kept);
        expect(service.refinements()).toEqual(kept);
        TestBed.tick();
        await settle();
        expect(service.platforms.chosen()?.key).toBe('netflix');
        expect(service.refinements()).toEqual(kept);
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'name-asc'
        );

        // Written by an older version: an order it does not know is ignored.
        service.restoreRefinements({ ...kept, sort: 'oops' as 'name-asc' });
        expect(service.refinements().sort).toBe('rating-desc');
        localStorage.removeItem('xtream-category-sort-mode');
    });

    it("reads each screen's « Sans doublons » back on each catalog entry (C61 2 B)", () => {
        localStorage.setItem('aurora-catalog-merge-duplicates-vod', '1');
        try {
            service.initialize('11');
            expect(xtreamStore.setMergeDuplicates).toHaveBeenCalledWith(
                'vod',
                true
            );
            expect(service.mergeDuplicates.enabled()).toBe(true);
            service.mergeDuplicates.setEnabled(false);
            expect(
                localStorage.getItem('aurora-catalog-merge-duplicates-vod')
            ).toBe('0');
        } finally {
            localStorage.removeItem('aurora-catalog-merge-duplicates-vod');
            mergeDuplicatesState.set({ vod: false, series: false });
        }
    });

    it('hides a card from the screen shown and offers nothing on Live (C73 B)', () => {
        try {
            expect(service.hiddenTitles.supported()).toBe(true);
            expect(service.hiddenTitles.hide({ title: 'Dune' })).toEqual({
                type: 'vod',
                name: 'Dune',
            });
            expect(service.hiddenTitles.count()).toBe(1);
            expect(
                JSON.parse(localStorage.getItem('aurora-hidden-titles') ?? '')
            ).toEqual([{ type: 'vod', name: 'Dune', at: expect.any(Number) }]);
            contentType.set('live');
            expect(service.hiddenTitles.supported()).toBe(false);
            expect(service.hiddenTitles.count()).toBe(0);
        } finally {
            localStorage.removeItem('aurora-hidden-titles');
            contentType.set('vod');
        }
    });

    it('restores saved sort mode, sets the selected category, and refreshes positions on each catalog entry', () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');

        service.initialize('42');
        service.initialize('77');

        expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith('name-asc');
        expect(xtreamStore.setSelectedCategory).toHaveBeenLastCalledWith(77);
        expect(xtreamStore.loadAllPositions).toHaveBeenCalledTimes(2);
        expect(xtreamStore.loadAllPositions).toHaveBeenCalledWith('playlist-1');

        currentPlaylist.set(PLAYLIST_TWO);
        service.initialize('88');

        expect(xtreamStore.loadAllPositions).toHaveBeenCalledTimes(3);
        expect(xtreamStore.loadAllPositions).toHaveBeenLastCalledWith(
            'playlist-2'
        );
    });

    it('sorts by the order « Nouveautés » asked for once, for this visit only: never written, gone at the next entry (3R-NOUVEAUTES-ECRAN)', () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        history.replaceState(
            { navigationId: 4, [XTREAM_CATALOG_SORT_STATE]: 'date-desc' },
            ''
        );
        try {
            service.initialize('42');

            expect(xtreamStore.setContentSortMode).toHaveBeenCalledTimes(1);
            expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith(
                'date-desc'
            );
            expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
                'name-asc'
            );
            // Taken out of the entry, the router's own keys kept: Back from
            // a sheet keeps the order chosen since.
            expect(history.state).toEqual({ navigationId: 4 });

            service.initialize('77');
            expect(xtreamStore.setContentSortMode).toHaveBeenLastCalledWith(
                'name-asc'
            );

            // An order it does not know is ignored.
            history.replaceState({ [XTREAM_CATALOG_SORT_STATE]: 'oops' }, '');
            xtreamStore.setContentSortMode.mockClear();
            service.initialize('78');
            expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith(
                'name-asc'
            );
        } finally {
            history.replaceState(null, '');
            localStorage.removeItem('xtream-category-sort-mode');
        }
    });

    it('exposes Movies-only capability and normalizes its filter and readiness by source', () => {
        expect(service.supportsWatchStateFilter).toBe(true);
        service.setWatchStateFilter('watched');
        expect(service.watchStateFilter()).toBe('watched');
        positionsPlaylistId.set('playlist-1');
        positionsLoadState.set('ready');
        expect(service.watchFilterLoadState()).toBe('ready');
        // Read again, the page is told nothing: its grid stays.
        positionsLoadState.set('refreshing');
        expect(service.watchFilterLoadState()).toBe('ready');
        currentPlaylist.set(PLAYLIST_TWO);
        expect(service.watchFilterLoadState()).toBe('idle');
        positionsPlaylistId.set('playlist-2');
        positionsLoadState.set('error');
        expect(service.watchFilterLoadState()).toBe('error');
        contentType.set('series');
        expect(service.supportsWatchStateFilter).toBe(false);
        expect(service.watchStateFilter()).toBeNull();
        expect(service.watchFilterLoadState()).toBe('idle');
        service.setWatchStateFilter('unwatched');
        expect(xtreamStore.setWatchStateFilter).toHaveBeenCalledTimes(1);
        contentType.set('live');
        expect(service.supportsWatchStateFilter).toBe(false);
    });

    it('retries only the current source and handles rejected position reads', async () => {
        xtreamStore.loadAllPositions.mockRejectedValueOnce(
            new Error('read failed')
        );
        service.retryWatchFilterPositions();
        await Promise.resolve();
        await Promise.resolve();
        expect(xtreamStore.loadAllPositions).toHaveBeenCalledWith('playlist-1');
        currentPlaylist.set(PLAYLIST_TWO);
        service.retryWatchFilterPositions();
        expect(xtreamStore.loadAllPositions).toHaveBeenLastCalledWith(
            'playlist-2'
        );
        xtreamStore.loadAllPositions.mockClear();
        service.setWatchStateFilter('watched');
        service.setContentSortMode('name-asc');
        service.loadMore();
        expect(xtreamStore.loadAllPositions).not.toHaveBeenCalled();
    });

    it('persists sort mode changes and delegates them to the store', () => {
        service.setContentSortMode('name-desc');

        expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith(
            'name-desc'
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'name-desc'
        );
    });

    it('keeps rating sort modes out of live content', () => {
        contentSortMode.set('rating-desc');
        contentType.set('live');

        expect(service.supportsRatingSort).toBe(false);
        expect(service.contentSortMode()).toBe('date-desc');

        service.setContentSortMode('rating-asc');

        expect(xtreamStore.setContentSortMode).not.toHaveBeenCalled();
        expect(localStorage.getItem('xtream-category-sort-mode')).toBeNull();

        contentType.set('vod');

        expect(service.supportsRatingSort).toBe(true);
        expect(service.contentSortMode()).toBe('rating-desc');

        service.setContentSortMode('rating-asc');

        expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith(
            'rating-asc'
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'rating-asc'
        );
    });

    it('does not restore saved rating sort modes for live content', () => {
        contentType.set('live');
        localStorage.setItem('xtream-category-sort-mode', 'rating-desc');

        service.initialize('42');

        expect(xtreamStore.setContentSortMode).not.toHaveBeenCalled();
        expect(service.contentSortMode()).toBe('date-desc');
    });

    it('exposes the rating sort only for VOD and series content', () => {
        expect(service.supportsRatingSort).toBe(true);

        contentType.set('series');

        expect(service.supportsRatingSort).toBe(true);

        contentType.set('live');

        expect(service.supportsRatingSort).toBe(false);

        service.setContentSortMode('rating-desc');

        expect(xtreamStore.setContentSortMode).not.toHaveBeenCalled();
    });

    it('maps movie progress and series episode rows onto one watch state', () => {
        xtreamStore.getProgressPercent.mockReturnValue(40);
        expect(service.getItemProgress({ xtream_id: 1 })).toEqual({
            progress: 40,
            watchState: 'in-progress',
        });

        xtreamStore.getProgressPercent.mockReturnValue(95);
        expect(service.getItemProgress({ xtream_id: 1 })).toEqual({
            progress: 95,
            watchState: 'watched',
        });

        xtreamStore.getProgressPercent.mockReturnValue(0);
        expect(service.getItemProgress({ xtream_id: 1 })).toEqual({
            progress: 0,
            watchState: 'unwatched',
        });

        // A series card only knows that some episode was started; the
        // catalog list cannot tell whether every episode is done.
        contentType.set('series');
        xtreamStore.hasSeriesProgress.mockReturnValue(true);
        expect(service.getItemProgress({ series_id: 7 })).toEqual({
            watchState: 'in-progress',
        });
        xtreamStore.hasSeriesProgress.mockReturnValue(false);
        expect(service.getItemProgress({ series_id: 7 })).toEqual({
            watchState: 'unwatched',
        });
    });

    // The old Series card's badge (T7b, series.md): the episode played last.
    it("gives a started series the old card's badge, from its episode played last", () => {
        contentType.set('series');
        xtreamStore.hasSeriesProgress.mockReturnValue(true);
        xtreamStore.seriesPositions.set(
            new Map([
                [
                    7,
                    [
                        {
                            contentXtreamId: 70,
                            contentType: 'episode',
                            seriesXtreamId: 7,
                            seasonNumber: 2,
                            episodeNumber: 6,
                            positionSeconds: 300,
                            durationSeconds: 2400,
                        },
                    ],
                ],
            ])
        );
        try {
            expect(service.getItemProgress({ series_id: 7 })).toEqual({
                watchState: 'in-progress',
                seriesBadge: { kind: 'episode', code: 'S02E06' },
            });
            // Another series, never played: no badge at all.
            expect(service.getItemProgress({ series_id: 8 })).toEqual({
                watchState: 'in-progress',
            });
        } finally {
            xtreamStore.seriesPositions.set(new Map());
        }
    });
});
