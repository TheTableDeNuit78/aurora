import {
    ErrorDetails,
    ErrorTypes,
    type FragmentLoaderContext,
    type HlsConfig,
} from 'hls.js';
import { LONG_PAUSE_MS } from '../web-video-support/long-pause';
import { readAudioRelayBridge } from './html-video-audio-relay-bridge';
import {
    AAC,
    DVB_EAC3,
    EAC3,
    H264,
    LATM,
    piece,
    type TableStream,
} from './html-video-list-sound.spec-fixtures';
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

    /** jsdom's element never holds a picture: one that moves, or stopped. */
    function setPicture(video: HTMLVideoElement, moves: boolean): void {
        Object.defineProperty(video, 'readyState', {
            configurable: true,
            get: () =>
                moves
                    ? HTMLMediaElement.HAVE_ENOUGH_DATA
                    : HTMLMediaElement.HAVE_CURRENT_DATA,
        });
    }

    /** It played, then somebody paused it: jsdom's element does neither. */
    function setPaused(video: HTMLVideoElement, paused: boolean): void {
        setPicture(video, true);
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

        // DEFAUT-CHAINE-LOURDE-PAUSE-IMAGE-FIGEE: `hls-live-recovery.e2e.ts`
        // holds what the real browser does of it.
        it('its memory full, jumps over what the list dropped at its last picture, and only then', () => {
            const { component, hls, video } = playedLive();
            let place = 0;
            let held: [number, number][] = [];
            Object.defineProperties(video, {
                currentTime: {
                    configurable: true,
                    get: () => place,
                    set: (to: number) => (place = to),
                },
                buffered: {
                    configurable: true,
                    get: () => ({
                        length: held.length,
                        start: (i: number) => held[i][0],
                        end: (i: number) => held[i][1],
                    }),
                },
            });
            const playsAt = (at: number): number => {
                place = at;
                video.dispatchEvent(new Event('timeupdate'));
                return place;
            };
            const hole: typeof held = [
                [0, 60],
                [200, 230],
            ];

            hls.latestLevelDetails = { fragmentStart: 190 };
            held = hole;
            expect(playsAt(59.5)).toBe(59.5);
            expect(playsAt(59.8)).toBe(200);
            // The sound alone went on.
            expect(playsAt(62)).toBe(200);

            // Nothing behind the hole yet: as soon as it comes.
            held = [[0, 60]];
            expect(playsAt(60)).toBe(60);
            held = hole;
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            expect(place).toBe(200);

            // Two pieces that hardly miss each other: the browser goes on.
            held = [
                [0, 60],
                [60.1, 90],
            ];
            expect(playsAt(59.8)).toBe(59.8);

            // What follows is still in the list: hls.js loads it.
            held = hole;
            hls.latestLevelDetails = { fragmentStart: 50 };
            expect(playsAt(59.8)).toBe(59.8);

            // Nor in a pause, nor while he goes somewhere, nor once he left.
            hls.latestLevelDetails = { fragmentStart: 190 };
            setPaused(video, true);
            expect(playsAt(59.8)).toBe(59.8);
            setPaused(video, false);
            Object.defineProperty(video, 'seeking', {
                configurable: true,
                value: true,
                writable: true,
            });
            expect(playsAt(59.8)).toBe(59.8);
            Object.assign(video, { seeking: false });
            component.playChannel(TEST_CHANNEL);
            expect(playsAt(59.8)).toBe(59.8);
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            expect(place).toBe(59.8);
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
            const picture = (moves: boolean) => setPicture(video, moves);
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
                picture,
                hls,
                wait,
                letGo,
            };
        }

        /** Its picture moves, its first piece is there, no other is asked. */
        function playing() {
            const channel = opening(false);
            const { component, hls, picture, wait } = channel;
            const reconnecting = jest.fn();
            const placeGivenUp = jest.fn();
            component.playbackReconnecting.subscribe(reconnecting);
            component.connectionLetGo.subscribe(placeGivenUp);
            const list = () =>
                hls.emit(MockHls.Events.LEVEL_UPDATED, { details: {} });
            const ask = (loaded = 0) => {
                const frag = { type: 'main', stats: { loaded } };
                hls.emit(MockHls.Events.FRAG_LOADING, { frag });
                return frag;
            };
            hls.emit(MockHls.Events.MANIFEST_PARSED, { levels: [] });
            list();
            hls.emit(MockHls.Events.FRAG_LOADED, { frag: ask(188) });
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            picture(true);
            // The tick that hears them.
            wait(1);
            hls.loadSource.mockClear();
            return { ...channel, reconnecting, placeGivenUp, list, ask };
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
            const frag = { type: 'main', stats: { loaded: 0 } };
            hls.emit(MockHls.Events.FRAG_LOADING, { frag });
            for (let s = 0; s < 60; s += 10) {
                frag.stats.loaded += 188;
                wait(10);
            }
            // Another piece, its sound: heard as well.
            const sound = { type: 'audio', stats: { loaded: 0 } };
            hls.emit(MockHls.Events.FRAG_LOADING, { frag: sound });
            sound.stats.loaded = 1;
            wait(10);
            // And the picture's, still awaited beside it.
            frag.stats.loaded += 188;
            wait(10);
            // Come whole between two ticks.
            sound.stats.loaded += 188;
            hls.emit(MockHls.Events.FRAG_LOADED, { frag: sound });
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
            const stats = jest.fn(() => ({ loaded: 188 }));
            const frag = Object.defineProperty({ type: 'main' }, 'stats', {
                get: stats,
            });
            refused.hls.emit(MockHls.Events.FRAG_LOADING, { frag });
            refused.wait(1);
            expect(stats).toHaveBeenCalled();
            refused.hls.emit(MockHls.Events.FRAG_LOADED, { frag });
            refused.hls.emit(MockHls.Events.FRAG_BUFFERED);
            refused.picture(true);
            stats.mockClear();
            refused.wait(3_600);
            expect(refused.issues).toEqual([]);
            expect(refused.hls.stopLoad).not.toHaveBeenCalled();
            // A piece that came is let go of: hours of them would add up.
            expect(stats).not.toHaveBeenCalled();
            refused.component.ngOnDestroy();

            hlsInstances.length = 0;
            const film = opening(true, false);
            film.wait(3_600);
            film.hls.emit(MockHls.Events.FRAG_BUFFERED);
            film.picture(false);
            film.wait(3_600);
            expect(film.issues).toEqual([]);
            expect(film.hls.stopLoad).not.toHaveBeenCalled();
        });

        // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE (Hugo, 25 Dec 2026):
        // frozen for ever once its server sent nothing more, without a word.
        it('once it played, shows all it holds, then starts again as its picture stops', () => {
            const channel = playing();
            const { issues, placeGivenUp, picture, hls, wait } = channel;
            channel.ask();
            for (let s = 0; s < 60; s++) {
                channel.list();
                wait(1);
            }
            expect(hls.stopLoad).not.toHaveBeenCalled();
            expect(placeGivenUp).not.toHaveBeenCalled();

            picture(false);
            wait(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);
            // Its connection ends here: its place is asked for again.
            expect(placeGivenUp).toHaveBeenCalledTimes(1);
            expect(channel.reconnecting).toHaveBeenCalledTimes(1);
            wait(1);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(hls.loadSource).toHaveBeenCalledWith(TEST_CHANNEL.url);

            // Loaded again, it has all its time again.
            wait(11);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);
            wait(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(2);
            expect(placeGivenUp).toHaveBeenCalledTimes(2);
            expect(issues).toEqual([]);
        });

        it('once it played, says nothing more while the question about its place is out', async () => {
            const { fixture, component } = playLive();
            let answer: (place: string) => void = () => undefined;
            const ask = jest.fn(
                () => new Promise((resolve) => (answer = resolve))
            );
            const placeGivenUp = jest.fn();
            component.connectionLetGo.subscribe(placeGivenUp);
            fixture.componentRef.setInput('askPlace', ask);
            component.playChannel(TEST_CHANNEL);
            const hls = hlsInstances[1];
            const video = component.videoPlayer.nativeElement;
            setPaused(video, false);
            hls.emit(MockHls.Events.FRAG_BUFFERED);
            setPicture(video, false);
            hls.loadSource.mockClear();
            await jest.advanceTimersByTimeAsync(60_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(placeGivenUp).toHaveBeenCalledTimes(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);

            answer('free');
            await jest.advanceTimersByTimeAsync(0);
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
        });

        it('once it played, starts again after 12 s without a picture, his pause aside, and again while it stays silent', () => {
            const channel = playing();
            const { issues, reconnecting, pause, picture, hls, wait } = channel;
            channel.ask();
            picture(false);
            wait(11);
            pause(true);
            wait(3_600);
            pause(false);
            wait(10);
            channel.letGo();
            wait(1);
            expect(hls.stopLoad).not.toHaveBeenCalled();
            wait(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);

            // A tick for its source, one for its first list, then 12 of
            // silence, that list read all along.
            for (let s = 0; s < 13; s++) {
                wait(1);
                channel.list();
            }
            expect(hls.loadSource).toHaveBeenCalledTimes(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);
            wait(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(2);
            expect(reconnecting).toHaveBeenCalledTimes(2);
            expect(issues).toEqual([]);
        });

        it('once it played, waits for a late one whose list names nothing new, as long as that list answers', () => {
            const { issues, picture, hls, wait, list } = playing();
            picture(false);
            for (let s = 0; s < 120; s += 6) {
                list();
                wait(6);
            }
            wait(6);
            expect(hls.stopLoad).not.toHaveBeenCalled();
            wait(1);
            expect(hls.stopLoad).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);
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

    // DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: hls.js leaves Dolby out.
    describe('a channel whose first piece names its sound', () => {
        /** Who plays what hls.js leaves out: the PC's relay, or Android. */
        type Heard = 'relay' | 'phone' | 'nobody';
        const page = globalThis as { AuroraPhone?: unknown };
        const bridge = Object.getOwnPropertyDescriptor(window, 'electron');

        afterEach(() => {
            if (bridge) Object.defineProperty(window, 'electron', bridge);
            else Reflect.deleteProperty(window, 'electron');
            delete page.AuroraPhone;
        });

        function plays(by: Heard = 'relay') {
            const relay = by === 'relay';
            if (by === 'phone')
                page.AuroraPhone = { tell: jest.fn(), player: true };
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: relay
                    ? {
                          setUserAgent: jest.fn().mockResolvedValue(true),
                          openAudioRelay: jest.fn(),
                          closeAudioRelay: jest.fn(),
                      }
                    : undefined,
            });
            const played = playLive();
            // The only box Android's picture shows through (4.19).
            played.fixture.nativeElement.classList.add('player-shell--phone');
            const playTs = jest.fn();
            played.fixture.componentRef.setInput('playTs', playTs);
            return { ...played, playTs };
        }

        /** Its first bytes come to hls.js, by the loader it was given. */
        function comes(
            hls: MockHls,
            sound: TableStream,
            picture: TableStream = H264
        ): void {
            const { fLoader: Pieces } = hls.config as HlsConfig;
            const load = jest.fn();
            const inner = function () {
                return { load };
            };
            if (!Pieces) throw new Error('Expected a loader of its pieces');
            const context = { frag: { type: 'main' } } as FragmentLoaderContext;
            const onProgress = jest.fn();
            const callbacks = { onProgress } as never;
            new Pieces({ loader: inner } as unknown as HlsConfig).load(
                context,
                {} as never,
                callbacks
            );
            const { buffer } = piece(picture, sound);
            load.mock.lastCall?.[2].onProgress({}, context, buffer, null);
            expect(onProgress).toHaveBeenCalledTimes(1);
        }

        it.each<[string, Heard, TableStream, boolean]>([
            ['a European E-AC-3', 'relay', DVB_EAC3, true],
            // The phone app has no relay, but Android's player (4.24).
            ['a European E-AC-3', 'phone', DVB_EAC3, true],
            ['a European E-AC-3', 'nobody', DVB_EAC3, false],
            // Black by its list: its TS shows its picture at least.
            ['E-AC-3', 'nobody', EAC3, true],
            // mpegts.js plays it: no relay needed.
            ['LATM', 'nobody', LATM, true],
            ['AAC', 'relay', AAC, false],
        ])('%s asks for its TS (heard by: %s)', (_, by, sound, asked) => {
            const { hls, playTs } = plays(by);
            comes(hls, sound);
            expect(playTs).toHaveBeenCalledTimes(asked ? 1 : 0);
        });

        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: hls.js leaves an MPEG-2 picture
        // out without a word: black for ever, its sound alone.
        it.each([
            ['goes to its TS, its picture in MPEG-2', true],
            ['says it cannot be read, in MPEG-2 without a TS', false],
        ])('%s (whatever its sound)', (_what, hasTs) => {
            const { hls, issues, playTs } = plays();
            playTs.mockReturnValue(hasTs);
            comes(hls, AAC, [0x02]);
            expect(playTs.mock.calls).toEqual([
                [expect.objectContaining({ black: true, oldPicture: true })],
            ]);
            // hls.js still reads the piece that told it.
            expect(issues).toEqual([]);
            jest.advanceTimersByTime(60_000);
            expect(hls.destroy).toHaveBeenCalledTimes(hasTs ? 0 : 1);
            expect(issues).toEqual(
                hasTs
                    ? []
                    : [expect.objectContaining({ code: 'media-decode-error' })]
            );
        });

        it('never of a channel he left, nor of a film', () => {
            const { component, fixture, hls, playTs } = plays();
            component.playChannel({
                ...TEST_CHANNEL,
                url: 'https://example.test/live/other.m3u8',
            });
            comes(hls, DVB_EAC3);
            expect(playTs).not.toHaveBeenCalled();

            fixture.componentRef.setInput('isLive', false);
            fixture.detectChanges();
            component.playChannel(TEST_CHANNEL);
            const film = hlsInstances[hlsInstances.length - 1];
            expect(film.config).not.toHaveProperty('fLoader');
        });

        // A relay closed holds the account's one place until its ffmpeg is
        // over; a list takes none.
        it('after one read by its relay, asks for its list at once, for its pieces once that relay is over', async () => {
            const { component } = plays();
            let over!: () => void;
            const closed = new Promise<void>((resolve) => (over = resolve));
            Object.assign((window as { electron?: object }).electron ?? {}, {
                closeAudioRelay: () => closed,
            });
            void readAudioRelayBridge()?.closeAudioRelay('tok');
            for (const name of ['passed', 'next'])
                component.playChannel({
                    ...TEST_CHANNEL,
                    url: `https://example.test/live/${name}.m3u8`,
                });
            const [, passed, next] = hlsInstances;
            const config = next.config as HlsConfig;
            await jest.advanceTimersByTimeAsync(10);
            expect(next.loadSource).toHaveBeenCalledTimes(1);
            expect(config.autoStartLoad).toBe(false);
            expect(next.startLoad).not.toHaveBeenCalled();

            over();
            await jest.advanceTimersByTimeAsync(0);
            expect(next.startLoad).toHaveBeenCalledTimes(1);
            expect(passed.startLoad).not.toHaveBeenCalled();
            // Cut, its list is loaded again: it starts by itself.
            expect(config.autoStartLoad).toBe(true);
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
