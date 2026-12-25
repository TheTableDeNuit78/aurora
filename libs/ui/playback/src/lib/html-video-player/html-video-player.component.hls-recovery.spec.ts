import { ErrorDetails, ErrorTypes } from 'hls.js';
import { LONG_PAUSE_MS } from '../web-video-support/long-pause';
import {
    MockHls,
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    hlsInstances,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

/**
 * H26-5-1 — Hugo, 26 nov. 2026 à 23:48 : « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel that played must come back by itself after a fatal hls.js
 * error, instead of the failure panel.
 */
describe('HtmlVideoPlayerComponent HLS recovery', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        jest.useFakeTimers();
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
        jest.useRealTimers();
    });

    function playLive() {
        const rendered = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { channel: TEST_CHANNEL, isLive: true }
        );
        const issues: unknown[] = [];
        rendered.component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });
        return { ...rendered, hls: hlsInstances[0], issues };
    }

    /** It played, then somebody paused it: jsdom's element does neither. */
    function setPaused(video: HTMLVideoElement, paused: boolean): void {
        video.dispatchEvent(new Event('playing'));
        Object.defineProperty(video, 'paused', {
            configurable: true,
            get: () => paused,
        });
        video.dispatchEvent(new Event(paused ? 'pause' : 'play'));
    }

    it('reloads a playing live channel whose segment answered 404, without the failure panel', () => {
        const { component, hls, issues } = playLive();
        const reconnecting = jest.fn();
        component.playbackReconnecting.subscribe(reconnecting);
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.loadSource.mockClear();

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        expect(reconnecting).toHaveBeenCalledTimes(1);
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(hls.loadSource).toHaveBeenCalledWith(TEST_CHANNEL.url);
    });

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8.
    it('asks for the place of a cut channel, and shows the failure when it is taken', async () => {
        const ask = jest.fn().mockResolvedValue('full');
        const { fixture, component, issues } = playLive();
        fixture.componentRef.setInput('askPlace', ask);
        component.playChannel(TEST_CHANNEL);
        const hls = hlsInstances[1];
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.loadSource.mockClear();

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_TIMEOUT,
            fatal: true,
        });
        expect(issues).toEqual([]);
        await jest.advanceTimersByTimeAsync(0);

        expect(ask).toHaveBeenCalledTimes(1);
        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error' }),
        ]);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(hls.loadSource).not.toHaveBeenCalled();
    });

    // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8.
    describe('a channel in pause', () => {
        function playedLive(isLive = true) {
            const { fixture, component, issues } = playLive();
            const ask = jest.fn().mockResolvedValue('free');
            const letGo = jest.fn();
            const reconnecting = jest.fn();
            component.connectionLetGo.subscribe(letGo);
            component.playbackReconnecting.subscribe(reconnecting);
            fixture.componentRef.setInput('askPlace', ask);
            fixture.componentRef.setInput('isLive', isLive);
            component.playChannel(TEST_CHANNEL);
            const hls = hlsInstances[1];
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            const video = component.videoPlayer.nativeElement;
            const play = jest.mocked(video.play);
            setPaused(video, false);
            hls.loadSource.mockClear();
            play.mockClear();
            const cut = () =>
                hls.emit(MockHls.Events.ERROR, {
                    type: ErrorTypes.NETWORK_ERROR,
                    details: ErrorDetails.LEVEL_LOAD_TIMEOUT,
                    fatal: true,
                });
            return {
                component,
                issues,
                ask,
                letGo,
                reconnecting,
                hls,
                video,
                play,
                cut,
            };
        }

        it('cut, waits for « Lecture » in silence, its place given up; then it asks and comes back', async () => {
            const { ask, letGo, reconnecting, video, play, cut, hls, issues } =
                playedLive();
            setPaused(video, true);
            cut();
            cut();
            await jest.advanceTimersByTimeAsync(3_600_000);
            expect(play).not.toHaveBeenCalled();
            expect(hls.loadSource).not.toHaveBeenCalled();
            expect(ask).not.toHaveBeenCalled();
            // No other address either, nor « La chaîne est coupée ».
            expect(reconnecting).not.toHaveBeenCalled();
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);

            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(0);
            expect(reconnecting).toHaveBeenCalledTimes(1);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(play).toHaveBeenCalledTimes(1);

            // Heard once: his next pause and « Lecture » open nothing more.
            setPaused(video, true);
            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);

            // Cut in another pause: the same again.
            setPaused(video, true);
            cut();
            expect(letGo).toHaveBeenCalledTimes(2);
            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(0);
            expect(hls.loadSource).toHaveBeenCalledTimes(2);
        });

        it('paused while a try waits, asks nothing until « Lecture », then tries at once', async () => {
            const { ask, letGo, video, cut, hls } = playedLive();
            cut();
            await jest.advanceTimersByTimeAsync(0);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            cut();
            setPaused(video, true);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(letGo).toHaveBeenCalledTimes(1);

            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(0);
            expect(ask).toHaveBeenCalledTimes(2);
            expect(hls.loadSource).toHaveBeenCalledTimes(2);
        });

        it('paused during the question, opens nothing on its answer, and asks again', async () => {
            const { ask, video, play, cut, hls } = playedLive();
            let answer: (place: string) => void = () => undefined;
            ask.mockImplementationOnce(
                () => new Promise((resolve) => (answer = resolve))
            );
            cut();
            await jest.advanceTimersByTimeAsync(0);
            setPaused(video, true);
            answer('free');
            await jest.advanceTimersByTimeAsync(60_000);
            expect(hls.loadSource).not.toHaveBeenCalled();
            expect(play).not.toHaveBeenCalled();

            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(0);
            expect(ask).toHaveBeenCalledTimes(2);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
        });

        it('is forgotten once another channel plays', async () => {
            const { component, issues, reconnecting, video, cut, hls } =
                playedLive();
            setPaused(video, true);
            cut();
            component.playChannel({
                ...TEST_CHANNEL,
                url: 'https://example.test/live/other.m3u8',
            });
            hlsInstances[2].emit(MockHls.Events.FRAG_BUFFERED);
            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(hls.loadSource).not.toHaveBeenCalled();
            expect(reconnecting).not.toHaveBeenCalled();
            expect(issues).toEqual([]);
        });

        // 5-DIRECT-PAUSE-ARRETE-DE-CHARGER-F6 (Hugo, C690).
        it('left in pause, it loads for three minutes, then gives its place up; « Lecture » asks for it and opens it at once', async () => {
            const { ask, letGo, reconnecting, video, play, hls, issues } =
                playedLive();
            expect(LONG_PAUSE_MS).toBe(180_000);
            // Each pause counts from its own start.
            setPaused(video, true);
            await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS - 1);
            setPaused(video, false);
            setPaused(video, true);
            await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS - 1);
            expect(hls.stopLoad).not.toHaveBeenCalled();
            expect(letGo).not.toHaveBeenCalled();

            await jest.advanceTimersByTimeAsync(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);
            expect(letGo).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(3_600_000);
            expect(ask).not.toHaveBeenCalled();
            expect(hls.loadSource).not.toHaveBeenCalled();

            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(0);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(hls.loadSource).toHaveBeenCalledWith(TEST_CHANNEL.url);
            expect(play).toHaveBeenCalledTimes(1);
            // Nothing was cut: no other address, no word.
            expect(reconnecting).not.toHaveBeenCalled();
            expect(issues).toEqual([]);
        });

        it('left in pause, its place taken since shows the failure, and a silent account is asked again', async () => {
            const { ask, video, hls, issues } = playedLive();
            const leaveInPause = async () => {
                setPaused(video, true);
                await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS);
                setPaused(video, false);
                await jest.advanceTimersByTimeAsync(0);
            };
            ask.mockResolvedValueOnce('unreachable');
            await leaveInPause();
            await jest.advanceTimersByTimeAsync(60_000);
            expect(ask).toHaveBeenCalledTimes(2);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);

            ask.mockResolvedValueOnce('full');
            await leaveInPause();
            await jest.advanceTimersByTimeAsync(60_000);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'network-error' }),
            ]);
        });

        it('left in pause, a film goes on loading; a channel paused again during the question, or left, opens nothing', async () => {
            const film = playedLive(false);
            setPaused(film.video, true);
            await jest.advanceTimersByTimeAsync(3_600_000);
            expect(film.hls.stopLoad).not.toHaveBeenCalled();
            expect(film.letGo).not.toHaveBeenCalled();
            film.component.ngOnDestroy();

            hlsInstances.length = 0;
            const { component, ask, video, hls } = playedLive();
            let answer: (place: string) => void = () => undefined;
            ask.mockImplementationOnce(
                () => new Promise((resolve) => (answer = resolve))
            );
            setPaused(video, true);
            await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS);
            setPaused(video, false);
            setPaused(video, true);
            answer('free');
            await jest.advanceTimersByTimeAsync(60_000);
            expect(hls.loadSource).not.toHaveBeenCalled();

            component.playChannel({
                ...TEST_CHANNEL,
                url: 'https://example.test/live/other.m3u8',
            });
            setPaused(video, false);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(hls.loadSource).not.toHaveBeenCalled();
            expect(ask).toHaveBeenCalledTimes(1);
        });

        it('leaves a film as it was: loaded again, never played', async () => {
            const { letGo, video, play, cut, hls } = playedLive(false);
            setPaused(video, true);
            cut();
            await jest.advanceTimersByTimeAsync(0);
            expect(hls.startLoad).toHaveBeenCalledTimes(1);
            expect(play).not.toHaveBeenCalled();
            expect(letGo).not.toHaveBeenCalled();
        });
    });

    // DEFAUT-CHAINE-MUETTE-SANS-RELEVE (Hugo, 25 Dec 2026): CANAL+ stayed
    // black for 71 s, and no other version of it was tried.
    describe('a channel that opens and receives nothing', () => {
        const silentFor = (details: ErrorDetails) =>
            expect.objectContaining({
                code: 'network-error',
                hls: expect.objectContaining({
                    engineDetails: details,
                    failure: 'timeout',
                }),
            });

        function opening(another: boolean | null, isLive = true) {
            const { fixture, component, issues } = playLive();
            const anotherVersion = jest.fn(() => another === true);
            fixture.componentRef.setInput('isLive', isLive);
            if (another !== null)
                fixture.componentRef.setInput('anotherVersion', anotherVersion);
            component.playChannel(TEST_CHANNEL);
            const video = component.videoPlayer.nativeElement;
            const pause = (paused: boolean) =>
                Object.defineProperty(video, 'paused', {
                    configurable: true,
                    get: () => paused,
                });
            pause(false);
            const hls = hlsInstances[1];
            const wait = (s: number) => jest.advanceTimersByTime(s * 1_000);
            // hls.js, 10 s after it asked: not fatal, it asks again.
            const letGo = () =>
                hls.emit(MockHls.Events.ERROR, {
                    type: ErrorTypes.NETWORK_ERROR,
                    details: ErrorDetails.FRAG_LOAD_TIMEOUT,
                    fatal: false,
                });
            return {
                component,
                issues,
                anotherVersion,
                pause,
                hls,
                wait,
                letGo,
            };
        }

        it('fails after 12 s when another version may follow, once, and stops asking', () => {
            const { issues, anotherVersion, hls, wait } = opening(true);
            wait(11);
            expect(anotherVersion).not.toHaveBeenCalled();
            expect(hls.stopLoad).not.toHaveBeenCalled();
            wait(1);
            const failure = [silentFor(ErrorDetails.MANIFEST_LOAD_TIMEOUT)];
            expect(issues).toEqual(failure);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);
            wait(120);
            expect(issues).toEqual(failure);
            expect(anotherVersion).toHaveBeenCalledTimes(1);
        });

        it.each([false, null])(
            'fails after 25 s when none may (%s), its list read again and again meanwhile',
            (another) => {
                const { issues, hls, wait, letGo } = opening(another);
                hls.emit(MockHls.Events.MANIFEST_PARSED, { levels: [] });
                hls.emit(MockHls.Events.LEVEL_UPDATED, { details: {} });
                const frag = { stats: { loaded: 0 } };
                hls.emit(MockHls.Events.FRAG_LOADING, { frag });
                // The tick that sees the list, then 25 of silence.
                for (let s = 1; s <= 25; s++) {
                    wait(1);
                    hls.emit(MockHls.Events.LEVEL_UPDATED, { details: {} });
                    if (s % 10 === 0) letGo();
                }
                expect(issues).toEqual([]);
                wait(1);
                expect(issues).toEqual([
                    silentFor(ErrorDetails.FRAG_LOAD_TIMEOUT),
                ]);
            }
        );

        it('waits as long as bytes come, however few; a piece asked again brings none', () => {
            const { issues, hls, wait, letGo } = opening(true);
            const frag = { stats: { loaded: 0 } };
            hls.emit(MockHls.Events.FRAG_LOADING, { frag });
            for (let s = 0; s < 60; s += 10) {
                frag.stats.loaded += 188;
                wait(10);
            }
            // Another piece, its sound: heard as well.
            const sound = { stats: { loaded: 0 } };
            hls.emit(MockHls.Events.FRAG_LOADING, { frag: sound });
            sound.stats.loaded = 1;
            wait(1);
            expect(issues).toEqual([]);

            // hls.js gives the piece new counters.
            wait(10);
            letGo();
            frag.stats = { loaded: 0 };
            hls.emit(MockHls.Events.FRAG_LOADING, { frag });
            wait(1);
            expect(issues).toEqual([]);
            wait(1);
            expect(issues).toHaveLength(1);
        });

        it('leaves refusals to hls.js, a pause to him, a film and a started channel alone', () => {
            const refused = opening(true);
            for (let s = 0; s < 40; s += 8) {
                refused.hls.emit(MockHls.Events.ERROR, {
                    type: ErrorTypes.NETWORK_ERROR,
                    details: ErrorDetails.FRAG_LOAD_ERROR,
                    fatal: false,
                    response: { code: 503, text: '' },
                });
                refused.wait(8);
            }
            refused.pause(true);
            refused.wait(3_600);
            refused.pause(false);
            refused.wait(11);
            refused.hls.emit(MockHls.Events.FRAG_BUFFERED);
            refused.wait(3_600);
            expect(refused.issues).toEqual([]);
            expect(refused.hls.stopLoad).not.toHaveBeenCalled();
            // Its pieces are let go of: hours of them would stay in memory.
            const { listeners } = refused.hls as unknown as {
                listeners: Map<string, Set<unknown>>;
            };
            expect(listeners.get(MockHls.Events.FRAG_LOADING)?.size).toBe(0);
            refused.component.ngOnDestroy();

            hlsInstances.length = 0;
            const film = opening(true, false);
            film.wait(3_600);
            expect(film.issues).toEqual([]);
        });

        it('counts anew for the next channel, and never for the one he left', () => {
            const { component, issues, hls, wait } = opening(true);
            wait(11);
            component.playChannel({
                ...TEST_CHANNEL,
                url: 'https://example.test/live/other.m3u8',
            });
            wait(11);
            expect(issues).toEqual([]);
            wait(1);
            expect(issues).toHaveLength(1);
            expect(hls.stopLoad).not.toHaveBeenCalled();
        });
    });

    it('recovers a fatal decode error mid-stream (capture 3, 23:39)', () => {
        const { hls, issues } = playLive();
        hls.emit(MockHls.Events.FRAG_BUFFERED);

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_APPEND_ERROR,
            fatal: true,
        });

        expect(issues).toEqual([]);
        expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    });

    it('still shows the panel when the channel never played', () => {
        const { hls, issues } = playLive();

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });

        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error', httpStatus: 404 }),
        ]);
    });

    it('drops a pending reload when another channel starts', () => {
        const { component, hls, issues } = playLive();
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        hls.loadSource.mockClear();

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/live/other.m3u8',
        });
        jest.runOnlyPendingTimers();

        expect(hls.loadSource).not.toHaveBeenCalled();

        // The replaced engine's late failure is not the new channel's.
        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        expect(issues).toEqual([]);
    });

    it('names a codec the browser cannot play, never for a replaced engine', () => {
        const mediaSource = Object.getOwnPropertyDescriptor(
            globalThis,
            'MediaSource'
        );
        Object.defineProperty(globalThis, 'MediaSource', {
            configurable: true,
            value: { isTypeSupported: () => false },
        });
        try {
            const { component, hls, issues } = playLive();
            const manifest = {
                levels: [{ audioCodec: 'ac-3', videoCodec: 'avc1.64001f' }],
            };

            hls.emit(MockHls.Events.MANIFEST_PARSED, manifest);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'unsupported-codec' }),
            ]);

            component.playChannel({
                ...TEST_CHANNEL,
                url: 'https://example.test/live/other.m3u8',
            });
            hls.emit(MockHls.Events.MANIFEST_PARSED, manifest);
            expect(issues).toHaveLength(1);
        } finally {
            if (mediaSource) {
                Object.defineProperty(globalThis, 'MediaSource', mediaSource);
            } else {
                Reflect.deleteProperty(globalThis, 'MediaSource');
            }
        }
    });
});
