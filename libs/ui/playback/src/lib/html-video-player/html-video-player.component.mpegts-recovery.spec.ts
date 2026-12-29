import {
    AAC,
    H264,
    piece,
    type TableStream,
} from './html-video-list-sound.spec-fixtures';
import {
    MockMpegTsPlayer,
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    mpegTsCreatePlayer,
    mpegTsInstances,
    mpegTsIsSupported,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

import { LONG_PAUSE_MS } from '../web-video-support/long-pause';
import { RELAY_CLOSING_MS } from './html-video-audio-relay-bridge';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';
import { forgetNoPictureFilms } from './html-video-no-picture';

/**
 * H26-5-1b — Hugo, 26 nov. 2026 à 23:48 : « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel read by mpegts.js (the `.ts` format) must come back by itself
 * when the provider cuts or closes its stream, instead of the failure panel
 * or a frozen picture.
 */
describe('HtmlVideoPlayerComponent MPEG-TS live recovery', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];
    const LIVE_TS = { ...TEST_CHANNEL, url: 'https://example.test/live/1.ts' };
    const cutInfo = { code: -1, msg: 'Fetch stream meet Early-EOF' };

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        jest.useFakeTimers();
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
        mpegTsIsSupported.mockReturnValue(true);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
        mpegTsIsSupported.mockReturnValue(false);
        jest.useRealTimers();
    });

    function playLive(channel = LIVE_TS, isLive = true) {
        const rendered = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { channel, isLive }
        );
        const issues: unknown[] = [];
        rendered.component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });
        return { ...rendered, engine: mpegTsInstances[0], issues };
    }

    /**
     * It played, then somebody paused it: jsdom's element does neither, nor
     * has it a picture to show.
     */
    function setPaused(video: HTMLVideoElement, paused: boolean): void {
        video.dispatchEvent(new Event('playing'));
        Object.defineProperties(video, {
            paused: { configurable: true, get: () => paused },
            readyState: { configurable: true, get: () => 4 },
        });
        video.dispatchEvent(new Event(paused ? 'pause' : 'play'));
    }

    it('starts a new engine on the same channel when the provider cuts a playing stream, without the panel', () => {
        const { engine, issues } = playLive();
        engine.emit('media_info');

        engine.emit('error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(engine.destroy).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances).toHaveLength(2);
        expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances[1].attachMediaElement).toHaveBeenCalledTimes(1);
    });

    it('starts a new engine when the provider closes a playing stream', () => {
        const { engine, issues } = playLive();
        engine.emit('media_info');

        engine.emit('loading_complete');
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(mpegTsInstances).toHaveLength(2);
    });

    it('keeps the panel when the channel never played', () => {
        const { engine, issues } = playLive();

        engine.emit('error', 'NetworkError', 'HttpStatusCodeInvalid', {
            code: 403,
            msg: 'Forbidden',
        });
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error', httpStatus: 403 }),
        ]);
        expect(mpegTsInstances).toHaveLength(1);
    });

    // DEFAUT-CHAINE-MUETTE-SANS-RELEVE: mpegts.js tells its speed every 600 ms
    // and waits for ever, black, on a server that says nothing.
    it.each([
        [true, 12],
        [false, 25],
    ])(
        'says a channel open and silent (another version: %s) after %s s, and closes it',
        (another, seconds) => {
            const { fixture, component, issues } = playLive();
            const letGo = jest.fn();
            component.connectionLetGo.subscribe(letGo);
            fixture.componentRef.setInput('anotherVersion', () => another);
            component.playChannel(LIVE_TS);
            const video = component.videoPlayer.nativeElement;
            const pause = (paused: boolean) =>
                Object.defineProperty(video, 'paused', {
                    configurable: true,
                    get: () => paused,
                });
            const engine = mpegTsInstances[1];
            const wait = (s: number, speed = 0) => {
                for (let i = 0; i < s; i++) {
                    engine.emit('statistics_info', { speed });
                    jest.advanceTimersByTime(1_000);
                }
            };
            // A few bytes, no picture yet; then his pause.
            pause(false);
            wait(60, 0.2);
            pause(true);
            wait(60);
            pause(false);
            wait(seconds - 1);
            expect(issues).toEqual([]);
            expect(engine.unload).not.toHaveBeenCalled();

            expect(letGo).not.toHaveBeenCalled();
            wait(1);
            expect(engine.unload).toHaveBeenCalledTimes(1);
            wait(120);
            // Closed by us: the next start asks for a place.
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([
                expect.objectContaining({
                    code: 'network-error',
                    mpegTs: expect.objectContaining({
                        engineDetails: 'ConnectingTimeout',
                        failure: 'timeout',
                    }),
                }),
            ]);
            expect(mpegTsInstances).toHaveLength(2);
        }
    );

    it('says no silence of a picture that moves, a stream that ended or failed, nor a film', () => {
        const { fixture, component, issues } = playLive();
        fixture.componentRef.setInput('anotherVersion', () => true);
        const video = component.videoPlayer.nativeElement;
        const shows = (readyState: number) =>
            Object.defineProperties(video, {
                paused: { configurable: true, get: () => false },
                readyState: { configurable: true, get: () => readyState },
            });
        const last = () => mpegTsInstances[mpegTsInstances.length - 1];
        component.playChannel(LIVE_TS);
        shows(4);
        last().emit('media_info');
        jest.advanceTimersByTime(120_000);
        // Called silent, it would open again without a word.
        expect(mpegTsInstances).toHaveLength(2);
        // Cut after its picture, it starts again: its second engine too.
        last().emit('error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        jest.advanceTimersByTime(120_000);
        expect(mpegTsInstances).toHaveLength(3);
        expect(issues).toEqual([]);

        shows(0);

        for (const [event, ...args] of [
            ['loading_complete'],
            ['error', 'NetworkError', 'HttpStatusCodeInvalid', { code: 403 }],
        ]) {
            component.playChannel(LIVE_TS);
            last().emit(event as string, ...args);
            jest.advanceTimersByTime(120_000);
        }
        expect(issues).toHaveLength(2);
        fixture.componentRef.setInput('isLive', false);
        component.playChannel(LIVE_TS);
        jest.advanceTimersByTime(120_000);
        expect(issues).toHaveLength(2);
        expect(JSON.stringify(issues)).not.toContain('ConnectingTimeout');
    });

    // DEFAUT-CHAINE-SON-AC3-F7: Chromium takes the track, has no decoder for
    // it, and plays the picture alone, without an error.
    describe('a channel whose sound the browser drops', () => {
        const RELAY = 'http://127.0.0.1:5000/audio-relay/tok';
        const MPEG2: TableStream = [0x02];
        const status = 'HttpStatusCodeInvalid';
        const badGateway = { code: 502, msg: 'Bad Gateway' };
        const settle = () => jest.advanceTimersByTimeAsync(1);
        const last = () => mpegTsInstances[mpegTsInstances.length - 1];
        /** European broadcasts, the language first: no media info is told. */
        const PRIVATE: Readonly<Record<string, readonly number[]>> = {
            'a DVB ac-3': [0x0a, 4, 0x66, 0x72, 0x65, 0, 0x6a, 1, 0],
            'a DVB ec-3': [0x0a, 4, 0x66, 0x72, 0x65, 0, 0x7a, 1, 0],
            'a registered ac-3': [0x05, 4, 0x41, 0x43, 0x2d, 0x33],
            'no sound, a teletext': [0x56, 5, 0x66, 0x72, 0x65, 9, 0],
        };
        const addresses = () =>
            (mpegTsCreatePlayer.mock.calls as unknown[][]).map(
                ([source]) => (source as { url: string }).url
            );

        /** A channel starts, then its picture moves for `seconds`. */
        async function moves(
            video: HTMLVideoElement,
            engine: (typeof mpegTsInstances)[number],
            { codec = 'ac-3', seconds = 0.6, sound = 0 } = {}
        ) {
            const at = (value: number) => {
                const state = {
                    currentTime: value,
                    played: { length: 1, start: () => 0, end: () => value },
                    webkitAudioDecodedByteCount: sound,
                    webkitVideoDecodedByteCount: 9_000,
                };
                for (const [name, now] of Object.entries(state))
                    Object.defineProperty(video, name, {
                        configurable: true,
                        writable: true,
                        value: now,
                    });
                video.dispatchEvent(new Event('timeupdate'));
            };
            if (codec in PRIVATE)
                engine.emit('pes_private_data_descriptor', {
                    descriptor: new Uint8Array(PRIVATE[codec]),
                });
            else
                engine.emit('media_info', {
                    hasAudio: true,
                    audioCodec: codec,
                });
            at(0);
            at(seconds);
            await settle();
        }

        /** A new source, on the same element, has played nothing yet. */
        const newSource = (video: HTMLVideoElement) =>
            Object.defineProperty(video, 'played', {
                configurable: true,
                writable: true,
                value: { length: 0 },
            });

        /** This PC's relay, answering so; null: a browser, without one. */
        function relayAnswering(
            answer: object | null = { ok: true, token: 'tok', url: RELAY }
        ) {
            const relay = {
                setUserAgent: jest.fn().mockResolvedValue(true),
                openAudioRelay: jest.fn<Promise<object | null>, [object]>(
                    async () => answer
                ),
                closeAudioRelay: jest.fn<Promise<void>, [string]>(
                    async () => undefined
                ),
            };
            if (answer)
                Object.defineProperty(window, 'electron', {
                    configurable: true,
                    value: relay,
                });
            return relay;
        }

        async function opens(
            answer?: object | null,
            channel: Parameters<typeof moves>[2] = {},
            play: () => ReturnType<typeof playLive> = playLive
        ) {
            const relay = relayAnswering(answer);
            const played = play();
            const video = played.component.videoPlayer.nativeElement;
            await moves(video, played.engine, channel);
            newSource(video);
            return { ...played, relay, video };
        }

        const page = globalThis as unknown as { fetch?: unknown };
        const usualFetch = page.fetch;

        /** Each engine asks for its source and reads its first bytes. */
        function sends(...streams: readonly TableStream[]): void {
            page.fetch = async () => {
                const left = [piece(...streams)];
                const read = async () => {
                    const value = left.shift();
                    return { done: !value, value };
                };
                return { body: { getReader: () => ({ read }) } };
            };
            mpegTsCreatePlayer.mockImplementation(
                (source?: { url: string }) => {
                    const engine = new MockMpegTsPlayer();
                    engine.load.mockImplementation(() => {
                        void fetch(source?.url ?? '').then(({ body }) =>
                            body?.getReader().read()
                        );
                        return 0;
                    });
                    return engine;
                }
            );
        }

        afterEach(() => {
            page.fetch = usualFetch;
            forgetSoundlessFilms();
            forgetNoPictureFilms();
        });

        it.each([
            ['ac-3', 0.6, 0, true],
            ['ec-3', 0.6, 0, true],
            ['ac-3', 3.1, 512, false],
            ['mp3', 0.6, 0, false],
            ['mp3', 3.1, 0, true],
            ['a DVB ac-3', 0.6, 0, true],
            ['a DVB ec-3', 0.6, 0, true],
            ['a registered ac-3', 0.6, 0, true],
            ['no sound, a teletext', 60, 0, false],
        ])(
            'sends %s to its relay after %s s of picture and %s bytes of sound: %s',
            async (codec, seconds, sound, sent) => {
                await opens(undefined, { codec, seconds, sound });
                expect(addresses()).toEqual(
                    sent ? [LIVE_TS.url, RELAY] : [LIVE_TS.url]
                );
            }
        );

        it('goes on from its relay once its connection is over; cut, it asks the same one; left, it closes it, even opened too late', async () => {
            const { component, engine, issues, relay, video } = await opens();
            expect(relay.openAudioRelay).toHaveBeenCalledWith(
                expect.objectContaining({ url: LIVE_TS.url, live: true })
            );
            expect(engine.destroy.mock.invocationCallOrder[0]).toBeLessThan(
                mpegTsInstances[1].load.mock.invocationCallOrder[0]
            );

            // Its relay is not asked for another relay, whatever it counts.
            await moves(video, mpegTsInstances[1], { seconds: 5 });
            const cut = ['UnrecoverableEarlyEof', cutInfo];
            mpegTsInstances[1].emit('error', 'NetworkError', ...cut);
            await jest.advanceTimersByTimeAsync(2_000);
            expect(addresses()).toEqual([LIVE_TS.url, RELAY, RELAY]);
            expect(relay.openAudioRelay).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);

            // DEFAUT-REPLAY-SON-AC3-F7: its ffmpeg holds the account's one
            // place until it is over; what follows is asked for after.
            expect(relay.closeAudioRelay).not.toHaveBeenCalled();
            let over!: () => void;
            relay.closeAudioRelay.mockReturnValueOnce(
                new Promise<void>((resolve) => (over = resolve))
            );
            component.playChannel({ ...LIVE_TS, url: `${LIVE_TS.url}?2` });
            expect(relay.closeAudioRelay.mock.calls).toEqual([['tok']]);
            await settle();
            expect(mpegTsInstances).toHaveLength(3);
            over();
            await settle();
            expect(mpegTsInstances).toHaveLength(4);

            // Mute too, and left while its relay still opens.
            let opened!: (answer: object) => void;
            relay.openAudioRelay.mockReturnValueOnce(
                new Promise<object>((resolve) => (opened = resolve))
            );
            await moves(video, mpegTsInstances[3]);
            component.playChannel({ ...LIVE_TS, url: `${LIVE_TS.url}?3` });
            opened({ ok: true, token: 'late', url: RELAY });
            await settle();
            expect(relay.closeAudioRelay.mock.calls).toEqual([
                ['tok'],
                ['late'],
            ]);
            expect(addresses().slice(3)).toEqual([
                `${LIVE_TS.url}?2`,
                `${LIVE_TS.url}?3`,
            ]);
        });

        it('left, its relay is waited for a moment at most; of the sources chosen meanwhile, the last alone is asked for', async () => {
            const { component, relay } = await opens();
            relay.closeAudioRelay.mockReturnValue(
                new Promise<void>(() => undefined)
            );
            for (const next of [`${LIVE_TS.url}?2`, `${LIVE_TS.url}?3`])
                component.playChannel({ ...LIVE_TS, url: next });
            await jest.advanceTimersByTimeAsync(RELAY_CLOSING_MS - 1);
            expect(addresses()).toEqual([LIVE_TS.url, RELAY]);
            await settle();
            expect(addresses().slice(2)).toEqual([`${LIVE_TS.url}?3`]);
        });

        it('starts from its relay the next time; the provider that gives it nothing is asked for its own answer', async () => {
            const { component, issues } = await opens();
            component.playChannel(LIVE_TS);
            await settle();
            expect(addresses()).toEqual([LIVE_TS.url, RELAY, RELAY]);

            mpegTsInstances[2].emit(
                'error',
                'NetworkError',
                status,
                badGateway
            );
            await settle();
            expect(addresses().slice(3)).toEqual([LIVE_TS.url]);
            expect(issues).toEqual([]);
            mpegTsInstances[3].emit('error', 'NetworkError', status, {
                code: 403,
                msg: 'Forbidden',
            });
            expect(issues).toEqual([
                expect.objectContaining({ httpStatus: 403 }),
            ]);
        });

        it.each([
            ['refused', ['error', 'NetworkError', status, badGateway]],
            ['over, without a picture', ['loading_complete']],
        ] as const)(
            'plays as before, mute, when its relay gives nothing twice (%s), and is not sent there again',
            async (_how, [event, ...args]) => {
                // mpegts.js never told that it plays: asked again all the same.
                const { issues, relay, video } = await opens(undefined, {
                    codec: 'a DVB ac-3',
                });
                last().emit(event, ...args);
                // What a stopped engine still says is no second try.
                last().emit('error', 'NetworkError', status, badGateway);
                await jest.advanceTimersByTimeAsync(30_000);
                expect(addresses()).toEqual([LIVE_TS.url, RELAY, RELAY]);
                last().emit(event, ...args);
                await settle();
                await moves(video, last());
                expect(addresses().slice(3)).toEqual([LIVE_TS.url]);
                expect(relay.openAudioRelay).toHaveBeenCalledTimes(1);
                expect(relay.closeAudioRelay.mock.calls).toEqual([['tok']]);
                expect(issues).toEqual([]);
            }
        );

        it('cut while its relay plays, then refused there twice, is asked at its own address: back to the relay once it plays, else its provider has the last word', async () => {
            const { issues, relay, video } = await opens();
            const cutThenRefused = async () => {
                await moves(video, last());
                const cut = ['UnrecoverableEarlyEof', cutInfo];
                last().emit('error', 'NetworkError', ...cut);
                newSource(video);
                for (let times = 0; times < 2; times++) {
                    await jest.advanceTimersByTimeAsync(20_000);
                    last().emit('error', 'NetworkError', status, badGateway);
                }
                await settle();
            };
            const asked = [RELAY, RELAY, RELAY, LIVE_TS.url];
            await cutThenRefused();
            expect(addresses()).toEqual([LIVE_TS.url, ...asked]);

            // Only the line was down.
            await moves(video, last());
            expect(relay.openAudioRelay).toHaveBeenCalledTimes(2);
            await cutThenRefused();
            expect(addresses().slice(5)).toEqual(asked);
            expect(issues).toEqual([]);

            for (let tries = 0; tries < 8 && !issues.length; tries++) {
                last().emit('error', 'NetworkError', status, {
                    code: 403,
                    msg: 'Forbidden',
                });
                await jest.advanceTimersByTimeAsync(20_000);
            }
            expect(issues).toEqual([
                expect.objectContaining({ httpStatus: 403 }),
            ]);
            expect(addresses().slice(9)).not.toContain(RELAY);
        });

        it('silent behind its relay, is read at its own address, its place asked for; known already, once it is started again', async () => {
            const { component, fixture, issues, video } = await opens();
            const ask = jest.fn(async () => 'free');
            fixture.componentRef.setInput('askPlace', ask);
            const SILENT = { ...LIVE_TS, url: `${LIVE_TS.url}?2` };
            component.playChannel(SILENT);
            await settle();
            await moves(video, last());
            Object.defineProperties(video, {
                paused: { configurable: true, get: () => false },
                readyState: { configurable: true, get: () => 2 },
            });
            /** Until `count` engines more were started, or a failure shown. */
            const waits = async (count: number) => {
                const until = mpegTsInstances.length + count;
                for (let s = 0; s < 90 && !issues.length; s++) {
                    if (mpegTsInstances.length >= until) return;
                    await jest.advanceTimersByTimeAsync(1_000);
                }
            };
            await waits(2);
            expect(addresses().slice(2)).toEqual([
                SILENT.url,
                RELAY,
                RELAY,
                SILENT.url,
            ]);
            expect(ask).toHaveBeenCalledTimes(2);
            expect(issues).toEqual([]);

            newSource(video);
            component.playChannel(SILENT);
            await waits(1);
            await waits(1);
            expect(issues).toHaveLength(1);
            component.playChannel(SILENT);
            await settle();
            expect(addresses().slice(6)).toEqual([RELAY, SILENT.url]);
        });

        it('stays as it is, mute, when this PC has no ffmpeg', async () => {
            const { engine, issues } = await opens({
                ok: false,
                reason: 'unavailable',
            });
            expect(mpegTsInstances).toHaveLength(1);
            expect(engine.destroy).not.toHaveBeenCalled();
            expect(issues).toEqual([]);
        });

        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: mpegts.js leaves such a picture
        // out without a word: black for ever, its sound alone.
        describe('whose picture is in MPEG-2', () => {
            const UNREADABLE = expect.objectContaining({
                code: 'media-decode-error',
            });
            const soon = () => jest.advanceTimersByTimeAsync(10);

            beforeEach(() => sends(MPEG2, AAC));

            it('goes on from its relay, which converts it, once its connection is over; the next time, at once', async () => {
                const relay = relayAnswering();
                const { component, engine, issues } = playLive();
                await soon();
                const converted = expect.objectContaining({
                    url: LIVE_TS.url,
                    live: true,
                    convertVideo: true,
                });
                expect(relay.openAudioRelay.mock.calls).toEqual([[converted]]);
                expect(addresses()).toEqual([LIVE_TS.url, RELAY]);
                expect(engine.destroy.mock.invocationCallOrder[0]).toBeLessThan(
                    mpegTsInstances[1].load.mock.invocationCallOrder[0]
                );

                component.playChannel(LIVE_TS);
                await soon();
                expect(addresses()).toEqual([LIVE_TS.url, RELAY, RELAY]);
                expect(relay.openAudioRelay).toHaveBeenLastCalledWith(
                    converted
                );
                expect(issues).toEqual([]);
            });

            it('says it cannot be read once its relay gave nothing twice, and leaves it there', async () => {
                const relay = relayAnswering();
                const { issues } = playLive();
                await soon();
                const refused = () =>
                    last().emit('error', 'NetworkError', status, badGateway);
                refused();
                await jest.advanceTimersByTimeAsync(30_000);
                expect(addresses()).toEqual([LIVE_TS.url, RELAY, RELAY]);
                expect(issues).toEqual([]);

                refused();
                await jest.advanceTimersByTimeAsync(60_000);
                expect(addresses().slice(3)).toEqual([LIVE_TS.url]);
                expect(relay.openAudioRelay).toHaveBeenCalledTimes(1);
                expect(last().destroy).toHaveBeenCalledTimes(1);
                expect(issues).toEqual([UNREADABLE]);
            });

            it.each([
                ['this PC has no ffmpeg', { ok: false, reason: 'unavailable' }],
                ['a browser reads it, without a relay', null],
            ])('says it cannot be read when %s', async (_why, answer) => {
                relayAnswering(answer);
                const { engine, issues } = playLive();
                await jest.advanceTimersByTimeAsync(60_000);
                expect(addresses()).toEqual([LIVE_TS.url]);
                expect(engine.destroy).toHaveBeenCalledTimes(1);
                expect(issues).toEqual([UNREADABLE]);
            });

            it.each([
                ['a radio', [AAC]],
                ['a channel whose other picture plays', [MPEG2, H264, AAC]],
            ])('leaves %s as it is', async (_what, streams) => {
                sends(...streams);
                const relay = relayAnswering();
                const { engine, issues } = playLive();
                await soon();
                expect(relay.openAudioRelay).not.toHaveBeenCalled();
                expect(engine.destroy).not.toHaveBeenCalled();
                expect(issues).toEqual([]);
            });
        });

        // DEFAUT-REPLAY-SON-AC3-F7: no channel, a file. The films' relay
        // reads it, from its second and with its length.
        describe('a programme watched again', () => {
            const REPLAY = {
                ...TEST_CHANNEL,
                url: 'https://example.test/timeshift/u/p/60/2026-12-26:12-00/7.ts',
            };
            const OPENED = { ok: true, token: 'tok', url: RELAY };
            const START = 40;

            async function replays(
                answer: object | null = OPENED,
                sound: Parameters<typeof moves>[2] = {}
            ) {
                const test = await opens(answer, sound, () => {
                    const played = playLive(REPLAY, false);
                    const { componentRef } = played.fixture;
                    componentRef.setInput('startTime', () => START);
                    componentRef.setInput('timelineSegments', [
                        { startSeconds: 0, endSeconds: 3_600, title: null },
                    ]);
                    return played;
                });
                const ended = jest.fn();
                test.component.playbackEnded.subscribe(ended);
                const source = () => test.video.querySelector('source');
                return { ...test, ended, source };
            }

            it.each([
                ['read by its relay', { durationSeconds: 3_500 }, 3_500],
                ['its programme says', {}, 3_600],
            ])(
                'goes to the films’ relay once its connection is over, with the length %s; the next time, at once',
                async (_whose, length, durationSeconds) => {
                    const test = await replays({ ...OPENED, ...length });
                    const { component, engine, issues, relay, video } = test;
                    const { mock } = relay.openAudioRelay;
                    expect(mock.calls).toEqual([
                        [
                            expect.objectContaining({
                                url: REPLAY.url,
                                startSeconds: START,
                            }),
                        ],
                    ]);
                    expect(mock.calls[0][0]).not.toHaveProperty('live');
                    expect(
                        engine.destroy.mock.invocationCallOrder[0]
                    ).toBeLessThan(mock.invocationCallOrder[0]);
                    // Without a length of its own, ffmpeg starts nowhere but
                    // at 0, whatever it is asked: the bar says so, no jump,
                    // and the end of what it gives is the end.
                    const jumps = 'durationSeconds' in length;
                    const start = jumps ? `${START}&near=1` : 0;
                    const heard = `${RELAY}?start=${start}`;
                    expect(test.source()?.getAttribute('src')).toBe(heard);

                    const state = test.adapter.state();
                    expect(state).toMatchObject({
                        canSeek: true,
                        durationSeconds,
                    });
                    expect(!state.jumpsBlocked).toBe(jumps);
                    video.currentTime = 1_800;
                    video.dispatchEvent(new Event('ended'));
                    expect(test.ended).toHaveBeenCalledTimes(jumps ? 0 : 1);
                    expect(issues).toHaveLength(jumps ? 1 : 0);

                    component.playChannel(REPLAY);
                    await settle();
                    expect(relay.closeAudioRelay.mock.calls).toEqual([['tok']]);
                    expect(mock.calls).toHaveLength(2);
                    expect(test.source()?.getAttribute('src')).toBe(heard);
                    expect(addresses()).toEqual([REPLAY.url]);
                }
            );

            it.each([
                ['refused', { ok: false, reason: 'unavailable' }],
                ['broken before its picture', OPENED],
            ])(
                'plays as before, mute, when its relay is %s, and is not sent there again',
                async (_how, answer) => {
                    const { issues, relay, source, video } =
                        await replays(answer);
                    video.currentTime = 0;
                    source()?.dispatchEvent(new Event('error'));
                    await settle();
                    await moves(video, last());
                    expect(addresses()).toEqual([REPLAY.url, REPLAY.url]);
                    expect(relay.openAudioRelay).toHaveBeenCalledTimes(1);
                    expect(issues).toEqual([]);
                }
            );

            // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6.
            it.each([
                ['is converted there', OPENED, 0],
                ['says it cannot be read', { ok: false }, 1],
            ])(
                'whose picture is in MPEG-2 %s, its sound heard or not',
                async (_what, answer, notices) => {
                    sends(MPEG2, AAC);
                    const { issues, relay, source } = await replays(answer, {
                        codec: 'mp4a.40.2',
                        seconds: 0.1,
                        sound: 512,
                    });
                    await jest.advanceTimersByTimeAsync(60_000);
                    expect(relay.openAudioRelay.mock.calls).toEqual([
                        [
                            expect.objectContaining({
                                url: REPLAY.url,
                                convertVideo: true,
                            }),
                        ],
                    ]);
                    for (const engine of mpegTsInstances)
                        expect(engine.destroy).toHaveBeenCalledTimes(1);
                    expect(!!source()).toBe(!notices);
                    expect(issues.length).toBeGreaterThanOrEqual(notices);
                    for (const issue of issues)
                        expect(issue).toMatchObject({
                            code: 'media-decode-error',
                        });
                }
            );

            it.each([
                ['from its second', { durationSeconds: 3_500 }, 600],
                ['from 0, short of that second', {}, START / 2],
            ])(
                'is said to be cut when its relay breaks further on (%s): mpegts.js would start it again',
                async (_from, length, seconds) => {
                    const { issues, video } = await replays({
                        ...OPENED,
                        ...length,
                    });
                    video.currentTime = seconds;
                    video.dispatchEvent(new Event('error'));
                    await settle();
                    expect(issues).toContainEqual(
                        expect.objectContaining({ code: 'network-error' })
                    );
                    expect(addresses()).toEqual([REPLAY.url]);
                }
            );

            it.each([
                ['has a sound that plays', OPENED, { codec: 'mp4a.40.2' }],
                ['is read by a browser, without a relay', null, {}],
            ])('stays as it is when it %s', async (_why, answer, sound) => {
                const { engine, issues, source } = await replays(answer, {
                    seconds: 4,
                    ...sound,
                    sound: answer ? 512 : 0,
                });
                expect(engine.destroy).not.toHaveBeenCalled();
                expect(source()).toBeNull();
                expect(addresses()).toEqual([REPLAY.url]);
                expect(issues).toEqual([]);
            });
        });
    });

    // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: it played, then its
    // server sent nothing any more, the connection open: frozen for ever.
    describe('a channel that played, then receives nothing', () => {
        function playing(place: string | Promise<string> = 'free') {
            const { fixture, component, issues } = playLive();
            const ask = jest.fn(async () => place);
            const letGo = jest.fn();
            const reconnecting = jest.fn();
            component.connectionLetGo.subscribe(letGo);
            component.playbackReconnecting.subscribe(reconnecting);
            fixture.componentRef.setInput('askPlace', ask);
            component.playChannel(LIVE_TS);
            const video = component.videoPlayer.nativeElement;
            const state = { paused: false, readyState: 4, played: 5 };
            Object.defineProperties(video, {
                paused: { configurable: true, get: () => state.paused },
                readyState: { configurable: true, get: () => state.readyState },
                played: {
                    configurable: true,
                    get: () => ({
                        length: 1,
                        start: () => 0,
                        end: () => state.played,
                    }),
                },
            });
            jest.mocked(video.play).mockImplementation(async () => {
                state.paused = false;
            });
            video.dispatchEvent(new Event('playing'));
            const last = () => mpegTsInstances[mpegTsInstances.length - 1];
            /** The engine playing now sends its media; `played` seconds shown. */
            const sends = (played = 5) => {
                Object.assign(state, { played, readyState: played ? 4 : 0 });
                last().emit('media_info');
                // As mpegts.js does (`player-engine-main-thread.ts`).
                last().unload.mockImplementation(() => (state.paused = true));
            };
            const wait = async (seconds: number, speed = 0) => {
                for (let s = 0; s < seconds; s++) {
                    last().emit('statistics_info', { speed });
                    await jest.advanceTimersByTimeAsync(1_000);
                }
                // A first restart goes at once: a timer of 0 ms, then its place.
                await jest.advanceTimersByTimeAsync(1);
            };
            sends();
            return {
                component,
                issues,
                ask,
                letGo,
                reconnecting,
                video,
                state,
                last,
                sends,
                wait,
            };
        }

        it('shows what it holds, then comes back by itself, its place asked for', async () => {
            const test = playing();
            const { issues, ask, letGo, state, last, sends, wait } = test;
            // Its picture moves on what it holds, then his pause.
            await wait(60);
            Object.assign(state, { paused: true, readyState: 2 });
            await wait(60);
            state.paused = false;
            await wait(11);
            // A few bytes are enough to wait again, or a picture that moves.
            await wait(1, 0.2);
            await wait(8);
            state.readyState = 4;
            await wait(1);
            state.readyState = 2;
            await wait(11);
            expect(mpegTsInstances).toHaveLength(2);
            expect(letGo).not.toHaveBeenCalled();

            const frozen = last();
            await wait(1);
            expect(frozen.unload).toHaveBeenCalled();
            expect(letGo.mock.calls).toEqual([['silent']]);
            expect(test.reconnecting).toHaveBeenCalledTimes(1);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(mpegTsInstances).toHaveLength(3);

            // Started again and silent, not a picture of it: once more.
            Object.assign(state, { played: 0, readyState: 0 });
            await wait(11);
            expect(mpegTsInstances).toHaveLength(3);
            await wait(3);
            expect(mpegTsInstances).toHaveLength(4);
            expect(letGo).toHaveBeenCalledTimes(2);
            expect(ask).toHaveBeenCalledTimes(2);

            // Back, then silent for 25 s behind a picture that moves: it
            // starts again as soon as that one stops.
            sends();
            await wait(20, 900);
            await wait(26);
            expect(mpegTsInstances).toHaveLength(4);
            state.readyState = 2;
            await wait(1);
            expect(mpegTsInstances).toHaveLength(5);

            // Another one, cut by its provider, then silent: it played too.
            test.component.playChannel(LIVE_TS);
            sends();
            last().emit(
                'error',
                'NetworkError',
                'UnrecoverableEarlyEof',
                cutInfo
            );
            await wait(1);
            expect(mpegTsInstances).toHaveLength(7);
            Object.assign(state, { played: 0, readyState: 0 });
            await wait(15);
            expect(mpegTsInstances).toHaveLength(8);
            expect(issues).toEqual([]);
        });

        it('shows the failure when its place is taken, and starts nothing', async () => {
            const { issues, state, wait } = playing('full');
            state.readyState = 2;
            await wait(120);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'network-error' }),
            ]);
            expect(mpegTsInstances).toHaveLength(2);
        });

        // Its silence is not a stream that held: the tries would start from
        // zero each time, for ever.
        it('gives up on one that sends a moment and falls silent, again and again', async () => {
            const { issues, state, sends, wait } = playing();
            for (let tries = 0; tries < 31; tries++) {
                expect(issues).toEqual([]);
                const engines = mpegTsInstances.length;
                sends();
                await wait(3, 900);
                state.readyState = 2;
                for (let s = 0; s < 25; s++)
                    if (mpegTsInstances.length === engines) await wait(1);
            }
            expect(mpegTsInstances).toHaveLength(32);
            expect(issues).toHaveLength(1);
        });

        it('fails when only its headers came: another version may have a picture', async () => {
            const { component, issues, letGo, reconnecting, sends, wait } =
                playing();
            component.playChannel(LIVE_TS);
            sends(0);
            await wait(120);
            expect(issues).toEqual([
                expect.objectContaining({
                    mpegTs: expect.objectContaining({
                        engineDetails: 'ConnectingTimeout',
                    }),
                }),
            ]);
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(reconnecting).not.toHaveBeenCalled();
            expect(mpegTsInstances).toHaveLength(3);
        });

        it('says nothing while a restart waits for its place', async () => {
            const { ask, letGo, video, state, last, wait } = playing(
                new Promise<string>(() => undefined)
            );
            state.paused = true;
            video.dispatchEvent(new Event('pause'));
            await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS);
            Object.assign(state, { paused: false, readyState: 2 });
            video.dispatchEvent(new Event('play'));
            await wait(60);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(last().unload).toHaveBeenCalledTimes(1);
            expect(mpegTsInstances).toHaveLength(2);
        });
    });

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8.
    it.each([
        ['cut', ['error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo]],
        ['closed', ['loading_complete']],
    ] as const)(
        'asks for the place of a channel the provider %s, and shows the failure when it is taken',
        async (_how, [event, ...args]) => {
            const ask = jest.fn().mockResolvedValue('full');
            const { fixture, component, issues } = playLive();
            fixture.componentRef.setInput('askPlace', ask);
            component.playChannel(LIVE_TS);
            const engine = mpegTsInstances[1];
            engine.emit('media_info');
            engine.emit(event, ...args);
            expect(issues).toEqual([]);

            await jest.advanceTimersByTimeAsync(0);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'network-error' }),
            ]);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(mpegTsInstances).toHaveLength(2);

            // His start asks again, and the channel comes back.
            ask.mockResolvedValue('free');
            component.playChannel(LIVE_TS);
            mpegTsInstances[2].emit('media_info');
            mpegTsInstances[2].emit(event, ...args);
            await jest.advanceTimersByTimeAsync(0);
            expect(mpegTsInstances).toHaveLength(4);
            expect(issues).toHaveLength(1);
        }
    );

    // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8.
    it.each([
        ['cut', ['error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo]],
        ['closed', ['loading_complete']],
    ] as const)(
        'a channel %s in pause waits for « Lecture », its place given up',
        async (_how, [event, ...args]) => {
            const { component, engine, issues } = playLive();
            const letGo = jest.fn();
            const reconnecting = jest.fn();
            component.connectionLetGo.subscribe(letGo);
            component.playbackReconnecting.subscribe(reconnecting);
            const video = component.videoPlayer.nativeElement;
            engine.emit('media_info');
            setPaused(video, true);
            jest.mocked(video.play).mockClear();

            engine.emit(event, ...args);
            await jest.advanceTimersByTimeAsync(3_600_000);
            expect(mpegTsInstances).toHaveLength(1);
            expect(engine.destroy).not.toHaveBeenCalled();
            // Its connection is gone already: what it shows stays as it is.
            expect(engine.unload).not.toHaveBeenCalled();
            expect(video.play).not.toHaveBeenCalled();
            expect(reconnecting).not.toHaveBeenCalled();
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);

            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(0);
            expect(mpegTsInstances).toHaveLength(2);
            expect(video.play).toHaveBeenCalledTimes(1);

            // Cut in another pause, then left for another channel.
            mpegTsInstances[1].emit('media_info');
            setPaused(video, true);
            mpegTsInstances[1].emit(event, ...args);
            component.playChannel(LIVE_TS);
            mpegTsInstances[2].emit('media_info');
            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(mpegTsInstances).toHaveLength(3);
            expect(issues).toEqual([]);
        }
    );

    // 5-DIRECT-PAUSE-ARRETE-DE-CHARGER-F6 (Hugo, C690).
    it('left in pause for three minutes, a channel closes its connection; « Lecture » asks for its place and opens it again', async () => {
        const { fixture, component, issues } = playLive();
        const ask = jest.fn().mockResolvedValue('free');
        const letGo = jest.fn();
        fixture.componentRef.setInput('askPlace', ask);
        component.connectionLetGo.subscribe(letGo);
        component.playChannel(LIVE_TS);
        const video = component.videoPlayer.nativeElement;
        const engine = mpegTsInstances[1];
        engine.emit('media_info');
        setPaused(video, true);
        await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS - 1);
        expect(engine.unload).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(3_600_000);
        expect(engine.unload).toHaveBeenCalledTimes(1);
        expect(engine.destroy).not.toHaveBeenCalled();
        expect(letGo).toHaveBeenCalledTimes(1);
        expect(ask).not.toHaveBeenCalled();
        expect(mpegTsInstances).toHaveLength(2);

        setPaused(video, false);
        await jest.advanceTimersByTimeAsync(0);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances).toHaveLength(3);
        expect(issues).toEqual([]);
    });

    it('a channel paused while a try waits, or during its question, waits too', async () => {
        const { fixture, component, issues } = playLive();
        let answer: (place: string) => void = () => undefined;
        const ask = jest.fn(
            () => new Promise<string>((resolve) => (answer = resolve))
        );
        fixture.componentRef.setInput('askPlace', ask);
        component.playChannel(LIVE_TS);
        const video = component.videoPlayer.nativeElement;
        mpegTsInstances[1].emit('media_info');
        setPaused(video, false);

        mpegTsInstances[1].emit('loading_complete');
        setPaused(video, true);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(ask).not.toHaveBeenCalled();

        setPaused(video, false);
        await jest.advanceTimersByTimeAsync(0);
        expect(ask).toHaveBeenCalledTimes(1);
        setPaused(video, true);
        answer('free');
        await jest.advanceTimersByTimeAsync(60_000);
        expect(mpegTsInstances).toHaveLength(2);

        setPaused(video, false);
        await jest.advanceTimersByTimeAsync(0);
        expect(ask).toHaveBeenCalledTimes(2);
        answer('free');
        await jest.advanceTimersByTimeAsync(0);
        expect(mpegTsInstances).toHaveLength(3);
        expect(issues).toEqual([]);
    });

    it('a picture broken in pause keeps its place, unless its stream closes too', async () => {
        const { fixture, component, issues } = playLive();
        const ask = jest.fn().mockResolvedValue('free');
        const letGo = jest.fn();
        fixture.componentRef.setInput('askPlace', ask);
        component.connectionLetGo.subscribe(letGo);
        component.playChannel(LIVE_TS);
        const video = component.videoPlayer.nativeElement;
        const breaks = (engine: (typeof mpegTsInstances)[number]) =>
            engine.emit('error', 'MediaError', 'MediaMSEError', {});

        mpegTsInstances[1].emit('media_info');
        setPaused(video, true);
        breaks(mpegTsInstances[1]);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(mpegTsInstances).toHaveLength(2);
        expect(letGo).not.toHaveBeenCalled();
        setPaused(video, false);
        await jest.advanceTimersByTimeAsync(0);
        expect(mpegTsInstances).toHaveLength(3);
        expect(ask).not.toHaveBeenCalled();

        mpegTsInstances[2].emit('media_info');
        setPaused(video, true);
        breaks(mpegTsInstances[2]);
        mpegTsInstances[2].emit('loading_complete');
        breaks(mpegTsInstances[2]);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(letGo).toHaveBeenCalledTimes(1);
        setPaused(video, false);
        await jest.advanceTimersByTimeAsync(0);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances).toHaveLength(4);
        expect(issues).toEqual([]);
    });

    it('a channel at its end is not one he paused: it comes back by itself', () => {
        const { component, engine } = playLive();
        const video = component.videoPlayer.nativeElement;
        engine.emit('media_info');
        setPaused(video, true);
        Object.defineProperty(video, 'ended', {
            configurable: true,
            value: true,
        });

        engine.emit('loading_complete');
        jest.runOnlyPendingTimers();
        expect(mpegTsInstances).toHaveLength(2);
    });

    it('shows the failure of a channel the provider closes again and again', () => {
        const { issues } = playLive();
        for (let closed = 0; closed < 31; closed++) {
            expect(issues).toEqual([]);
            mpegTsInstances[closed].emit('media_info');
            mpegTsInstances[closed].emit('loading_complete');
            jest.advanceTimersByTime(8_000);
        }
        expect(mpegTsInstances).toHaveLength(31);
        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error' }),
        ]);
    });

    /** The element's own error, once mpegts.js ended its media source. */
    function failElement(video: HTMLVideoElement): void {
        Object.defineProperty(video, 'error', {
            configurable: true,
            value: { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' },
        });
        video.dispatchEvent(new Event('error'));
    }

    // 3R-VERSIONS-CHAINE-VIDE-TS-F4 (20 Dec 2026): a dead channel answers 200
    // without a byte. Direct read nothing of it in .ts, so the bar of the
    // channel's other versions (C236 a) never came.
    it('says the server answered a channel closed without a picture', () => {
        const { component, engine, issues } = playLive();

        engine.emit('loading_complete');
        failElement(component.videoPlayer.nativeElement);
        jest.advanceTimersByTime(60_000);

        expect(issues).toEqual([
            expect.objectContaining({
                nativeErrorCode: 4,
                sourceAnsweredEmpty: true,
            }),
        ]);
        expect(mpegTsInstances).toHaveLength(1);
    });

    // 5-TS-DEMANDE-DES-LE-DEPART-F5: asked for at once, an empty answer can
    // end before the element's media source is open. mpegts.js has nothing to
    // end there, and the element would wait for ever, without its error.
    it('says an empty answer the element never fails on, once, and nothing else', () => {
        const { fixture, component, engine, issues } = playLive();
        const next = (channel: number) => {
            component.playChannel({
                ...LIVE_TS,
                url: `https://example.test/live/${channel}.ts`,
            });
            return mpegTsInstances[mpegTsInstances.length - 1];
        };

        engine.emit('loading_complete');
        jest.advanceTimersByTime(49);
        expect(issues).toEqual([]);
        jest.advanceTimersByTime(60_000);
        expect(issues).toEqual([
            expect.objectContaining({
                nativeErrorCode: 4,
                sourceAnsweredEmpty: true,
            }),
        ]);

        // Left before it is said: nothing of it is told of the next one.
        next(2).emit('loading_complete');
        next(3);
        jest.advanceTimersByTime(60_000);

        // Two archives read to their end: the second holds a picture whose
        // details mpegts.js never knew in full.
        fixture.componentRef.setInput('isLive', false);
        const archive = next(4);
        archive.emit('media_info');
        archive.emit('loading_complete');
        jest.advanceTimersByTime(60_000);
        Object.defineProperty(
            component.videoPlayer.nativeElement,
            'readyState',
            { configurable: true, value: 4 }
        );
        next(5).emit('loading_complete');
        jest.advanceTimersByTime(60_000);
        expect(issues).toHaveLength(1);
    });

    it('says no such thing of a picture that came, a stream not over, nor the next channel', () => {
        const { component, engine, issues } = playLive();
        const video = component.videoPlayer.nativeElement;

        failElement(video);
        engine.emit('media_info');
        engine.emit('loading_complete');
        failElement(video);

        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/2.ts',
        });
        mpegTsInstances[1].emit('loading_complete');
        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/3.ts',
        });
        failElement(video);

        expect(issues).toHaveLength(3);
        for (const issue of issues)
            expect(issue).not.toHaveProperty('sourceAnsweredEmpty');
    });

    it('ignores the events of the engine it replaced', () => {
        const { engine, issues } = playLive();
        engine.emit('media_info');
        engine.emit('error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        jest.runOnlyPendingTimers();

        engine.emit('error', 'NetworkError', 'HttpStatusCodeInvalid', {
            code: 403,
        });
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(mpegTsInstances).toHaveLength(2);
    });

    // 3R-MPEGTS-REPRISE-IMAGE-SANS-FIN-F4: jsdom's element never plays, as a
    // channel whose media fails at once; each restart takes the provider 12 s.
    it('shows the panel for a channel that never plays again, however slow its restarts', () => {
        const { issues } = playLive();
        for (let engine = 0; engine < 4; engine++) {
            expect(issues).toEqual([]);
            expect(mpegTsInstances).toHaveLength(engine + 1);
            mpegTsInstances[engine].emit('media_info');
            mpegTsInstances[engine].emit(
                'error',
                'MediaError',
                'MediaMSEError',
                {}
            );
            jest.advanceTimersByTime(12_000);
        }
        expect(issues).toHaveLength(1);
        expect(mpegTsInstances).toHaveLength(4);
    });

    it('drops a pending restart when another channel starts', () => {
        const { component, engine } = playLive();
        engine.emit('media_info');
        engine.emit('loading_complete');

        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/2.ts',
        });
        jest.runOnlyPendingTimers();

        expect(mpegTsInstances).toHaveLength(2);
        expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
    });
});
