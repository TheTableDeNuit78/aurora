import {
    buildLiveItem,
    buildProgram,
    buildCurrentProgram,
    buildEpgItem,
    buildCurrentEpgItem,
    createDeferred,
} from './unified-live-tab.spec-data';
import { Clipboard } from '@angular/cdk/clipboard';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { GlobalFavoritesListComponent } from '../global-favorites-list/global-favorites-list.component';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import {
    LivePlayerPhoneDirective,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import {
    EpgListViewComponent,
    EpgProgramActivationEvent,
    EpgTimelineComponent,
    getTodayEpgDateKey,
    shiftEpgDateKey,
} from '@iptvnator/ui/epg';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ResizableDirective } from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import { EpgItem, EpgProgram, VideoPlayer } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    StreamResolverService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import { createPlaybackSessionKey as sessionKey } from '@iptvnator/playback/util';
import {
    StubEpgTimelineComponent,
    StubGlobalFavoritesListComponent,
    StubResizableDirective,
    StubWebPlayerViewComponent,
} from './unified-live-tab.spec-stubs';

describe('UnifiedLiveTabComponent', () => {
    let fixture: ComponentFixture<UnifiedLiveTabComponent>;
    let component: UnifiedLiveTabComponent;
    let player: ReturnType<typeof signal<VideoPlayer>>;
    let epgViewMode: ReturnType<typeof signal<'timeline' | 'list'>>;
    let epgOffsetMinutes: ReturnType<typeof signal<number>>;
    let stripCountryPrefix: ReturnType<typeof signal<boolean>>;
    let streamResolver: {
        resolveLiveDetail: jest.Mock;
        loadEpgItems: jest.Mock;
        resolveM3uPlaybackDetail: jest.Mock;
        resolveXtreamCatchupUrl: jest.Mock;
        startXtreamCatchup: jest.Mock;
        loadM3uProgramsForItem: jest.Mock;
        loadEpgForItems: jest.Mock;
    };
    let recentData: {
        recordLivePlayback: jest.Mock;
    };
    let snackBar: { open: jest.Mock };
    const originalElectron = window.electron;

    beforeEach(async () => {
        window.electron = {
            platform: 'darwin',
        } as typeof window.electron;

        localStorage.removeItem('live-epg-panel-state');

        streamResolver = {
            loadEpgItems: jest.fn(
                async () =>
                    (
                        await streamResolver.resolveLiveDetail.mock.results.at(
                            -1
                        )?.value
                    )?.epgItems ?? []
            ),
            resolveLiveDetail: jest.fn(),
            resolveM3uPlaybackDetail: jest.fn(),
            resolveXtreamCatchupUrl: jest.fn().mockResolvedValue(null),
            startXtreamCatchup: jest.fn().mockResolvedValue(null),
            loadM3uProgramsForItem: jest.fn().mockResolvedValue([]),
            loadEpgForItems: jest.fn().mockResolvedValue(new Map()),
        };
        recentData = {
            recordLivePlayback: jest.fn(),
        };
        player = signal(VideoPlayer.Html5Player);
        epgViewMode = signal<'timeline' | 'list'>('timeline');
        epgOffsetMinutes = signal(0);
        stripCountryPrefix = signal(false);
        snackBar = { open: jest.fn() };

        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), UnifiedLiveTabComponent],
            providers: [
                { provide: StreamResolverService, useValue: streamResolver },
                { provide: UnifiedRecentDataService, useValue: recentData },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: true,
                        supportsProviderCatchUp: true,
                        get supportsEpg() {
                            return Boolean(window.electron);
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        stripCountryPrefix,
                        resolvedEpgViewMode: epgViewMode,
                        resolvedEpgOffsetMinutes: epgOffsetMinutes,
                    },
                },
                { provide: MatSnackBar, useValue: snackBar },
            ],
        })
            .overrideComponent(UnifiedLiveTabComponent, {
                remove: {
                    imports: [
                        EpgListViewComponent,
                        EpgTimelineComponent,
                        GlobalFavoritesListComponent,
                        ResizableDirective,
                        WebPlayerViewComponent,
                    ],
                },
                add: {
                    imports: [
                        StubEpgTimelineComponent,
                        StubGlobalFavoritesListComponent,
                        StubResizableDirective,
                        StubWebPlayerViewComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(UnifiedLiveTabComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        fixture?.destroy();
        window.electron = originalElectron;
    });

    /** What the mounted player reports once the stream has really played. */
    async function playStream(streamUrl: string): Promise<void> {
        TestBed.inject(PlaybackHistoryGate).confirm({
            sessionKey: component.playbackSessionKey(),
            streamUrls: [streamUrl],
        });
        await fixture.whenStable();
    }

    it('renders controlled M3U EPG and records recent history on selection', async () => {
        const item = buildLiveItem('m3u');
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: {
                streamUrl: 'https://example.com/m3u.m3u8',
                title: 'M3U Live',
            },
            channel: {
                id: 'm3u-channel',
                name: 'M3U Live',
                url: 'https://example.com/m3u.m3u8',
                group: { title: 'News' },
                tvg: {
                    id: 'm3u-channel',
                    name: 'M3U Live',
                    url: '',
                    logo: 'm3u.png',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [],
        });
        streamResolver.loadM3uProgramsForItem.mockResolvedValue([
            buildProgram('M3U Show'),
        ]);
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(recentData.recordLivePlayback).not.toHaveBeenCalled();
        await playStream('https://example.com/m3u.m3u8');
        expect(recentData.recordLivePlayback).toHaveBeenCalledWith(item);
        expect(streamResolver.loadM3uProgramsForItem).toHaveBeenCalledWith(
            item,
            expect.objectContaining({
                id: 'm3u-channel',
            })
        );
        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(timeline.programs()).toEqual([buildProgram('M3U Show')]);
        expect(timeline.archivePlaybackAvailable()).toBe(false);
    });

    it('asks only portals for EPG and hides the M3U EPG panel in browser/PWA playback', async () => {
        fixture.destroy();
        window.electron = undefined as unknown as typeof window.electron;

        fixture = TestBed.createComponent(UnifiedLiveTabComponent);
        component = fixture.componentInstance;
        streamResolver.loadEpgForItems.mockClear();
        streamResolver.loadM3uProgramsForItem.mockClear();
        const item = buildLiveItem('m3u');
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: {
                streamUrl: 'https://example.com/m3u.m3u8',
                title: 'M3U Live',
            },
            channel: {
                id: 'm3u-channel',
                name: 'M3U Live',
                url: 'https://example.com/m3u.m3u8',
                group: { title: 'News' },
                tvg: {
                    id: 'm3u-channel',
                    name: 'M3U Live',
                    url: '',
                    logo: 'm3u.png',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [buildProgram('M3U Show')],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(streamResolver.loadEpgForItems).toHaveBeenCalledWith(
            [item],
            expect.any(Function)
        );
        expect(streamResolver.loadM3uProgramsForItem).not.toHaveBeenCalled();
        const list = fixture.debugElement.query(
            By.directive(StubGlobalFavoritesListComponent)
        ).componentInstance as StubGlobalFavoritesListComponent;
        // The list decides each row by its source; M3U rows stay compact.
        expect(list.showEpg()).toBe(true);
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.epg')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).toBeNull();
    });

    it('passes recent mode and favorite state to the shared live collection list', async () => {
        const item = buildLiveItem('m3u');
        const favoriteUids = new Set<string>([item.uid]);
        const toggledItems: UnifiedCollectionItem[] = [];
        const subscription = component.favoriteToggled.subscribe((toggled) =>
            toggledItems.push(toggled)
        );

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('favoriteUids', favoriteUids);
        fixture.detectChanges();
        await fixture.whenStable();

        const list = fixture.debugElement.query(
            By.directive(StubGlobalFavoritesListComponent)
        ).componentInstance as StubGlobalFavoritesListComponent;

        expect(list.mode()).toBe('recent');
        expect(list.favoriteUids()).toBe(favoriteUids);
        fixture.detectChanges();
        expect(list.epgMap()).toBe(component.epgMap());

        list.favoriteToggled.emit(list.channels()[0]);

        expect(toggledItems).toEqual([item]);
        subscription.unsubscribe();
    });

    it('maps shared live list remove requests back to collection items', async () => {
        const item = buildLiveItem('xtream');
        const removedItems: UnifiedCollectionItem[] = [];
        const subscription = component.removeItem.subscribe((removed) =>
            removedItems.push(removed)
        );

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();

        const list = fixture.debugElement.query(
            By.directive(StubGlobalFavoritesListComponent)
        ).componentInstance as StubGlobalFavoritesListComponent;

        list.removeRequested.emit(list.channels()[0]);

        expect(removedItems).toEqual([item]);
        subscription.unsubscribe();
    });

    it('hands the inline player no recording snapshot, even with a programme on air (C125)', async () => {
        const item = buildLiveItem('m3u');
        const providerNow = buildCurrentProgram('Provider Now');
        const earlier: EpgProgram = {
            ...buildCurrentProgram('Really On Air'),
            start: new Date(Date.now() - 130 * 60 * 1000).toISOString(),
            stop: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        };
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: {
                streamUrl: 'https://example.com/m3u.m3u8',
                title: 'M3U Live',
            },
            channel: {
                id: 'm3u-channel',
                name: 'M3U Live',
                url: 'https://example.com/m3u.m3u8',
                group: { title: 'News' },
                tvg: {
                    id: 'm3u-channel',
                    name: 'M3U Live',
                    url: '',
                    logo: 'm3u.png',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [earlier, providerNow],
        });
        streamResolver.loadM3uProgramsForItem.mockResolvedValue([
            earlier,
            providerNow,
        ]);
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();
        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        // The player is on screen with its programme known…
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        );
        expect(player).not.toBeNull();
        expect(component.timelinePrograms().map((p) => p.title)).toEqual([
            'Really On Air',
            'Provider Now',
        ]);
        // …and nothing records it any more: the host keeps no snapshot, no
        // stop handler, and (its stub lacking the inputs) binds neither.
        expect('recordingMetadata' in component).toBe(false);
        expect('onRecordingStopped' in component).toBe(false);
        expect('recordingMetadata' in player.componentInstance).toBe(false);
        expect('recordingStopped' in player.componentInstance).toBe(false);
    });

    it('renders inline M3U EPG in the timeline with shared date navigation', async () => {
        const item = buildLiveItem('m3u');
        const currentProgram = buildCurrentProgram('M3U Now');
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: {
                streamUrl: 'https://example.com/m3u.m3u8',
                title: 'M3U Live',
            },
            channel: {
                id: 'm3u-channel',
                name: 'M3U Live',
                url: 'https://example.com/m3u.m3u8',
                group: { title: 'News' },
                tvg: {
                    id: 'm3u-channel',
                    name: 'M3U Live',
                    url: '',
                    logo: 'm3u.png',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [currentProgram],
        });
        streamResolver.loadM3uProgramsForItem.mockResolvedValue([
            currentProgram,
        ]);
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;

        expect(timeline.summary()).toEqual(
            expect.objectContaining({ title: 'M3U Now' })
        );
        expect(timeline.programs()).toEqual([currentProgram]);
        expect(timeline.selectedDate()).toBe(getTodayEpgDateKey());

        const nextDate = shiftEpgDateKey(getTodayEpgDateKey(), 'next');
        timeline.selectedDateChange.emit(nextDate);
        fixture.detectChanges();

        expect(component.selectedLiveEpgDate()).toBe(nextDate);
        expect(timeline.selectedDate()).toBe(nextDate);
    });

    it('swaps the timeline for the list view when epgViewMode is "list"', async () => {
        epgViewMode.set('list');
        const item = buildLiveItem('xtream');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [buildCurrentEpgItem('Xtream Now')],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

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
    });

    it('renders inline portal EPG in the timeline and flows collapse state through', async () => {
        const item = buildLiveItem('xtream');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [buildCurrentEpgItem('Xtream Now')],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;

        expect(timeline.summary()).toEqual(
            expect.objectContaining({ title: 'Xtream Now' })
        );
        expect(timeline.programs()).toEqual([
            expect.objectContaining({ title: 'Xtream Now' }),
        ]);
        expect(timeline.archivePlaybackAvailable()).toBe(false);
        expect(timeline.collapsed()).toBe(false);

        timeline.collapsedChange.emit(true);
        fixture.detectChanges();

        expect(component.isLiveEpgPanelCollapsed()).toBe(true);
        expect(localStorage.getItem('live-epg-panel-state')).toBe('collapsed');
        expect(timeline.collapsed()).toBe(true);
    });

    it('uses the shared web player wrapper for inline live playback diagnostics', async () => {
        player.set(VideoPlayer.Html5Player);
        const item = buildLiveItem('xtream');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        const webPlayer = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;

        expect(webPlayer.streamUrl()).toBe('https://example.com/xtream.m3u8');
        expect(webPlayer.title()).toBe('Xtream Live');
        const sourceId = item.playlistId;
        const contentId = String(item.xtreamId);
        const key = sessionKey({ kind: 'live', sourceId, contentId });
        expect(webPlayer.playbackSessionKey()).toBe(key);
        component.activeItem.set({ ...item, playlistId: 'p2', uid: 'c2' });
        expect(component.playbackSessionKey()).not.toBe(key);
        component.activeItem.set(item);
        const playback = webPlayer.playback();
        expect(playback).toEqual(
            expect.objectContaining({
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            })
        );
        if (!playback) {
            throw new Error('Expected wrapper playback to be set');
        }
        const host = fixture.nativeElement;
        expect(host.querySelector('app-html-video-player')).toBeNull();
        // Nothing hands a failing stream to MPV/VLC any more
        // (3R-LECTEURS-P18F-2-3): the tab has no fallback handler.
        expect('handleExternalFallbackRequest' in component).toBe(false);
    });

    it('plays a double-clicked row in the app, once, like a click (3R-LECTEURS-P18F-2-3)', async () => {
        const item = buildLiveItem('xtream');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [],
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        const row = component.channelsForList()[0];
        await component.onChannelPlaybackRequested(row);
        await component.onChannelPlaybackRequested(row);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(streamResolver.resolveLiveDetail).toHaveBeenCalledTimes(1);
        expect(component.inlinePlayback()?.streamUrl).toBe(
            'https://example.com/xtream.m3u8'
        );
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
    });

    it('does not wait for M3U program lookup before opening playback', async () => {
        const item = buildLiveItem('m3u');
        const pendingPrograms = createDeferred<EpgProgram[]>();
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: {
                streamUrl: 'https://example.com/m3u.m3u8',
                title: 'M3U Live',
            },
            channel: {
                id: 'm3u-channel',
                name: 'M3U Live',
                url: 'https://example.com/m3u.m3u8',
                group: { title: 'News' },
                tvg: {
                    id: 'm3u-channel',
                    name: 'M3U Live',
                    url: '',
                    logo: 'm3u.png',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [buildProgram('M3U Show')],
        });
        streamResolver.loadM3uProgramsForItem.mockReturnValue(
            pendingPrograms.promise
        );
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.inlinePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: 'https://example.com/m3u.m3u8',
            })
        );
        expect(recentData.recordLivePlayback).not.toHaveBeenCalled();
        await playStream('https://example.com/m3u.m3u8');
        expect(recentData.recordLivePlayback).toHaveBeenCalledWith(item);
        expect(streamResolver.loadM3uProgramsForItem).toHaveBeenCalled();

        pendingPrograms.resolve([buildProgram('M3U Show')]);
        await fixture.whenStable();
    });

    it('plays a row still flagged radio by old data like any live channel — Aurora has no radio', async () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): the collection
        // data services drop stations, and the tab no longer has an audio
        // player or a radio branch — such a row plays in the app's player,
        // with its guide.
        const item = {
            ...buildLiveItem('m3u'),
            radio: 'true',
        } satisfies UnifiedCollectionItem;
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: {
                streamUrl: 'https://example.com/radio.m3u8',
                title: 'M3U Radio',
                thumbnail: 'radio.png',
            },
            channel: {
                id: 'm3u-channel',
                name: 'M3U Radio',
                url: 'https://example.com/radio.m3u8',
                group: { title: 'Radio' },
                tvg: {
                    id: 'm3u-channel',
                    name: 'M3U Radio',
                    url: '',
                    logo: 'radio.png',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'true',
                epgParams: '',
            },
            epgPrograms: [],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(component.inlinePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: 'https://example.com/radio.m3u8',
            })
        );
        expect(
            fixture.nativeElement.querySelector('app-audio-player')
        ).toBeNull();
        expect('isRadioSelection' in component).toBe(false);
        expect(streamResolver.loadM3uProgramsForItem).toHaveBeenCalled();
    });

    it('renders shared EPG view for Xtream items and records recent history', async () => {
        const item = buildLiveItem('xtream');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [buildEpgItem('Xtream Show')],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(recentData.recordLivePlayback).not.toHaveBeenCalled();
        await playStream('https://example.com/xtream.m3u8');
        expect(recentData.recordLivePlayback).toHaveBeenCalledWith(item);
        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(timeline.programs()).toEqual([
            expect.objectContaining({ title: 'Xtream Show' }),
        ]);
        expect(timeline.archivePlaybackAvailable()).toBe(false);
    });

    it('renders the Xtream provider guide in browser/PWA playback without XMLTV', async () => {
        fixture.destroy();
        window.electron = undefined as unknown as typeof window.electron;

        fixture = TestBed.createComponent(UnifiedLiveTabComponent);
        component = fixture.componentInstance;
        const item = buildLiveItem('xtream');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [],
        });

        streamResolver.loadEpgItems.mockResolvedValue([
            buildEpgItem('Xtream Show'),
        ]);

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(streamResolver.loadEpgItems).toHaveBeenCalledWith(item);
        expect(streamResolver.loadEpgForItems).toHaveBeenCalledWith(
            [item],
            expect.any(Function)
        );
        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(timeline.programs()).toEqual([
            expect.objectContaining({ title: 'Xtream Show' }),
        ]);
    });

    it('renders shared EPG view for Stalker items and records recent history', async () => {
        const item = buildLiveItem('stalker');
        streamResolver.resolveLiveDetail.mockResolvedValue({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/stalker.m3u8',
                title: 'Stalker Live',
            },
            epgItems: [buildEpgItem('Stalker Show')],
        });
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(recentData.recordLivePlayback).not.toHaveBeenCalled();
        await playStream('https://example.com/stalker.m3u8');
        expect(recentData.recordLivePlayback).toHaveBeenCalledWith(item);
        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;
        expect(timeline.programs()).toEqual([
            expect.objectContaining({ title: 'Stalker Show' }),
        ]);
    });

    it('does not restart auto-open while the same live item is still resolving', async () => {
        const item = buildLiveItem('xtream');
        const pendingDetail = createDeferred<{
            epgMode: 'portal';
            playback: {
                streamUrl: string;
                title: string;
            };
            epgItems: EpgItem[];
        }>();
        const autoOpenHandledSpy = jest.spyOn(
            component.autoOpenHandled,
            'emit'
        );
        // Like the collection page: a handled auto-open is cleared.
        component.autoOpenHandled.subscribe(() =>
            fixture.componentRef.setInput('autoOpenItem', null)
        );

        streamResolver.resolveLiveDetail.mockReturnValue(pendingDetail.promise);
        recentData.recordLivePlayback.mockResolvedValue({
            ...item,
            viewedAt: '2026-03-26T12:00:00.000Z',
        });

        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('autoOpenItem', {
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: item.playlistId,
            itemId: String(item.xtreamId),
            title: item.name,
            imageUrl: item.logo,
        });
        fixture.detectChanges();
        await Promise.resolve();

        expect(streamResolver.resolveLiveDetail).toHaveBeenCalledTimes(1);
        expect(component.isSelecting()).toBe(true);

        fixture.componentRef.setInput('items', [{ ...item }]);
        fixture.detectChanges();
        await Promise.resolve();

        expect(streamResolver.resolveLiveDetail).toHaveBeenCalledTimes(1);

        pendingDetail.resolve({
            epgMode: 'portal',
            playback: {
                streamUrl: 'https://example.com/xtream.m3u8',
                title: 'Xtream Live',
            },
            epgItems: [buildEpgItem('Xtream Show')],
        });
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.activeDetail()).toEqual(
            expect.objectContaining({
                playback: expect.objectContaining({
                    streamUrl: 'https://example.com/xtream.m3u8',
                }),
            })
        );
        expect(autoOpenHandledSpy).toHaveBeenCalledTimes(1);
    });

    describe('M3U catch-up (timeshift) playback', () => {
        const selectCatchupChannel = async (rec = '3') => {
            const item = buildLiveItem('m3u');
            streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
                epgMode: 'm3u',
                playback: {
                    streamUrl: 'https://example.com/m3u.m3u8',
                    title: 'M3U Live',
                },
                channel: {
                    id: 'm3u-channel',
                    name: 'M3U Live',
                    url: 'https://example.com/m3u.m3u8',
                    group: { title: 'News' },
                    tvg: {
                        id: 'm3u-channel',
                        name: 'M3U Live',
                        url: '',
                        logo: 'm3u.png',
                        rec,
                    },
                    http: { referrer: '', 'user-agent': '', origin: '' },
                    radio: 'false',
                    epgParams: '',
                },
                epgPrograms: [buildProgram('M3U Show')],
            });
            recentData.recordLivePlayback.mockResolvedValue(item);

            fixture.componentRef.setInput('items', [item]);
            fixture.detectChanges();
            await fixture.whenStable();

            await component.onChannelSelected(component.channelsForList()[0]);
            fixture.detectChanges();
            await fixture.whenStable();
        };

        const timeshiftEvent = (): EpgProgramActivationEvent => ({
            program: buildProgram('M3U Show'),
            type: 'timeshift',
        });

        it('copies M3U archive URLs without changing the active playback', async () => {
            await selectCatchupChannel();
            const before = component.inlinePlayback();
            const copy = jest
                .spyOn(TestBed.inject(Clipboard), 'copy')
                .mockReturnValue(true);
            component.onTimelineProgramActivated({
                ...timeshiftEvent(),
                type: 'copy-catchup-url',
            });
            await fixture.whenStable();
            expect(copy).toHaveBeenCalledWith(
                expect.stringContaining('https://example.com/m3u.m3u8?utc=')
            );
            expect(component.inlinePlayback()).toBe(before);
            expect(component.activeTimeshift()).toBeNull();
            copy.mockRestore();
        });

        it('switches the inline player to the catch-up stream on Watch', async () => {
            await selectCatchupChannel();

            component.onTimelineProgramActivated(timeshiftEvent());
            fixture.detectChanges();

            const playback = component.inlinePlayback();
            expect(playback?.streamUrl).toContain(
                'https://example.com/m3u.m3u8?utc='
            );
            expect(playback?.streamUrl).toContain('lutc=');
            expect(playback?.isLive).toBe(false);
            expect(component.activeTimeshiftProgram()?.title).toBe('M3U Show');
            expect(component.liveEpgPanelSummaryLabelKey()).toBe(
                'EPG.ARCHIVE_PLAYBACK'
            );
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('shows feedback instead of failing silently when the channel has no catch-up', async () => {
            await selectCatchupChannel('');

            component.onTimelineProgramActivated(timeshiftEvent());

            expect(component.activeTimeshift()).toBeNull();
            expect(component.inlinePlayback()?.streamUrl).toBe(
                'https://example.com/m3u.m3u8'
            );
            expect(snackBar.open).toHaveBeenCalledTimes(1);
        });

        it('returns to the live stream from catch-up playback', async () => {
            await selectCatchupChannel();
            component.onTimelineProgramActivated(timeshiftEvent());

            component.returnToLivePlayback();

            expect(component.activeTimeshift()).toBeNull();
            expect(component.inlinePlayback()?.streamUrl).toBe(
                'https://example.com/m3u.m3u8'
            );
            expect(component.liveEpgPanelSummaryLabelKey()).toBe(
                'EPG.CURRENT_PROGRAM'
            );
        });

        it('activating "live" from the timeline resets catch-up playback', async () => {
            await selectCatchupChannel();
            component.onTimelineProgramActivated(timeshiftEvent());

            component.onTimelineProgramActivated({
                program: buildProgram('M3U Show'),
                type: 'live',
            });

            expect(component.activeTimeshift()).toBeNull();
        });

        it('clears catch-up playback when another channel is selected', async () => {
            await selectCatchupChannel();
            component.onTimelineProgramActivated(timeshiftEvent());

            component.onClose();

            expect(component.activeTimeshift()).toBeNull();
        });
    });

    describe('Xtream (portal) catch-up (timeshift) playback', () => {
        const selectXtreamArchiveChannel = async (
            archive: Partial<UnifiedCollectionItem> = {
                tvArchive: 1,
                tvArchiveDuration: 5,
            }
        ) => {
            const item = { ...buildLiveItem('xtream'), ...archive };
            streamResolver.resolveLiveDetail.mockResolvedValue({
                epgMode: 'portal',
                playback: {
                    streamUrl: 'https://example.com/xtream.m3u8',
                    title: 'Xtream Live',
                },
                epgItems: [buildEpgItem('Xtream Show')],
            });
            recentData.recordLivePlayback.mockResolvedValue(item);

            fixture.componentRef.setInput('items', [item]);
            fixture.detectChanges();
            await fixture.whenStable();

            await component.onChannelSelected(component.channelsForList()[0]);
            fixture.detectChanges();
            await fixture.whenStable();

            return item;
        };

        const timeshiftEvent = (): EpgProgramActivationEvent => ({
            program: buildProgram('Xtream Show'),
            type: 'timeshift',
        });

        const queryTimeline = () =>
            fixture.debugElement.query(By.directive(StubEpgTimelineComponent))
                .componentInstance as StubEpgTimelineComponent;

        it('copies Xtream archive URLs without changing the active playback', async () => {
            streamResolver.resolveXtreamCatchupUrl.mockResolvedValue(
                'https://example.com/timeshift.ts'
            );
            await selectXtreamArchiveChannel();
            const before = component.inlinePlayback();
            const copy = jest
                .spyOn(TestBed.inject(Clipboard), 'copy')
                .mockReturnValue(true);
            component.onTimelineProgramActivated({
                ...timeshiftEvent(),
                type: 'copy-catchup-url',
            });
            await fixture.whenStable();
            expect(copy).toHaveBeenCalledWith(
                'https://example.com/timeshift.ts'
            );
            expect(component.inlinePlayback()).toBe(before);
            expect(component.activeTimeshift()).toBeNull();
            copy.mockRestore();
        });

        it('exposes the provider archive window to the timeline in days', async () => {
            // Regression: tv_archive_duration is days (matching
            // live-stream-layout.controlledArchiveDays), not hours — a
            // 5-day window must not collapse to ceil(5 / 24) = 1 day.
            await selectXtreamArchiveChannel({
                tvArchive: 1,
                tvArchiveDuration: 5,
            });

            const timeline = queryTimeline();
            expect(timeline.archivePlaybackAvailable()).toBe(true);
            expect(timeline.archiveDays()).toBe(5);
        });

        it('keeps the archive gate closed when the provider has no archive', async () => {
            await selectXtreamArchiveChannel({
                tvArchive: 0,
                tvArchiveDuration: 0,
            });

            const timeline = queryTimeline();
            expect(timeline.archivePlaybackAvailable()).toBe(false);
            expect(timeline.archiveDays()).toBe(0);
        });

        it('keeps the archive gate closed where provider catch-up cannot play', async () => {
            Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
                supportsProviderCatchUp: false,
            });
            await selectXtreamArchiveChannel({
                tvArchive: 1,
                tvArchiveDuration: 5,
            });

            const timeline = queryTimeline();
            expect(timeline.archivePlaybackAvailable()).toBe(false);
            expect(timeline.archiveDays()).toBe(0);
        });

        it('resolves the catch-up stream with epoch seconds and switches inline playback', async () => {
            const seen = jest.fn();
            streamResolver.startXtreamCatchup.mockResolvedValue({
                url: 'https://example.com/timeshift.m3u8',
                seen: jest.fn(),
                next: () => ({
                    url: 'https://example.com/timeshift.php',
                    seen,
                    next: () => null,
                }),
            });
            const item = await selectXtreamArchiveChannel();
            const key = component.playbackSessionKey();

            component.onTimelineProgramActivated(timeshiftEvent());
            await fixture.whenStable();
            fixture.detectChanges();

            const program = timeshiftEvent().program;
            // Not asked for first: the channel still plays, maybe on the
            // account's only place (DEFAUT-REVOIR-DEUX-FLUX-UNE-PLACE-F1).
            expect(
                streamResolver.resolveXtreamCatchupUrl
            ).not.toHaveBeenCalled();
            expect(streamResolver.startXtreamCatchup).toHaveBeenCalledWith(
                expect.objectContaining({ xtreamId: item.xtreamId }),
                Math.floor(Date.parse(program.start) / 1000),
                Math.floor(Date.parse(program.stop) / 1000)
            );
            expect(component.inlinePlayback()?.streamUrl).toBe(
                'https://example.com/timeshift.m3u8'
            );
            expect(component.inlinePlayback()?.isLive).toBe(false);
            expect(component.playbackSessionKey()).toBe(key);
            expect(component.activeTimeshiftProgram()?.title).toBe(
                'Xtream Show'
            );
            expect(snackBar.open).not.toHaveBeenCalled();

            // No picture: the next form of the address, in its place.
            const view = fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            ).componentInstance as StubWebPlayerViewComponent;
            view.playbackFailed.emit('network-error');
            fixture.detectChanges();
            const next = component.inlinePlayback();
            expect(next?.streamUrl).toBe('https://example.com/timeshift.php');
            expect(component.activeTimeshiftProgram()?.title).toBe(
                'Xtream Show'
            );
            expect(seen).not.toHaveBeenCalled();
            if (next) view.playbackStarted.emit(next);
            expect(seen).toHaveBeenCalledTimes(1);
        });

        it('shows feedback instead of failing silently when the provider rejects catch-up', async () => {
            await selectXtreamArchiveChannel();

            component.onTimelineProgramActivated(timeshiftEvent());
            await fixture.whenStable();

            expect(component.activeTimeshift()).toBeNull();
            expect(snackBar.open).toHaveBeenCalledTimes(1);
        });
    });

    describe('timeline channel name', () => {
        it('strips the country prefix when the setting is enabled', () => {
            stripCountryPrefix.set(true);
            component.activeDetail.set({
                epgMode: 'portal',
                playback: {
                    streamUrl: 'https://example.com/live.m3u8',
                    title: 'US | CNN',
                },
                epgItems: [],
            } as never);

            expect(component.timelineChannelName()).toBe('CNN');
        });

        it('prefers the M3U channel name and keeps it raw while disabled', () => {
            component.activeDetail.set({
                epgMode: 'm3u',
                channel: { name: 'US | CNN' },
                playback: {
                    streamUrl: 'https://example.com/live.m3u8',
                    title: 'Fallback Title',
                },
            } as never);

            expect(component.timelineChannelName()).toBe('US | CNN');
        });
    });

    // 3R-TEL-LECTEUR-DIRECT-FAVORIS-F5: on a phone a favourite channel plays
    // on the whole screen, then small over the list; ✕ stops it.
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

        /** A new tab on that screen, then its Xtream favourite played. */
        async function playFavorite(
            onPhone: boolean,
            folded = false
        ): Promise<void> {
            fixture.destroy();
            useScreen(onPhone);
            fixture = TestBed.createComponent(UnifiedLiveTabComponent);
            component = fixture.componentInstance;
            const item = buildLiveItem('xtream');
            streamResolver.resolveLiveDetail.mockResolvedValue({
                epgMode: 'portal',
                playback: {
                    streamUrl: 'https://example.com/xtream.m3u8',
                    title: 'Xtream Live',
                },
                epgItems: [buildEpgItem('Xtream Show')],
            });
            fixture.componentRef.setInput('items', [item]);
            fixture.componentRef.setInput('isSidebarCollapsed', folded);
            fixture.detectChanges();
            await fixture.whenStable();

            await component.onChannelSelected(component.channelsForList()[0]);
            fixture.detectChanges();
            await fixture.whenStable();
        }

        const host = () => fixture.nativeElement as HTMLElement;
        const player = () =>
            host().querySelector('.video-player') as HTMLElement | null;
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

        it('plays on the whole screen with its name, the list under it and no guide', async () => {
            await playFavorite(true);

            expect(player()?.classList).toContain('live-player-phone');
            expect(component.phonePlayer()).toBe(true);
            expect(host().classList).toContain('live-layout--phone-player');
            expect(
                host().querySelector('.live-player-phone__title')?.textContent
            ).toContain('Xtream Live');
            expect(host().querySelector('app-global-favorites-list')).not.toBe(
                null
            );
            expect(host().querySelector('.epg')).toBeNull();
            expect(host().querySelector('app-channel-list-hidden-state')).toBe(
                null
            );
        });

        it('stays the PC’s player and guide on the PC', async () => {
            await playFavorite(false);

            expect(player()).not.toBeNull();
            expect(player()?.classList).not.toContain('live-player-phone');
            expect(component.phonePlayer()).toBe(false);
            expect(host().classList).not.toContain('live-layout--phone-player');
            expect(host().querySelector('.epg')).not.toBeNull();
        });

        it('✕ stops the channel: the list alone, no player', async () => {
            await playFavorite(true);

            closePlayer();
            fixture.detectChanges();

            expect(component.activeDetail()).toBeNull();
            expect(component.phonePlayer()).toBe(false);
            expect(player()).toBeNull();
            expect(host().classList).not.toContain('live-layout--phone-player');
            expect(host().querySelector('app-portal-empty-state')).not.toBe(
                null
            );
        });

        it('keeps the folded list’s way back under the mini', async () => {
            await playFavorite(true, true);

            const restore = jest.fn();
            component.restoreSidebarRequested.subscribe(restore);
            const hidden = fixture.debugElement.query(
                By.css('app-channel-list-hidden-state')
            );
            expect(hidden).not.toBeNull();
            hidden.triggerEventHandler('restore');
            expect(restore).toHaveBeenCalledTimes(1);
        });
    });
});
