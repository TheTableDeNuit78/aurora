import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { MockComponent, MockPipe } from 'ng-mocks';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { LiveLayoutSidebarStateService } from '@iptvnator/portal/shared/util';
import {
    FavoritesService,
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgArchiveCopyService,
    EpgArchiveDownloadService,
    EpgGuideComponent,
    EpgListViewComponent,
    EpgTimelineComponent,
} from '@iptvnator/ui/epg';
import { WebPlayerViewComponent } from '@iptvnator/ui/playback';
import { GridListComponent } from '@iptvnator/portal/shared/ui';
import {
    DatabaseService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    EpgItem,
    type ElectronBridgeRemoteControlCommand,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { XtreamStreamFailoverService } from './xtream-stream-failover.service';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import { PortalChannelsListComponent } from '../portal-channels-list/portal-channels-list.component';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import {
    playlist,
    sampleChannel,
    StubEpgTimelineComponent,
    StubGridListComponent,
    StubPortalChannelsListComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';
import { provideEmptyLiveTileEpgQueue } from './live-tile-epg.test-fixture';

export function setupLiveStreamLayoutNativeFixture() {
    let previousElectron: Window['electron'];
    const emptyList = signal<unknown[]>([]);
    const epgItems = signal<EpgItem[]>([]);
    const databaseService = {
        getAllXtreamCategories: jest.fn(async () => [] as unknown[]),
    };
    const runtime = {
        supportsXtreamSqliteDataSource: false,
        supportsDownloads: true,
        supportsProviderCatchUp: true,
        supportsProviderEpg: true,
        supportsRemoteControl: true,
    };
    const updateRemoteControlStatus = jest.fn();
    const onChannelChange = jest.fn(
        (_change: (event: { direction: 'up' | 'down' }) => void) => jest.fn()
    );
    const onRemoteControlCommand = jest.fn(
        (_command: (event: ElectronBridgeRemoteControlCommand) => void) =>
            jest.fn()
    );
    // « Compte plein »: by default this app already reads the account, so a
    // start goes on at once, as before the check.
    const accountFull = {
        holds: jest.fn((_account: unknown) => true),
        confirmStart: jest.fn(
            async (_account: unknown, _wanted?: unknown, _startKey?: string) =>
                true
        ),
        startFailed: jest.fn(
            (_accountId: string, _startKey: string): void => undefined
        ),
    };
    // C96-2 B: by default no other address of the account answers, so a
    // failed channel keeps the player's own error, as before.
    const streamFailover = {
        moveOn: jest.fn<Promise<boolean>, [unknown, string]>(async () => false),
    };
    // C103 A: by default no channel of the account is known to be muted.
    const mutedLive = signal<ReadonlySet<number>>(new Set());
    const hideMutedLive = signal(false);
    const mutedTitles = {
        idsOf: jest.fn((_kind: string) => mutedLive()),
        hiddenOn: jest.fn((_kind: string) => hideMutedLive()),
        setEnabled: jest.fn((value: boolean, _kind?: string) =>
            hideMutedLive.set(value)
        ),
        isMuted: jest.fn((_kind: string, id: number) => mutedLive().has(id)),
        restore: jest.fn(),
        probeTitle: jest.fn(async () => null as boolean | null),
        recordVerdict: jest.fn(),
    };
    const xtreamStore = {
        getCategoriesBySelectedType: signal([
            { category_id: 1, category_name: 'News' },
        ]),
        liveCategories: signal([{ id: 1, xtream_id: 1, name: 'News' }]),
        getCategoryItemCounts: signal(new Map<number, number>([[1, 1]])),
        getPaginatedContent: emptyList,
        hasMoreContent: signal(false),
        epgItems,
        currentEpgItem: signal(null),
        isLoadingEpg: signal(false),
        selectedTypeContentLoading: signal(false),
        selectedTypeContentReady: signal(true),
        selectedCategoryId: signal<number | null>(1),
        selectedContentType: signal('live'),
        selectedItem: signal<unknown>(sampleChannel),
        currentPlaylist: signal(playlist),
        liveStreams: emptyList,
        isContentInitialized: signal(true),
        // Typed wide, as in the sidebar-levels spec: `() => []` infers
        // `never[]`, and a spec's `mockReturnValue([channel])` stops compiling.
        selectItemsFromSelectedCategory: jest.fn((): unknown[] => []),
        constructStreamUrl: jest.fn(() => 'https://example.com/live.ts'),
        // Tripwire (3R-LECTEURS-P18F-2-3): the store's MPV/VLC launch, gone
        // with those players; Direct may never reach it again.
        openPlayer: jest.fn(),
        addRecentItem: jest.fn(),
        setSelectedItem: jest.fn(),
        setGuideSchedule: (items: EpgItem[]) => epgItems.set(items),
        loadEpg: jest.fn(),
        setSelectedCategory: jest.fn(),
        loadMoreContent: jest.fn(),
        setLiveSortMode: jest.fn(),
        // C63 A: the whole account, for the header.
        liveRootContent: jest.fn((): unknown[] => []),
        // C336 a: the ⚠ Direct shows, for its switch to hide.
        setMutedLiveShown: jest.fn<void, [string, ReadonlySet<number>]>(),
    };

    beforeEach(async () => {
        previousElectron = window.electron;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                updateRemoteControlStatus,
                onChannelChange,
                onRemoteControlCommand,
            },
        });
        updateRemoteControlStatus.mockClear();
        onChannelChange.mockClear();
        onRemoteControlCommand.mockClear();
        accountFull.holds.mockReset().mockReturnValue(true);
        accountFull.confirmStart.mockReset().mockResolvedValue(true);
        accountFull.startFailed.mockClear();
        streamFailover.moveOn.mockReset().mockResolvedValue(false);
        mutedLive.set(new Set());
        hideMutedLive.set(false);
        for (const mock of Object.values(mutedTitles)) mock.mockClear();
        xtreamStore.currentPlaylist.set(playlist);
        xtreamStore.selectedItem.set(sampleChannel);
        epgItems.set([]);
        runtime.supportsProviderCatchUp = true;
        emptyList.set([]);
        xtreamStore.constructStreamUrl.mockClear();
        xtreamStore.openPlayer.mockClear();
        xtreamStore.addRecentItem.mockClear();
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.loadEpg.mockClear();
        xtreamStore.setMutedLiveShown.mockClear();

        await TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                LiveStreamLayoutComponent,
                NoopAnimationsModule,
            ],
            providers: [
                provideEmptyLiveTileEpgQueue(),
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
                { provide: AccountFullCheckService, useValue: accountFull },
                {
                    provide: XtreamStreamFailoverService,
                    useValue: streamFailover,
                },
                { provide: XtreamMutedTitlesService, useValue: mutedTitles },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: jest.fn(() => of([])) },
                },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructAutoLiveTsUrl: jest.fn(() => undefined),
                        resolveCatchupUrl: jest.fn(
                            async () => 'https://example.com/timeshift.ts'
                        ),
                    },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: DatabaseService, useValue: databaseService },
                {
                    provide: SettingsStore,
                    useValue: {
                        // Tripwire: a saved MPV setting changes nothing,
                        // Direct plays in the app (3R-LECTEURS-P18F-2-3).
                        player: signal(VideoPlayer.MPV),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
            ],
        })
            .overrideComponent(LiveStreamLayoutComponent, {
                remove: {
                    imports: [
                        EpgGuideComponent,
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
                        StubEpgTimelineComponent,
                        MockComponent(EpgGuideComponent),
                        StubGridListComponent,
                        StubPortalChannelsListComponent,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                        StubWebPlayerViewComponent,
                    ],
                },
            })
            .compileComponents();
    });

    const restoreElectron = () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: previousElectron,
        });
    };

    return {
        accountFull,
        streamFailover,
        mutedTitles,
        mutedLive,
        hideMutedLive,
        emptyList,
        epgItems,
        databaseService,
        runtime,
        updateRemoteControlStatus,
        restoreElectron,
        onChannelChange,
        xtreamStore,
    };
}
