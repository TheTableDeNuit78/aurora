import { AsyncPipe } from '@angular/common';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslatePipe } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import { MockPipe } from 'ng-mocks';
import { of, Subject } from 'rxjs';
import { ChannelActions, EpgActions } from '@iptvnator/m3u-state';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    LIVE_EPG_PANEL_STATE_STORAGE_KEY,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    Channel,
    EpgProgram,
    Settings,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import {
    activeChannel,
    activeEpgProgram,
    buildAiringProgram,
    activePlaybackUrl,
    activePlaylist,
    channels,
    channels$,
    activeChannel$,
    channelsLoading,
    currentEpgProgram,
    currentEpgProgram$,
    dataServiceMock,
    epgPrograms$,
    epgProgramsAwaited$,
    epgServiceMock,
    epgUrlSetting,
    epgViewMode,
    player,
    playlistId,
    playlistsServiceMock,
    routerMock,
    sampleChannel,
    showCaptions,
    storeMock,
    stripCountryPrefix,
    syncStoreState,
    translateServiceProvider,
} from './video-player.spec-harness';
import {
    StubChannelListLoadingStateComponent,
    StubEpgGuideComponent,
    StubEpgGuideNowPlayingComponent,
    StubEpgTimelineComponent,
    StubM3uLiveTilesComponent,
    StubPortalEmptyStateComponent,
    StubResizableDirective,
    StubSidebarComponent,
    StubWebPlayerViewComponent,
} from './video-player.spec-stubs';

describe('VideoPlayerComponent', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;
    let headerContext: WorkspaceHeaderContextService;

    const originalElectron = window.electron;

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
    });

    beforeEach(async () => {
        window.electron = {
            platform: 'darwin',
            getEpgProgramsForChannels: jest.fn().mockResolvedValue({}),
            getEpgProgramCoverage: jest.fn().mockResolvedValue([]),
        } as unknown as typeof window.electron;

        syncStoreState(null);
        playlistId.set('playlist-1');
        localStorage.removeItem('m3u-sidebar-width');
        localStorage.removeItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY);
        player.set(VideoPlayer.Html5Player);
        showCaptions.set(false);
        stripCountryPrefix.set(false);
        activePlaybackUrl.set(null);
        channelsLoading.set(false);
        currentEpgProgram.set(null);
        activeEpgProgram.set(null);
        currentEpgProgram$.next(null);
        epgPrograms$.next([]);
        routerMock.currentNavigation.mockReturnValue(null);
        routerMock.navigate.mockClear();
        storeMock.dispatch.mockClear();
        dataServiceMock.sendIpcEvent.mockClear();

        await TestBed.configureTestingModule({
            imports: [VideoPlayerComponent],
            schemas: [NO_ERRORS_SCHEMA],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ id: playlistId(), view: 'all' }),
                        queryParams: of({}),
                        snapshot: {
                            queryParams: {},
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: routerMock,
                },
                {
                    provide: Store,
                    useValue: storeMock,
                },
                translateServiceProvider,
                {
                    provide: DataService,
                    useValue: dataServiceMock,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsEpg() {
                            return Boolean(window.electron);
                        },
                        get isElectron() {
                            return Boolean(window.electron);
                        },
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: playlistsServiceMock,
                },
                {
                    provide: EpgService,
                    useValue: epgServiceMock,
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        resolvedPlaylistId: playlistId,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        showCaptions,
                        stripCountryPrefix,
                        resolvedEpgViewMode: epgViewMode,
                        resolvedEpgOffsetMinutes: signal(0),
                        epgUrl: epgUrlSetting,
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({
                                player: player(),
                                showCaptions: showCaptions(),
                            } as Partial<Settings>)
                        ),
                    },
                },
            ],
        })
            .overrideComponent(VideoPlayerComponent, {
                set: {
                    imports: [
                        AsyncPipe,
                        StubChannelListLoadingStateComponent,
                        StubEpgGuideComponent,
                        StubEpgGuideNowPlayingComponent,
                        StubEpgTimelineComponent,
                        StubM3uLiveTilesComponent,
                        StubPortalEmptyStateComponent,
                        StubResizableDirective,
                        StubSidebarComponent,
                        StubWebPlayerViewComponent,
                        OnTouchPipe,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        headerContext = TestBed.inject(WorkspaceHeaderContextService);
    });

    afterEach(() => {
        fixture?.destroy();
        localStorage.removeItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY);
        window.electron = originalElectron;
    });

    it('registers and clears the workspace guide header shortcut', () => {
        fixture.detectChanges();

        expect(headerContext.action()).toEqual(
            expect.objectContaining({
                id: 'm3u-epg-guide',
                icon: 'grid_view',
            })
        );

        fixture.destroy();
        expect(headerContext.action()).toBeNull();
    });

    it('opens the guide, hides the sidebar without unmounting it, and keeps the player', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        fixture.detectChanges();
        const playerBefore = fixture.nativeElement.querySelector(
            'app-web-player-view'
        );
        expect(playerBefore).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).not.toBeNull();
        const sidebarBefore = fixture.nativeElement.querySelector('.sidebar');
        expect(sidebarBefore).not.toBeNull();
        storeMock.dispatch.mockClear();

        component.openGuide();
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-epg-guide')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-guide-now-playing')
        ).not.toBeNull();
        // Regression: the sidebar used to sit behind `@if (!guideOpen())`, so
        // opening the guide destroyed the channel-list container, whose
        // `ngOnDestroy` dispatches `resetActiveChannel()`. That cleared the
        // active channel and closed the guide again the moment it opened.
        expect(storeMock.dispatch).not.toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );
        const sidebarWhileOpen =
            fixture.nativeElement.querySelector('.sidebar');
        expect(sidebarWhileOpen).toBe(sidebarBefore);
        expect(sidebarWhileOpen.classList).toContain('sidebar--guide-hidden');
        expect(sidebarWhileOpen.hasAttribute('inert')).toBe(true);
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.content-container').classList
        ).toContain('is-guide');
        expect(fixture.nativeElement.querySelector('app-web-player-view')).toBe(
            playerBefore
        );
        expect(headerContext.action()?.active?.()).toBe(true);

        component.closeGuide();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('app-epg-guide')).toBeNull();
        const sidebarAfter = fixture.nativeElement.querySelector('.sidebar');
        expect(sidebarAfter).toBe(sidebarBefore);
        expect(sidebarAfter.classList).not.toContain('sidebar--guide-hidden');
        expect(sidebarAfter.hasAttribute('inert')).toBe(false);
        expect(fixture.nativeElement.querySelector('app-web-player-view')).toBe(
            playerBefore
        );
    });

    it('toggles the guide with G, ignores typing, and lets the guide own other keys', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        fixture.detectChanges();

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'g', bubbles: true })
        );
        fixture.detectChanges();
        expect(component.guideOpen()).toBe(true);

        // Kept down, the key toggles once (3R-TOUCHE-TENUE-DIRECT-F7).
        const keptDown = () =>
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'g',
                    bubbles: true,
                    repeat: true,
                })
            );
        keptDown();
        expect(component.guideOpen()).toBe(true);

        storeMock.dispatch.mockClear();
        const pageDown = new KeyboardEvent('keydown', {
            key: 'PageDown',
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(pageDown);
        expect(pageDown.defaultPrevented).toBe(false);
        expect(storeMock.dispatch).not.toHaveBeenCalledWith(
            expect.objectContaining({
                type: expect.stringContaining('setActiveChannel'),
            })
        );

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'G', bubbles: true })
        );
        expect(component.guideOpen()).toBe(false);
        keptDown();
        expect(component.guideOpen()).toBe(false);

        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();
        input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'g', bubbles: true })
        );
        expect(component.guideOpen()).toBe(false);
        input.remove();
    });

    it('closes the guide when the live player enters fullscreen, and keeps it for a row still flagged radio — Aurora has no radio', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        fixture.detectChanges();
        component.openGuide();
        fixture.detectChanges();

        const playerView = fixture.nativeElement.querySelector(
            'app-web-player-view'
        ) as HTMLElement;
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => playerView,
        });
        document.dispatchEvent(new Event('fullscreenchange'));
        expect(component.guideOpen()).toBe(false);
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => null,
        });

        component.openGuide();
        expect(component.guideOpen()).toBe(true);
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): a row still
        // flagged radio by old data is an ordinary live row, guide included.
        syncStoreState({ ...sampleChannel, radio: 'true' } as Channel);
        fixture.detectChanges();
        expect(component.guideOpen()).toBe(true);
        expect(component.canOpenGuide()).toBe(true);
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
    });

    it('remembers the collapsed dock strip', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        fixture.detectChanges();
        component.openGuide();
        component.setGuideDockCollapsed(true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.content-container').classList
        ).toContain('is-guide-collapsed');
        expect(localStorage.getItem('epg-guide:dock-collapsed')).toBe('1');
        localStorage.removeItem('epg-guide:dock-collapsed');
    });

    it('suspends the docked player shortcuts while the guide is open', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        fixture.detectChanges();
        const dock = fixture.nativeElement.querySelector(
            '.video-player'
        ) as HTMLElement;
        expect(dock.hasAttribute('data-player-shortcuts-suspended')).toBe(
            false
        );

        component.openGuide();
        fixture.detectChanges();
        expect(dock.hasAttribute('data-player-shortcuts-suspended')).toBe(true);

        component.closeGuide();
        fixture.detectChanges();
        expect(dock.hasAttribute('data-player-shortcuts-suspended')).toBe(
            false
        );
    });

    it('derives the docked strip programme from the active channel schedule', () => {
        // The NgRx `currentEpgProgram` retains the previous channel's value
        // across a switch, so the strip must not read it.
        currentEpgProgram.set(buildAiringProgram('Retained Show'));
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        epgPrograms$.next([buildAiringProgram('Sample Now')]);
        fixture.detectChanges();
        component.openGuide();
        fixture.detectChanges();
        const stripProgram = () =>
            fixture.debugElement
                .query(By.directive(StubEpgGuideNowPlayingComponent))
                .componentInstance.program();

        expect(stripProgram()).toEqual(
            expect.objectContaining({ title: 'Sample Now' })
        );
        // The live player's bar reads the same one (5-BARRE-PROGRAMME-F5).
        // Its token by its name: importing it here is forbidden (the
        // fullscreen panel's spec, PLAYER_CHANNEL_ZAP).
        const token = fixture.debugElement.providerTokens.find(
            (candidate) =>
                String(candidate) === 'InjectionToken PLAYER_LIVE_PROGRAMME'
        );
        expect(token).toBeDefined();
        const { onAir } = fixture.debugElement.injector.get(token) as {
            onAir(): { startMs: number } | null;
        };
        const start = Date.parse(stripProgram().start);
        expect(onAir()).toEqual({
            title: 'Sample Now',
            startMs: start,
            stopMs: start + 3_600_000,
        });
        // On the viewer's clock: the guide's offset applied.
        const offset = TestBed.inject(SettingsStore)
            .resolvedEpgOffsetMinutes as unknown as {
            set(minutes: number): void;
        };
        offset.set(5);
        expect(onAir()?.startMs).toBe(start + 5 * 60_000);
        offset.set(0);

        syncStoreState({
            ...sampleChannel,
            id: 'channel-2',
            url: 'http://localhost/other.m3u8',
            name: 'Other TV',
            tvg: { id: 'other-tvg-id', name: 'Other TV', logo: '' },
        } as Channel);
        epgPrograms$.next([buildAiringProgram('Other Now', 'other-tvg-id')]);
        fixture.detectChanges();

        expect(stripProgram()).toEqual(
            expect.objectContaining({ title: 'Other Now' })
        );

        epgPrograms$.next([]);
        fixture.detectChanges();

        expect(stripProgram()).toBeNull();
        expect(onAir()).toBeNull();
    });

    // The lock of 5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4.
    it('shows the logo the guide gave last until it answers, never the previous channel’s', () => {
        const answer = new Subject<Map<string, { iconUrl: string } | null>>();
        jest.spyOn(
            epgServiceMock,
            'getChannelMetadataForChannels'
        ).mockReturnValue(answer);
        const last = jest
            .spyOn(epgServiceMock, 'lastChannelLogos')
            .mockReturnValue(new Map([['news', 'last.png']]));
        activePlaylist.set({ epgUrls: ['http://guide.test/liste'] });
        const logo = () => component.timelineChannelLogo();
        const play = (id: string) => {
            activeChannel.set({
                ...sampleChannel,
                tvg: { ...sampleChannel.tvg, id, logo: '' },
            });
            fixture.detectChanges();
        };

        play('news');
        expect(logo()).toBe('last.png');
        expect(last).toHaveBeenLastCalledWith({
            sourceUrls: ['http://guide.test/liste'],
        });
        answer.next(new Map([['news', { iconUrl: ' new.png ' }]]));
        expect(logo()).toBe('new.png');

        play('sport');
        expect(logo()).toBe('');

        // The Settings' guides, asked here, may lack what its own guide gave.
        play('news');
        answer.next(new Map([['news', null]]));
        expect(logo()).toBe('last.png');
        activePlaylist.set(null);
        jest.restoreAllMocks();
    });

    it('disables the guide header action while nothing can host the guide', () => {
        syncStoreState(null);
        fixture.detectChanges();

        expect(headerContext.action()?.disabled?.()).toBe(true);

        syncStoreState(sampleChannel);
        fixture.detectChanges();

        expect(headerContext.action()?.disabled?.()).toBe(false);
    });

    it('closes the guide when the active playlist changes', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        fixture.detectChanges();
        component.openGuide();
        fixture.detectChanges();
        expect(component.guideOpen()).toBe(true);

        playlistId.set('playlist-2');
        fixture.detectChanges();

        expect(component.guideOpen()).toBe(false);
    });

    it('strips country prefixes from the timeline and player titles when enabled', () => {
        stripCountryPrefix.set(true);
        syncStoreState({ ...sampleChannel, name: 'US | CNN' } as Channel);

        fixture.detectChanges();

        expect(component.timelineChannelName()).toBe('CNN');
        expect(component.inlinePlayerTitle()).toBe('CNN');
    });

    it('keeps raw channel names while prefix stripping is disabled', () => {
        syncStoreState({ ...sampleChannel, name: 'US | CNN' } as Channel);

        fixture.detectChanges();

        expect(component.timelineChannelName()).toBe('US | CNN');
    });

    it('renders the inline player with the embedded EPG panel', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);

        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.video-player')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).not.toBeNull();
    });

    it('swaps the timeline for the list view when epgViewMode is "list"', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        epgViewMode.set('list');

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

        epgViewMode.set('timeline'); // restore for sibling tests
    });

    it('hides EPG controls and the guide header action in browser/PWA playback', () => {
        fixture.destroy();
        window.electron = undefined as unknown as typeof window.electron;

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        headerContext = TestBed.inject(WorkspaceHeaderContextService);
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);

        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('app-web-player-view')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.epg')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-epg-timeline')
        ).toBeNull();
        expect(headerContext.action()).toBeNull();
    });

    // The remote control left Aurora (3R-TELECOMMANDE-SUPPRIMER-F5; Hugo,
    // 12 Dec 2026 at 16:09: « La télécommande, supprime-la. »): even a bridge
    // that still offers its three methods is never asked anything.
    it('neither listens to a remote control nor tells one what plays', () => {
        fixture.destroy();
        const bridge = {
            platform: 'darwin',
            updateRemoteControlStatus: jest.fn(),
            onChannelChange: jest.fn(() => jest.fn()),
            onRemoteControlCommand: jest.fn(() => jest.fn()),
            getEpgProgramsForChannels: jest.fn().mockResolvedValue({}),
            getEpgProgramCoverage: jest.fn().mockResolvedValue([]),
        };
        window.electron = bridge as unknown as typeof window.electron;

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        syncStoreState(sampleChannel);
        fixture.detectChanges();
        syncStoreState(null);
        fixture.destroy();

        expect(bridge.onChannelChange).not.toHaveBeenCalled();
        expect(bridge.onRemoteControlCommand).not.toHaveBeenCalled();
        expect(bridge.updateRemoteControlStatus).not.toHaveBeenCalled();
    });

    it('plays inline beside the inline EPG — MPV and VLC are gone', () => {
        // 3R-LECTEURS-P18F-2-3: no external-player branch is left — no
        // "EPG only" layout, no docked strip for an external player.
        syncStoreState(sampleChannel);

        fixture.detectChanges();

        expect(
            fixture.debugElement.query(By.directive(StubWebPlayerViewComponent))
        ).not.toBeNull();
        const epg = fixture.nativeElement.querySelector('.epg');
        expect(epg?.classList.contains('epg--inline')).toBe(true);
        expect(
            fixture.nativeElement.querySelector('.guide-dock--external')
        ).toBeNull();
        expect(dataServiceMock.sendIpcEvent).not.toHaveBeenCalled();
    });

    it('keeps DASH channels inline', () => {
        syncStoreState({
            ...sampleChannel,
            url: 'http://localhost/live.mpd',
        } as Channel);

        fixture.detectChanges();

        const playerView = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        );
        expect(playerView).not.toBeNull();
        expect(dataServiceMock.sendIpcEvent).not.toHaveBeenCalled();
    });

    it('owns a collision-safe live session key that ignores resolved URL changes', () => {
        playlistId.set('playlist|one');
        syncStoreState({ ...sampleChannel, id: 'channel|one' } as Channel);
        activePlaybackUrl.set('https://archive.example/first.m3u8');
        fixture.detectChanges();

        const playerView = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        const expected = createPlaybackSessionKey({
            kind: 'live',
            sourceId: 'playlist|one',
            contentId: 'channel|one',
        });
        expect(playerView.playbackSessionKey()).toBe(expected);

        activePlaybackUrl.set('https://archive.example/second.m3u8');
        fixture.detectChanges();
        expect(playerView.playbackSessionKey()).toBe(expected);

        syncStoreState({ ...sampleChannel, id: 'channel|two' } as Channel);
        fixture.detectChanges();
        expect(playerView.playbackSessionKey()).not.toBe(expected);
    });

    it('routes catch-up playback that resolves to a DASH URL inline as well', () => {
        syncStoreState(sampleChannel);
        activePlaybackUrl.set('http://localhost/archive/replay.mpd');

        fixture.detectChanges();

        const playerView = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        );
        expect(playerView).not.toBeNull();
    });

    it('keeps a DASH channel inline when its catch-up resolves to a non-DASH URL', () => {
        syncStoreState({
            ...sampleChannel,
            url: 'http://localhost/live.mpd',
        } as Channel);
        activePlaybackUrl.set('http://localhost/archive/replay.m3u8');

        fixture.detectChanges();

        // The inline player must stay — otherwise the session has no player
        // at all.
        expect(
            fixture.debugElement.query(By.directive(StubWebPlayerViewComponent))
        ).not.toBeNull();
    });

    it('extracts DRM lazily from raw KODIPROP for pre-upgrade playlists', () => {
        const kid = '00112233445566778899aabbccddeeff';
        const key = 'ffeeddccbbaa99887766554433221100';
        syncStoreState({
            ...sampleChannel,
            url: 'http://localhost/enc.mpd',
            raw: [
                '#EXTINF:-1,Encrypted',
                '#KODIPROP:inputstream.adaptive.license_type=clearkey',
                `#KODIPROP:inputstream.adaptive.license_key=${kid}:${key}`,
                'http://localhost/enc.mpd',
            ].join('\r\n'),
        } as Channel);
        player.set(VideoPlayer.Html5Player);

        fixture.detectChanges();

        const stub = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        expect(stub.playback()).toEqual(
            expect.objectContaining({
                drm: {
                    licenseType: 'clearkey',
                    supported: true,
                    clearKeys: { [kid]: key },
                },
            })
        );
    });

    // C318 c: ArtPlayer gone, a DASH channel plays in the HTML5 player.
    it('plays DASH channels in the HTML5 player and forwards the ClearKey DRM config', () => {
        const drm = {
            licenseType: 'clearkey',
            supported: true,
            clearKeys: { '11223344556677889900aabbccddeeff': 'f'.repeat(32) },
        };
        syncStoreState({
            ...sampleChannel,
            url: 'http://localhost/live.mpd',
            drm,
        } as Channel);

        fixture.detectChanges();

        const stub = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        expect(stub.playback()).toEqual(expect.objectContaining({ drm }));
    });

    it.each(['', 'false', undefined])(
        'plays an ordinary audio-only channel (radio=%p) in the web player, never the audio player',
        (radio) => {
            // Guard set by window 1 before the radio removal (17 Nov 2026 at
            // 04:16, Hugo 04:04: « pas de régression »): a channel whose
            // stream carries only sound, but is not a radio station, must
            // keep playing exactly as before — in the web player.
            const audioOnlyChannel = {
                ...sampleChannel,
                url: 'https://example.com/live/sound-only.mp3',
                radio,
            } as Channel;
            syncStoreState(audioOnlyChannel);
            player.set(VideoPlayer.Html5Player);
            fixture.detectChanges();

            expect(
                fixture.nativeElement.querySelector('app-web-player-view')
            ).not.toBeNull();
            expect(
                fixture.nativeElement.querySelector('app-audio-player')
            ).toBeNull();
        }
    );

    it('restores the collapsed live EPG panel state for inline playback', () => {
        fixture.destroy();
        localStorage.setItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY, 'collapsed');

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        headerContext = TestBed.inject(WorkspaceHeaderContextService);
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);

        fixture.detectChanges();

        expect(component.isLiveEpgPanelCollapsed()).toBe(true);
        expect(
            fixture.nativeElement
                .querySelector('.epg')
                .classList.contains('epg-collapsed')
        ).toBe(true);

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );
        expect(timeline.componentInstance.collapsed()).toBe(true);
    });

    it('persists live EPG panel toggle changes from the timeline', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);

        fixture.detectChanges();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );

        timeline.componentInstance.collapsedChange.emit(true);
        fixture.detectChanges();

        expect(component.isLiveEpgPanelCollapsed()).toBe(true);
        expect(timeline.componentInstance.collapsed()).toBe(true);
        expect(localStorage.getItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY)).toBe(
            'collapsed'
        );

        timeline.componentInstance.collapsedChange.emit(false);
        fixture.detectChanges();

        expect(component.isLiveEpgPanelCollapsed()).toBe(false);
        expect(timeline.componentInstance.collapsed()).toBe(false);
        expect(localStorage.getItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY)).toBe(
            'expanded'
        );
    });

    it('sums up the programme on air of the open channel, never the previous one, and waits for its guide', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        // The store keeps the previous channel's across a switch.
        currentEpgProgram.set(buildAiringProgram('Retained Show'));
        epgPrograms$.next([buildAiringProgram('Current Show')]);
        fixture.detectChanges();
        const panel = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance as StubEpgTimelineComponent;

        expect(panel.summary()).toEqual(
            expect.objectContaining({ title: 'Current Show' })
        );
        expect(panel.summaryLabelKey()).toBe('EPG.CURRENT_PROGRAM');
        expect(panel.loading()).toBe(false);

        epgPrograms$.next([]);
        epgProgramsAwaited$.next(true);
        fixture.detectChanges();
        expect(panel.summary()).toBeNull();
        // No guide anywhere: nothing to wait for, the panel says so at once.
        expect(panel.loading()).toBe(false);
        epgUrlSetting.set(['https://example.org/guide.xml']);
        fixture.detectChanges();
        expect(panel.loading()).toBe(true);
        epgViewMode.set('list');
        fixture.detectChanges();
        const list = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );
        expect(list.name).toBe('app-epg-list-view');
        expect(list.componentInstance.loading()).toBe(true);
        epgViewMode.set('timeline');

        component.openGuide();
        fixture.detectChanges();
        const strip = fixture.debugElement.query(
            By.directive(StubEpgGuideNowPlayingComponent)
        ).componentInstance as StubEpgGuideNowPlayingComponent;
        expect(strip.loading()).toBe(true);
        epgProgramsAwaited$.next(false);
        epgUrlSetting.set([]);
    });

    it('uses the active playback override url when archive playback is active', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        activePlaybackUrl.set('http://localhost/archive.m3u8?utc=123&lutc=456');

        fixture.detectChanges();

        expect(component.playbackChannel()?.url).toBe(
            'http://localhost/archive.m3u8?utc=123&lutc=456'
        );
        expect(component.embeddedPlayback()?.isLive).toBe(false);

        activePlaybackUrl.set(null);
        fixture.detectChanges();

        expect(component.playbackChannel()?.url).toBe(sampleChannel.url);
        expect(component.embeddedPlayback()?.isLive).toBe(true);
    });

    it('passes the active archive EPG program to the EPG list for highlighting', () => {
        const archivedProgram: EpgProgram = {
            channel: 'sample-tvg-id',
            start: '2026-06-28T09:00:00.000Z',
            stop: '2026-06-28T10:00:00.000Z',
            title: 'Archived Show',
            desc: null,
            category: null,
            startTimestamp: 1782637200,
            stopTimestamp: 1782640800,
        };
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        activePlaybackUrl.set('http://localhost/archive.m3u8?utc=123&lutc=456');
        activeEpgProgram.set(archivedProgram);

        fixture.detectChanges();

        const epgList = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );

        expect(epgList.componentInstance.activeProgram()).toEqual(
            archivedProgram
        );
    });

    it('shows the active archive EPG program in the inline panel summary', () => {
        const archivedProgram = buildProgram('Archived Show');
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        activePlaybackUrl.set('http://localhost/archive.m3u8?utc=123&lutc=456');
        activeEpgProgram.set(archivedProgram);

        fixture.detectChanges();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );

        expect(timeline.componentInstance.summary()).toEqual(
            expect.objectContaining({ title: 'Archived Show' })
        );
        expect(timeline.componentInstance.summaryLabelKey()).toBe(
            'EPG.ARCHIVE_PLAYBACK'
        );
        expect(timeline.componentInstance.isLivePlayback()).toBe(false);
    });

    it('dispatches return-to-live from the inline EPG panel', () => {
        syncStoreState(sampleChannel);
        player.set(VideoPlayer.Html5Player);
        activePlaybackUrl.set('http://localhost/archive.m3u8?utc=123&lutc=456');
        activeEpgProgram.set(buildProgram('Archived Show'));

        fixture.detectChanges();

        const timeline = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        );
        timeline.componentInstance.returnToLive.emit();

        expect(storeMock.dispatch).toHaveBeenCalledWith(
            EpgActions.returnToLivePlayback()
        );
    });

    it('updates the outer sidebar width while grouped view requests a larger total width', () => {
        fixture.detectChanges();

        component.onGroupedSidebarWidthRequested(540);
        fixture.detectChanges();

        const sidebar = fixture.nativeElement.querySelector(
            '.sidebar'
        ) as HTMLElement | null;

        expect(sidebar?.style.width).toBe('540px');
    });

    it('uses the single-pane sidebar key for all-channel view instead of the groups total key', () => {
        fixture.destroy();

        localStorage.setItem('m3u-sidebar-width', '320');
        localStorage.setItem('m3u-groups-sidebar-width', '560');

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        headerContext = TestBed.inject(WorkspaceHeaderContextService);

        fixture.detectChanges();

        const sidebar = fixture.nativeElement.querySelector(
            '.sidebar'
        ) as HTMLElement | null;

        expect(sidebar?.style.width).toBe('320px');
    });

    it('tracks manual sidebar resize and persists the committed width', () => {
        fixture.detectChanges();

        component.onSidebarWidthChange(420);
        fixture.detectChanges();

        const sidebar = fixture.nativeElement.querySelector(
            '.sidebar'
        ) as HTMLElement | null;

        expect(sidebar?.style.width).toBe('420px');

        component.onSidebarResizeEnd(420);

        expect(localStorage.getItem('m3u-sidebar-width')).toBe('420');
    });

    it('clamps and persists grouped-view sidebar width requests on resize end', () => {
        fixture.detectChanges();

        component.onGroupedSidebarWidthRequestEnded(640);
        fixture.detectChanges();

        const sidebar = fixture.nativeElement.querySelector(
            '.sidebar'
        ) as HTMLElement | null;

        expect(sidebar?.style.width).toBe('600px');
        expect(localStorage.getItem('m3u-sidebar-width')).toBe('600');
    });

    it('renders the shared empty state when no channel is active', () => {
        fixture.detectChanges();

        const emptyState = fixture.nativeElement.querySelector(
            'app-portal-empty-state'
        ) as HTMLElement | null;

        expect(emptyState).not.toBeNull();
        expect(emptyState?.textContent).toContain(
            'CHANNELS.SELECT_CHANNEL_PLAYBACK'
        );
    });

    it('reuses the registered header shortcut callback to toggle the guide', () => {
        syncStoreState(sampleChannel);
        fixture.detectChanges();

        headerContext.action()?.run();
        expect(component.guideOpen()).toBe(true);

        headerContext.action()?.run();
        expect(component.guideOpen()).toBe(false);
    });

    it('switches channels by number through a playback request', () => {
        syncStoreState(sampleChannel);
        fixture.detectChanges();

        component.switchToChannelByNumber(1);

        expect(storeMock.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: sampleChannel,
                startPlayback: true,
            })
        );
    });

    // The « open in its playlist » of a live favourite or recent channel
    // (live-collection-playlist-navigation.ts); the global search page that
    // used it too left the app (R3, C215 a).
    it('opens an M3U channel passed by route state', () => {
        const collectionChannel = {
            ...sampleChannel,
            id: 'collection-channel',
            url: 'http://localhost/collection-live.m3u8',
            name: 'Collection Live',
        } as Channel;
        routerMock.currentNavigation.mockReturnValue({
            extras: {
                state: {
                    openM3uChannelUrl: collectionChannel.url,
                },
            },
        });
        activeChannel.set(null);
        activeChannel$.next(null);
        channels.set([sampleChannel, collectionChannel]);
        channels$.next([sampleChannel, collectionChannel]);

        fixture.detectChanges();

        expect(storeMock.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({ channel: collectionChannel })
        );
    });

    it('changes channels from keyboard navigation through a playback request', () => {
        const nextChannel = {
            ...sampleChannel,
            id: 'channel-2',
            url: 'http://localhost/next.m3u8',
            name: 'Next TV',
        };
        activeChannel.set(sampleChannel);
        activeChannel$.next(sampleChannel);
        channels.set([sampleChannel, nextChannel]);
        channels$.next([sampleChannel, nextChannel]);
        fixture.detectChanges();

        (
            component as unknown as {
                handleRemoteChannelChange(direction: 'up' | 'down'): void;
            }
        ).handleRemoteChannelChange('down');

        expect(storeMock.dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: nextChannel,
                startPlayback: true,
            })
        );
    });

    it('does not reset active timeshift on the now-tick during an EPG gap', () => {
        // In catch-up (activePlaybackUrl set) with programmes that don't cover
        // "now", the 30s tick must NOT dispatch resetActiveEpgProgram — that
        // reducer nulls activePlaybackUrl and would silently drop the user back
        // to the live stream every 30 seconds.
        syncStoreState(sampleChannel);
        activePlaybackUrl.set('http://localhost/catchup.m3u8');
        fixture.detectChanges();
        storeMock.dispatch.mockClear();

        epgPrograms$.next([buildProgram('Earlier')]); // no programme airing now
        fixture.detectChanges();

        expect(storeMock.dispatch).not.toHaveBeenCalledWith(
            EpgActions.resetActiveEpgProgram()
        );
    });

    it('still clears stale EPG state on the now-tick when playing live', () => {
        syncStoreState(sampleChannel);
        activePlaybackUrl.set(null); // live, not timeshift
        fixture.detectChanges();
        storeMock.dispatch.mockClear();

        epgPrograms$.next([buildProgram('Earlier')]);
        fixture.detectChanges();

        expect(storeMock.dispatch).toHaveBeenCalledWith(
            EpgActions.resetActiveEpgProgram()
        );
    });

    describe('EPG needs-setup empty state', () => {
        beforeEach(() => {
            // Earlier tests leave programmes in the shared subject; the
            // component keeps a live subscription, so this reset reaches it.
            epgUrlSetting.set([]);
            epgPrograms$.next([]);
        });

        afterEach(() => {
            epgUrlSetting.set([]);
            epgPrograms$.next([]);
        });

        it('claims needs-setup only while no EPG source exists anywhere', () => {
            expect(component.liveEpgEmptyReason()).toBe('m3u-needs-setup');

            epgUrlSetting.set(['https://example.org/guide.xml']);

            expect(component.liveEpgEmptyReason()).toBe('none');
        });

        it('never overrides a channel that actually has programmes', () => {
            // Uploaded XMLTV files produce programmes without any
            // configured source URL — the ribbon must win over the hint.
            epgPrograms$.next([buildProgram('Morning Bulletin')]);

            expect(component.liveEpgEmptyReason()).toBe('none');
        });

        it('deep links the empty-state button to the EPG settings page', () => {
            component.openEpgSettings();

            expect(routerMock.navigate).toHaveBeenCalledWith([
                '/workspace/settings',
                'epg',
            ]);
        });
    });
});

function buildProgram(title: string): EpgProgram {
    return {
        start: '2026-04-05T11:30:00.000Z',
        stop: '2026-04-05T12:30:00.000Z',
        channel: 'sample-tvg-id',
        title,
        desc: null,
        category: null,
        startTimestamp: 1775388600,
        stopTimestamp: 1775392200,
    };
}
