import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { BehaviorSubject, of } from 'rxjs';
import {
    ChannelActions,
    selectActive,
    selectActivePlaybackUrl,
    selectActivePlaylist,
    selectChannels,
    selectChannelsLoading,
    selectCurrentEpgProgram,
} from '@iptvnator/m3u-state';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    DataService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import {
    Channel,
    EpgProgram,
    PlaylistMeta,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import { translateServiceProvider } from './video-player.spec-harness';

/**
 * Fullscreen channel panel host contract and keyboard zapping of the M3U
 * player. Kept apart from `video-player.component.spec.ts`, which sits at the
 * spec line budget; the template is reduced to the panel's `ng-template` so
 * no child stubs are needed.
 */
describe('VideoPlayerComponent fullscreen channel panel + zapping', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;

    const sampleChannel = {
        id: 'channel-1',
        url: 'http://localhost/live.m3u8',
        name: 'Sample TV',
        radio: 'false',
    } as Channel;
    const nextChannel = {
        ...sampleChannel,
        id: 'channel-2',
        url: 'http://localhost/next.m3u8',
        name: 'Next TV',
    } as Channel;

    const activeChannel = signal<Channel | null>(sampleChannel);
    const channels = signal<Channel[]>([sampleChannel, nextChannel]);
    const activePlaylistMeta = signal<PlaylistMeta | null>(null);
    const activePlaybackUrl = signal<string | null>(null);
    const fullscreenChannelPanelSetting = signal<boolean | undefined>(
        undefined
    );
    const tmdbEnabled = signal(false);
    const player = signal(VideoPlayer.Html5Player);
    const movieChannel = {
        id: 'movie-1',
        url: 'http://localhost/movies/the-film.mkv',
        name: 'The Film (2019)',
    } as Channel;
    const channels$ = new BehaviorSubject<Channel[]>([
        sampleChannel,
        nextChannel,
    ]);
    const activeChannel$ = new BehaviorSubject<Channel | null>(sampleChannel);

    const storeMock = {
        dispatch: jest.fn(),
        selectSignal: jest.fn((selector: unknown) => {
            switch (selector) {
                case selectActive:
                    return activeChannel;
                case selectChannels:
                    return channels;
                case selectChannelsLoading:
                    return signal(false);
                case selectActivePlaylist:
                    return activePlaylistMeta;
                case selectActivePlaybackUrl:
                    return activePlaybackUrl;
                default:
                    return signal(null);
            }
        }),
        select: jest.fn((selector: unknown) => {
            switch (selector) {
                case selectChannels:
                    return channels$.asObservable();
                case selectActive:
                    return activeChannel$.asObservable();
                case selectCurrentEpgProgram:
                    return of(null);
                default:
                    return of(null);
            }
        }),
    };

    const setActive = (channel: Channel) => {
        activeChannel.set(channel);
        activeChannel$.next(channel);
    };

    const setActiveChannelDispatch = (channel: Channel) =>
        ChannelActions.setActiveChannel({ channel, startPlayback: true });

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
    });

    beforeEach(async () => {
        storeMock.dispatch.mockClear();
        setActive(sampleChannel);
        channels.set([sampleChannel, nextChannel]);
        channels$.next([sampleChannel, nextChannel]);
        activePlaylistMeta.set(null);
        activePlaybackUrl.set(null);
        fullscreenChannelPanelSetting.set(undefined);
        tmdbEnabled.set(false);
        player.set(VideoPlayer.Html5Player);

        await TestBed.configureTestingModule({
            imports: [VideoPlayerComponent],
            schemas: [NO_ERRORS_SCHEMA],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ id: 'playlist-1', view: 'all' }),
                        queryParams: of({}),
                        snapshot: {
                            queryParams: {},
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        url: '/workspace/playlists/playlist-1/all',
                        navigate: jest.fn(),
                        currentNavigation: jest.fn().mockReturnValue(null),
                    },
                },
                { provide: Store, useValue: storeMock },
                translateServiceProvider,
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsEpg: false,
                        isElectron: false,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylist: jest.fn(() =>
                            of({
                                playlist: { items: channels() },
                                favorites: [],
                            })
                        ),
                        addM3uRecentlyViewed: jest.fn(() =>
                            of({ recentlyViewed: [] })
                        ),
                    },
                },
                {
                    provide: EpgService,
                    useValue: {
                        currentEpgPrograms$: of([] as EpgProgram[]),
                        currentEpgProgramsAwaited$: of(false),
                        getChannelMetadataForChannels: () => of(new Map()),
                        lastChannelLogos: () => new Map(),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        resolvedPlaylistId: signal('playlist-1'),
                        activePlaylist: signal(null),
                    },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled: () => tmdbEnabled() },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        showCaptions: signal(false),
                        stripCountryPrefix: signal(false),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                        epgUrl: signal<string[]>([]),
                        fullscreenChannelPanel: fullscreenChannelPanelSetting,
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({ player: VideoPlayer.Html5Player })
                        ),
                    },
                },
            ],
        })
            .overrideComponent(VideoPlayerComponent, {
                set: {
                    imports: [],
                    // The real template's channel-number overlay, so the
                    // OnPush timer test below can read the rendered state.
                    template: `<ng-template #fullscreenChannelPanel></ng-template>
                        @if (showChannelNumberOverlay()) {
                            <div class="channel-number-overlay">{{ channelNumberInput() }}</div>
                        }`,
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        storeMock.dispatch.mockClear();
    });

    afterEach(() => {
        fixture.destroy();
    });

    describe('a channel number typed on the keyboard', () => {
        const overlay = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '.channel-number-overlay'
            );
        const press = (key: string, repeat = false) =>
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key, repeat, bubbles: true })
            );
        const started = () =>
            storeMock.dispatch.mock.calls
                .map(([action]) => action)
                .filter(
                    ({ type }) => type === ChannelActions.setActiveChannel.type
                );

        beforeEach(() => {
            jest.useFakeTimers();
            fixture.autoDetectChanges();
        });

        afterEach(() => jest.useRealTimers());

        // The cause held here (5-M3U-NUMERO-TOUT-DE-SUITE-F8): the channel
        // waited 2 s after its number, with no longer number to wait for.
        // OnPush: the overlay hides from a 2 s timer, outside any template
        // event, so the signal write itself must schedule the render. The
        // test never forces one after the timer: a plain-field write would
        // leave the overlay in the DOM.
        it('starts its channel within the key once no longer number exists', async () => {
            const next = setActiveChannelDispatch(nextChannel);
            press('2');
            expect(started()).toEqual([next]);
            // Kept down, it starts nothing again.
            press('2', true);
            expect(started()).toEqual([next]);
            await jest.advanceTimersByTimeAsync(50);
            expect(overlay()?.textContent).toBe('2');

            // That number is played: the next digit begins another one.
            const both = [next, setActiveChannelDispatch(sampleChannel)];
            press('1');
            expect(started()).toEqual(both);
            await jest.advanceTimersByTimeAsync(50);
            expect(overlay()?.textContent).toBe('1');

            await jest.advanceTimersByTimeAsync(2000);
            expect(overlay()).toBeNull();
            expect(started()).toEqual(both);
        });

        it('waits 2 s for a digit while a longer number exists', async () => {
            const catalog = Array.from({ length: 30 }, (_, index) => ({
                ...sampleChannel,
                id: `channel-${index + 1}`,
                url: `http://localhost/${index + 1}.m3u8`,
            }));
            channels.set(catalog);
            channels$.next(catalog);

            press('2');
            await jest.advanceTimersByTimeAsync(1999);
            expect(started()).toEqual([]);
            await jest.advanceTimersByTimeAsync(1);
            const second = setActiveChannelDispatch(catalog[1]);
            expect(started()).toEqual([second]);

            press('2');
            press('1');
            const both = [second, setActiveChannelDispatch(catalog[20])];
            expect(started()).toEqual(both);
            await jest.advanceTimersByTimeAsync(2000);

            // The page left within the 2 s: nothing starts elsewhere.
            press('1');
            fixture.destroy();
            await jest.advanceTimersByTimeAsync(2000);
            expect(started()).toEqual(both);
        });
    });

    describe('FULLSCREEN_CHANNEL_PANEL host', () => {
        it('offers every live row, a DASH one included — MPV and VLC are gone', () => {
            // 3R-LECTEURS-P18F-2-3: every row plays in the HTML5 player,
            // so nothing withholds one from fullscreen.
            const dashChannel = {
                ...sampleChannel,
                url: 'http://localhost/live.mpd',
            };
            setActive(dashChannel);
            channels.set([dashChannel, sampleChannel, nextChannel]);

            expect(component.panelTemplate()).not.toBeNull();
            expect(component.fullscreenPanelChannels()).toEqual([
                dashChannel,
                sampleChannel,
                nextChannel,
            ]);
        });

        it('offers the panel template unless the preference is switched off', () => {
            expect(component.panelTemplate()).not.toBeNull();

            fullscreenChannelPanelSetting.set(false);
            expect(component.panelTemplate()).toBeNull();

            fullscreenChannelPanelSetting.set(true);
            expect(component.panelTemplate()).not.toBeNull();
        });

        it('withholds the panel while the VOD detail hosts the player', () => {
            tmdbEnabled.set(true);
            setActive(movieChannel);
            fixture.detectChanges();

            expect(component.showMovieDetail()).toBe(true);
            expect(component.panelTemplate()).toBeNull();

            setActive(sampleChannel);
            fixture.detectChanges();
            expect(component.showMovieDetail()).toBe(false);
            expect(component.panelTemplate()).not.toBeNull();
        });

        it('titles the panel with the playlist name', () => {
            expect(component.panelTitle()).toBe('');

            activePlaylistMeta.set({ title: 'Living Room' } as PlaylistMeta);
            expect(component.panelTitle()).toBe('Living Room');
        });

        it('offers every live row, one still flagged radio included — Aurora has no radio', () => {
            // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): no audio
            // player replaces app-web-player-view any more, so such a row
            // keeps fullscreen like any live channel.
            const radioChannel = {
                ...sampleChannel,
                id: 'radio-1',
                url: 'http://localhost/radio.mp3',
                name: 'Sample FM',
                radio: 'true',
            } as Channel;
            channels.set([sampleChannel, radioChannel, nextChannel]);

            expect(component.fullscreenPanelChannels()).toEqual([
                sampleChannel,
                radioChannel,
                nextChannel,
            ]);
        });
    });

    describe('fullscreen panel rows', () => {
        it('withholds recognized movies only while they would open the VOD detail', () => {
            // With enrichment on, a movie row swaps the live layout for the
            // VOD detail shell, which replaces the fullscreen-owning player.
            // With enrichment off it plays inline
            // like any live entry and stays offered.
            channels.set([sampleChannel, movieChannel, nextChannel]);

            tmdbEnabled.set(true);
            expect(component.fullscreenPanelChannels()).toEqual([
                sampleChannel,
                nextChannel,
            ]);

            tmdbEnabled.set(false);
            expect(component.fullscreenPanelChannels()).toEqual([
                sampleChannel,
                movieChannel,
                nextChannel,
            ]);
        });
    });

    describe('PageUp/PageDown zapping', () => {
        it('keeps numeric and adjacent selections inline in fullscreen, skipping films', () => {
            // Only a recognized film leaves the live host (the VOD
            // detail).
            const first = sampleChannel;
            const last = nextChannel;
            const catalog = [first, movieChannel, last];
            tmdbEnabled.set(true);
            channels.set(catalog);
            channels$.next(catalog);
            setActive(first);
            const stage = document.createElement('app-web-player-view');
            fixture.nativeElement.appendChild(stage);
            let fullscreen: Element | null = stage;
            const descriptor = Object.getOwnPropertyDescriptor(
                document,
                'fullscreenElement'
            );
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                get: () => fullscreen,
            });
            try {
                component.switchToChannelByNumber(2);
                expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                    setActiveChannelDispatch(movieChannel)
                );
                component.switchToChannelByNumber(3);
                expect(storeMock.dispatch).toHaveBeenCalledWith(
                    setActiveChannelDispatch(last)
                );

                storeMock.dispatch.mockClear();
                component.handleRemoteChannelChange('down');
                expect(storeMock.dispatch).toHaveBeenCalledWith(
                    setActiveChannelDispatch(last)
                );
                expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                    setActiveChannelDispatch(movieChannel)
                );

                fullscreen = null;
                storeMock.dispatch.mockClear();
                component.switchToChannelByNumber(2);
                expect(storeMock.dispatch).toHaveBeenCalledWith(
                    setActiveChannelDispatch(movieChannel)
                );
            } finally {
                if (descriptor)
                    Object.defineProperty(
                        document,
                        'fullscreenElement',
                        descriptor
                    );
                else Reflect.deleteProperty(document, 'fullscreenElement');
            }
        });

        it('treats a legacy player fullscreening its nested surface as the live host owning fullscreen', () => {
            // Vendor-chrome opt-out: the HTML5 player fullscreens its own
            // element inside app-web-player-view, not the host itself, and
            // leaving fullscreen through an ineligible channel is the same
            // loss there.
            const catalog = [sampleChannel, movieChannel];
            tmdbEnabled.set(true);
            channels.set(catalog);
            channels$.next(catalog);
            setActive(sampleChannel);
            const stage = document.createElement('app-web-player-view');
            const legacySurface = document.createElement('div');
            legacySurface.className = 'video-js';
            stage.appendChild(legacySurface);
            fixture.nativeElement.appendChild(stage);
            const descriptor = Object.getOwnPropertyDescriptor(
                document,
                'fullscreenElement'
            );
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                get: () => legacySurface,
            });
            try {
                component.switchToChannelByNumber(2);
                expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                    setActiveChannelDispatch(movieChannel)
                );
            } finally {
                if (descriptor)
                    Object.defineProperty(
                        document,
                        'fullscreenElement',
                        descriptor
                    );
                else Reflect.deleteProperty(document, 'fullscreenElement');
            }
        });

        it.each(['menu', 'dialog', 'cdk-overlay-pane'])(
            'leaves paging keys to a short %s overlay',
            (kind) => {
                const overlay = document.createElement('div');
                if (kind === 'cdk-overlay-pane') {
                    overlay.className = kind;
                } else {
                    overlay.setAttribute('role', kind);
                }
                overlay.style.overflowY = 'auto';
                Object.defineProperty(overlay, 'scrollHeight', { value: 100 });
                Object.defineProperty(overlay, 'clientHeight', { value: 100 });
                const button = document.createElement('button');
                overlay.appendChild(button);
                document.body.appendChild(overlay);
                try {
                    for (const key of ['PageUp', 'PageDown']) {
                        const event = new KeyboardEvent('keydown', {
                            key,
                            bubbles: true,
                            cancelable: true,
                        });
                        button.dispatchEvent(event);
                        expect(event.defaultPrevented).toBe(false);
                    }
                    expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                        setActiveChannelDispatch(nextChannel)
                    );
                } finally {
                    overlay.remove();
                }
            }
        );

        it('honors a paging key already handled by another listener', () => {
            const event = new KeyboardEvent('keydown', {
                key: 'PageDown',
                cancelable: true,
            });
            event.preventDefault();
            document.dispatchEvent(event);
            expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                setActiveChannelDispatch(nextChannel)
            );
        });

        it('PageDown plays the next channel and PageUp the previous one', () => {
            const pageDown = new KeyboardEvent('keydown', {
                key: 'PageDown',
                cancelable: true,
            });
            document.dispatchEvent(pageDown);

            expect(pageDown.defaultPrevented).toBe(true);
            expect(storeMock.dispatch).toHaveBeenCalledWith(
                setActiveChannelDispatch(nextChannel)
            );

            storeMock.dispatch.mockClear();
            setActive(nextChannel);
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'PageUp' })
            );

            expect(storeMock.dispatch).toHaveBeenCalledWith(
                setActiveChannelDispatch(sampleChannel)
            );
        });

        it('leaves the key to a focused row inside a scrollable list', () => {
            const list = document.createElement('div');
            list.style.overflowY = 'auto';
            Object.defineProperty(list, 'scrollHeight', { value: 500 });
            Object.defineProperty(list, 'clientHeight', { value: 100 });
            const row = document.createElement('button');
            list.appendChild(row);
            fixture.nativeElement.appendChild(list);

            const event = new KeyboardEvent('keydown', {
                key: 'PageDown',
                bubbles: true,
                cancelable: true,
            });
            row.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                setActiveChannelDispatch(nextChannel)
            );
        });

        it('ignores PageUp/PageDown with a modifier held', () => {
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'PageDown', ctrlKey: true })
            );

            expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                setActiveChannelDispatch(nextChannel)
            );
        });

        it('ignores the keys until a channel is playing, without queueing them', () => {
            // handleRemoteChannelChange waits for an active channel, so a press
            // taken before the first selection would sit on a pending
            // subscription and zap straight off that channel once it arrives.
            activeChannel.set(null);
            activeChannel$.next(null);
            fixture.detectChanges();

            const event = new KeyboardEvent('keydown', {
                key: 'PageDown',
                cancelable: true,
            });
            document.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                setActiveChannelDispatch(nextChannel)
            );

            // The queued press must not fire when the user picks a channel.
            setActive(sampleChannel);
            fixture.detectChanges();
            expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                setActiveChannelDispatch(nextChannel)
            );
        });
    });

    // 1-l (Hugo, 27 Nov 2026 at 02:21: « Quand j'appuie sur le bouton, oui,
    // il doit aller à la chaîne d'avant »): the player's ⏮/⏭ walk the list.
    describe('⏮/⏭ of the player (PLAYER_CHANNEL_ZAP host)', () => {
        const thirdChannel = {
            ...sampleChannel,
            id: 'channel-3',
            url: 'http://localhost/third.m3u8',
            name: 'Third TV',
        } as Channel;

        beforeEach(() => {
            channels.set([sampleChannel, nextChannel, thirdChannel]);
        });

        it('is what the player controls inside it receive for the token', () => {
            // The token is taken from the ones this element provides, by its
            // name: importing `@iptvnator/ui/playback` here would load it
            // lazily, which the module boundaries forbid next to the
            // component's static import.
            const token = fixture.debugElement.providerTokens.find(
                (candidate) =>
                    String(candidate) === 'InjectionToken PLAYER_CHANNEL_ZAP'
            );
            expect(token).toBeDefined();
            expect(fixture.debugElement.injector.get(token)).toBe(component);
        });

        it('plays the channel after or before the playing one, looping at both ends', () => {
            expect(component.canZap()).toBe(true);
            // 4.25: named to a finger that slides, before it lifts.
            expect(component.zapTarget('next')).toEqual({
                name: nextChannel.name,
            });
            expect(component.zapTarget('previous')).toEqual({
                name: 'Third TV',
            });
            expect(storeMock.dispatch).not.toHaveBeenCalled();
            expect(component.zapChannel('next')).toBe(true);
            expect(storeMock.dispatch).toHaveBeenLastCalledWith(
                setActiveChannelDispatch(nextChannel)
            );

            expect(component.zapChannel('previous')).toBe(true);
            expect(storeMock.dispatch).toHaveBeenLastCalledWith(
                setActiveChannelDispatch(thirdChannel)
            );

            setActive(thirdChannel);
            expect(component.zapChannel('next')).toBe(true);
            expect(storeMock.dispatch).toHaveBeenLastCalledWith(
                setActiveChannelDispatch(sampleChannel)
            );
            expect(storeMock.dispatch).toHaveBeenCalledTimes(3);
        });

        it.each([
            [
                'a replay',
                () => activePlaybackUrl.set('http://localhost/archive.m3u8'),
            ],
            [
                'a film, listed among the channels',
                () => {
                    channels.set([movieChannel, nextChannel, thirdChannel]);
                    setActive(movieChannel);
                },
            ],
            ['a single channel', () => channels.set([sampleChannel])],
            [
                'the playing channel alone, listed twice',
                () =>
                    channels.set([
                        sampleChannel,
                        { ...sampleChannel, id: 'channel-1-again' } as Channel,
                    ]),
            ],
            ['no playing channel', () => activeChannel.set(null)],
            [
                'a playing channel outside the list',
                () => channels.set([nextChannel, thirdChannel]),
            ],
        ])('leaves the key to its fallback for %s', (_label, arrange) => {
            arrange();

            expect(component.canZap()).toBe(false);
            expect(component.zapTarget('next')).toBeNull();
            expect(component.zapChannel('next')).toBe(false);
            expect(component.zapChannel('previous')).toBe(false);
            expect(storeMock.dispatch).not.toHaveBeenCalled();
        });

        it('skips the films that would leave fullscreen', () => {
            const first = sampleChannel;
            const last = nextChannel;
            tmdbEnabled.set(true);
            channels.set([first, movieChannel, last]);
            setActive(first);
            const stage = document.createElement('app-web-player-view');
            fixture.nativeElement.appendChild(stage);
            const descriptor = Object.getOwnPropertyDescriptor(
                document,
                'fullscreenElement'
            );
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                get: () => stage,
            });
            try {
                expect(component.zapChannel('next')).toBe(true);
                expect(storeMock.dispatch).toHaveBeenLastCalledWith(
                    setActiveChannelDispatch(last)
                );
            } finally {
                if (descriptor)
                    Object.defineProperty(
                        document,
                        'fullscreenElement',
                        descriptor
                    );
                else Reflect.deleteProperty(document, 'fullscreenElement');
            }
        });
    });
});
