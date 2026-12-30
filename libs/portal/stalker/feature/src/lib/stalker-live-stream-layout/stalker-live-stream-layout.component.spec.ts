import { EventEmitter, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { PortalEmptyStateComponent } from '@iptvnator/portal/shared/ui';
import { LIVE_EPG_PANEL_STATE_STORAGE_KEY } from '@iptvnator/portal/shared/util';
import {
    ACTIVE_EPG_FALLBACK_SIZE,
    StalkerStore,
} from '@iptvnator/portal/stalker/data-access';
import { EpgListViewComponent, EpgTimelineComponent } from '@iptvnator/ui/epg';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    ChannelListItemComponent,
    EpgMappingDialogComponent,
    ResizableDirective,
} from '@iptvnator/ui/components';
import { MockPipe } from 'ng-mocks';
import { of, Subject } from 'rxjs';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    ElectronBridgeApi,
    ElectronBridgeEpgMapping,
    EpgItem,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { MatDialog } from '@angular/material/dialog';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    LivePlayerPhoneDirective,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';
import { registerStalkerLiveOverviewCases } from './testing/stalker-live-overview-cases';
import {
    StubChannelListItemComponent,
    StubEpgTimelineComponent,
    liveCategoriesPopoverProvider,
    StubPortalEmptyStateComponent,
    StubResizableDirective,
    StubWebPlayerViewComponent,
} from './stalker-live-stream-layout.spec-stubs';

/** Installs an intentionally partial Electron bridge double. */
function installElectronBridge(bridge: Partial<ElectronBridgeApi>): void {
    window.electron = bridge as ElectronBridgeApi;
}

describe('StalkerLiveStreamLayoutComponent', () => {
    let fixture: ComponentFixture<StalkerLiveStreamLayoutComponent>;
    let component: StalkerLiveStreamLayoutComponent;
    let fetchChannelEpg: jest.Mock;
    let ensureBulkItvEpg: jest.Mock;
    let resolveItvPlayback: jest.Mock;

    const playlist = signal({
        _id: 'playlist-1',
        title: 'Demo Stalker',
    });
    const selectedCategoryId = signal<string | null>('1001');
    const searchPhrase = signal('');
    const defaultItvChannels = () => [
        {
            id: '10001',
            cmd: 'ffrt4://itv/10001',
            name: 'Alpha TV',
            o_name: 'Alpha TV',
            logo: 'alpha.png',
        },
        {
            id: '10002',
            cmd: 'ffrt4://itv/10002',
            name: 'Beta TV',
            o_name: 'Beta TV',
            logo: 'beta.png',
        },
    ];
    const itvChannels = signal(defaultItvChannels());
    const selectedItvId = signal<string | undefined>('10001');
    const selectedItem = signal<
        ReturnType<typeof defaultItvChannels>[number] | null
    >(itvChannels()[0]);
    const selectedItvEpgPrograms = signal<EpgProgram[]>([]);
    const bulkItvEpgByChannel = signal<Record<string, EpgProgram[]>>({});
    const bulkItvEpgLoaded = signal(false);
    const bulkItvEpgPlaylistId = signal<string | null>(null);
    const bulkItvEpgPeriodHours = signal<number | null>(null);
    const isLoadingBulkItvEpg = signal(false);
    const hasMoreChannels = signal(false);
    const page = signal(0);
    const itvFullListActive = signal(false);
    const itvFullListLoading = signal(false);
    const itvFullListProgress = signal<{
        loaded: number;
        total: number;
    } | null>(null);
    const itvFullChannelList = signal(itvChannels().slice(0, 0));
    const itvSelectedCategoryFromCache = signal(false);
    const isPaginatedContentLoading = signal(false);

    const stalkerStore = {
        getSelectedCategoryLabel: signal({ name: 'News', labelKey: null }),
        itvChannels,
        searchPhrase,
        hasMoreChannels,
        itvFullListActive,
        itvFullListLoading,
        itvFullListProgress,
        itvFullChannelList,
        itvSelectedCategoryFromCache,
        isPaginatedContentLoading,
        preloadItvChannels: jest.fn(),
        refreshItvChannels: jest.fn().mockResolvedValue(undefined),
        selectedItvId,
        currentPlaylist: playlist,
        selectedItvEpgPrograms,
        bulkItvEpgByChannel,
        bulkItvEpgLoaded,
        bulkItvEpgPlaylistId,
        bulkItvEpgPeriodHours,
        isLoadingBulkItvEpg,
        selectedCategoryId,
        selectedItem,
        selectedContentType: signal<'itv' | 'vod' | 'series'>('itv'),
        page,
        setItvChannels: jest.fn(),
        setPage: jest.fn(),
        setSelectedItem: jest.fn((item) => {
            selectedItem.set(item);
            selectedItvId.set(String(item.id));
            selectedItvEpgPrograms.set(
                bulkItvEpgByChannel()[String(item.id)] ?? []
            );
        }),
        clearSelectedItem: jest.fn(() => {
            selectedItem.set(null);
            selectedItvId.set(undefined);
        }),
        resolveItvPlayback: jest.fn(),
        fetchChannelEpg: jest.fn(),
        ensureBulkItvEpg: jest.fn(),
        applyMappedItvEpg: jest.fn().mockResolvedValue(undefined),
        hasItvEpgMappingOverride: jest.fn((_id: string | number) => false),
        clearBulkItvEpgCache: jest.fn(() => {
            bulkItvEpgByChannel.set({});
            bulkItvEpgLoaded.set(false);
            bulkItvEpgPlaylistId.set(null);
            bulkItvEpgPeriodHours.set(null);
            selectedItvEpgPrograms.set([]);
        }),
        addToFavorites: jest.fn(),
        removeFromFavorites: jest.fn(),
    };

    const playlistService = {
        getPortalFavorites: jest.fn(() => of([])),
    };
    const settingsStore = {
        resolvedEpgViewMode: signal<'timeline' | 'list'>('timeline'),
        resolvedEpgOffsetMinutes: signal(0),
    };
    const originalElectron = window.electron;

    beforeEach(async () => {
        // The store mock is module-scoped: reset so a failed test can't leak
        // 'list' into siblings.
        settingsStore.resolvedEpgViewMode.set('timeline');
        playlist.set({ _id: 'playlist-1', title: 'Demo Stalker' });
        installElectronBridge({
            platform: 'darwin',
            setUserAgent: jest.fn().mockResolvedValue(true),
        });

        fetchChannelEpg = stalkerStore.fetchChannelEpg;
        ensureBulkItvEpg = stalkerStore.ensureBulkItvEpg;
        resolveItvPlayback = stalkerStore.resolveItvPlayback;

        itvChannels.set(defaultItvChannels());
        selectedCategoryId.set('1001');
        searchPhrase.set('');
        stalkerStore.selectedContentType.set('itv');
        selectedItvId.set('10001');
        selectedItem.set(itvChannels()[0]);
        selectedItvEpgPrograms.set([]);
        bulkItvEpgByChannel.set({});
        bulkItvEpgLoaded.set(false);
        bulkItvEpgPlaylistId.set(null);
        bulkItvEpgPeriodHours.set(null);
        isLoadingBulkItvEpg.set(false);
        hasMoreChannels.set(false);
        page.set(0);
        itvFullListActive.set(false);
        itvFullListLoading.set(false);
        itvFullListProgress.set(null);
        itvFullChannelList.set([]);
        itvSelectedCategoryFromCache.set(false);
        isPaginatedContentLoading.set(false);
        stalkerStore.preloadItvChannels.mockClear();
        localStorage.removeItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY);

        resolveItvPlayback.mockReset();
        resolveItvPlayback.mockResolvedValue({
            streamUrl: 'https://example.com/alpha.m3u8',
        });
        fetchChannelEpg.mockReset();
        fetchChannelEpg.mockResolvedValue([]);
        // mockReset drops the implementation; undefined reads as "unmapped".
        stalkerStore.hasItvEpgMappingOverride.mockReset();
        ensureBulkItvEpg.mockReset();
        mockBulkEpg({
            '10001': [buildProgram('10001', 'Current Show')],
            '10002': [buildProgram('10002', 'Next Channel Show')],
        });
        stalkerStore.setItvChannels.mockClear();
        stalkerStore.setPage.mockReset();
        stalkerStore.setPage.mockImplementation((nextPage: number) => {
            if (page() === nextPage) {
                return;
            }

            page.set(nextPage);
        });
        stalkerStore.setSelectedItem.mockClear();
        stalkerStore.clearSelectedItem.mockClear();
        stalkerStore.clearBulkItvEpgCache.mockClear();

        await TestBed.configureTestingModule({
            imports: [StalkerLiveStreamLayoutComponent, NoopAnimationsModule],
            providers: [
                { provide: StalkerStore, useValue: stalkerStore },
                liveCategoriesPopoverProvider,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsProviderEpg() {
                            return Boolean(window.electron);
                        },
                        get isElectron() {
                            return Boolean(window.electron);
                        },
                        get supportsEpgMapping() {
                            return Boolean(window.electron);
                        },
                    },
                },
                { provide: PlaylistsService, useValue: playlistService },
                { provide: SettingsStore, useValue: settingsStore },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((value: string) => value),
                        // The real TranslatePipe (used by child components
                        // that aren't stubbed) needs these members too.
                        get: jest.fn((value: string) => of(value)),
                        stream: jest.fn((value: string) => of(value)),
                        onTranslationChange: new EventEmitter(),
                        onLangChange: new EventEmitter(),
                        onDefaultLangChange: new EventEmitter(),
                    },
                },
                {
                    provide: MatSnackBar,
                    useValue: {
                        open: jest.fn(),
                    },
                },
                {
                    provide: MatDialog,
                    useValue: {
                        open: jest.fn(),
                    },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        supportsEpgMapping: false,
                        getEpgMapping: jest.fn().mockResolvedValue(null),
                        getEpgMappingsBatch: jest.fn().mockResolvedValue(null),
                    },
                },
            ],
        })
            .overrideComponent(StalkerLiveStreamLayoutComponent, {
                remove: {
                    imports: [
                        ChannelListItemComponent,
                        EpgListViewComponent,
                        EpgTimelineComponent,
                        PortalEmptyStateComponent,
                        ResizableDirective,
                        TranslatePipe,
                        WebPlayerViewComponent,
                    ],
                },
                add: {
                    imports: [
                        StubChannelListItemComponent,
                        StubEpgTimelineComponent,
                        StubPortalEmptyStateComponent,
                        StubResizableDirective,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                        StubWebPlayerViewComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        fixture?.destroy();
        localStorage.removeItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY);
        window.electron = originalElectron;
    });

    it('renders the controlled epg list and removes the load-more button', () => {
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.load-more-epg')
        ).toBeNull();
    });

    it('swaps the timeline for the list view when epgViewMode is "list"', () => {
        settingsStore.resolvedEpgViewMode.set('list');

        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-epg-list-view')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).toBeNull();
        // Taller inline panel for the list view (see _portal-layout.scss).
        expect(
            fixture.nativeElement
                .querySelector('.epg')
                ?.classList.contains('epg--list')
        ).toBe(true);

        settingsStore.resolvedEpgViewMode.set('timeline'); // restore for sibling tests
    });

    it('does not request or render EPG without a portal transport', async () => {
        fixture.destroy();
        // This spec's runtime stub derives every flag from window.electron,
        // so clearing it removes the portal transport. The browser PWA has
        // one: see the provider-only test in the epg-races spec.
        window.electron = undefined as unknown as typeof window.electron;

        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;

        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(ensureBulkItvEpg).not.toHaveBeenCalled();
        expect(fetchChannelEpg).not.toHaveBeenCalled();
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.epg')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).toBeNull();
        const channelRows = fixture.debugElement.queryAll(
            By.directive(StubChannelListItemComponent)
        );
        expect(channelRows).not.toHaveLength(0);
        expect(
            channelRows.every(
                (row) =>
                    !(
                        row.componentInstance as StubChannelListItemComponent
                    ).showEpg()
            )
        ).toBe(true);
        expect(
            channelRows.every(
                (row) =>
                    !(
                        row.componentInstance as StubChannelListItemComponent
                    ).showDetailsContextMenu()
            )
        ).toBe(true);
    });

    it('renders every live row with its EPG and details menu — Aurora has no radio rows', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): the compact
        // no-EPG radio density is gone, so in Electron every row keeps both.
        fixture.detectChanges();

        const channelRows = fixture.debugElement.queryAll(
            By.directive(StubChannelListItemComponent)
        );
        expect(channelRows).toHaveLength(2);
        expect(
            channelRows.every((row) =>
                (
                    row.componentInstance as StubChannelListItemComponent
                ).showEpg()
            )
        ).toBe(true);
        expect(
            channelRows.every((row) =>
                (
                    row.componentInstance as StubChannelListItemComponent
                ).showDetailsContextMenu()
            )
        ).toBe(true);
    });

    it('restores the collapsed live EPG panel state after embedded playback starts', async () => {
        fixture.destroy();
        localStorage.setItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY, 'collapsed');

        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.isLiveEpgPanelCollapsed()).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('.epg')
                .classList.contains('epg-collapsed')
        ).toBe(true);

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(timeline.collapsed()).toBe(true);
    });

    it('persists live EPG panel toggle changes', () => {
        component.onLiveEpgPanelCollapsedChange(true);

        expect(component.isLiveEpgPanelCollapsed()).toBe(true);
        expect(localStorage.getItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY)).toBe(
            'collapsed'
        );

        component.onLiveEpgPanelCollapsedChange(false);

        expect(localStorage.getItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY)).toBe(
            'expanded'
        );
    });

    it('reuses a pending playback resolution when the same channel is activated again', async () => {
        // Every click plays in the app, and clicks on the same row in quick
        // succession share a single portal resolution.
        let resolvePlayback!: (value: { streamUrl: string }) => void;
        resolveItvPlayback.mockReturnValue(
            new Promise((resolve) => {
                resolvePlayback = resolve;
            })
        );

        const firstClick = component.playChannel(itvChannels()[0]);
        const secondClick = component.playChannel(itvChannels()[0]);
        const thirdClick = component.playChannel(itvChannels()[0]);

        expect(resolveItvPlayback).toHaveBeenCalledTimes(1);

        resolvePlayback({
            streamUrl: 'https://example.com/alpha.m3u8',
        });
        await Promise.all([firstClick, secondClick, thirdClick]);

        expect(component.streamUrl()).toBe('https://example.com/alpha.m3u8');
    });

    it('does not attach a dangling finally cleanup to failed playback resolution', async () => {
        const playbackError = new Error('nothing_to_play');
        const playbackPromise = Promise.reject(playbackError);
        const finallySpy = jest.spyOn(playbackPromise, 'finally');
        resolveItvPlayback.mockReturnValue(playbackPromise);

        await component.playChannel(itvChannels()[0]);

        expect(finallySpy).not.toHaveBeenCalled();
    });

    // 3R-TELECOMMANDE-SUPPRIMER-F5 (Hugo #1018: « La télécommande,
    // supprime-la »): the old bridge left on window.electron is a tripwire.
    it('neither listens to a remote control nor tells one what plays', async () => {
        fixture.destroy();
        const updateRemoteControlStatus = jest.fn();
        const onChannelChange = jest.fn(() => jest.fn());
        const onRemoteControlCommand = jest.fn(() => jest.fn());
        // Its three methods are no longer in the bridge's type.
        installElectronBridge({
            platform: 'darwin',
            setUserAgent: jest.fn().mockResolvedValue(true),
            ...({
                updateRemoteControlStatus,
                onChannelChange,
                onRemoteControlCommand,
            } as unknown as Partial<ElectronBridgeApi>),
        });
        resolveItvPlayback.mockResolvedValue({
            streamUrl: 'https://example.com/alpha.m3u8',
        });

        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        await component.playChannel(itvChannels()[0]);
        fixture.detectChanges();
        expect(component.streamUrl()).toBe('https://example.com/alpha.m3u8');
        fixture.destroy();

        expect(updateRemoteControlStatus).not.toHaveBeenCalled();
        expect(onChannelChange).not.toHaveBeenCalled();
        expect(onRemoteControlCommand).not.toHaveBeenCalled();
    });

    it('plays the next channel in the app from the player’s « suivant »', async () => {
        selectedItem.set(itvChannels()[0]);
        selectedItvId.set('10001');
        resolveItvPlayback.mockResolvedValue({
            streamUrl: 'https://example.com/beta.m3u8',
        });

        expect(component.canZap()).toBe(true);
        const { o_name, name } = itvChannels()[1];
        expect(component.zapTarget('next')).toEqual({ name: o_name || name });
        expect(component.zapChannel('next')).toBe(true);
        await fixture.whenStable();

        expect(selectedItem()?.id).toBe('10002');
        expect(component.streamUrl()).toBe('https://example.com/beta.m3u8');
    });

    it('provides the current EPG program to the timeline collapsed summary', async () => {
        fixture.detectChanges();
        await fixture.whenStable();

        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        fixture.detectChanges();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(timeline.summary()?.title).toBe('Current Show');
    });

    it('does not reset live channels when loading the next lazy page', async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 120));

        page.set(0);
        hasMoreChannels.set(true);
        stalkerStore.setItvChannels.mockClear();
        stalkerStore.setPage.mockClear();

        component.loadMore();
        await fixture.whenStable();

        expect(page()).toBe(1);
        expect(stalkerStore.setPage).toHaveBeenCalledWith(1);
        expect(stalkerStore.setItvChannels).not.toHaveBeenCalled();
    });

    it('windows the rendered list in full-list mode while search covers everything', () => {
        const initialChannels = itvChannels();
        try {
            const full = Array.from({ length: 250 }, (_, index) => ({
                id: `ch-${index}`,
                cmd: `ffrt4://itv/${index}`,
                name: index === 249 ? 'Needle TV' : `Channel ${index}`,
                o_name: index === 249 ? 'Needle TV' : `Channel ${index}`,
                logo: '',
            }));
            itvFullListActive.set(true);
            itvSelectedCategoryFromCache.set(true);
            itvChannels.set(full);
            itvFullChannelList.set(full);
            fixture.detectChanges();

            // Only the first render window hits the DOM…
            expect(component.visibleChannels()).toHaveLength(100);
            // …but the header count reflects the whole list.
            expect(component.totalChannelCount()).toBe(250);
            expect(component.hasMoreItems()).toBe(true);

            stalkerStore.setPage.mockClear();
            component.loadMore();

            // Scrolling extends the window from memory without portal paging.
            expect(component.visibleChannels()).toHaveLength(200);
            expect(stalkerStore.setPage).not.toHaveBeenCalled();

            // Regression: search matches channels far beyond the first page.
            searchPhrase.set('needle');
            fixture.detectChanges();
            expect(
                component.visibleChannels().map((channel) => channel.name)
            ).toEqual(['Needle TV']);
        } finally {
            itvChannels.set(initialChannels);
        }
    });

    it('excludes other categories from full-list search', () => {
        // The current category (itvChannels) has only 'Alpha TV'/'Beta TV', but
        // the portal's full list contains a News channel in another genre.
        itvFullListActive.set(true);
        itvFullChannelList.set([
            ...defaultItvChannels(),
            {
                id: '55',
                cmd: 'ffrt4://itv/55',
                name: 'CNN International',
                o_name: 'CNN International',
                logo: '',
            },
        ]);
        searchPhrase.set('cnn');
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual([]);
    });

    it('includes paged censored-category channels in full-list search results', () => {
        // The adult category's channels come from the legacy paged flow and
        // are intentionally absent from the full-list cache — searching for a
        // currently visible channel must still find it within this category.
        itvFullListActive.set(true);
        itvSelectedCategoryFromCache.set(false);
        itvChannels.set([
            {
                id: 'adult-1',
                cmd: 'ffrt4://itv/adult-1',
                name: 'Erox HD',
                o_name: 'Erox HD',
                logo: '',
            },
        ]);
        itvFullChannelList.set(defaultItvChannels());
        searchPhrase.set('erox');
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Erox HD']);

        // A cache hit in another category must not leak into this category.
        searchPhrase.set('alpha');
        fixture.detectChanges();
        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual([]);
    });

    it.each([true, false])(
        'grows the render window for a channel outside it (cached=%s)',
        async (cached) => {
            const full = Array.from({ length: 250 }, (_, index) => ({
                id: `ch-${index}`,
                cmd: `ffrt4://itv/${index}`,
                name: `Channel ${index}`,
                o_name: `Channel ${index}`,
                logo: '',
            }));
            itvFullListActive.set(true);
            itvSelectedCategoryFromCache.set(cached);
            itvChannels.set(full);
            itvFullChannelList.set(cached ? full : []);
            searchPhrase.set('channel');
            fixture.detectChanges();

            expect(component.visibleChannels()).toHaveLength(100);

            // Selecting channel index 150 (outside the 100-item window) must grow
            // the window so it is rendered and can be highlighted/scrolled to.
            await component.playChannel(full[150]);
            fixture.detectChanges();

            expect(component.visibleChannels().length).toBeGreaterThan(150);
            expect(
                component
                    .visibleChannels()
                    .some((channel) => channel.id === 'ch-150')
            ).toBe(true);
        }
    );

    it('does not clear cached channels when switching category in full-list mode', async () => {
        // Regression: the category-change reset effect used to setItvChannels([])
        // unconditionally, clobbering the list the content loader had just
        // served synchronously from the full-list cache — leaving the sidebar
        // stuck on an infinite skeleton for every category after the first.
        itvFullListActive.set(true);
        itvSelectedCategoryFromCache.set(true);
        fixture.detectChanges();
        await fixture.whenStable();

        stalkerStore.setItvChannels.mockClear();
        selectedCategoryId.set('42');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(stalkerStore.setItvChannels).not.toHaveBeenCalled();
    });

    it('still clears channels on category change when the full list is not active', async () => {
        itvFullListActive.set(false);
        fixture.detectChanges();
        await fixture.whenStable();

        stalkerStore.setItvChannels.mockClear();
        selectedCategoryId.set('99');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(stalkerStore.setItvChannels).toHaveBeenCalledWith([]);
    });

    it('keeps the player and the playing channel EPG fallback when the category changes', async () => {
        // A category click in the shell sidebar only re-filters the channel
        // list — the selected channel keeps playing (Xtream live / M3U group
        // parity). The category-change reset effect used to wipe the short-EPG
        // fallback of that unchanged channel too, so on portals whose bulk
        // guide lacks the current programme the panel lost "now" until the
        // next channel switch.
        mockFutureOnlyBulkEpg();

        fixture.detectChanges();
        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.currentProgram()?.title).toBe('Now 10001');

        selectedCategoryId.set('42');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.streamUrl()).toBe('https://example.com/alpha.m3u8');
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
        expect(component.currentProgram()?.title).toBe('Now 10001');
        expect(
            component.activeEpgPrograms().map((program) => program.title)
        ).toEqual(['Now 10001', 'Future Show']);
        expect(component.isLoadingFallbackEpg()).toBe(false);
    });

    it('lets an in-flight EPG fallback load of the playing channel finish across a category switch', async () => {
        // The played channel is deliberately absent from the rendered list and
        // the listed channel has a current programme, so the row preview queue
        // never calls fetchChannelEpg — the single call below is the panel's.
        itvChannels.set([defaultItvChannels()[1]]);
        mockBulkEpg({
            '10001': [buildFutureProgram('10001', 'Future Show')],
            '10002': [buildProgram('10002', 'Beta Now')],
        });
        let resolvePanelFallback: ((items: EpgItem[]) => void) | undefined;
        fetchChannelEpg.mockImplementation(
            () =>
                new Promise<EpgItem[]>((resolve) => {
                    resolvePanelFallback = resolve;
                })
        );

        fixture.detectChanges();
        await component.playChannel(defaultItvChannels()[0]);
        await fixture.whenStable();

        expect(fetchChannelEpg).toHaveBeenCalledTimes(1);
        expect(fetchChannelEpg).toHaveBeenCalledWith(
            '10001',
            ACTIVE_EPG_FALLBACK_SIZE
        );
        expect(component.isLoadingFallbackEpg()).toBe(true);

        // Category switch while the short-EPG request is still on the wire.
        selectedCategoryId.set('42');
        fixture.detectChanges();
        await fixture.whenStable();

        resolvePanelFallback?.([buildEpgItem('10001', 'Now 10001')]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.currentProgram()?.title).toBe('Now 10001');
        expect(component.isLoadingFallbackEpg()).toBe(false);
    });

    it('drops the EPG fallback and its loading state when the view leaves ITV', async () => {
        // The route session clears the selection when the section changes;
        // the layout must not carry an ITV fallback or a stuck loading flag
        // into the next view.
        itvChannels.set([defaultItvChannels()[1]]);
        mockBulkEpg({
            '10001': [buildFutureProgram('10001', 'Future Show')],
            '10002': [buildProgram('10002', 'Beta Now')],
        });
        // A short-EPG request that never answers — the view leaves ITV first.
        fetchChannelEpg.mockImplementation(
            () => new Promise<EpgItem[]>(() => undefined)
        );

        fixture.detectChanges();
        await component.playChannel(defaultItvChannels()[0]);
        await fixture.whenStable();

        expect(component.isLoadingFallbackEpg()).toBe(true);

        stalkerStore.selectedContentType.set('vod');
        selectedCategoryId.set(null);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.fallbackEpgPrograms()).toBeNull();
        expect(component.isLoadingFallbackEpg()).toBe(false);
    });

    it('shows an empty state (not a skeleton) for a loaded but empty category', () => {
        // Full list is loaded, nothing is loading, and the selected category
        // filters down to zero channels — this must read as "empty", not "stuck".
        itvFullListActive.set(true);
        itvFullListLoading.set(false);
        isPaginatedContentLoading.set(false);
        itvChannels.set([]);
        searchPhrase.set('');
        fixture.detectChanges();

        expect(component.isInitialChannelsLoading()).toBe(false);
        expect(component.isCategoryEmpty()).toBe(true);
        expect(
            fixture.nativeElement.querySelector('app-channel-list-skeleton')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '.empty-search-state app-portal-empty-state'
            )
        ).toBeTruthy();
    });

    it('shows the skeleton only while a full-list load is genuinely in flight', () => {
        itvChannels.set([]);
        searchPhrase.set('');
        itvFullListActive.set(false);
        isPaginatedContentLoading.set(false);

        itvFullListLoading.set(true);
        fixture.detectChanges();
        expect(component.isInitialChannelsLoading()).toBe(true);

        itvFullListLoading.set(false);
        fixture.detectChanges();
        expect(component.isInitialChannelsLoading()).toBe(false);
    });

    it('shows the skeleton while the legacy paged fetch is loading', () => {
        itvChannels.set([]);
        searchPhrase.set('');
        itvFullListActive.set(false);
        itvFullListLoading.set(false);

        isPaginatedContentLoading.set(true);
        fixture.detectChanges();
        expect(component.isInitialChannelsLoading()).toBe(true);
    });

    it('keeps portal pagination for a censored category absent from the cache', async () => {
        // Full list IS active, but the selected (adult) genre has no cached
        // channels — infinite scroll must request the next portal page instead
        // of only growing the client-side render window.
        itvFullListActive.set(true);
        itvSelectedCategoryFromCache.set(false);
        fixture.detectChanges();
        await fixture.whenStable();

        // Enable pagination after the initial viewport-fill timer has settled
        // so this assertion observes the explicit loadMore call below.
        hasMoreChannels.set(true);
        page.set(0);
        stalkerStore.setPage.mockClear();
        component.loadMore();

        expect(stalkerStore.setPage).toHaveBeenCalledWith(1);
    });

    it('preloads the full channel list as soon as the Live TV section is entered', () => {
        // No category selected — the preload must not wait for a category click.
        selectedCategoryId.set(null);
        fixture.detectChanges();

        expect(stalkerStore.preloadItvChannels).toHaveBeenCalled();
    });

    registerStalkerLiveOverviewCases({
        fixture: () => fixture,
        component: () => component,
        enterOverview: (fullList = true) => {
            selectedCategoryId.set(null);
            selectedItem.set(null);
            itvChannels.set([]);
            itvFullListActive.set(fullList);
            itvFullChannelList.set(defaultItvChannels());
        },
        setFullListLoading: (loading) => itvFullListLoading.set(loading),
        settle: settleEagerEpg,
        ensureBulk: () => ensureBulkItvEpg,
        fetchShort: () => fetchChannelEpg,
        applyMapping: stalkerStore.applyMappedItvEpg,
        mockFutureOnlyBulkEpg,
        switchPlaylist: () =>
            playlist.set({ _id: 'playlist-2', title: 'Other portal' }),
    });

    it('keeps the select-a-category placeholder on portals without a usable full list', () => {
        selectedCategoryId.set(null);
        selectedItem.set(null);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-stalker-itv-all-items')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-portal-empty-state')
        ).toBeTruthy();
    });

    it('shows the refresh button in full-list mode and delegates to the store', () => {
        itvFullListActive.set(true);
        fixture.detectChanges();

        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.category-content-header button'
            )
        ) as HTMLButtonElement[];
        // The registry's icon name (C99 A: no icon font, so no ligature text).
        const refreshButton = buttons.find((button) =>
            button.querySelector('mat-icon[data-mat-icon-name="refresh"]')
        );

        expect(refreshButton).toBeTruthy();
        refreshButton?.click();
        expect(stalkerStore.refreshItvChannels).toHaveBeenCalled();
    });

    it('persists the channels sidebar width under a dedicated storage key', () => {
        // The shell context panel (category sidebar) is visible at the same
        // time as this sidebar and persists its width under the shared
        // "sidebar-width" key. Reusing that key here makes the two panels
        // overwrite each other's stored width across reloads.
        fixture.detectChanges();

        const sidebar: HTMLElement =
            fixture.nativeElement.querySelector('.sidebar');
        expect(sidebar.getAttribute('storageKey')).toBe(
            'live-channels-sidebar-width'
        );
    });

    it('hides the channels with Ctrl+B, once for keys kept down', () => {
        fixture.detectChanges();
        const press = (repeat = false) =>
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'b',
                    ctrlKey: true,
                    repeat,
                })
            );
        expect(component.isSidebarCollapsed()).toBe(false);

        press();
        expect(component.isSidebarCollapsed()).toBe(true);
        press(true);
        expect(component.isSidebarCollapsed()).toBe(true);

        press();
        expect(component.isSidebarCollapsed()).toBe(false);
    });

    async function settleEagerEpg(): Promise<void> {
        for (let i = 0; i < 5; i += 1) {
            fixture.detectChanges();
            await fixture.whenStable();
            await new Promise<void>((resolve) => setTimeout(resolve));
        }
        fixture.detectChanges();
    }

    it('loads bulk EPG and shows row previews on category entry, before any playback', async () => {
        await settleEagerEpg();

        // The list EPG previews appear as soon as the category's channels are
        // shown — the user no longer has to play a channel first.
        expect(ensureBulkItvEpg).toHaveBeenCalledWith(168);
        expect(component.epgPreviewPrograms.get('10001')?.title).toBe(
            'Current Show'
        );
        expect(component.epgPreviewPrograms.get('10002')?.title).toBe(
            'Next Channel Show'
        );
        // The per-channel fallback is reserved for the playing channel.
        expect(fetchChannelEpg).not.toHaveBeenCalled();
    });

    it('derives row previews from cached bulk epg after first playback', async () => {
        fixture.detectChanges();

        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.epgPreviewPrograms.get('10001')?.title).toBe(
            'Current Show'
        );
        expect(component.epgPreviewPrograms.get('10002')?.title).toBe(
            'Next Channel Show'
        );
        expect(fetchChannelEpg).not.toHaveBeenCalled();
    });

    function mockBulkEpg(bulkPrograms: Record<string, EpgProgram[]>): void {
        ensureBulkItvEpg.mockImplementation(async () => {
            bulkItvEpgByChannel.set(bulkPrograms);
            bulkItvEpgLoaded.set(true);
            bulkItvEpgPlaylistId.set('playlist-1');
            bulkItvEpgPeriodHours.set(168);
            selectedItvEpgPrograms.set(
                bulkPrograms[selectedItvId() ?? ''] ?? []
            );
        });
    }

    /**
     * The reported portal shape: bulk get_epg_info returns only programmes
     * that start in the future — the currently airing one is missing — while
     * get_short_epg answers with the current programme.
     */
    function mockFutureOnlyBulkEpg(): void {
        mockBulkEpg({
            '10001': [buildFutureProgram('10001', 'Future Show')],
            '10002': [buildFutureProgram('10002', 'Future Beta Show')],
        });
        fetchChannelEpg.mockImplementation(async (channelId: string) => [
            buildEpgItem(String(channelId), `Now ${channelId}`),
        ]);
    }

    it('merges the short-EPG fallback into the panel when bulk EPG has only future programmes', async () => {
        // The old either/or gate skipped the short-EPG fallback whenever bulk
        // was non-empty, leaving the panel without a current programme.
        mockFutureOnlyBulkEpg();

        fixture.detectChanges();
        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(fetchChannelEpg).toHaveBeenCalledWith(
            '10001',
            ACTIVE_EPG_FALLBACK_SIZE
        );
        expect(component.currentProgram()?.title).toBe('Now 10001');
        expect(
            component.activeEpgPrograms().map((program) => program.title)
        ).toEqual(['Now 10001', 'Future Show']);
    });

    it('fills row previews from the short EPG when bulk EPG misses the current programmes', async () => {
        mockFutureOnlyBulkEpg();

        await settleEagerEpg();
        // The throttled per-channel fallback queue drains the two rows
        // (one request immediately, the next behind a 200 ms delay).
        await new Promise<void>((resolve) => setTimeout(resolve, 600));
        fixture.detectChanges();

        expect(
            ['10001', '10002'].map(
                (id) => component.epgPreviewPrograms.get(id)?.title
            )
        ).toEqual(['Now 10001', 'Now 10002']);
    });

    it('keeps manually mapped channels away from the portal short-EPG fallback', async () => {
        // A mapping replaces the portal schedule; merging the portal's short
        // EPG back in could surface the portal's programme instead.
        mockFutureOnlyBulkEpg();
        stalkerStore.hasItvEpgMappingOverride.mockImplementation(
            (id: string | number) => String(id) === '10001'
        );

        fixture.detectChanges();
        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 600));
        fixture.detectChanges();

        // Neither the panel nor the row queue asked the portal for 10001.
        expect(
            fetchChannelEpg.mock.calls.map(([id]: [unknown]) => String(id))
        ).not.toContain('10001');
        // Panel keeps the mapped (future-only) schedule: no "on now" entry.
        expect(component.currentProgram()).toBeNull();
        // The unmapped sibling still gets the row fallback; the mapped
        // channel's row stays on its (empty) mapped schedule.
        expect(component.epgPreviewPrograms.get('10001')).toBeUndefined();
        expect(component.epgPreviewPrograms.get('10002')?.title).toBe(
            'Now 10002'
        );
    });

    // The lock of the cause (the Direct's gestures, series 5): the window
    // waited for a database answer it only needs once closed.
    it('opens the guide window at the click, while the database has not answered, and reads the guide again only when the link changed', async () => {
        await settleEagerEpg();
        const answers: ((link: ElectronBridgeEpgMapping | null) => void)[] = [];
        jest.spyOn(
            TestBed.inject(EpgRuntimeBridgeService),
            'getEpgMapping'
        ).mockImplementation(
            () => new Promise((resolve) => answers.push(resolve))
        );
        const open = jest.spyOn(EpgMappingDialogComponent, 'open');
        component.contextMenuChannel.set(itvChannels()[0]);
        stalkerStore.clearBulkItvEpgCache.mockClear();

        const link = async (before: string | null, after: string | null) => {
            const closed = new Subject<undefined>();
            open.mockClear();
            open.mockReturnValue({ afterClosed: () => closed } as never);
            component.openEpgMapping();
            expect(open).toHaveBeenCalledTimes(1);
            closed.next(undefined);
            for (const epgChannelId of [before, after]) {
                answers.shift()?.(
                    epgChannelId
                        ? ({ epgChannelId } as ElectronBridgeEpgMapping)
                        : null
                );
                await new Promise((resolve) => setTimeout(resolve));
            }
        };

        await link(null, 'tf1.fr');
        expect(stalkerStore.clearBulkItvEpgCache).toHaveBeenCalledTimes(1);
        await link('tf1.fr', 'tf1.fr');
        expect(stalkerStore.clearBulkItvEpgCache).toHaveBeenCalledTimes(1);
        open.mockRestore();
    });

    it('does not re-fetch bulk EPG when switching channels once it is loaded', async () => {
        await settleEagerEpg();
        // Bulk EPG has loaded (eagerly, on entry).
        ensureBulkItvEpg.mockClear();

        await component.playChannel(itvChannels()[0]);
        await fixture.whenStable();
        await component.playChannel(itvChannels()[1]);
        await fixture.whenStable();

        // Playing/switching channels reuses the cached bulk EPG.
        expect(ensureBulkItvEpg).not.toHaveBeenCalled();
    });

    it('plays a live channel in the video player, never an audio player — Aurora has no radio', async () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): the dedicated
        // audio player and its radio branch are gone from the live layout.
        fixture.detectChanges();

        await component.playChannel(itvChannels()[1]);
        await fixture.whenStable();
        fixture.detectChanges();

        expect(resolveItvPlayback).toHaveBeenCalledTimes(1);
        expect(
            fixture.nativeElement.querySelector('app-audio-player')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
    });

    // 3R-TEL-LECTEUR-DIRECT-STALKER-F5: on a phone a channel plays on the
    // whole screen, then small over the grid it was tapped in; ✕ stops it.
    describe('on a phone', () => {
        const matchMediaBefore = Object.getOwnPropertyDescriptor(
            window,
            'matchMedia'
        );

        /** The phone's two queries (`inline-player-phone.ts`) answer `onPhone`. */
        function useScreen(onPhone: boolean): void {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                writable: true,
                value: (query: string) =>
                    ({
                        matches: onPhone && query.includes('(pointer: coarse)'),
                        media: query,
                        onchange: null,
                        addListener: () => undefined,
                        removeListener: () => undefined,
                        addEventListener: () => undefined,
                        removeEventListener: () => undefined,
                        dispatchEvent: () => false,
                    }) as MediaQueryList,
            });
        }

        /** The all-channels grid (no category), then its first channel. */
        async function playFromTheGrid(onPhone: boolean): Promise<void> {
            fixture.destroy();
            useScreen(onPhone);
            selectedCategoryId.set(null);
            selectedItem.set(null);
            selectedItvId.set(undefined);
            itvFullListActive.set(true);
            itvFullChannelList.set(itvChannels());
            fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
            component = fixture.componentInstance;
            fixture.detectChanges();
            await component.playChannel(itvChannels()[0]);
            await fixture.whenStable();
            fixture.detectChanges();
        }

        const grid = () =>
            fixture.nativeElement.querySelector('app-stalker-itv-all-items');
        const player = () =>
            fixture.nativeElement.querySelector(
                '.video-player'
            ) as HTMLElement | null;
        /** The mini's ✕, or ‹ where no mini can take the channel. */
        const closePlayer = () =>
            fixture.debugElement
                .query(By.directive(LivePlayerPhoneDirective))
                .injector.get(LivePlayerPhoneDirective)
                .closed.emit();

        afterEach(() => {
            if (matchMediaBefore) {
                Object.defineProperty(window, 'matchMedia', matchMediaBefore);
            } else {
                delete (window as unknown as { matchMedia?: unknown })
                    .matchMedia;
            }
        });

        it('plays on the whole screen over the grid it was tapped in, without the guide', async () => {
            await playFromTheGrid(true);

            expect(player()?.classList).toContain('live-player-phone');
            expect(component.phonePlayer()).toBe(true);
            expect(grid()).not.toBeNull();
            expect(component.isItvOverviewVisible()).toBe(true);
            expect(fixture.nativeElement.querySelector('.epg')).toBeNull();
        });

        it('with a category, its list is the page under the player, without the guide', async () => {
            fixture.destroy();
            useScreen(true);
            fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
            component = fixture.componentInstance;
            fixture.detectChanges();
            await component.playChannel(itvChannels()[0]);
            await fixture.whenStable();
            fixture.detectChanges();

            const host = fixture.nativeElement as HTMLElement;
            expect(player()?.classList).toContain('live-player-phone');
            expect(host.classList).toContain('live-layout--phone-player');
            expect(host.querySelector('.sidebar')).not.toBeNull();
            expect(grid()).toBeNull();
            expect(host.querySelector('.epg')).toBeNull();
        });

        it('stays the PC’s player and guide on the PC', async () => {
            await playFromTheGrid(false);

            expect(player()).not.toBeNull();
            expect(
                (fixture.nativeElement as HTMLElement).classList
            ).not.toContain('live-layout--phone-player');
            expect(player()?.classList).not.toContain('live-player-phone');
            expect(grid()).toBeNull();
            expect(fixture.nativeElement.querySelector('.epg')).not.toBeNull();
        });

        it('✕ stops the channel and clears its selection: the grid alone', async () => {
            await playFromTheGrid(true);

            closePlayer();
            fixture.detectChanges();

            expect(component.streamUrl()).toBe('');
            expect(stalkerStore.clearSelectedItem).toHaveBeenCalledTimes(1);
            expect(player()).toBeNull();
            expect(grid()).not.toBeNull();
        });

        it('✕ leaves the selection to another channel that took it', async () => {
            await playFromTheGrid(true);
            selectedItvId.set('10002');

            closePlayer();
            fixture.detectChanges();

            expect(component.streamUrl()).toBe('');
            expect(stalkerStore.clearSelectedItem).not.toHaveBeenCalled();
        });
    });
});

function buildProgram(
    channelId: string,
    title: string,
    // Started 10 minutes ago (currently airing) unless shifted.
    startOffsetMinutes = -10
): EpgProgram {
    const startTimestamp =
        Math.floor(Date.now() / 1000) + startOffsetMinutes * 60;
    const stopTimestamp = startTimestamp + 30 * 60;

    return {
        start: new Date(startTimestamp * 1000).toISOString(),
        stop: new Date(stopTimestamp * 1000).toISOString(),
        channel: channelId,
        title,
        desc: `${title} description`,
        category: null,
        startTimestamp,
        stopTimestamp,
    };
}

/** A programme that starts two hours from now — nothing airing "now". */
function buildFutureProgram(channelId: string, title: string): EpgProgram {
    return buildProgram(channelId, title, 120);
}

/** A currently airing short-EPG entry in the store's EpgItem shape. */
function buildEpgItem(channelId: string, title: string): EpgItem {
    const program = buildProgram(channelId, title);
    return {
        id: `${channelId}-${title}`,
        epg_id: '',
        title,
        lang: '',
        start: program.start,
        end: program.stop,
        stop: program.stop,
        description: `${title} description`,
        channel_id: channelId,
        start_timestamp: String(program.startTimestamp),
        stop_timestamp: String(program.stopTimestamp),
    };
}
