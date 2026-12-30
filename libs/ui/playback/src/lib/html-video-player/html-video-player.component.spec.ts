import { PictureInPictureTestEnvironment } from '../player-controls/picture-in-picture.spec-helpers';
import {
    dropHeldPictureInPicture,
    holdPictureInPicture,
} from '../player-controls/web-video-picture-in-picture-lifecycle';
import { SimpleChange } from '@angular/core';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { PlaybackDiagnosticCode } from '@iptvnator/playback/util';
import { DataService, DownloadsService } from '@iptvnator/services';
import { verifySourceInstance } from '@iptvnator/services/source-sync/authorization';
import {
    CONNECTION_KEY,
    keepSourceToken,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { AudioRelayOpenResult, Channel } from '@iptvnator/shared/interfaces';
import {
    ErrorDetails,
    ErrorTypes,
    type ErrorData,
    type ManifestParsedData,
} from 'hls.js';
import {
    PlayerControlsComponent,
    WEB_PLAYER_SHARED_CONTROLS,
    WebVideoControlsAdapter,
} from '../player-controls';
import { SeriesPlaybackNavigationControlsComponent } from '../portal-inline-player/series-playback-navigation-controls.component';
import { PlayingStreamsService } from '../web-player-view/playing-streams.service';
import { FilmAhead } from '../web-video-support/film-ahead';
import { HtmlVideoPlayerComponent } from './html-video-player.component';
import { SlowPlaybackNoticeComponent } from './slow-playback-notice.component';

describe('HtmlVideoPlayerComponent', () => {
    let component: HtmlVideoPlayerComponent;
    let fixture: ComponentFixture<HtmlVideoPlayerComponent>;
    let adapterAttach: jest.SpiedFunction<WebVideoControlsAdapter['attach']>;
    const electronApi = {
        setUserAgent: jest.fn().mockResolvedValue(true),
    };
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    let dataService: DataService;

    const TEST_CHANNEL: Channel = {
        id: '1234',
        url: 'http://test.ts',
        name: 'Test channel',
        group: {
            title: 'News group',
        },
        http: {
            origin: '',
            referrer: '',
            'user-agent': 'localhost',
        },
        radio: 'false',
        tvg: {
            id: '',
            logo: '',
            name: '',
            rec: '',
            url: '',
        },
    };

    beforeEach(waitForAsync(() => {
        const dataServiceMock = {
            sendIpcEvent: jest.fn().mockResolvedValue(undefined),
        };

        TestBed.configureTestingModule({
            imports: [HtmlVideoPlayerComponent, TranslateModule.forRoot()],
            // This suite covers the legacy vendor-chrome path, which is an
            // explicit opt-out now that shared controls default on.
            providers: [
                { provide: DataService, useValue: dataServiceMock },
                { provide: WEB_PLAYER_SHARED_CONTROLS, useValue: false },
                // What a film asked in the click looks at (`FilmAhead`).
                {
                    provide: PlayingStreamsService,
                    useValue: {
                        playingUrls: () => [],
                        begin: () => () => undefined,
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { downloads: () => [] },
                },
            ],
        }).compileComponents();
    }));

    beforeEach(() => {
        adapterAttach = jest.spyOn(WebVideoControlsAdapter.prototype, 'attach');
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: electronApi,
        });
        electronApi.setUserAgent.mockClear();
        fixture = TestBed.createComponent(HtmlVideoPlayerComponent);
        component = fixture.componentInstance;
        dataService = TestBed.inject(DataService);
        fixture.detectChanges();
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
        jest.restoreAllMocks();
    });

    it('should create', () => {
        expect(component).toBeTruthy();
    });

    it('keeps native and legacy controls when shared controls are disabled', () => {
        const video = component.videoPlayer.nativeElement;

        expect(video.controls).toBe(true);
        expect(
            fixture.debugElement.query(By.directive(PlayerControlsComponent))
        ).toBeNull();
        expect(
            fixture.debugElement.query(
                By.directive(SeriesPlaybackNavigationControlsComponent)
            )
        ).not.toBeNull();
        expect(adapterAttach).not.toHaveBeenCalled();
    });

    it.each([false, true])(
        'closes legacy PiP on teardown (late entry: %s)',
        (lateEntry) => {
            const environment = new PictureInPictureTestEnvironment();
            try {
                const video = component.videoPlayer.nativeElement;
                environment.installVideo(video);
                if (!lateEntry) environment.setActive(video);

                fixture.destroy();
                if (lateEntry) environment.setActive(video);

                expect(environment.exit).toHaveBeenCalledTimes(1);
                expect(document.pictureInPictureElement).toBeNull();
            } finally {
                environment.restore();
            }
        }
    );

    it('drives playback keyboard shortcuts against the native video element', () => {
        const video = component.videoPlayer.nativeElement;
        expect(video.muted).toBe(false);

        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'm',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(video.muted).toBe(true);

        fixture.destroy();
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'm',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(video.muted).toBe(true);
    });

    it('detaches volume/metadata/timeupdate listeners on destroy (no leak)', () => {
        const el = component.videoPlayer.nativeElement;
        const removeSpy = jest.spyOn(el, 'removeEventListener');
        fixture.destroy();

        expect(removeSpy).toHaveBeenCalledWith(
            'volumechange',
            expect.any(Function)
        );
        expect(removeSpy).toHaveBeenCalledWith(
            'loadedmetadata',
            expect.any(Function)
        );
        expect(removeSpy).toHaveBeenCalledWith(
            'timeupdate',
            expect.any(Function)
        );
    });

    it('should call play channel function after input changes', () => {
        jest.spyOn(component, 'playChannel');
        jest.spyOn(global.console, 'error').mockImplementation(() => {
            /* empty */
        });
        component.ngOnChanges({
            channel: new SimpleChange(null, TEST_CHANNEL, true),
        });
        fixture.detectChanges();

        expect(component.playChannel).toHaveBeenCalledWith(TEST_CHANNEL);
    });

    it('does not configure Electron header overrides itself — WebPlayerViewComponent owns them', () => {
        jest.spyOn(
            component.videoPlayer.nativeElement,
            'load'
        ).mockImplementation(() => undefined);
        jest.spyOn(
            component.videoPlayer.nativeElement,
            'play'
        ).mockResolvedValue(undefined);

        component.playChannel({
            ...TEST_CHANNEL,
            http: {
                'user-agent': 'ChannelAgent/1.0',
                origin: '',
                referrer: 'https://portal.example/referrer',
            },
            radio: 'false',
            url: 'https://stream.example/video.mp4',
        });

        // A second three-header call from here would overwrite the richer
        // scoped override (incl. Cookie/Authorization) the host configured.
        expect(electronApi.setUserAgent).not.toHaveBeenCalled();
    });

    it('replaces and reloads native video sources when switching episodes', () => {
        const video = component.videoPlayer.nativeElement;
        const loadSpy = jest
            .spyOn(video, 'load')
            .mockImplementation(() => undefined);
        const playSpy = jest.spyOn(video, 'play').mockResolvedValue(undefined);

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://stream.example/series/s01e01.mp4',
        });
        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://stream.example/series/s01e02.mp4',
        });

        const sources = Array.from(video.querySelectorAll('source'));
        const [source] = sources;
        expect(sources).toHaveLength(1);
        expect(source?.src).toBe('https://stream.example/series/s01e02.mp4');
        expect(source?.type).toBe('video/mp4');
        expect(loadSpy).toHaveBeenCalledTimes(2);
        expect(playSpy).toHaveBeenCalledTimes(2);
        expect(loadSpy.mock.invocationCallOrder[1]).toBeLessThan(
            playSpy.mock.invocationCallOrder[1]
        );
    });

    it('watches its own picture for a stutter, quiet while another word is up (idea 198)', () => {
        const find = () =>
            fixture.debugElement.query(
                By.directive(SlowPlaybackNoticeComponent)
            );
        // Nothing chosen yet, nothing to watch.
        expect(find()).toBeNull();
        fixture.componentRef.setInput('channel', TEST_CHANNEL);
        fixture.detectChanges();
        const notice = find().componentInstance as SlowPlaybackNoticeComponent;
        expect(notice.video()).toBe(component.videoPlayer.nativeElement);
        expect(notice.address()).toBe(TEST_CHANNEL.url);
        expect(notice.quiet()).toBe(false);

        fixture.componentRef.setInput('reconnecting', true);
        fixture.detectChanges();
        expect(notice.quiet()).toBe(true);
        fixture.componentRef.setInput('reconnecting', false);
        fixture.componentRef.setInput('interactionEnabled', false);
        fixture.detectChanges();
        expect(notice.quiet()).toBe(true);
    });

    describe('C329 a: a sound the provider announces as dropped', () => {
        const EPISODE = 'https://stream.example/series/u/p/s01e01.mkv';
        const flush = async () => {
            for (let i = 0; i < 8; i += 1) await Promise.resolve();
        };
        const playEpisode = (audioCodec: string | null) => {
            const video = component.videoPlayer.nativeElement;
            const load = jest
                .spyOn(video, 'load')
                .mockImplementation(() => undefined);
            jest.spyOn(video, 'play').mockResolvedValue(undefined);
            fixture.componentRef.setInput('isLive', false);
            fixture.componentRef.setInput('audioCodec', audioCodec);
            fixture.detectChanges();
            component.playChannel({ ...TEST_CHANNEL, url: EPISODE });
            return { video, load };
        };

        it('is asked at the address the phone app gives, by its sound', () => {
            const app = globalThis as { AuroraPhone?: unknown };
            app.AuroraPhone = {
                tell: jest.fn(),
                film: (url: string, sound: string | null) =>
                    `http://127.0.0.1:43330/film?u=${url}&of=${sound}`,
            };
            try {
                const { video } = playEpisode('vorbis');
                expect(video.querySelector('source')?.getAttribute('src')).toBe(
                    `http://127.0.0.1:43330/film?u=${EPISODE}&of=vorbis`
                );
            } finally {
                delete app.AuroraPhone;
            }
        });

        it("goes to the PC's relay before the file loads", async () => {
            const relayed: AudioRelayOpenResult = {
                ok: true,
                token: 'tok',
                url: 'http://127.0.0.1:5000/audio-relay/tok',
            };
            const openAudioRelay = jest.fn().mockResolvedValue(relayed);
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: {
                    ...electronApi,
                    openAudioRelay,
                    closeAudioRelay: jest.fn().mockResolvedValue(undefined),
                },
            });

            const { video } = playEpisode('eac3');

            // The file itself is never given to the element.
            expect(video.querySelector('source')).toBeNull();
            expect(openAudioRelay).toHaveBeenCalledWith({
                url: EPISODE,
                userAgent: 'localhost',
                referer: null,
                origin: null,
            });
            await flush();
            expect(video.querySelector('source')?.getAttribute('src')).toBe(
                'http://127.0.0.1:5000/audio-relay/tok?start=0'
            );
        });

        // 3R-REPRISE-BANDEAU-ABSENT (5 Dec 2026): the probe gave the relay no
        // length (cut at 8 s, as its 8 273 ms suggest) — no seek, no « Reprise
        // à … » bandeau. The shared controls are on here, as in the app: their
        // state follows the relay.
        describe('the length known from a viewing before', () => {
            beforeEach(async () => {
                TestBed.resetTestingModule();
                await TestBed.configureTestingModule({
                    imports: [
                        HtmlVideoPlayerComponent,
                        TranslateModule.forRoot(),
                    ],
                    providers: [
                        {
                            provide: DataService,
                            useValue: {
                                sendIpcEvent: jest
                                    .fn()
                                    .mockResolvedValue(undefined),
                            },
                        },
                        { provide: WEB_PLAYER_SHARED_CONTROLS, useValue: true },
                    ],
                }).compileComponents();
                fixture = TestBed.createComponent(HtmlVideoPlayerComponent);
                component = fixture.componentInstance;
                fixture.detectChanges();
            });

            // The PC's relay answers without a length: its probe was cut.
            const relayWithoutLength = () => {
                const noLength: AudioRelayOpenResult = {
                    ok: true,
                    token: 'tok',
                    url: 'http://127.0.0.1:5000/audio-relay/tok',
                };
                const openAudioRelay = jest.fn().mockResolvedValue(noLength);
                Object.defineProperty(window, 'electron', {
                    configurable: true,
                    value: {
                        ...electronApi,
                        openAudioRelay,
                        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
                    },
                });
                return openAudioRelay;
            };

            it('C1: hands the known length to the relay and the controls: the film can seek', async () => {
                const openAudioRelay = relayWithoutLength();
                fixture.componentRef.setInput('knownDurationSeconds', 10690);
                fixture.componentRef.setInput('startTime', () => 14);

                const { video } = playEpisode('eac3');
                await flush();

                expect(openAudioRelay).toHaveBeenCalledTimes(1);
                expect(openAudioRelay).toHaveBeenCalledWith({
                    url: EPISODE,
                    userAgent: 'localhost',
                    referer: null,
                    origin: null,
                    startSeconds: 14,
                });
                // From the keyframe before (C658 B): a resume, not a scene.
                expect(video.querySelector('source')?.getAttribute('src')).toBe(
                    'http://127.0.0.1:5000/audio-relay/tok?start=14&near=1'
                );
                expect(component['audioRelay']?.timeline()).toEqual({
                    offsetSeconds: 14,
                    durationSeconds: 10690,
                });
                expect(component.controlsAdapter.state().durationSeconds).toBe(
                    10690
                );
                expect(component.controlsAdapter.state().canSeek).toBe(true);
            });

            it('C2: without it (the evening of 5 Dec), the film cannot seek', async () => {
                relayWithoutLength();
                fixture.componentRef.setInput('startTime', () => 14);

                playEpisode('eac3');
                await flush();

                expect(component['audioRelay']?.timeline()).toEqual({
                    offsetSeconds: 14,
                    durationSeconds: 0,
                });
                // The state did follow the relay: its place starts at the resume point.
                expect(component.controlsAdapter.state().positionSeconds).toBe(
                    14
                );
                expect(
                    component.controlsAdapter.state().durationSeconds
                ).toBeNull();
                expect(component.controlsAdapter.state().canSeek).toBe(false);
            });

            it('C3: the next episode, given with its channel in the same pass, never keeps the last length', async () => {
                const openAudioRelay = relayWithoutLength();
                fixture.componentRef.setInput('knownDurationSeconds', 10690);
                fixture.componentRef.setInput('startTime', () => 14);
                playEpisode('eac3');
                await flush();
                expect(
                    component['audioRelay']?.timeline()?.durationSeconds
                ).toBe(10690);
                expect(component.controlsAdapter.state().canSeek).toBe(true);

                // As the view gives the next episode: its channel and its
                // (absent) length in one pass. Its start becomes 30, so the
                // offset and the place show the relay reopened for it.
                const NEXT = 'https://stream.example/series/u/p/s01e02.mkv';
                fixture.componentRef.setInput('knownDurationSeconds', null);
                fixture.componentRef.setInput('startTime', () => 30);
                fixture.componentRef.setInput('channel', {
                    ...TEST_CHANNEL,
                    url: NEXT,
                });
                fixture.detectChanges();
                await flush();

                expect(openAudioRelay).toHaveBeenCalledTimes(2);
                expect(openAudioRelay).toHaveBeenLastCalledWith({
                    url: NEXT,
                    userAgent: 'localhost',
                    referer: null,
                    origin: null,
                    startSeconds: 30,
                });
                expect(component['audioRelay']?.timeline()).toEqual({
                    offsetSeconds: 30,
                    durationSeconds: 0,
                });
                // The controls follow the next relay, not an empty state.
                expect(component.controlsAdapter.state().positionSeconds).toBe(
                    30
                );
                expect(
                    component.controlsAdapter.state().durationSeconds
                ).toBeNull();
                expect(component.controlsAdapter.state().canSeek).toBe(false);
            });

            it('a burst of jumps reaches the shared controls: loading, then paused by Play/Pause', async () => {
                relayWithoutLength();
                fixture.componentRef.setInput('knownDurationSeconds', 10690);
                fixture.componentRef.setInput('startTime', () => 14);
                playEpisode('eac3');
                await flush();

                const stream = component['audioRelay']?.stream;
                if (!stream) throw new Error('the relay should be running');
                // The element alone says neither "loading" nor "paused" here:
                // a swap of restarting and restartPlays would show it.
                expect(component.controlsAdapter.state().status).toBe('idle');
                jest.spyOn(stream, 'restarting').mockReturnValue(true);
                const plays = jest
                    .spyOn(stream, 'restartPlays')
                    .mockReturnValue(true);
                const toggle = jest
                    .spyOn(stream, 'toggleRestartPlay')
                    .mockImplementation(() => {
                        plays.mockReturnValue(false);
                    });
                // A jump through the relay tells the controls (onChange).
                expect(component['audioRelay']?.seek(100)).toBe(true);
                expect(component.controlsAdapter.state().status).toBe(
                    'loading'
                );
                component.controlsAdapter.commands.togglePlay();
                expect(toggle).toHaveBeenCalledTimes(1);
                expect(component.controlsAdapter.state().status).toBe('paused');
            });

            // 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: the view hears of the
            // cut, asks the account, then brings this same player back.
            it('a cut on an account is told to the view, which starts the relay again', async () => {
                const openAudioRelay = relayWithoutLength();
                fixture.componentRef.setInput('knownDurationSeconds', 10690);
                fixture.componentRef.setInput('startTime', () => 14);
                const { video } = playEpisode('eac3');
                await flush();
                const issues: unknown[] = [];
                component.playbackIssue.subscribe((issue) =>
                    issues.push(issue)
                );
                const ended = jest.fn();
                component.playbackEnded.subscribe(ended);
                const source = () =>
                    video.querySelector('source')?.getAttribute('src');

                video.currentTime = 1500;
                video.dispatchEvent(new Event('ended'));
                expect(issues).toEqual([
                    expect.objectContaining({
                        code: PlaybackDiagnosticCode.NetworkError,
                        sourceUrl: EPISODE,
                        moment: expect.objectContaining({
                            positionSeconds: 1514,
                            durationSeconds: 10690,
                        }),
                    }),
                ]);
                expect(source()).toContain('/tok?start=14');

                expect(component.restartCut()).toBe(true);
                expect(source()).toContain('/tok?start=1514');
                expect(component.restartCut()).toBe(false);
                expect(openAudioRelay).toHaveBeenCalledTimes(1);
                expect(ended).not.toHaveBeenCalled();
            });

            // 3R-SAUT-RELAIS-FERME-AUSSITOT: the element's own events may
            // never come (the next key reloads it first): a jump through the
            // controls tells the film's new second at once, as a seek.
            it('a jump through the controls tells the new second at once', async () => {
                relayWithoutLength();
                fixture.componentRef.setInput('knownDurationSeconds', 10690);
                fixture.componentRef.setInput('startTime', () => 14);
                playEpisode('eac3');
                await flush();
                const heard: unknown[] = [];
                fixture.componentRef.setInput('hearTime', (value: unknown) =>
                    heard.push(value)
                );

                component.controlsAdapter.commands.seekTo(100);
                component.controlsAdapter.commands.seekBy(5);

                expect(heard).toEqual([
                    { currentTime: 100, duration: 10690, playing: false },
                    { currentTime: 105, duration: 10690, playing: false },
                ]);
            });
        });

        it('loads the file as before when the provider announces a sound the browser plays', () => {
            const openAudioRelay = jest.fn();
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: { ...electronApi, openAudioRelay },
            });

            const { video, load } = playEpisode('aac');

            expect(video.querySelector('source')?.getAttribute('src')).toBe(
                EPISODE
            );
            expect(load).toHaveBeenCalledTimes(1);
            expect(openAudioRelay).not.toHaveBeenCalled();
        });

        it('on the phone, asks the PC through the server that serves its page', async () => {
            delete (window as unknown as { electron?: unknown }).electron;
            const connection = {
                apiUrl: 'http://192.168.1.94:4334/api',
                instanceId: 'pc',
            };
            localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));
            keepSourceToken(connection, '746918');
            await prepareSourceConnection();
            verifySourceInstance({
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: 'pc',
                capabilities: ['sources-v1'],
            });
            const originalFetch = globalThis.fetch;
            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: () =>
                    Promise.resolve({
                        ok: true,
                        token: 'AbCdEfGhIjKl',
                        url: '/v1/aurora/audio-relay/stream/AbCdEfGhIjKl',
                    }),
            });
            globalThis.fetch = fetchMock;
            try {
                const { video } = playEpisode('eac3');
                await flush();

                expect(fetchMock.mock.calls[0][0]).toBe(
                    'http://192.168.1.94:4334/api/v1/aurora/audio-relay'
                );
                expect(video.querySelector('source')?.getAttribute('src')).toBe(
                    'http://192.168.1.94:4334/api/v1/aurora/audio-relay/stream/AbCdEfGhIjKl?start=0'
                );
            } finally {
                globalThis.fetch = originalFetch;
                localStorage.clear();
                await prepareSourceConnection();
            }
        });

        // 3R-SAUT-BLOQUE-RELAIS-F4: the relay failed and the film's server
        // lets no connection in — said at once, never the film given back mute.
        it.each([
            [true, { status: 0, latencyMs: 3, unreachable: true }],
            [false, { status: 200, latencyMs: 3 }],
        ])(
            'its relay failing, says « Ton fournisseur ne répond pas » when its server is unreachable (%p)',
            async (unreachable, probed) => {
                const probeStreamUrl = jest.fn().mockResolvedValue(probed);
                Object.defineProperty(window, 'electron', {
                    configurable: true,
                    value: {
                        ...electronApi,
                        probeStreamUrl,
                        openAudioRelay: jest.fn().mockResolvedValue({
                            ok: true,
                            token: 'tok',
                            url: 'http://127.0.0.1:5000/audio-relay/tok',
                        }),
                        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
                    },
                });
                const issues: unknown[] = [];
                component.playbackIssue.subscribe((issue) =>
                    issues.push(issue)
                );
                const { video } = playEpisode('eac3');
                await flush();

                video
                    .querySelector('source')
                    ?.dispatchEvent(new Event('error'));
                await flush();
                await flush();

                expect(probeStreamUrl).toHaveBeenCalledWith(
                    'https://stream.example/',
                    'HEAD',
                    undefined
                );
                const said = issues.filter((issue) => issue !== null);
                expect(said).toEqual(
                    unreachable
                        ? [
                              expect.objectContaining({
                                  code: 'network-error',
                                  sourceReadBefore: true,
                                  sourceUrl: EPISODE,
                              }),
                          ]
                        : []
                );
                expect(video.querySelector('source')?.getAttribute('src')).toBe(
                    unreachable
                        ? 'http://127.0.0.1:5000/audio-relay/tok?start=0'
                        : EPISODE
                );
            }
        );
    });

    it('emits a playback issue when the native video element reports an unsupported source', () => {
        const issues: unknown[] = [];
        component.channel = TEST_CHANNEL;
        component.playbackIssue.subscribe((issue) => issues.push(issue));

        Object.defineProperty(component.videoPlayer.nativeElement, 'error', {
            configurable: true,
            value: {
                code: 4,
                message: 'No compatible source was found',
            },
        });

        component.videoPlayer.nativeElement.dispatchEvent(new Event('error'));

        expect(issues).toEqual([
            expect.objectContaining({
                code: 'unsupported-container',
                source: 'native',
                sourceUrl: 'http://test.ts',
            }),
        ]);
    });

    // 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07): his copied
    // diagnostic said neither the jump nor where.
    it('sends each failure, whatever engine found it, with what the player was doing and where', () => {
        const issues: unknown[] = [];
        const video = component.videoPlayer.nativeElement;
        component.channel = TEST_CHANNEL;
        component.startTime = () => 1601;
        component.playbackIssue.subscribe((issue) => issues.push(issue));
        Object.defineProperty(video, 'error', {
            configurable: true,
            value: { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' },
        });

        video.dispatchEvent(new Event('error'));
        video.dispatchEvent(new Event('playing'));
        (
            component as unknown as {
                hls: { handleError: (url: string, data: ErrorData) => void };
            }
        ).hls.handleError('https://example.com/live/playlist.m3u8', {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            fatal: true,
            error: new Error('manifest'),
        });

        expect(issues).toEqual([
            expect.objectContaining({
                code: 'unsupported-container',
                moment: expect.objectContaining({
                    phase: 'load',
                    positionSeconds: 1601,
                }),
            }),
            null,
            expect.objectContaining({
                source: 'hls',
                moment: expect.objectContaining({ phase: 'play' }),
            }),
        ]);
    });

    it('uses browser media-type support for HLS manifest codec diagnostics', () => {
        const mediaSourceDescriptor = Object.getOwnPropertyDescriptor(
            globalThis,
            'MediaSource'
        );
        Object.defineProperty(globalThis, 'MediaSource', {
            configurable: true,
            value: { isTypeSupported: jest.fn(() => false) },
        });
        const issues: unknown[] = [];
        component.playbackIssue.subscribe((issue) => issues.push(issue));

        try {
            (
                component as unknown as {
                    hls: {
                        handleManifestParsed: (
                            url: string,
                            data: ManifestParsedData
                        ) => void;
                    };
                }
            ).hls.handleManifestParsed(
                'https://example.com/live/playlist.m3u8',
                {
                    levels: [{ audioCodec: 'ac-3', videoCodec: 'avc1.64001f' }],
                } as ManifestParsedData
            );
        } finally {
            restoreMediaSource(mediaSourceDescriptor);
        }
        expect(issues).toEqual([
            expect.objectContaining({
                code: 'unsupported-codec',
                source: 'source',
            }),
        ]);
    });

    it('keeps HLS manifest handling alive when the browser support probe throws', () => {
        const mediaSourceDescriptor = Object.getOwnPropertyDescriptor(
            globalThis,
            'MediaSource'
        );
        Object.defineProperty(globalThis, 'MediaSource', {
            configurable: true,
            value: {
                isTypeSupported: () => {
                    throw new Error('provider-controlled-codec');
                },
            },
        });
        const issues: unknown[] = [];
        component.playbackIssue.subscribe((issue) => issues.push(issue));

        try {
            expect(() =>
                (
                    component as unknown as {
                        hls: {
                            handleManifestParsed: (
                                url: string,
                                data: ManifestParsedData
                            ) => void;
                        };
                    }
                ).hls.handleManifestParsed(
                    'https://example.com/live/playlist.m3u8',
                    {
                        levels: [
                            {
                                audioCodec: 'provider-controlled-codec',
                                videoCodec: 'avc1.64001f',
                            },
                        ],
                    } as ManifestParsedData
                )
            ).not.toThrow();
        } finally {
            restoreMediaSource(mediaSourceDescriptor);
        }
        expect(issues).toEqual([]);
    });

    it('does not emit a playback issue when HLS.js reports a recoverable error', () => {
        const issues: unknown[] = [];
        component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });

        (
            component as unknown as {
                hls: { handleError: (url: string, data: ErrorData) => void };
            }
        ).hls.handleError('https://example.com/live/playlist.m3u8', {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
            fatal: false,
            error: new Error('segment retry'),
        });

        expect(issues).toEqual([]);
    });

    it('emits only structured HLS evidence for a fatal manifest HTTP failure', () => {
        const issues: Array<{
            readonly code?: string;
            readonly httpStatus?: number;
            readonly hls?: unknown;
        }> = [];
        component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });
        const secret = 'html-hls-secret-sentinel';
        const networkDetails = new XMLHttpRequest();
        Object.defineProperty(networkDetails, 'responseText', {
            value: secret,
        });

        (
            component as unknown as {
                hls: { handleError: (url: string, data: ErrorData) => void };
            }
        ).hls.handleError('https://example.com/live/playlist.m3u8', {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            fatal: true,
            error: new Error(`provider message ${secret}`),
            reason: `provider reason ${secret}`,
            response: {
                code: 404,
                url: `https://provider.example/error?token=${secret}`,
                text: secret,
                data: { body: secret },
            },
            networkDetails,
        });

        expect(issues[0]).toEqual(
            expect.objectContaining({
                code: 'network-error',
                httpStatus: 404,
                hls: {
                    engineType: ErrorTypes.NETWORK_ERROR,
                    engineDetails: ErrorDetails.MANIFEST_LOAD_ERROR,
                    disposition: 'fatal',
                    stage: 'manifest',
                    failure: 'http',
                    httpStatus: 404,
                },
            })
        );
        expect(JSON.stringify(issues[0].hls)).not.toContain(secret);
    });

    it('emits playbackEnded exactly once for a native ended event and not during reload or destroy', () => {
        const events: string[] = [];
        (
            component as unknown as {
                playbackEnded: {
                    subscribe: (fn: () => void) => { unsubscribe: () => void };
                };
            }
        ).playbackEnded.subscribe(() => events.push('ended'));
        const video = component.videoPlayer.nativeElement;
        // What the browser fetches from each `load()` on, dropping the rest.
        const loaded: (string | undefined)[] = [];
        jest.spyOn(video, 'load').mockImplementation(() => {
            loaded.push(video.querySelector('source')?.src);
        });
        jest.spyOn(video, 'play').mockResolvedValue(undefined);

        video.dispatchEvent(new Event('ended'));
        const url = 'https://stream.example/series/s01e03.mp4';
        component.playChannel({ ...TEST_CHANNEL, url });
        expect(loaded).toEqual([url]);
        fixture.destroy();

        expect(events).toEqual(['ended']);
        // DEFAUT-FILM-FERME-GARDE-LA-PLACE: closed, the film gives the
        // account's one place back now, not when the element is collected.
        // Strict: `toEqual` takes [url] for [url, undefined].
        expect(loaded).toStrictEqual([url, undefined]);
    });

    // 5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4: the film is on its way
    // before this player is drawn, and nothing of the player may miss it.
    it('plays the film asked in the click in its own element: asked once, at its second, let go once closed', async () => {
        const url = 'https://stream.example/series/s01e04.mp4';
        const elements: HTMLMediaElement[] = [];
        const loaded: (string | undefined)[] = [];
        /** The element played, and the second it was at. */
        const played: [HTMLMediaElement, number][] = [];
        const jumps: number[] = [];
        jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
            function (this: HTMLMediaElement) {
                elements.push(this);
                loaded.push(this.querySelector('source')?.src);
            }
        );
        jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
            async function (this: HTMLMediaElement) {
                played.push([this, this.currentTime]);
            }
        );
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { setUserAgent: jest.fn().mockResolvedValue(true) },
        });
        const ahead = TestBed.inject(FilmAhead);
        ahead.prepare();
        await new Promise((answered) => setTimeout(answered));

        void ahead.start(
            { streamUrl: url, title: 'Episode 4', startTime: 1601 },
            () => true,
            () => undefined
        );
        expect(loaded).toEqual([url]);
        const [asked] = elements;
        Object.defineProperty(asked, 'currentTime', {
            get: () => jumps[jumps.length - 1] ?? 0,
            set: (second: number) => void jumps.push(second),
        });
        // Said while the page was still being drawn.
        asked.dispatchEvent(new Event('loadedmetadata'));
        const again = jest.fn();
        asked.addEventListener('loadedmetadata', again);

        const opened = TestBed.createComponent(HtmlVideoPlayerComponent);
        opened.componentRef.setInput('isLive', false);
        opened.componentRef.setInput('startTime', () => 1601);
        opened.componentRef.setInput('channel', { ...TEST_CHANNEL, url });
        opened.detectChanges();

        const page: HTMLElement = opened.nativeElement;
        expect(page.querySelectorAll('video')).toHaveLength(1);
        expect(page.querySelector('video')).toBe(asked);
        expect(opened.componentInstance.videoPlayer.nativeElement).toBe(asked);
        const notice = opened.debugElement.query(
            By.directive(SlowPlaybackNoticeComponent)
        ).componentInstance as SlowPlaybackNoticeComponent;
        expect(notice.video()).toBe(asked);
        // Neither emptied nor asked again: one request.
        expect(loaded).toEqual([url]);
        expect(asked.querySelector('source')?.src).toBe(url);
        // Never a moment of its start.
        expect(played).toHaveLength(1);
        expect(played[0][0]).toBe(asked);
        expect(played[0][1]).toBe(1601);

        // Heard again by the player, which finds it there: one jump.
        await Promise.resolve();
        expect(again).toHaveBeenCalledTimes(1);
        expect(jumps).toEqual([1601]);

        // 5-EPISODE-VOISIN-DEMANDE-APRES-LE-DESSIN-F2: its next one asked in a
        // click, this player goes without a word of the 0 it is emptied to.
        const told = jest.fn();
        opened.componentRef.setInput('hearTime', told);
        asked.dispatchEvent(new Event('timeupdate'));
        expect(told).toHaveBeenCalledTimes(1);
        jest.spyOn(
            TestBed.inject(PlayingStreamsService),
            'playingUrls'
        ).mockReturnValue([url]);
        document.body.append(page);
        const nextUrl = 'https://stream.example/series/s01e05.mp4';
        // One that never comes: it goes on where he was, never back to the
        // second it opened at.
        jumps.push(2400);
        let stands = true;
        const dropped = ahead.start(
            { streamUrl: nextUrl, title: 'Episode 5' },
            () => stands,
            () => undefined,
            url
        );
        stands = false;
        elements[2].dispatchEvent(new Event('loadstart'));
        await dropped;
        expect(loaded.splice(1)).toStrictEqual([
            undefined,
            nextUrl,
            undefined,
            url,
        ]);
        expect(elements.splice(1)[3]).toBe(asked);
        asked.dispatchEvent(new Event('loadedmetadata'));
        expect(asked.currentTime).toBe(2400);

        void ahead.start(
            { streamUrl: nextUrl, title: 'Episode 5' },
            () => true,
            () => undefined,
            url
        );
        expect(loaded).toStrictEqual([url, undefined, nextUrl]);
        expect(elements[1]).toBe(asked);
        asked.dispatchEvent(new Event('timeupdate'));
        expect(told).toHaveBeenCalledTimes(1);

        opened.destroy();
        expect(loaded).toStrictEqual([url, undefined, nextUrl, undefined]);
        expect(elements[3]).toBe(asked);
        const following = TestBed.createComponent(HtmlVideoPlayerComponent);
        following.componentRef.setInput('isLive', false);
        following.componentRef.setInput('channel', {
            ...TEST_CHANNEL,
            url: nextUrl,
        });
        following.detectChanges();
        expect(following.nativeElement.querySelector('video')).toBe(
            elements[2]
        );
        expect(loaded).toHaveLength(4);
    });

    // 3R-FILM-PETITE-FENETRE-REPART-PAS-SEUL-F1: emptied, that window would
    // close before the next video is in it.
    it('leaves its picture to the small window held for the next video', () => {
        const windows = new PictureInPictureTestEnvironment();
        try {
            const video = component.videoPlayer.nativeElement;
            windows.installVideo(video);
            windows.setActive(video);
            holdPictureInPicture(fixture.nativeElement);
            const load = jest.spyOn(video, 'load').mockReturnValue(undefined);
            fixture.destroy();
            expect(load).not.toHaveBeenCalled();
        } finally {
            dropHeldPictureInPicture();
            windows.restore();
        }
    });

    it('hides series navigation controls when series navigation is absent', () => {
        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="series-playback-previous-episode"]')
            )
        ).toBeNull();
        expect(
            fixture.debugElement.query(
                By.css('[data-test-id="series-playback-next-episode"]')
            )
        ).toBeNull();
    });

    it('renders series navigation controls with boundary disabled state', () => {
        const events: string[] = [];
        fixture.componentRef.setInput('seriesNavigation', {
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        (
            component as unknown as {
                previousEpisodeRequested: {
                    subscribe: (fn: () => void) => { unsubscribe: () => void };
                };
                nextEpisodeRequested: {
                    subscribe: (fn: () => void) => { unsubscribe: () => void };
                };
            }
        ).previousEpisodeRequested.subscribe(() => events.push('previous'));
        (
            component as unknown as {
                nextEpisodeRequested: {
                    subscribe: (fn: () => void) => { unsubscribe: () => void };
                };
            }
        ).nextEpisodeRequested.subscribe(() => events.push('next'));

        fixture.detectChanges();

        const previousButton = fixture.debugElement.query(
            By.css('[data-test-id="series-playback-previous-episode"]')
        );
        const nextButton = fixture.debugElement.query(
            By.css('[data-test-id="series-playback-next-episode"]')
        );
        expect(previousButton).not.toBeNull();
        expect(previousButton.nativeElement.disabled).toBe(false);
        expect(nextButton).not.toBeNull();
        expect(nextButton.nativeElement.disabled).toBe(true);

        previousButton.nativeElement.click();
        nextButton.nativeElement.click();

        expect(events).toEqual(['previous']);
    });
});

function restoreMediaSource(descriptor?: PropertyDescriptor): void {
    if (descriptor) {
        Object.defineProperty(globalThis, 'MediaSource', descriptor);
        return;
    }
    Reflect.deleteProperty(globalThis, 'MediaSource');
}
