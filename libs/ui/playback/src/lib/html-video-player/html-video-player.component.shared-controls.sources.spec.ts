import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { PlaceAfterCut } from '@iptvnator/services';
import type { PhoneVideoReport } from '../phone-player/phone-video.model';
import {
    FILM_WANTED,
    type FilmWanted,
    wantFilm,
} from '../player-controls/film-wanted';
import { PLAYER_PREFERRED_LANGUAGES } from '../player-controls/preferred-language';
import { TsWorker } from '../web-video-support/ts-worker';
import {
    MockHls,
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    hlsInstances,
    lifecycle,
    mpegTsCreatePlayer,
    mpegTsInstances,
    mpegTsIsSupported,
    observeBridgeSourceBinding,
    readHtmlPlayerInternals,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

describe('HtmlVideoPlayerComponent shared controls sources', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
    });

    it('retains an HLS source created before bridge initialization', () => {
        const { adapter } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            {
                channel: TEST_CHANNEL,
                isLive: false,
                showCaptions: true,
            }
        );

        expect(hlsInstances).toHaveLength(1);
        // A film loads as hls.js does by itself (idea 43 is for a channel).
        expect(hlsInstances[0].config).not.toHaveProperty('maxBufferLength');
        expect(adapter.capabilities().audioTracks).toBe(true);
        expect(adapter.state().audioTracks).toEqual([
            { id: 0, label: 'English', selected: true },
            { id: 1, label: 'Deutsch', selected: false },
        ]);
    });

    it('binds HLS controls after media attach and before source loading', () => {
        const { component } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures
        );
        lifecycle.length = 0;
        const play = jest
            .spyOn(component.videoPlayer.nativeElement, 'play')
            .mockClear()
            .mockImplementation(() => {
                lifecycle.push('play');
                return Promise.resolve();
            });

        component.playChannel(TEST_CHANNEL);

        const attachIndex = lifecycle.indexOf('hls:attachMedia');
        const bindIndex = lifecycle.indexOf(
            `on:${MockHls.Events.AUDIO_TRACKS_UPDATED}`
        );
        const loadIndex = lifecycle.indexOf('hls:loadSource');
        expect(attachIndex).toBeGreaterThanOrEqual(0);
        expect(bindIndex).toBeGreaterThanOrEqual(0);
        expect(loadIndex).toBeGreaterThanOrEqual(0);
        expect(attachIndex).toBeLessThan(bindIndex);
        expect(bindIndex).toBeLessThan(loadIndex);
        // Loaded, then played: a channel never waits for « Lecture ».
        expect(play).toHaveBeenCalledTimes(1);
        expect(loadIndex).toBeLessThan(lifecycle.indexOf('play'));
    });

    it.each([
        ['an HLS channel', 'live.m3u8'],
        ['a .ts channel', 'live.ts'],
        ['a film', 'film.mkv'],
    ])('does not write %s to development logs', (_, file) => {
        mpegTsIsSupported.mockReturnValue(true);
        const secret = 'hls-dev-log-secret';
        const debug = jest
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined);
        jest.replaceProperty(process.env, 'NODE_ENV', 'development');

        renderSharedControls(HtmlVideoPlayerComponent, fixtures, {
            channel: {
                ...TEST_CHANNEL,
                name: `Provider channel ${secret}`,
                url: `https://user:${secret}@provider.example/${file}?token=${secret}`,
                epgParams: `&epg-token=${secret}`,
            },
        });

        const serializedLogs = JSON.stringify(debug.mock.calls);
        expect(serializedLogs).not.toContain(secret);
        expect(serializedLogs).not.toContain('provider.example');
    });

    it.each([false, true])(
        'passes authoritative isLive=%s to raw MPEG-TS playback',
        (isLive) => {
            mpegTsIsSupported.mockReturnValue(true);

            renderSharedControls(HtmlVideoPlayerComponent, fixtures, {
                channel: {
                    ...TEST_CHANNEL,
                    url: 'https://example.test/raw.ts',
                },
                isLive,
            });

            expect(mpegTsCreatePlayer).toHaveBeenCalledWith(
                {
                    type: 'mpegts',
                    isLive,
                    url: 'https://example.test/raw.ts',
                },
                // 5-TS-DEMANDE-DES-LE-DEPART-F5: asked for at once, not once
                // the page is drawn and the element's media source open.
                { deferLoadAfterSourceOpen: false }
            );
        }
    );

    it('emits structured HTTP evidence for mpegts.js failures', () => {
        mpegTsIsSupported.mockReturnValue(true);
        const { component } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            {
                channel: {
                    ...TEST_CHANNEL,
                    url: 'https://example.test/missing.ts',
                },
            }
        );
        const issues: unknown[] = [];
        component.playbackIssue.subscribe((issue) => issues.push(issue));
        const secret = 'html-mpegts-secret';

        mpegTsInstances[0].emit(
            'error',
            'NetworkError',
            'HttpStatusCodeInvalid',
            {
                code: 404,
                msg: `Not Found ${secret}`,
                url: `https://provider.example/error?token=${secret}`,
            }
        );

        expect(issues).toEqual([
            expect.objectContaining({
                code: 'network-error',
                source: 'mpegts',
                sourceUrl: 'https://example.test/missing.ts',
                player: 'html5',
                httpStatus: 404,
                mpegTs: expect.objectContaining({
                    engineType: 'NetworkError',
                    engineDetails: 'HttpStatusCodeInvalid',
                    failure: 'http',
                    httpStatus: 404,
                }),
            }),
        ]);
        expect(JSON.stringify(issues)).not.toContain(secret);
    });

    it('owns one MPEG-TS source between media attachment and loading', async () => {
        const { TsAhead } = await import('../web-video-support/ts-ahead');
        mpegTsIsSupported.mockReturnValue(true);
        const { component } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { isLive: false }
        );
        const setSource = observeBridgeSourceBinding(component);
        lifecycle.length = 0;
        // What a press asked for already (5-EMISSION-PASSEE-DEMARRE-F5).
        const ahead = jest.spyOn(TestBed.inject(TsAhead), 'load');

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/raw.ts',
        });
        // Its first bytes name an old picture (DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6).
        expect(ahead.mock.calls).toEqual([
            [
                'https://example.test/raw.ts',
                mpegTsInstances[0],
                expect.any(Function),
            ],
        ]);

        const internals = readHtmlPlayerInternals(component);
        expect(setSource).toHaveBeenCalledTimes(1);
        expect(setSource).toHaveBeenCalledWith({ kind: 'mpegts' });
        expect(internals.controlsSource).toEqual({ kind: 'mpegts' });
        expect(internals.hls.player).toBeNull();
        expect(hlsInstances).toHaveLength(0);
        expect(mpegTsInstances).toHaveLength(1);
        expect(internals.mpegTs.player).toBe(mpegTsInstances[0]);
        expect(mpegTsInstances[0].attachMediaElement).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances[0].load).toHaveBeenCalledTimes(1);
        expect(lifecycle.indexOf('mpegts:attachMedia')).toBeLessThan(
            lifecycle.indexOf('bridge:mpegts')
        );
        expect(lifecycle.indexOf('bridge:mpegts')).toBeLessThan(
            lifecycle.indexOf('mpegts:load')
        );

        // Gone: a press may ask for a programme again.
        const closes = jest.spyOn(TestBed.inject(TsAhead), 'closes');
        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/movie.mp4',
        });
        expect(closes.mock.calls).toEqual([[mpegTsInstances[0]]]);
    });

    it('owns one Shaka source for DASH (.mpd) streams', () => {
        const { component } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures
        );
        const setSource = observeBridgeSourceBinding(component);

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/live.mpd',
            drm: {
                licenseType: 'clearkey',
                supported: true,
                clearKeys: { abc: 'def' },
            },
        });

        const internals = readHtmlPlayerInternals(component);
        expect(setSource).toHaveBeenCalledTimes(1);
        expect(setSource).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'shaka' })
        );
        expect(internals.controlsSource).toEqual(
            expect.objectContaining({ kind: 'shaka' })
        );
        expect(internals.hls.player).toBeNull();
        expect(internals.mpegTs.player).toBeNull();
        expect(hlsInstances).toHaveLength(0);
        expect(mpegTsInstances).toHaveLength(0);
    });

    it('owns one native source before loading native media', () => {
        const { component, fixture } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures
        );
        const setSource = observeBridgeSourceBinding(component);
        const video = fixture.debugElement.query(By.css('video'))
            .nativeElement as HTMLVideoElement;
        const load = jest
            .spyOn(video, 'load')
            .mockImplementation(() => lifecycle.push('native:load'));
        lifecycle.length = 0;

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/movie.mp4',
        });

        const internals = readHtmlPlayerInternals(component);
        expect(setSource).toHaveBeenCalledTimes(1);
        expect(setSource).toHaveBeenCalledWith({ kind: 'native' });
        expect(internals.controlsSource).toEqual({ kind: 'native' });
        expect(internals.hls.player).toBeNull();
        expect(internals.mpegTs.player).toBeNull();
        expect(hlsInstances).toHaveLength(0);
        expect(mpegTsInstances).toHaveLength(0);
        expect(load).toHaveBeenCalledTimes(1);
        expect(lifecycle.indexOf('bridge:native')).toBeLessThan(
            lifecycle.indexOf('native:load')
        );
    });

    it('refreshes live and caption inputs through authoritative closures', () => {
        const { fixture, adapter } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            {
                channel: TEST_CHANNEL,
                isLive: true,
                showCaptions: false,
            }
        );
        const hls = hlsInstances[0];

        expect(adapter.state().isLive).toBe(true);
        // Idea 43: three minutes to go back in, and all that comes meanwhile.
        expect(hls.config).toMatchObject({
            backBufferLength: 180,
            maxBufferLength: 600,
        });
        expect(hls.subtitleDisplay).toBe(false);

        fixture.componentRef.setInput('isLive', false);
        fixture.componentRef.setInput('showCaptions', true);
        fixture.detectChanges();

        expect(adapter.state().isLive).toBe(false);
        expect(hls.subtitleDisplay).toBe(true);
    });

    it('clears old HLS listeners and tracks before destroying the engine', () => {
        const { component, adapter } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            {
                channel: TEST_CHANNEL,
                isLive: false,
                showCaptions: true,
            }
        );
        const hls = hlsInstances[0];
        const setSource = observeBridgeSourceBinding(component);
        lifecycle.length = 0;

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/movie.mp4',
        });

        const destroyIndex = lifecycle.indexOf('hls:destroy');
        expect(destroyIndex).toBeGreaterThan(0);
        const offsBeforeDestroy = lifecycle
            .slice(0, destroyIndex)
            .filter((event) => event.startsWith('off:'));
        // 10 of the player, plus the fatal-error recovery's two (H26-5-1).
        expect(offsBeforeDestroy).toHaveLength(12);
        expect(offsBeforeDestroy).toContain('off:hlsFragBuffered');
        const internals = readHtmlPlayerInternals(component);
        expect(setSource).toHaveBeenCalledTimes(1);
        expect(setSource).toHaveBeenCalledWith({ kind: 'native' });
        expect(internals.controlsSource).toEqual({ kind: 'native' });
        expect(internals.hls.player).toBeNull();
        expect(internals.mpegTs.player).toBeNull();
        expect(hlsInstances).toHaveLength(1);
        expect(mpegTsInstances).toHaveLength(0);
        expect(hls.off).toHaveBeenCalledTimes(12);
        expect(adapter.state().audioTracks).toEqual([]);
        expect(adapter.state().subtitleTracks).toEqual([]);
    });

    /**
     * 5-DIRECT-DECOUPE-HORS-DE-L-AFFICHAGE-F3: hls.js ends the worker that
     * cuts the channels up with its last player, so the one he leaves goes
     * once the next one has it. Each channel has a player component of its
     * own (`web-player-view`), the one before destroyed first.
     */
    describe('from one channel to the next', () => {
        const other = (name: string) => ({
            ...TEST_CHANNEL,
            url: `https://example.test/live/${name}.m3u8`,
        });
        const close = () => fixtures.at(-1)?.destroy();
        const watch = (channel = TEST_CHANNEL) => {
            close();
            return renderSharedControls(HtmlVideoPlayerComponent, fixtures, {
                channel,
            }).component;
        };
        const ended = () =>
            hlsInstances.map((hls) => hls.destroy.mock.calls.length);

        it('stops the player left at once, and ends it with the first piece of the next', () => {
            watch();
            lifecycle.length = 0;
            watch(other('second'));
            const [first, second] = hlsInstances;

            // Nothing more is asked, and the video is free, before the next.
            expect(
                lifecycle.filter((step) => /^hls:/.test(step)).slice(0, 3)
            ).toEqual(['hls:stopLoad', 'hls:detachMedia', 'hls:attachMedia']);
            second.emit(MockHls.Events.MANIFEST_PARSED, { levels: [] });
            expect(first.destroy).not.toHaveBeenCalled();

            second.emit(MockHls.Events.FRAG_PARSED);
            second.emit(MockHls.Events.FRAG_PARSED);
            expect(first.destroy).toHaveBeenCalledTimes(1);
            expect(second.stopLoad).not.toHaveBeenCalled();
            expect(second.destroy).not.toHaveBeenCalled();
        });

        it('keeps the one that has the worker while he skips channels', () => {
            watch();
            watch(other('second'));
            // The same component plays another channel too.
            watch(other('third')).playChannel(other('fourth'));
            expect(ended()).toEqual([0, 1, 1, 0]);

            hlsInstances[3].emit(MockHls.Events.FRAG_PARSED);
            expect(ended()).toEqual([1, 1, 1, 0]);

            watch(other('fifth'));
            expect(hlsInstances[3].stopLoad).toHaveBeenCalledTimes(1);
            expect(ended()).toEqual([1, 1, 1, 0, 0]);
        });

        it('keeps none once a film plays, nor five seconds after the last channel', () => {
            jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
            try {
                watch();
                watch({
                    ...TEST_CHANNEL,
                    url: 'https://example.test/movie.mp4',
                });
                expect(ended()).toEqual([1]);

                // A channel slow to come: the worker waits for it.
                watch(other('second'));
                watch(other('slow'));
                jest.advanceTimersByTime(60_000);
                expect(ended()).toEqual([1, 0, 0]);
                hlsInstances[2].emit(MockHls.Events.FRAG_PARSED);
                expect(ended()).toEqual([1, 1, 0]);

                close();
                jest.advanceTimersByTime(4_999);
                expect(ended()).toEqual([1, 1, 0]);
                jest.advanceTimersByTime(1);
                expect(ended()).toEqual([1, 1, 1]);
            } finally {
                jest.useRealTimers();
            }
        });

        it('ends the player left at once when no worker cuts', () => {
            localStorage.setItem('iptvnator.hlsInlineTransmux', '1');
            watch();
            watch(other('second'));
            localStorage.removeItem('iptvnator.hlsInlineTransmux');

            expect(hlsInstances[0].config).not.toHaveProperty('workerPath');
            expect(ended()).toEqual([1, 0]);
            expect(hlsInstances[0].stopLoad).not.toHaveBeenCalled();
        });

        it('has a past programme cut up in the worker, and starts it again without one once that broke (C702)', () => {
            const url = 'https://example.test/timeshift/1.ts';
            const workers: { onerror?: () => void }[] = [];
            const page = globalThis as unknown as Record<string, unknown>;
            page['Worker'] = class {
                onerror?: () => void;
                readonly postMessage = jest.fn();
                readonly terminate = jest.fn();
                constructor() {
                    workers.push(this);
                }
            };
            page['MessageChannel'] = class {
                readonly port1 = {};
                readonly port2 = {};
            };
            try {
                mpegTsIsSupported.mockReturnValue(true);
                watch({ ...TEST_CHANNEL, url });
                const started = () =>
                    (
                        mpegTsCreatePlayer.mock.calls as unknown as [
                            { url: string },
                            { worker?: object },
                        ][]
                    ).map(([source, { worker }]) => [source.url, !!worker]);
                expect(started()).toEqual([[url, true]]);

                workers[0].onerror?.();
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
                expect(started()).toEqual([
                    [url, true],
                    [url, false],
                ]);
                expect(workers).toHaveLength(1);

                // Past its first picture, it would start from its beginning
                // again: it says it was cut, and comes back at its second.
                TestBed.inject(TsWorker)['broken'] = false;
                close();
                const { component, fixture } = renderSharedControls(
                    HtmlVideoPlayerComponent,
                    fixtures,
                    { channel: { ...TEST_CHANNEL, url }, isLive: false }
                );
                const issues: (PlaybackDiagnostic | null)[] = [];
                component.playbackIssue.subscribe((said) => issues.push(said));
                jest.spyOn(
                    fixture.debugElement.query(By.css('video'))
                        .nativeElement as HTMLVideoElement,
                    'played',
                    'get'
                ).mockReturnValue({
                    length: 1,
                    start: () => 0,
                    end: () => 60,
                });
                workers[1].onerror?.();
                expect(started()).toHaveLength(3);
                expect(issues).toEqual([
                    expect.objectContaining({
                        code: PlaybackDiagnosticCode.NetworkError,
                        sourceUrl: url,
                    }),
                ]);
            } finally {
                delete page['Worker'];
                delete page['MessageChannel'];
            }
        });

        it('takes the list asked as the button went down, asked only while this player is there (5-CHAINE-LISTE-DES-L-APPUI-F5)', async () => {
            const { HlsListAhead } =
                await import('../web-video-support/hls-list-ahead');
            const asked: string[] = [];
            class UsualLoader {
                load = ({ url }: { url: string }) => asked.push(url);
                destroy = () => undefined;
            }
            jest.replaceProperty(MockHls, 'DefaultConfig', {
                loader: UsualLoader,
                manifestLoadPolicy: { default: { maxLoadTimeMs: 1 } },
            } as never);
            const next = other('second');
            const press = ({ url } = next) => {
                TestBed.inject(HlsListAhead).ask(url);
                return asked.splice(0);
            };

            expect(press()).toEqual([]);
            watch();
            expect(press()).toEqual([next.url]);

            watch(next);
            const { pLoader } = hlsInstances[1].config as {
                pLoader: new (config: object) => UsualLoader;
            };
            new pLoader(MockHls.DefaultConfig).load(next);
            expect(asked).toEqual([]);

            // A past programme plays, without hls.js: back to live is asked
            // too (5-CHAINE-APRES-UNE-EMISSION-PASSEE-DES-L-APPUI-F5).
            mpegTsIsSupported.mockReturnValue(true);
            watch({
                ...TEST_CHANNEL,
                url: 'https://example.test/timeshift/1.ts',
            });
            expect(hlsInstances).toHaveLength(2);
            expect(press()).toEqual([next.url]);

            // Another one: the same would not be asked twice anyway.
            close();
            expect(press(other('third'))).toEqual([]);
        });
    });

    describe('the first piece of a channel', () => {
        const start = (isLive = true) => {
            const { fixture } = renderSharedControls(
                HtmlVideoPlayerComponent,
                fixtures,
                { channel: TEST_CHANNEL, isLive }
            );
            const video: HTMLVideoElement =
                fixture.nativeElement.querySelector('video');
            const held: [number, number][] = [];
            Object.defineProperties(video, {
                buffered: {
                    get: () => ({
                        length: held.length,
                        start: (range: number) => held[range][0],
                        end: (range: number) => held[range][1],
                    }),
                },
                currentTime: { value: 0, writable: true },
            });
            return { hls: hlsInstances[hlsInstances.length - 1], video, held };
        };
        const loaded = (sn: number | 'initSegment', type = 'main') => ({
            frag: { sn, type },
        });
        /** The list of a channel, hls.js at `place` in it. */
        const listed = (
            hls: MockHls,
            place: number,
            details: { edge: number; targetduration: number; starts: number[] },
            kind: object = {}
        ) => {
            hls.liveSyncPosition = place;
            hls.targetLatency = details.edge - place;
            const list = {
                details: {
                    ...details,
                    live: true,
                    partList: null,
                    holdBack: 0,
                    fragments: details.starts.map((start) => ({ start })),
                    ...kind,
                },
            };
            hls.emit(MockHls.Events.LEVEL_UPDATED, list);
            return list;
        };

        it('shows from its first bytes, where the channel starts, once', () => {
            const { hls, video, held } = start();
            // The picture came, not its sound yet: nothing can play.
            hls.emit(MockHls.Events.BUFFER_APPENDED);
            expect(video.currentTime).toBe(0);

            held.push([12, 12.4]);
            hls.emit(MockHls.Events.BUFFER_APPENDED);
            expect(video.currentTime).toBe(12);

            // He goes back in what is held: nothing moves him again.
            video.currentTime = 11;
            hls.emit(MockHls.Events.BUFFER_APPENDED);
            expect(video.currentTime).toBe(11);
        });

        // Six channels of Hugo's, 23 Dec 2026: pieces of 8 to 17 s.
        it.each([
            ['0.9 s back', 9, [0, 8.1, 24.8, 33.1, 41.4, 49.7], 60, 17, 8.1],
            ['3.1 s ahead', 26.5, [0, 9.6, 19.2, 29.6, 40.3], 59.5, 11, 29.6],
            ['its only one', -0.5, [0], 11.5, 12, 0],
            ['never too near the end', 25, [0, 40], 55, 10, 0],
        ])(
            'starts on the nearest piece (%s)',
            (_, place, starts, edge, targetduration, nearest) => {
                const { hls } = start();
                const list = listed(hls, place, {
                    edge,
                    targetduration,
                    starts,
                });
                expect(edge - Number(hls.targetLatency)).toBeCloseTo(nearest);
                // Or its player of adverts may start the channel before.
                expect(hls.config).toMatchObject({
                    enableInterstitialPlayback: false,
                });

                // Once: the list comes again every few seconds.
                hls.targetLatency = 1;
                hls.emit(MockHls.Events.LEVEL_UPDATED, list);
                expect(hls.targetLatency).toBe(1);
            }
        );

        it.each([
            ['a low latency channel', { partList: [{}] }],
            ['a list that ends', { live: false }],
        ])('changes nothing to where %s starts', (_, kind) => {
            const { hls } = start();
            const details = { edge: 60, targetduration: 10, starts: [0, 30] };
            listed(hls, 59, details, kind);
            expect(hls.targetLatency).toBe(1);
        });

        it('is the only one cut up as it comes', () => {
            const { hls } = start();
            const firstPiece = {
                progressive: true,
                startOnSegmentBoundary: true,
                startFragPrefetch: true,
            };
            expect(hls.config).toMatchObject(firstPiece);

            hls.emit(MockHls.Events.FRAG_LOADED, loaded('initSegment'));
            hls.emit(MockHls.Events.FRAG_LOADED, loaded(4, 'audio'));
            expect(hls.config).toMatchObject(firstPiece);

            hls.emit(MockHls.Events.FRAG_LOADED, loaded(4));
            expect(hls.config).toMatchObject({
                progressive: false,
                startFragPrefetch: false,
                loader: MockHls.DefaultConfig.loader,
            });
        });

        it.each([
            ['three pieces, its default', 0, undefined],
            ['what its list asks for', 40, 40],
        ])('comes back after a cut at %s', (_, holdBack, delay) => {
            const { hls } = start();
            const details = { edge: 60, targetduration: 10, starts: [0, 24] };
            listed(hls, 20, details, { holdBack });
            // What hls.js does of `targetLatency`.
            const started = { startOnSegmentBoundary: true };
            Object.assign(hls.config as object, { liveSyncDuration: 36 });
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            expect(hls.config).toMatchObject(started);

            hls.hasEnoughToStart = true;
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            expect(hls.config).toMatchObject({
                startOnSegmentBoundary: false,
                liveSyncDuration: delay,
            });
        });

        it('is for a channel, not for a film', () => {
            const { hls, video, held } = start(false);
            held.push([12, 12.4]);
            hls.emit(MockHls.Events.BUFFER_APPENDED);

            expect(hls.config).not.toHaveProperty('progressive');
            expect(video.currentTime).toBe(0);
        });
    });

    it('destroys the bridge before HLS and detaches the adapter once', () => {
        const { component, adapter } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            {
                channel: TEST_CHANNEL,
                showCaptions: true,
            }
        );
        const originalDetach = adapter.detach.bind(adapter);
        const detach = jest.spyOn(adapter, 'detach').mockImplementation(() => {
            lifecycle.push('adapter:detach');
            originalDetach();
        });
        lifecycle.length = 0;

        component.ngOnDestroy();
        component.ngOnDestroy();

        expect(detach).toHaveBeenCalledTimes(1);
        expect(lifecycle).toContain('hls:detachMedia');
        expect(lifecycle.indexOf('adapter:detach')).toBeLessThan(
            lifecycle.indexOf('hls:stopLoad')
        );
    });

    /**
     * APK-MOBILE.md, 4.19: Android's own player takes the films the page
     * cannot read, and nothing else (the rule itself: `phone-films.ts`).
     */
    describe('in the phone app, with Android’s own player', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const RELAY = 'http://127.0.0.1:5000/audio-relay/tok';
        let tell: jest.Mock;
        /** The film and the number of the last order given to Android. */
        let last: Pick<PhoneVideoReport, 'film' | 'order'>;
        /** A film of its own for each test: what failed is remembered. */
        let film: string;
        let films = 0;

        beforeEach(() => {
            tell = jest.fn((to, _order, details) => {
                if (to === 'engine') last = details;
            });
            page.AuroraPhone = { tell, player: true };
            film = `https://example.test/movie/${(films += 1)}`;
            mpegTsIsSupported.mockReturnValue(true);
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: PLAYER_PREFERRED_LANGUAGES,
                        useValue: {
                            audio: signal('fr'),
                            subtitles: signal(''),
                        },
                    },
                ],
            });
        });

        afterEach(() => {
            cleanupSharedControlsTests(fixtures);
            delete page.AuroraPhone;
        });

        function open(url: string, audioCodec: string, isLive = false) {
            const { adapter, component, fixture } = renderSharedControls(
                HtmlVideoPlayerComponent,
                fixtures
            );
            const video = component.videoPlayer.nativeElement;
            // A phone's player, the only box Android's picture shows through.
            fixture.nativeElement.classList.add('player-shell--phone');
            const issues: PlaybackDiagnostic[] = [];
            component.playbackIssue.subscribe(
                (issue) => issue && issues.push(issue)
            );
            const setSource = observeBridgeSourceBinding(component);
            /** Where the view above wants the film; it moves as it plays. */
            const startTime = jest.fn(() => 42);
            const askPlace = jest.fn(
                async (): Promise<PlaceAfterCut> => 'free'
            );
            const play = (next: string, live: boolean) => {
                fixture.componentRef.setInput('isLive', live);
                fixture.componentRef.setInput('channel', {
                    ...TEST_CHANNEL,
                    url: next,
                });
                fixture.detectChanges();
            };
            fixture.componentRef.setInput('startTime', startTime);
            fixture.componentRef.setInput('askPlace', askPlace);
            fixture.componentRef.setInput('audioCodec', audioCodec);
            play(url, isLive);
            return {
                adapter,
                askPlace,
                fixture,
                issues,
                play,
                startTime,
                video,
                source: () =>
                    video.querySelector('source')?.getAttribute('src') ?? null,
                /** Whose tracks our menus show. */
                menus: () => setSource.mock.lastCall?.[0].kind,
            };
        }

        /** What Android was asked since the last time. */
        const asked = () =>
            tell.mock.calls
                .splice(0)
                .filter(([order]) => order === 'engine')
                .map(([, name, { url, at, language }]) =>
                    url === undefined ? name : [name, url, at, language]
                );

        /** What Android says of the film it was asked last. */
        function report(more: Partial<PhoneVideoReport>): void {
            const said: PhoneVideoReport = {
                film: last.film,
                order: last.order,
                state: 'waiting',
                wanted: true,
                moving: false,
                at: 42,
                duration: 100,
                seekable: true,
                heldFrom: 0,
                heldTo: 0,
                width: 0,
                height: 0,
                sounds: [],
                captions: [],
                ...more,
            };
            window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    detail: { order: 'engine', args: [said] },
                })
            );
        }

        /** The account answers, and what waited for it is done. */
        const answered = () => new Promise((resolve) => setTimeout(resolve));

        it('gives it a film whose sound the page cannot read, where it is wanted', () => {
            const url = `${film}.mkv`;
            const { adapter, fixture, menus, source, video } = open(url, 'dts');

            expect(asked()).toEqual([['open', url, 42, 'fr'], 'play']);
            expect(menus()).toBe('phone');
            expect(video.currentSrc).toBe(url);
            expect(source()).toBeNull();

            report({ unheard: 'MP2', onProcessor: true });
            expect(adapter.state()).toMatchObject({
                unheardSound: 'MP2',
                pictureOnProcessor: true,
            });

            fixture.destroy();
            expect(asked()).toEqual(['close']);
            expect(Object.getOwnPropertyNames(video)).not.toContain(
                'currentTime'
            );
        });

        it('keeps the other films, and every channel, in the page', () => {
            const usual = open(`${film}.mkv`, 'aac');
            expect(asked()).toEqual([]);
            expect(usual.menus()).toBe('native');
            expect(usual.source()).toBe(`${film}.mkv`);

            // A channel after a film of Android's: its connection goes first.
            const { menus, play } = open(`${film}-dts.mkv`, 'dts');
            expect(asked()).toHaveLength(2);
            play('https://example.test/live/1.ts', true);
            expect(asked()).toEqual(['close']);
            expect(menus()).toBe('mpegts');
            expect(mpegTsInstances).toHaveLength(1);
        });

        it('gives it a film the page says it cannot read, once its place is free', async () => {
            const url = `${film}.ts`;
            const { askPlace, issues, menus, startTime } = open(url, 'aac');
            expect(menus()).toBe('mpegts');

            mpegTsInstances[0].emit(
                'error',
                'MediaError',
                'CodecUnsupported',
                {}
            );
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(asked()).toEqual([]);
            // Where it was, whatever the view says by then.
            startTime.mockReturnValue(0);
            await answered();
            expect(asked()).toEqual([['open', url, 42, 'fr'], 'play']);
            expect(menus()).toBe('phone');
            expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);
        });

        it('opens nothing once closed, whatever the account answers', async () => {
            const { fixture } = open(`${film}.ts`, 'aac');
            mpegTsInstances[0].emit(
                'error',
                'MediaError',
                'CodecUnsupported',
                {}
            );
            fixture.destroy();
            await answered();
            expect(asked()).toEqual([]);
        });

        it('gives it a film the page reads without a sound', () => {
            const url = `${film}.mkv`;
            const { source, video } = open(url, 'aac');
            expect(source()).toBe(url);

            // jsdom lists no sound of it.
            expect(video).toHaveProperty('audioTracks.length', 0);
            video.dispatchEvent(new Event('loadedmetadata'));
            expect(asked()).toEqual([['open', url, 42, 'fr'], 'play']);
            expect(source()).toBeNull();
        });

        it.each(['alone', 'with the PC’s relay'])(
            'takes a film back that Android cannot open, at its second (the page %s)',
            async (how) => {
                const relayed = how !== 'alone';
                if (relayed) {
                    Object.assign(window.electron, {
                        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
                        openAudioRelay: jest.fn().mockResolvedValue({
                            ok: true,
                            token: 'tok',
                            url: RELAY,
                        }),
                    });
                }
                const url = `${film}.mkv`;
                const { issues, source, startTime, video } = open(url, 'dts');
                report({});
                startTime.mockReturnValue(0);
                asked();

                report({
                    state: 'failed',
                    error: { code: 4, message: 'picture' },
                });
                await answered();
                expect(asked()).toEqual(['close']);
                expect(issues).toEqual([]);
                if (relayed) {
                    expect(source()).toBe(`${RELAY}?start=42&near=1`);
                    return;
                }
                expect(source()).toBe(url);
                video.dispatchEvent(new Event('loadedmetadata'));
                expect(video.currentTime).toBe(42);
            }
        );

        it('says its connection closed long ago, before « Lecture » moves it', () => {
            const { fixture, video } = open(`${film}.mkv`, 'dts');
            const closed: Array<PlaybackDiagnosticCode | undefined> = [];
            // Where the view above hears it (`WebPlayerCutRestart.wanted`).
            fixture.nativeElement.addEventListener(
                FILM_WANTED,
                (event: Event) =>
                    closed.push(
                        (event as CustomEvent<FilmWanted>).detail.closed?.code
                    )
            );
            const wanted = () => wantFilm(video, () => undefined);
            report({ state: 'ready', moving: true });
            wanted();
            report({ state: 'ready', wanted: false, resting: true });
            wanted();
            report({ state: 'ready', moving: true, resting: false });
            wanted();
            expect(closed).toEqual([
                undefined,
                PlaybackDiagnosticCode.NetworkError,
                undefined,
            ]);
        });

        it('says a film of Android’s that was cut', () => {
            const { issues } = open(`${film}.mkv`, 'dts');
            report({
                state: 'failed',
                error: { code: 2, message: 'connection' },
            });
            expect(issues.map(({ code }) => code)).toEqual([
                PlaybackDiagnosticCode.NetworkError,
            ]);
        });
    });

    /**
     * APK-MOBILE.md, 3.19: « Une chaîne en direct, écran éteint : la connexion à
     * ton fournisseur se ferme tout de suite […] au retour, la chaîne repart au
     * direct. Un film garde sa seconde. »
     */
    describe('in the phone app, hidden', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const LIVE_TS = {
            ...TEST_CHANNEL,
            url: 'https://example.test/live/1.ts',
        };
        const FILM = {
            ...TEST_CHANNEL,
            url: 'https://example.test/movie/1.mp4',
        };

        beforeEach(() => {
            page.AuroraPhone = { tell: jest.fn() };
            mpegTsIsSupported.mockReturnValue(true);
        });

        afterEach(() => {
            cleanupSharedControlsTests(fixtures);
            delete page.AuroraPhone;
            document.body.replaceChildren();
        });

        function open(channel = LIVE_TS, isLive = true) {
            const { component, fixture, controls } = renderSharedControls(
                HtmlVideoPlayerComponent,
                fixtures,
                { channel, isLive }
            );
            // In the page, as its events are heard there.
            document.body.appendChild(fixture.nativeElement);
            const video = component.videoPlayer.nativeElement;
            const load = jest.spyOn(video, 'load').mockClear();
            return { component, controls, fixture, video, load };
        }

        /** What `phone.js` says as the app is hidden; `playing`: what it cut. */
        function leave(...playing: HTMLVideoElement[]): void {
            window.dispatchEvent(
                new CustomEvent('aurora:leave', {
                    detail: { playing, waitUntil: jest.fn() },
                })
            );
        }

        function back(): void {
            window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    detail: { order: 'back', args: [] },
                })
            );
        }

        it('gives the channel’s connection back at once, and tunes it again on the way back', () => {
            const { video, load } = open();

            leave(video);
            expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            expect(load).toHaveBeenCalledTimes(1);
            // Said again to a page that was still opening.
            leave();
            expect(load).toHaveBeenCalledTimes(1);
            expect(mpegTsInstances).toHaveLength(1);

            back();
            expect(mpegTsInstances).toHaveLength(2);
            expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
            // It plays: only once.
            video.dispatchEvent(new Event('play'));
            back();
            expect(mpegTsInstances).toHaveLength(2);
        });

        it('an HLS channel too', () => {
            const { video } = open(TEST_CHANNEL);

            leave(video);
            expect(hlsInstances[0].destroy).toHaveBeenCalledTimes(1);
            back();
            expect(hlsInstances).toHaveLength(2);
        });

        it('a channel in pause waits for « Lecture », which stays', () => {
            const { video, controls, fixture } = open();

            leave();
            expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            back();
            fixture.detectChanges();
            expect(mpegTsInstances).toHaveLength(1);
            expect(controls?.canTogglePlay()).toBe(true);

            const play = jest.spyOn(video, 'play').mockClear();
            controls?.togglePlay();
            expect(play).toHaveBeenCalledTimes(1);
            video.dispatchEvent(new Event('play'));
            expect(mpegTsInstances).toHaveLength(2);
        });

        it('a channel that starts once hidden is cut too, and plays on the way back', () => {
            const { component, video } = open();
            leave(video);
            component.playChannel({
                ...LIVE_TS,
                url: 'https://example.test/live/2.ts',
            });
            expect(mpegTsInstances).toHaveLength(2);

            video.dispatchEvent(new Event('play'));
            expect(mpegTsInstances[1].destroy).toHaveBeenCalledTimes(1);
            back();
            expect(mpegTsInstances).toHaveLength(3);
        });

        it('another channel chosen meanwhile is the only one to play', () => {
            const { component, video } = open();
            leave();
            back();
            component.playChannel({
                ...LIVE_TS,
                url: 'https://example.test/live/2.ts',
            });
            video.dispatchEvent(new Event('play'));

            expect(mpegTsInstances).toHaveLength(2);
        });

        it('a channel opened while the app is hidden is cut too', () => {
            jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(
                'hidden'
            );
            const { video } = open();

            video.dispatchEvent(new Event('play'));
            expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            back();
            expect(mpegTsInstances).toHaveLength(2);
        });

        // The place it gave back may be somebody else's by then, and a second
        // stream cuts the first (« il faut pas que ça coupe personne »).
        describe('asks its account before the channel starts again', () => {
            beforeEach(() =>
                jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
            );
            afterEach(() => jest.useRealTimers());

            function openAsked() {
                const opened = open();
                const answers: ((place: PlaceAfterCut) => void)[] = [];
                const ask = jest.fn(
                    () =>
                        new Promise<PlaceAfterCut>((resolve) =>
                            answers.push(resolve)
                        )
                );
                opened.fixture.componentRef.setInput('askPlace', ask);
                const issues: PlaybackDiagnostic[] = [];
                opened.component.playbackIssue.subscribe(
                    (issue) => issue && issues.push(issue)
                );
                const say = async (place: PlaceAfterCut) => {
                    answers.pop()?.(place);
                    await jest.advanceTimersByTimeAsync(0);
                };
                return { ...opened, ask, issues, say };
            }

            it('starts it once a place is left, not before the answer', async () => {
                const { ask, component, say, video } = openAsked();
                const letGo = jest.fn();
                component.connectionLetGo.subscribe(letGo);

                leave(video);
                leave();
                expect(letGo).toHaveBeenCalledTimes(1);
                expect(ask).not.toHaveBeenCalled();

                back();
                // « Lecture » during the question: the same one.
                video.dispatchEvent(new Event('play'));
                expect(ask).toHaveBeenCalledTimes(1);
                expect(mpegTsInstances).toHaveLength(1);
                await say('free');
                expect(mpegTsInstances).toHaveLength(2);
            });

            it('« Lecture » asks too, for a channel left in pause', async () => {
                const { ask, say, video } = openAsked();
                leave();
                back();
                expect(ask).not.toHaveBeenCalled();

                video.dispatchEvent(new Event('play'));
                expect(ask).toHaveBeenCalledTimes(1);
                // Nothing to go by: it starts, as it always did.
                await say('unknown');
                expect(mpegTsInstances).toHaveLength(2);
            });

            it('starts nothing while somebody holds the place, and says so', async () => {
                const { ask, issues, say, video } = openAsked();
                leave(video);
                back();
                await say('full');
                await jest.advanceTimersByTimeAsync(60_000);

                expect(mpegTsInstances).toHaveLength(1);
                expect(ask).toHaveBeenCalledTimes(1);
                expect(issues).toEqual([
                    expect.objectContaining({
                        code: PlaybackDiagnosticCode.NetworkError,
                        sourceUrl: LIVE_TS.url,
                    }),
                ]);
                // Paused by the app, not by him: never told as his pause.
                expect(issues[0].moment).toBeUndefined();
            });

            it('asks a silent account three times more, two seconds apart, then says so', async () => {
                const { ask, issues, say, video } = openAsked();
                leave(video);
                back();
                for (let asked = 1; asked <= 4; asked += 1) {
                    expect(ask).toHaveBeenCalledTimes(asked);
                    expect(issues).toEqual([]);
                    await say('unreachable');
                    await jest.advanceTimersByTimeAsync(1_999);
                    expect(ask).toHaveBeenCalledTimes(asked);
                    await jest.advanceTimersByTimeAsync(1);
                }
                expect(ask).toHaveBeenCalledTimes(4);
                expect(issues).toHaveLength(1);
                expect(mpegTsInstances).toHaveLength(1);
            });

            it('leaves an answer that comes too late to nobody', async () => {
                const { ask, component, fixture, say, video } = openAsked();
                leave();
                back();
                video.dispatchEvent(new Event('play'));
                // Hidden again before the answer: « Lecture » still counts.
                leave(video);
                await say('free');
                expect(mpegTsInstances).toHaveLength(1);

                back();
                expect(ask).toHaveBeenCalledTimes(2);
                component.playChannel({
                    ...LIVE_TS,
                    url: 'https://example.test/live/2.ts',
                });
                await say('free');
                expect(mpegTsInstances).toHaveLength(2);

                // Closed while a silent account was to be asked again.
                leave(video);
                back();
                await say('unreachable');
                fixture.destroy();
                await jest.advanceTimersByTimeAsync(10_000);
                expect(ask).toHaveBeenCalledTimes(3);
            });
        });

        // notes/APK-MOBILE.md, 4.24: « Après une coupure de plus de 30 secondes
        // (un appel), on revient au direct, sans rejouer un reste. »
        describe('in sight, paused by a call', () => {
            beforeEach(() =>
                jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
            );
            afterEach(() => jest.useRealTimers());

            /** `now`: what the element says of itself as its event is heard. */
            function said(
                video: HTMLVideoElement,
                event: 'play' | 'pause',
                now = event
            ): void {
                Object.defineProperty(video, 'paused', {
                    configurable: true,
                    value: now === 'pause',
                });
                video.dispatchEvent(new Event(event));
            }

            function order(name: string): void {
                window.dispatchEvent(
                    new CustomEvent('aurora:app', {
                        detail: { order: name, args: [] },
                    })
                );
            }

            /** It rings; phone.js pauses, and the element says so afterwards. */
            function ring(video: HTMLVideoElement): void {
                order('pause');
                said(video, 'pause');
            }

            function playing(channel = LIVE_TS, isLive = true) {
                const opened = open(channel, isLive);
                said(opened.video, 'play');
                return opened;
            }

            it('gives its connection back after 30 s, and « Lecture » asks, then tunes it at its present', async () => {
                const { component, fixture, video } = playing();
                const letGo = jest.fn();
                component.connectionLetGo.subscribe(letGo);
                const ask = jest.fn(async (): Promise<PlaceAfterCut> => 'free');
                fixture.componentRef.setInput('askPlace', ask);
                ring(video);
                jest.advanceTimersByTime(20_000);
                // The call begins: the same order again, counted from the first.
                order('pause');
                jest.advanceTimersByTime(9_999);
                expect(mpegTsInstances[0].destroy).not.toHaveBeenCalled();
                jest.advanceTimersByTime(1);
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
                expect(letGo).toHaveBeenCalledTimes(1);

                // Paused until he asks (C643).
                back();
                await jest.advanceTimersByTimeAsync(600_000);
                expect(ask).not.toHaveBeenCalled();
                said(video, 'play');
                expect(mpegTsInstances).toHaveLength(1);
                await jest.advanceTimersByTimeAsync(0);
                expect(ask).toHaveBeenCalledTimes(1);
                expect(mpegTsInstances).toHaveLength(2);
            });

            it('goes on where it was when « Lecture » comes sooner', () => {
                const { video } = playing();
                ring(video);
                jest.advanceTimersByTime(29_999);
                said(video, 'play');
                jest.advanceTimersByTime(60_000);
                expect(mpegTsInstances[0].destroy).not.toHaveBeenCalled();
            });

            it('is not « Lecture » when the browser goes on by itself, the call over', () => {
                const { video } = playing();
                ring(video);
                jest.advanceTimersByTime(20_000);
                // phone.js has paused it again before anyone else hears of it.
                said(video, 'play', 'pause');
                said(video, 'pause');
                jest.advanceTimersByTime(10_000);
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            });

            it('counts when the browser paused it just before the order, not when he had', () => {
                const { video } = playing();
                said(video, 'pause');
                jest.advanceTimersByTime(2_001);
                ring(video);
                jest.advanceTimersByTime(600_000);
                expect(mpegTsInstances[0].destroy).not.toHaveBeenCalled();

                said(video, 'play');
                said(video, 'pause');
                jest.advanceTimersByTime(2_000);
                order('pause');
                jest.advanceTimersByTime(30_000);
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            });

            it('counts no more once another channel starts, the app is left or closed; never for a film', () => {
                const { component, fixture, video, load } = playing();
                ring(video);
                component.playChannel({
                    ...LIVE_TS,
                    url: 'https://example.test/live/2.ts',
                });
                jest.advanceTimersByTime(60_000);
                expect(mpegTsInstances[1].destroy).not.toHaveBeenCalled();

                said(video, 'play');
                ring(video);
                load.mockClear();
                leave();
                jest.advanceTimersByTime(60_000);
                expect(load).toHaveBeenCalledTimes(1);
                fixture.destroy();
                back();

                const closed = playing();
                ring(closed.video);
                closed.fixture.destroy();
                closed.load.mockClear();
                jest.advanceTimersByTime(60_000);
                expect(closed.load).not.toHaveBeenCalled();

                const film = playing(FILM, false);
                ring(film.video);
                jest.advanceTimersByTime(60_000);
                expect(film.load).not.toHaveBeenCalled();
            });
        });

        it('a film keeps its source, and its place', () => {
            const { video, load } = open(FILM, false);

            leave(video);
            back();
            video.dispatchEvent(new Event('play'));

            expect(load).not.toHaveBeenCalled();
            expect(video.querySelector('source')?.src).toBe(FILM.url);
        });

        it('hears nothing more once closed, nor in a browser', () => {
            const { fixture, video, load } = open();
            fixture.destroy();
            load.mockClear();
            leave(video);
            expect(load).not.toHaveBeenCalled();

            delete page.AuroraPhone;
            const browser = open();
            leave(browser.video);
            expect(browser.load).not.toHaveBeenCalled();
        });
    });
});
