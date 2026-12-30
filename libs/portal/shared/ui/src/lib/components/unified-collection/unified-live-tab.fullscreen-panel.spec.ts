import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    PLAYER_CHANNEL_ZAP,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { EpgListViewComponent, EpgTimelineComponent } from '@iptvnator/ui/epg';
import { ResizableDirective } from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import { EpgProgram, VideoPlayer } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    StreamResolverService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import { GlobalFavoritesListComponent } from '../global-favorites-list/global-favorites-list.component';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { createUnifiedLivePlaybackSessionKey } from './unified-live-playback-session-key';
import {
    StubEpgTimelineComponent,
    StubGlobalFavoritesListComponent,
    StubResizableDirective,
    StubWebPlayerViewComponent,
} from './unified-live-tab.spec-stubs';

/**
 * Focused spec for the fullscreen channel panel's zapping contract — kept
 * separate from the main layout spec, which sits at the max-lines test budget.
 */
describe('UnifiedLiveTabComponent fullscreen channel panel', () => {
    let fixture: ComponentFixture<UnifiedLiveTabComponent>;
    let component: UnifiedLiveTabComponent;
    let streamResolver: {
        resolveLiveDetail: jest.Mock;
        loadEpgItems: jest.Mock;
        resolveM3uPlaybackDetail: jest.Mock;
        resolveXtreamCatchupUrl: jest.Mock;
        loadM3uProgramsForItem: jest.Mock;
        loadEpgForItems: jest.Mock;
    };
    let recentData: { recordLivePlayback: jest.Mock };
    let player = signal(VideoPlayer.Html5Player);
    const originalElectron = window.electron;

    beforeEach(async () => {
        window.electron = { platform: 'darwin' } as typeof window.electron;
        localStorage.removeItem('live-epg-panel-state');
        player = signal(VideoPlayer.Html5Player);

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
            loadM3uProgramsForItem: jest.fn().mockResolvedValue([]),
            loadEpgForItems: jest.fn().mockResolvedValue(new Map()),
        };
        recentData = { recordLivePlayback: jest.fn() };

        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), UnifiedLiveTabComponent],
            providers: [
                { provide: StreamResolverService, useValue: streamResolver },
                { provide: UnifiedRecentDataService, useValue: recentData },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: true,
                        get supportsEpg() {
                            return Boolean(window.electron);
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        stripCountryPrefix: signal(false),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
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

    it.each(Object.values(VideoPlayer))(
        'renders M3U DASH with Shaka and retains the %s preference',
        async (configuredPlayer) => {
            player.set(configuredPlayer);
            const item = {
                ...buildM3uLiveItem(),
                streamUrl: 'https://example.com/live.mpd',
            };
            const drm = {
                licenseType: 'clearkey',
                supported: true,
                clearKeys: { kid: 'key' },
            };
            streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
                epgMode: 'm3u',
                playback: { streamUrl: item.streamUrl, title: item.name, drm },
                epgPrograms: [],
            });
            recentData.recordLivePlayback.mockResolvedValue(item);
            fixture.componentRef.setInput('items', [item]);
            fixture.componentRef.setInput('mode', 'recent');
            fixture.detectChanges();
            await component.onChannelSelected(component.channelsForList()[0]);
            fixture.detectChanges();

            const webPlayer = fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            ).componentInstance as StubWebPlayerViewComponent;
            expect(webPlayer.playback()?.drm).toEqual(drm);
            expect(player()).toBe(configuredPlayer);
        }
    );

    it('re-words the panel title after a runtime language switch', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: { SIDEBAR: { RECENT: 'Recently viewed' } },
        });
        translate.setTranslation('ru', {
            PORTALS: { SIDEBAR: { RECENT: 'Недавно просмотренные' } },
        });
        translate.use('en');
        fixture.componentRef.setInput('mode', 'recent');

        expect(component.panelTitle()).toBe('Recently viewed');

        translate.use('ru');

        expect(component.panelTitle()).toBe('Недавно просмотренные');
    });

    it('correlates an inline row with its session key, not its stream URL', async () => {
        const item = buildM3uLiveItem();
        streamResolver.resolveM3uPlaybackDetail.mockResolvedValue({
            epgMode: 'm3u',
            playback: { streamUrl: item.streamUrl, title: item.name },
            epgPrograms: [],
        });
        recentData.recordLivePlayback.mockResolvedValue(item);
        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        await fixture.whenStable();
        await component.onChannelSelected(component.channelsForList()[0]);
        const gate = TestBed.inject(PlaybackHistoryGate);

        // The same URL played from another playlist does not confirm it.
        gate.confirm({
            sessionKey: 'live:another-playlist:m3u-channel',
            streamUrls: [item.streamUrl],
        });
        await fixture.whenStable();
        expect(recentData.recordLivePlayback).not.toHaveBeenCalled();

        // The row's own player does, even after switching to catch-up.
        gate.confirm({
            sessionKey: component.playbackSessionKey(),
            streamUrls: ['https://example.com/archive.m3u8'],
        });
        await fixture.whenStable();
        expect(recentData.recordLivePlayback).toHaveBeenCalledWith(item);
    });

    it('moves a row that played to the top of Recently Viewed after another row was selected', async () => {
        const first = buildM3uLiveItem();
        const second: UnifiedCollectionItem = {
            ...first,
            uid: 'm3u::pl-1::m3u-channel-2',
            name: 'M3U Live 2',
            channelId: 'm3u-channel-2',
            tvgId: 'm3u-channel-2',
            streamUrl: 'https://example.com/m3u-2.m3u8',
        };
        streamResolver.resolveM3uPlaybackDetail.mockImplementation(
            async (item: UnifiedCollectionItem) => ({
                epgMode: 'm3u',
                playback: { streamUrl: item.streamUrl, title: item.name },
                epgPrograms: [],
            })
        );
        recentData.recordLivePlayback.mockImplementation(
            async (item: UnifiedCollectionItem) => item
        );
        const played = jest.fn();
        component.itemPlayed.subscribe(played);
        fixture.componentRef.setInput('items', [first, second]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();
        const row = (name: string) =>
            component
                .channelsForList()
                .find((channel) => channel.name === name)!;

        await component.onChannelSelected(row('M3U Live'));
        await component.onChannelSelected(row('M3U Live 2'));
        // The first row's playback is confirmed only now, after the switch.
        TestBed.inject(PlaybackHistoryGate).confirm({
            sessionKey: createUnifiedLivePlaybackSessionKey(first),
            streamUrls: [first.streamUrl],
        });
        await fixture.whenStable();

        expect(recentData.recordLivePlayback).toHaveBeenCalledWith(first);
        expect(played).toHaveBeenCalledWith(first);
    });

    it('keeps the current detail (and its fullscreen player) mounted while the next selection resolves', async () => {
        const first = buildM3uLiveItem();
        const second: UnifiedCollectionItem = {
            ...first,
            uid: 'm3u::pl-1::m3u-channel-2',
            name: 'M3U Live 2',
            channelId: 'm3u-channel-2',
            tvgId: 'm3u-channel-2',
            streamUrl: 'https://example.com/m3u-2.m3u8',
        };
        const detailFor = (item: UnifiedCollectionItem) => ({
            epgMode: 'm3u' as const,
            playback: { streamUrl: item.streamUrl, title: item.name },
            channel: {
                id: item.channelId,
                name: item.name,
                url: item.streamUrl,
                group: { title: 'News' },
                tvg: {
                    id: item.tvgId,
                    name: item.name,
                    url: '',
                    logo: '',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [],
        });
        let resolveSecond: (
            detail: ReturnType<typeof detailFor>
        ) => void = () => undefined;
        streamResolver.resolveM3uPlaybackDetail
            .mockResolvedValueOnce(detailFor(first))
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );
        recentData.recordLivePlayback.mockImplementation(
            async (item: UnifiedCollectionItem) => item
        );

        fixture.componentRef.setInput('items', [first, second]);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.detectChanges();
        await fixture.whenStable();

        await component.onChannelSelected(component.channelsForList()[0]);
        fixture.detectChanges();
        const firstDetail = component.activeDetail();
        expect(firstDetail?.playback.streamUrl).toBe(first.streamUrl);
        const firstSessionKey = component.playbackSessionKey();
        const playerView = () =>
            fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            );
        expect(playerView()).not.toBeNull();

        // A zap from the fullscreen panel: the mounted player (the fullscreen
        // element) must survive the resolution round-trip. Only the row
        // highlight moves ahead; the item stays paired with the detail the
        // player is still showing, so the session key and the archive
        // metadata derived from it keep describing that stream.
        const pending = component.onChannelSelected(
            component.channelsForList()[1]
        );
        fixture.detectChanges();
        expect(component.activeUid()).toBe(second.uid);
        expect(component.activeItem()).toBe(first);
        expect(component.activeDetail()).toBe(firstDetail);
        expect(component.playbackSessionKey()).toBe(firstSessionKey);
        expect(playerView()).not.toBeNull();

        resolveSecond(detailFor(second));
        await pending;
        fixture.detectChanges();
        expect(component.activeItem()).toBe(second);
        expect(component.activeDetail()?.playback.streamUrl).toBe(
            second.streamUrl
        );
        expect(component.playbackSessionKey()).not.toBe(firstSessionKey);
    });

    it('plays the row a second activation was aimed at, not the retained stream', async () => {
        // The click on B starts resolving while A's detail stays mounted, so
        // `activeUid` is B but `activeDetail` is A's. A second activation of B
        // (Enter, since C514 A removed the hidden double-click) must neither
        // restart B's resolution nor leave A playing once B is in.
        const first = buildM3uLiveItem();
        const second: UnifiedCollectionItem = {
            ...first,
            uid: 'm3u::pl-1::m3u-channel-2',
            name: 'M3U Live 2',
            channelId: 'm3u-channel-2',
            tvgId: 'm3u-channel-2',
            streamUrl: 'https://example.com/m3u-2.m3u8',
        };
        const detailFor = (item: UnifiedCollectionItem) => ({
            epgMode: 'm3u' as const,
            playback: { streamUrl: item.streamUrl, title: item.name },
            channel: {
                id: item.channelId,
                name: item.name,
                url: item.streamUrl,
                group: { title: 'News' },
                tvg: {
                    id: item.tvgId,
                    name: item.name,
                    url: '',
                    logo: '',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [],
        });
        let resolveSecond: (
            detail: ReturnType<typeof detailFor>
        ) => void = () => undefined;
        streamResolver.resolveM3uPlaybackDetail
            .mockResolvedValueOnce(detailFor(first))
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );
        recentData.recordLivePlayback.mockImplementation(
            async (item: UnifiedCollectionItem) => item
        );
        fixture.componentRef.setInput('items', [first, second]);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.detectChanges();
        await fixture.whenStable();
        await component.onChannelSelected(component.channelsForList()[0]);
        expect(component.inlinePlayback()?.streamUrl).toBe(first.streamUrl);

        const pending = component.onChannelSelected(
            component.channelsForList()[1]
        );
        expect(component.activeUid()).toBe(second.uid);
        expect(component.activeItem()).toBe(first);

        await component.onChannelPlaybackRequested(
            component.channelsForList()[1]
        );
        // No second resolution of B; A keeps playing until B is in.
        expect(streamResolver.resolveM3uPlaybackDetail).toHaveBeenCalledTimes(
            2
        );
        expect(component.inlinePlayback()?.streamUrl).toBe(first.streamUrl);

        resolveSecond(detailFor(second));
        await pending;
        expect(component.activeItem()).toBe(second);
        expect(component.inlinePlayback()?.streamUrl).toBe(second.streamUrl);
    });

    it('lets a click on the retained row supersede the replacement still resolving', async () => {
        // A is on screen, B is pending: clicking A again is a new selection
        // (A is not the highlight), so B's late answer must be dropped.
        const first = buildM3uLiveItem();
        const second: UnifiedCollectionItem = {
            ...first,
            uid: 'm3u::pl-1::m3u-channel-2',
            name: 'M3U Live 2',
            channelId: 'm3u-channel-2',
            tvgId: 'm3u-channel-2',
            streamUrl: 'https://example.com/m3u-2.m3u8',
        };
        const detailFor = (item: UnifiedCollectionItem) => ({
            epgMode: 'm3u' as const,
            playback: { streamUrl: item.streamUrl, title: item.name },
            channel: {
                id: item.channelId,
                name: item.name,
                url: item.streamUrl,
                group: { title: 'News' },
                tvg: {
                    id: item.tvgId,
                    name: item.name,
                    url: '',
                    logo: '',
                    rec: '',
                },
                http: { referrer: '', 'user-agent': '', origin: '' },
                radio: 'false',
                epgParams: '',
            },
            epgPrograms: [],
        });
        let resolveSecond: (
            detail: ReturnType<typeof detailFor>
        ) => void = () => undefined;
        streamResolver.resolveM3uPlaybackDetail
            .mockResolvedValueOnce(detailFor(first))
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            )
            .mockResolvedValueOnce(detailFor(first));
        recentData.recordLivePlayback.mockImplementation(
            async (item: UnifiedCollectionItem) => item
        );

        fixture.componentRef.setInput('items', [first, second]);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.detectChanges();
        await fixture.whenStable();
        await component.onChannelSelected(component.channelsForList()[0]);
        const pending = component.onChannelSelected(
            component.channelsForList()[1]
        );
        expect(component.activeUid()).toBe(second.uid);

        await component.onChannelSelected(component.channelsForList()[0]);
        expect(streamResolver.resolveM3uPlaybackDetail).toHaveBeenCalledTimes(
            3
        );
        expect(component.activeUid()).toBe(first.uid);

        resolveSecond(detailFor(second));
        await pending;
        expect(component.activeItem()).toBe(first);
        expect(component.activeUid()).toBe(first.uid);
    });

    it.each([false, true])(
        'keeps a catch-up override through replacement resolution (fails: %s)',
        async (fails) => {
            // The mounted player is showing an archive programme; clearing the
            // override before the replacement resolves would drop it back to the
            // old channel's live URL for the length of the round-trip.
            const first = buildM3uLiveItem();
            const second: UnifiedCollectionItem = {
                ...first,
                uid: 'm3u::pl-1::m3u-channel-2',
                name: 'M3U Live 2',
                channelId: 'm3u-channel-2',
                tvgId: 'm3u-channel-2',
                streamUrl: 'https://example.com/m3u-2.m3u8',
            };
            const detailFor = (item: UnifiedCollectionItem) => ({
                epgMode: 'm3u' as const,
                playback: { streamUrl: item.streamUrl, title: item.name },
                channel: {
                    id: item.channelId,
                    name: item.name,
                    url: item.streamUrl,
                    group: { title: 'News' },
                    tvg: {
                        id: item.tvgId,
                        name: item.name,
                        url: '',
                        logo: '',
                        rec: '',
                    },
                    http: { referrer: '', 'user-agent': '', origin: '' },
                    radio: 'false',
                    epgParams: '',
                },
                epgPrograms: [],
            });
            let resolveSecond: (
                detail: ReturnType<typeof detailFor>
            ) => void = () => undefined;
            let rejectSecond: (error: Error) => void = () => undefined;
            streamResolver.resolveM3uPlaybackDetail
                .mockResolvedValueOnce(detailFor(first))
                .mockImplementationOnce(
                    () =>
                        new Promise((resolve, reject) => {
                            resolveSecond = resolve;
                            rejectSecond = reject;
                        })
                );
            recentData.recordLivePlayback.mockImplementation(
                async (item: UnifiedCollectionItem) => item
            );

            fixture.componentRef.setInput('items', [first, second]);
            fixture.componentRef.setInput('mode', 'favorites');
            fixture.detectChanges();
            await fixture.whenStable();
            await component.onChannelSelected(component.channelsForList()[0]);
            fixture.detectChanges();
            const retainedDetail = component.activeDetail();
            const retainedSession = component.playbackSessionKey();
            const retainedPlayer = fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            ).nativeElement;
            const archiveUrl = 'https://example.com/m3u-archive.m3u8';
            component.activeTimeshift.set({
                url: archiveUrl,
                program: { title: 'Archived show' } as EpgProgram,
            });
            expect(component.inlinePlayback()?.streamUrl).toBe(archiveUrl);

            const pending = component.onChannelSelected(
                component.channelsForList()[1]
            );
            expect(component.inlinePlayback()?.streamUrl).toBe(archiveUrl);

            if (fails) {
                rejectSecond(new Error('Replacement unavailable'));
            } else {
                resolveSecond(detailFor(second));
            }
            await pending;
            fixture.detectChanges();
            expect(component.isSelecting()).toBe(false);
            if (fails) {
                expect(component.activeItem()).toBe(first);
                expect(component.activeUid()).toBe(first.uid);
                expect(component.activeDetail()).toBe(retainedDetail);
                expect(component.playbackSessionKey()).toBe(retainedSession);
                expect(component.inlinePlayback()?.streamUrl).toBe(archiveUrl);
                expect(
                    fixture.debugElement.query(
                        By.directive(StubWebPlayerViewComponent)
                    ).nativeElement
                ).toBe(retainedPlayer);
            } else {
                expect(component.activeTimeshift()).toBeNull();
                expect(component.inlinePlayback()?.streamUrl).toBe(
                    second.streamUrl
                );
            }
        }
    );

    // The mobile app, 3.35: a channel opened from the Favourites or the
    // History is followed by the next one of that list, as in Direct.
    describe('⏮/⏭ of the player (PLAYER_CHANNEL_ZAP host)', () => {
        const row = (name: string): UnifiedCollectionItem => ({
            ...buildM3uLiveItem(),
            uid: `m3u::pl-1::${name}`,
            name,
            channelId: name,
            streamUrl: `https://example.com/${name}.m3u8`,
        });
        let unreachable: string;

        beforeEach(() => {
            unreachable = '';
            streamResolver.resolveM3uPlaybackDetail.mockImplementation(
                async (item: UnifiedCollectionItem) => {
                    if (item.name === unreachable) throw new Error('Gone');
                    return {
                        epgMode: 'm3u',
                        playback: {
                            streamUrl: item.streamUrl,
                            title: item.name,
                        },
                        epgPrograms: [],
                    };
                }
            );
        });

        const show = (
            items: UnifiedCollectionItem[],
            mode: 'favorites' | 'recent' = 'favorites'
        ) => {
            fixture.componentRef.setInput('items', items);
            fixture.componentRef.setInput('mode', mode);
            fixture.detectChanges();
        };
        const choose = (name: string) =>
            component.onChannelSelected(
                component
                    .channelsForList()
                    .find((channel) => channel.name === name)!
            );
        /** Presses the key, then names what plays once it has opened. */
        const press = async (direction: 'next' | 'previous') => {
            expect(component.zapChannel(direction)).toBe(true);
            await fixture.whenStable();
            return component.activeItem()?.name;
        };

        it('is what the player controls inside it receive for the token', () => {
            expect(fixture.debugElement.injector.get(PLAYER_CHANNEL_ZAP)).toBe(
                component
            );
        });

        it('walks the list as it is shown, round at both ends, past a channel gone from its source', async () => {
            const until = (title: string, minutes: number) => ({
                title,
                start: new Date(Date.now() - 36e5).toISOString(),
                stop: new Date(Date.now() + minutes * 6e4).toISOString(),
            });
            streamResolver.loadEpgForItems.mockResolvedValue(
                new Map([
                    ['C', until('Journal de 20 h', 10)],
                    ['D', until('Fini', -10)],
                ])
            );
            show(
                [
                    row('C'),
                    row('A'),
                    { ...row('B'), catalogStatus: 'missing' as const },
                    row('D'),
                ].map((one) => ({ ...one, tvgId: undefined }))
            );
            fixture.componentRef.setInput('sortMode', 'name-asc');
            fixture.detectChanges();
            await choose('A');

            // 4.25 (C720 A): named to a finger before it lifts, with what is
            // on there now; asking for it opens nothing.
            expect(component.zapTarget('next')).toEqual({
                name: 'C',
                programme: 'Journal de 20 h',
            });
            expect(component.zapTarget('previous')).toEqual({
                name: 'D',
                programme: null,
            });
            expect(component.activeItem()?.name).toBe('A');
            expect(await press('next')).toBe('C');
            expect(await press('next')).toBe('D');
            expect(await press('next')).toBe('A');
            expect(await press('previous')).toBe('D');
        });

        it('goes through the whole History, whose played channel moves to the top', async () => {
            let shown = [row('A'), row('B'), row('C'), row('D')];
            const played = () => {
                const item = component.activeItem()!;
                shown = [item, ...shown.filter((one) => one.uid !== item.uid)];
                show(shown, 'recent');
            };
            show(shown, 'recent');
            await choose('C');
            played();

            // On screen: C, A, B, D.
            const walked: (string | undefined)[] = [];
            const named: (string | undefined)[] = [];
            for (let presses = 0; presses < 4; presses++) {
                named.push(component.zapTarget('next')?.name);
                walked.push(await press('next'));
                played();
            }
            expect(walked).toEqual(['A', 'B', 'D', 'C']);
            expect(named).toEqual(walked);

            // Chosen by hand, the list as it is now shown: B, C, D, A.
            await choose('B');
            played();
            expect(await press('next')).toBe('C');
        });

        it('goes on past a channel that could not be opened', async () => {
            show([row('A'), row('B'), row('C')]);
            await choose('A');
            unreachable = 'B';

            expect(await press('next')).toBe('A');
            expect(await press('next')).toBe('C');
        });

        it('two quick presses move two channels, only the last one opens', async () => {
            show([row('A'), row('B'), row('C')]);
            await choose('A');

            component.zapChannel('next');
            expect(await press('next')).toBe('C');
        });

        it.each([
            [
                'a replay',
                () =>
                    component.activeTimeshift.set({
                        url: 'https://example.com/archive.m3u8',
                        program: { title: 'Archived show' } as EpgProgram,
                    }),
            ],
            ['a single channel', () => show([row('A')])],
            [
                'a playing channel the search leaves out',
                () => {
                    fixture.componentRef.setInput('searchTerm', 'bc');
                    show([row('A'), row('BC1'), row('BC2')]);
                },
            ],
            ['no playing channel', () => component.onClose()],
        ])('leaves the key to its fallback for %s', async (_label, arrange) => {
            show([row('A'), row('B')]);
            await choose('A');
            arrange();
            fixture.detectChanges();

            expect(component.zapTarget('next')).toBeNull();
            expect(component.zapChannel('next')).toBe(false);
            expect(component.zapChannel('previous')).toBe(false);
            expect(
                streamResolver.resolveM3uPlaybackDetail
            ).toHaveBeenCalledTimes(1);
        });
    });
});

function buildM3uLiveItem(): UnifiedCollectionItem {
    return {
        uid: 'm3u::pl-1::m3u-channel',
        name: 'M3U Live',
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'pl-1',
        playlistName: 'Playlist One',
        streamUrl: 'https://example.com/m3u.m3u8',
        channelId: 'm3u-channel',
        tvgId: 'm3u-channel',
        logo: 'm3u.png',
        radio: 'false',
    };
}
