import type { AudioRelayOpenResult } from '@iptvnator/shared/interfaces';
import { WebVideoFilmSubtitles } from '../web-video-support/web-video-film-subtitles';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import {
    AUDIO_RELAY_JUMP_RETRY_DELAYS_MS as RETRY,
    AUDIO_RELAY_JUMP_SETTLE_MS as SETTLE,
} from './html-video-audio-relay-jumps';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';

/**
 * 3R-ST-SAUT-LECTEUR-FERME (the 5th window, 5 Dec 2026 at 00:47,
 * `notes/fenetre-5-3r/cases-f5/lecture-0046`): six → in 0.9 s on a relayed
 * film restarted its relay six times; one restart failed — most likely
 * refused by the provider, whose account allows one connection — and the
 * film went back to its file as is, without its relay or its subtitles. A
 * refused jump is tried again (A), and a burst of jumps restarts twice, not
 * once per key (B). The helpers follow `html-video-audio-relay.spec.ts`'s;
 * `createRelay` also hands its `warn`, and its `play` lifts the pause, as
 * Chromium's does; `trackLoads` records each `load()`, which pauses.
 */

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';

afterEach(() => forgetSoundlessFilms());

function createVideo(
    options: { audioTracks?: number; duration?: number } = {}
) {
    const video = document.createElement('video');
    Object.defineProperty(video, 'audioTracks', {
        configurable: true,
        value: { length: options.audioTracks ?? 0 },
    });
    Object.defineProperty(video, 'duration', {
        configurable: true,
        writable: true,
        value: options.duration ?? 5400,
    });
    Object.defineProperty(video, 'paused', {
        configurable: true,
        writable: true,
        value: false,
    });
    const load = jest.fn();
    video.load = load;
    return { video, load };
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

function createBridge() {
    const bridge = {
        openAudioRelay: jest.fn().mockResolvedValue({
            ok: true,
            token: 'abc',
            url: RELAY,
        } satisfies AudioRelayOpenResult),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
    } satisfies AudioRelayBridge;
    return bridge;
}

function createRelay(video: HTMLVideoElement, bridge: AudioRelayBridge) {
    const play = jest.fn(() => {
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: false,
        }); // Chromium's play() lifts the pause at once.
    });
    const warn = jest.fn();
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => 0,
        onChange: jest.fn(),
        play,
        bridge: () => bridge,
        warn,
    });
    relay.attach();
    return { relay, play, warn };
}

const flush = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

/**
 * The <source> each load() finds — the relay's, the film's (a fallback) or
 * none (`undefined`: a burst lets go). As Chromium does, load() puts the
 * rate back to its default (1 here) and pauses; `loadRelayStream` and the
 * burst's letGo put the rate back.
 */
function trackLoads(
    video: HTMLVideoElement,
    load: jest.Mock
): (string | undefined)[] {
    const asked: (string | undefined)[] = [];
    load.mockImplementation(() => {
        asked.push(sourceOf(video));
        video.playbackRate = 1;
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        }); // Chromium's load() pauses.
    });
    return asked;
}

/**
 * A restart of the relay: `asked` starts after its opening
 * ({@link relayFilm}), so each `?start=` it holds is a jump's or a try's.
 */
function isJumpSource(source: string | undefined): boolean {
    return source !== undefined && source.startsWith(`${RELAY}?start=`);
}

/** A film the relay took at its metadata, its loads tracked from now on. */
async function relayFilm() {
    const { video, load } = createVideo({ audioTracks: 0, duration: 5400 });
    const bridge = createBridge();
    const { relay, play, warn } = createRelay(video, bridge);
    relay.watch({ url: FILM });
    video.dispatchEvent(new Event('loadedmetadata'));
    await flush();
    expect(relay.isActive).toBe(true);
    expect(sourceOf(video)).toBe(`${RELAY}?start=0`);
    const asked = trackLoads(video, load);
    return { video, bridge, relay, play, warn, asked };
}

function refuse(video: HTMLVideoElement): void {
    // As Chromium does: on the <source>, not on the element.
    video.querySelector('source')?.dispatchEvent(new Event('error'));
}

describe('HtmlVideoAudioRelay jumps (3R-ST-SAUT-LECTEUR-FERME)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('a jump the provider refuses once is tried again at the same second, keeping the relay', async () => {
        const { video, bridge, relay, play, warn, asked } = await relayFilm();

        play.mockClear();
        video.playbackRate = 1.5;
        const stopSubtitles = jest.spyOn(
            WebVideoFilmSubtitles.prototype,
            'stop'
        );
        try {
            expect(relay.seek(72)).toBe(true);
            expect(play).toHaveBeenCalledTimes(1);
            jest.advanceTimersByTime(SETTLE);
            const failed = video.querySelector('source');
            failed?.dispatchEvent(new Event('error'));

            expect(relay.isActive).toBe(true);
            expect(relay.timeline()).toEqual({
                offsetSeconds: 72,
                durationSeconds: 5400,
            });
            expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
            expect(sourceOf(video)).not.toBe(FILM);
            expect(stopSubtitles).not.toHaveBeenCalled();
            expect(play).toHaveBeenCalledTimes(1);
            jest.advanceTimersByTime(RETRY[0] - 1);
            expect(asked.filter(isJumpSource)).toEqual([`${RELAY}?start=72`]);
            jest.advanceTimersByTime(1);
            expect(asked.filter(isJumpSource)).toEqual([
                `${RELAY}?start=72`,
                `${RELAY}?start=72`,
            ]);
            expect(video.querySelector('source')).not.toBe(failed);
            expect(sourceOf(video)).toBe(`${RELAY}?start=72`);
            expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
            expect(play).toHaveBeenCalledTimes(2);
            expect(video.playbackRate).toBe(1.5);
            expect(warn).toHaveBeenCalledWith(
                'Audio relay: a jump was refused; trying again'
            );
            expect(warn).toHaveBeenCalledTimes(1);
            expect(stopSubtitles).not.toHaveBeenCalled();
            relay.destroy();
            expect(stopSubtitles).toHaveBeenCalledTimes(1); // destroy() stops them: the spy sees a real stop.
        } finally {
            stopSubtitles.mockRestore();
        }
    });

    it('a refused jump made while paused is tried again without playing', async () => {
        const { video, relay, play, asked } = await relayFilm();

        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        play.mockClear();
        expect(relay.seek(72)).toBe(true);
        jest.advanceTimersByTime(SETTLE);
        refuse(video);
        jest.advanceTimersByTime(RETRY[0]);

        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=72`,
        ]);
        expect(play).not.toHaveBeenCalled();
        relay.destroy();
    });

    // Hugo, 20 Dec 2026 at 16:19: a paused film whose sound goes through
    // Aurora started again by itself on an arrow key.
    it('a film jumped while paused never starts by itself: one jump, a burst, a new try', async () => {
        const { video, relay, play } = await relayFilm();
        // Chromium's `autoplay`: load() allows it, pause() takes it back.
        let startsAlone = false;
        const load = video.load.bind(video);
        video.load = () => {
            load();
            startsAlone = true;
        };
        video.pause = () => {
            startsAlone = false;
        };
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        play.mockClear();

        expect(relay.seek(72)).toBe(true);
        expect(startsAlone).toBe(false);

        relay.seek(82);
        relay.seek(92);
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=92`);
        expect(startsAlone).toBe(false);

        refuse(video);
        jest.advanceTimersByTime(RETRY[0]);
        expect(sourceOf(video)).toBe(`${RELAY}?start=92`);
        expect(startsAlone).toBe(false);
        expect(play).not.toHaveBeenCalled();
        relay.destroy();
    });

    it('a jump refused before the keys rest is tried again once, not twice', async () => {
        const { video, bridge, relay, asked } = await relayFilm();

        expect(relay.seek(72)).toBe(true);
        jest.advanceTimersByTime(100);
        refuse(video);
        jest.advanceTimersByTime(RETRY[0] - 1);
        expect(asked.filter(isJumpSource)).toEqual([`${RELAY}?start=72`]);
        jest.advanceTimersByTime(1);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=72`,
        ]);
        jest.advanceTimersByTime(SETTLE + RETRY[1] + 10);
        expect(asked.filter(isJumpSource)).toHaveLength(2);
        expect(relay.timeline()?.offsetSeconds).toBe(72);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        relay.destroy();
    });

    // 3R-RECOMMENCER-PAS-A-ZERO-F1: 0 is a second asked too. The session, heard
    // first, writes the resume point: « Recommencer » went back there.
    it.each([
        [72, 0],
        [0, 5025],
    ])(
        'after its last try, the jump gives the film back as it was, at the second asked: %i, resumed at %i',
        async (wanted, resumedAt) => {
            const { video, bridge, relay, warn, asked } = await relayFilm();
            video.addEventListener('loadedmetadata', () => {
                if (resumedAt > 0) video.currentTime = resumedAt;
            });

            expect(relay.seek(wanted)).toBe(true);
            jest.advanceTimersByTime(SETTLE);
            const first = video.querySelector('source');
            refuse(video);
            jest.advanceTimersByTime(RETRY[0]);
            const second = video.querySelector('source');
            expect(second).not.toBe(first);
            refuse(video);
            jest.advanceTimersByTime(RETRY[1] - 1);
            expect(asked.filter(isJumpSource)).toHaveLength(2);
            jest.advanceTimersByTime(1);
            expect(asked.filter(isJumpSource)).toHaveLength(3);
            expect(video.querySelector('source')).not.toBe(second);
            refuse(video);

            expect(asked.filter(isJumpSource)).toEqual([
                `${RELAY}?start=${wanted}`,
                `${RELAY}?start=${wanted}`,
                `${RELAY}?start=${wanted}`,
            ]);
            expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
            expect(sourceOf(video)).toBe(FILM);
            expect(relay.timeline()).toBeNull();
            expect(
                warn.mock.calls.filter(
                    ([message]) =>
                        message ===
                        'Audio relay: a jump was refused; trying again'
                )
            ).toHaveLength(2);
            expect(warn).toHaveBeenCalledWith(
                'Audio relay failed; playing the source as is'
            );
            expect(bridge.closeAudioRelay).toHaveBeenCalledTimes(1);
            video.dispatchEvent(new Event('loadedmetadata'));
            await flush();
            expect(video.currentTime).toBe(wanted);
            jest.advanceTimersByTime(10_000);
            expect(asked.filter(isJumpSource)).toHaveLength(3);
            expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
            expect(bridge.closeAudioRelay).toHaveBeenCalledTimes(1);
            expect(
                warn.mock.calls.filter(
                    ([message]) =>
                        message ===
                        'Audio relay failed; playing the source as is'
                )
            ).toHaveLength(1);
            expect(
                warn.mock.calls.filter(
                    ([message]) =>
                        message ===
                        'Audio relay: a jump was refused; trying again'
                )
            ).toHaveLength(2);
            expect(warn).toHaveBeenCalledTimes(3); // the two tries, then the failure: nothing else.
            relay.destroy();
        }
    );

    it('waits 400 ms for the keys to rest, then 1 s and 2 s before each new try', () => {
        expect(SETTLE).toBe(400);
        expect(RETRY).toEqual([1000, 2000]);
    });

    it('six jumps in a row restart the relay twice: at once, then at the last second once the keys rest', async () => {
        const { video, bridge, relay, asked } = await relayFilm();

        const before = asked.length;
        expect(relay.seek(47)).toBe(true);
        expect(sourceOf(video)).toBe(`${RELAY}?start=47`);
        for (const s of [52, 57, 62, 67, 72]) {
            jest.advanceTimersByTime(150);
            const n = asked.length;
            expect(relay.seek(s)).toBe(true);
            expect(asked[asked.length - 1]).toBeUndefined();
            expect(asked.slice(n)).toStrictEqual([undefined]);
        }
        expect(asked.slice(before)).toStrictEqual([
            `${RELAY}?start=47`,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
        ]);
        expect(relay.timeline()).toEqual({
            offsetSeconds: 72,
            durationSeconds: 5400,
        });
        expect(sourceOf(video)).toBeUndefined();
        jest.advanceTimersByTime(SETTLE - 1);
        expect(sourceOf(video)).toBeUndefined();
        jest.advanceTimersByTime(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=72`);
        expect(asked.slice(before)).toStrictEqual([
            `${RELAY}?start=47`,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            `${RELAY}?start=72`,
        ]);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=47`,
            `${RELAY}?start=72`,
        ]);
        jest.advanceTimersByTime(10_000);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=47`,
            `${RELAY}?start=72`,
        ]);
        expect(asked.slice(before)).toStrictEqual([
            `${RELAY}?start=47`,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            `${RELAY}?start=72`,
        ]);
        expect(sourceOf(video)).toBe(`${RELAY}?start=72`);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        relay.destroy();
    });

    it('5-LECTEUR-GESTES-F5: a burst tells the relay each second it reaches, starting nothing; a jump alone tells nothing', async () => {
        const before = globalThis.fetch;
        const asks = jest.fn().mockRejectedValue(new Error('gone'));
        globalThis.fetch = asks;
        try {
            const { relay } = await relayFilm();
            relay.seek(10);
            expect(asks).not.toHaveBeenCalled();
            relay.seek(20);
            relay.seek(30);
            const said = { method: 'HEAD' };
            expect(asks.mock.calls).toEqual([
                [`${RELAY}?start=20`, said],
                [`${RELAY}?start=30`, said],
            ]);
            jest.advanceTimersByTime(SETTLE);
            expect(asks).toHaveBeenCalledTimes(2);
            relay.destroy();
        } finally {
            globalThis.fetch = before;
        }
    });

    describe('5-LECTEUR-GESTES-F5: a burst inside what the relay kept', () => {
        const before = globalThis.fetch;
        afterEach(() => {
            globalThis.fetch = before;
        });
        const answers = (status: number) => {
            globalThis.fetch = jest.fn().mockResolvedValue({ status });
        };
        const starts = (...seconds: number[]) =>
            seconds.map((second) => `${RELAY}?start=${second}`);

        it('restarts at each jump, not once the keys rest', async () => {
            answers(204);
            const { relay, play, asked } = await relayFilm();
            play.mockClear();
            relay.seek(10);
            for (const second of [20, 30]) {
                jest.advanceTimersByTime(150);
                relay.seek(second);
                await flush();
                expect(asked[asked.length - 1]).toBe(starts(second)[0]);
            }
            expect(play).toHaveBeenCalledTimes(3);
            expect(relay.stream.restarting()).toBe(false);
            jest.advanceTimersByTime(10_000);
            expect(asked.filter(isJumpSource)).toEqual(starts(10, 20, 30));
            relay.destroy();
        });

        it('leaves a paused film paused', async () => {
            answers(204);
            const { video, relay, play, asked } = await relayFilm();
            Object.defineProperty(video, 'paused', {
                configurable: true,
                writable: true,
                value: true,
            });
            play.mockClear();
            relay.seek(10);
            relay.seek(20);
            await flush();
            expect(asked.filter(isJumpSource)).toEqual(starts(10, 20));
            expect(play).not.toHaveBeenCalled();
            relay.destroy();
        });

        it('waits for the keys to rest when that second is not kept', async () => {
            answers(200);
            const { relay, asked } = await relayFilm();
            relay.seek(10);
            relay.seek(200);
            await flush();
            jest.advanceTimersByTime(SETTLE - 1);
            expect(asked.filter(isJumpSource)).toEqual(starts(10));
            jest.advanceTimersByTime(1);
            expect(asked.filter(isJumpSource)).toEqual(starts(10, 200));
            relay.destroy();
        });

        it('hears no late answer: a newer jump was made, or the relay closed', async () => {
            const said: ((answer: { status: number }) => void)[] = [];
            globalThis.fetch = jest.fn(
                () => new Promise((say) => said.push(say))
            ) as unknown as typeof fetch;
            const { relay, asked } = await relayFilm();
            relay.seek(10);
            relay.seek(20);
            relay.seek(30);
            said[0]({ status: 204 });
            await flush();
            expect(asked.filter(isJumpSource)).toEqual(starts(10));
            said[1]({ status: 204 });
            await flush();
            expect(asked.filter(isJumpSource)).toEqual(starts(10, 30));

            relay.seek(40);
            relay.destroy();
            said[2]({ status: 204 });
            await flush();
            expect(asked.filter(isJumpSource)).toEqual(starts(10, 30));
        });
    });

    it('a burst keeps pause and speed', async () => {
        const { video, relay, play } = await relayFilm();

        video.playbackRate = 1.5;
        play.mockClear();
        relay.seek(47);
        jest.advanceTimersByTime(150);
        relay.seek(52);
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=52`);
        expect(video.playbackRate).toBe(1.5);
        expect(play).toHaveBeenCalledTimes(2);

        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        play.mockClear();
        relay.seek(100);
        jest.advanceTimersByTime(150);
        relay.seek(105);
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=105`);
        expect(play).not.toHaveBeenCalled();
        expect(video.playbackRate).toBe(1.5);
        relay.destroy();
    });

    it('a burst of six jumps plays at its first restart and at its last, never between; paused, it never plays', async () => {
        const { video, relay, play } = await relayFilm();

        video.playbackRate = 1.5;
        play.mockClear();
        relay.seek(47);
        expect(play).toHaveBeenCalledTimes(1);
        for (const s of [52, 57, 62, 67, 72]) {
            jest.advanceTimersByTime(150);
            relay.seek(s);
        }
        // Never between: the burst's next jumps only let the element go.
        expect(play).toHaveBeenCalledTimes(1);
        expect(relay.stream.restarting()).toBe(true);
        expect(relay.stream.restartPlays()).toBe(true);
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=72`);
        expect(video.playbackRate).toBe(1.5);
        expect(play).toHaveBeenCalledTimes(2);
        expect(relay.stream.restarting()).toBe(false);

        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        play.mockClear();
        for (const s of [100, 105, 110, 115, 120, 125]) {
            relay.seek(s);
            jest.advanceTimersByTime(150);
        }
        // Paused, the burst shows ▶: its last restart will not play (C1).
        expect(relay.stream.restarting()).toBe(true);
        expect(relay.stream.restartPlays()).toBe(false);
        jest.advanceTimersByTime(SETTLE);
        expect(relay.stream.restarting()).toBe(false);
        expect(sourceOf(video)).toBe(`${RELAY}?start=125`);
        expect(play).not.toHaveBeenCalled();
        expect(video.playbackRate).toBe(1.5);
        relay.destroy();
    });

    it('a pause asked during a burst holds through its last restart, and Play during a paused burst plays it', async () => {
        const { video, relay, play } = await relayFilm();

        play.mockClear();
        relay.seek(47);
        jest.advanceTimersByTime(150);
        relay.seek(52);
        relay.stream.toggleRestartPlay();
        expect(relay.stream.restartPlays()).toBe(false);
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=52`);
        // The burst's first restart only.
        expect(play).toHaveBeenCalledTimes(1);

        // The element is paused now.
        play.mockClear();
        relay.seek(100);
        jest.advanceTimersByTime(150);
        relay.seek(105);
        relay.stream.toggleRestartPlay();
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=105`);
        expect(play).toHaveBeenCalledTimes(1);
        // Out of a burst, Play/Pause leaves the finished burst's value.
        relay.stream.toggleRestartPlay();
        expect(relay.stream.restartPlays()).toBe(true);
        relay.destroy();
    });

    it("a pause asked between a burst's first and second jump holds through its last restart", async () => {
        const { video, relay, play } = await relayFilm();

        play.mockClear();
        expect(relay.seek(47)).toBe(true);
        expect(play).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(100);
        // Space: not restarting yet, so the controls pause the element.
        expect(relay.stream.restarting()).toBe(false);
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        jest.advanceTimersByTime(50);
        expect(relay.seek(52)).toBe(true);
        expect(relay.stream.restarting()).toBe(true);
        expect(relay.stream.restartPlays()).toBe(false);
        jest.advanceTimersByTime(SETTLE);
        expect(relay.stream.restarting()).toBe(false);
        expect(sourceOf(video)).toBe(`${RELAY}?start=52`);
        expect(play).toHaveBeenCalledTimes(1);
        relay.destroy();
    });

    it("Play pressed between a paused burst's first and second jump plays its last restart", async () => {
        const { video, relay, play } = await relayFilm();

        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        play.mockClear();
        expect(relay.seek(47)).toBe(true);
        expect(play).not.toHaveBeenCalled();
        jest.advanceTimersByTime(100);
        expect(relay.stream.restarting()).toBe(false);
        // Play while the first restart loads.
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: false,
        });
        jest.advanceTimersByTime(50);
        expect(relay.seek(52)).toBe(true);
        expect(relay.stream.restarting()).toBe(true);
        // Never between: the second jump only lets the element go.
        expect(play).not.toHaveBeenCalled();
        expect(relay.stream.restartPlays()).toBe(true);
        jest.advanceTimersByTime(SETTLE);
        expect(relay.stream.restarting()).toBe(false);
        expect(sourceOf(video)).toBe(`${RELAY}?start=52`);
        expect(play).toHaveBeenCalledTimes(1);
        relay.destroy();
    });

    it("a pause between a burst's first two jumps, then Play during the burst, plays its last restart", async () => {
        const { video, relay, play } = await relayFilm();

        play.mockClear();
        expect(relay.seek(47)).toBe(true);
        expect(play).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(100);
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        jest.advanceTimersByTime(50);
        expect(relay.seek(52)).toBe(true);
        expect(relay.stream.restartPlays()).toBe(false);
        // Play during the burst goes to its last restart (C2).
        relay.stream.toggleRestartPlay();
        expect(relay.stream.restartPlays()).toBe(true);
        jest.advanceTimersByTime(150);
        // The third jump finds the element let go, paused: it keeps Play.
        expect(relay.seek(57)).toBe(true);
        expect(relay.stream.restartPlays()).toBe(true);
        expect(play).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(SETTLE);
        expect(sourceOf(video)).toBe(`${RELAY}?start=57`);
        expect(play).toHaveBeenCalledTimes(2);
        relay.destroy();
    });

    it('a jump alone still restarts at once, and only once', async () => {
        const { video, relay, play, asked } = await relayFilm();

        play.mockClear();
        relay.seek(1800);
        expect(play).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=1800`);
        jest.advanceTimersByTime(SETTLE + 10);
        expect(play).toHaveBeenCalledTimes(1);
        expect(asked.filter(isJumpSource)).toEqual([`${RELAY}?start=1800`]);
        relay.destroy();
    });

    it('a jump while a try waits drops that try', async () => {
        const { video, bridge, relay, asked } = await relayFilm();

        relay.seek(72);
        jest.advanceTimersByTime(SETTLE);
        refuse(video);
        jest.advanceTimersByTime(RETRY[0] - 1);
        expect(relay.seek(100)).toBe(true);
        expect(sourceOf(video)).toBe(`${RELAY}?start=100`);
        jest.advanceTimersByTime(RETRY[0] + RETRY[1] + 10);

        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=100`,
        ]);
        expect(relay.timeline()?.offsetSeconds).toBe(100);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        // The new jump has its own tries.
        refuse(video);
        jest.advanceTimersByTime(RETRY[0] - 1);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=100`,
        ]);
        jest.advanceTimersByTime(1);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=100`,
            `${RELAY}?start=100`,
        ]);
        refuse(video);
        jest.advanceTimersByTime(RETRY[1] - 1);
        expect(asked.filter(isJumpSource)).toHaveLength(3);
        jest.advanceTimersByTime(1);
        expect(asked.filter(isJumpSource)).toHaveLength(4);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=100`,
            `${RELAY}?start=100`,
            `${RELAY}?start=100`,
        ]);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        relay.destroy();
    });

    it('two refused jumps, apart, each get their tries', async () => {
        const { video, bridge, relay, warn, asked } = await relayFilm();

        relay.seek(72);
        jest.advanceTimersByTime(SETTLE);
        refuse(video);
        // Its new try plays.
        jest.advanceTimersByTime(RETRY[0]);
        jest.advanceTimersByTime(5000);
        relay.seek(200);
        jest.advanceTimersByTime(SETTLE);
        refuse(video);
        jest.advanceTimersByTime(RETRY[0]);

        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=72`,
            `${RELAY}?start=200`,
            `${RELAY}?start=200`,
        ]);
        expect(relay.timeline()?.offsetSeconds).toBe(200);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        refuse(video);
        jest.advanceTimersByTime(RETRY[1]);
        expect(asked.filter(isJumpSource)).toEqual([
            `${RELAY}?start=72`,
            `${RELAY}?start=72`,
            `${RELAY}?start=200`,
            `${RELAY}?start=200`,
            `${RELAY}?start=200`,
        ]);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        refuse(video);
        expect(bridge.closeAudioRelay).toHaveBeenCalledTimes(1);
        expect(
            warn.mock.calls.filter(
                ([message]) =>
                    message === 'Audio relay: a jump was refused; trying again'
            )
        ).toHaveLength(3);
        relay.destroy();
    });

    type Step = (relay: HtmlVideoAudioRelay, video: HTMLVideoElement) => void;
    const moments: [string, Step][] = [
        [
            'during a burst',
            (relay) => {
                relay.seek(47);
                jest.advanceTimersByTime(150);
                relay.seek(52);
            },
        ],
        [
            'while a try waits',
            (relay, video) => {
                relay.seek(72);
                jest.advanceTimersByTime(SETTLE);
                refuse(video);
            },
        ],
    ];
    const stops: [string, Step][] = [
        ['the player closes', (relay) => relay.destroy()],
        ['another film starts', (relay) => relay.reset()],
        [
            'the relay gives the film back (its stream broke)',
            (_, video) => {
                video.dispatchEvent(new Event('error'));
            },
        ],
    ];
    const stopCases: [string, Step, Step][] = [];
    for (const [stopName, stop] of stops)
        for (const [momentName, moment] of moments)
            stopCases.push([`${stopName} ${momentName}`, moment, stop]);

    it.each<[string, Step, Step]>(stopCases)(
        'nothing restarts after the player closes, another film starts, or the relay gives the film back, during a burst or a wait: %s',
        async (_, moment, stop) => {
            const { video, bridge, relay, asked } = await relayFilm();

            moment(relay, video);
            // The moment keeps the relay: a burst is due or a try waits.
            expect(relay.isActive).toBe(true);
            expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
            stop(relay, video);

            const n = asked.length;
            jest.advanceTimersByTime(SETTLE + RETRY[0] + RETRY[1] + 10);
            expect(asked.slice(n)).toStrictEqual([]);
            expect(bridge.closeAudioRelay).toHaveBeenCalledTimes(1);
            relay.destroy();
        }
    );

    it.each(['destroy', 'reset'] as const)(
        'a jump still loading when the relay closes (%s) is never tried again',
        async (close) => {
            const { video, bridge, relay, play, warn, asked } =
                await relayFilm();

            expect(relay.seek(72)).toBe(true);
            const inFlight = video.querySelector('source');
            expect(inFlight?.getAttribute('src')).toBe(`${RELAY}?start=72`);
            play.mockClear();
            relay[close]();
            const n = asked.length;
            inFlight?.dispatchEvent(new Event('error'));
            jest.advanceTimersByTime(SETTLE + RETRY[0] + RETRY[1] + 10);

            expect(asked.slice(n)).toStrictEqual([]);
            expect(play).not.toHaveBeenCalled();
            expect(warn).not.toHaveBeenCalledWith(
                'Audio relay: a jump was refused; trying again'
            );
            expect(bridge.closeAudioRelay).toHaveBeenCalledTimes(1);
            relay.destroy();
        }
    );

    it('converting the picture while a try waits drops that try', async () => {
        const { video, bridge, relay, asked } = await relayFilm();

        relay.seek(72);
        jest.advanceTimersByTime(SETTLE);
        refuse(video);
        // What the no-picture watch calls (it needs the picture's size and a
        // count of decoded frames, which jsdom never gives).
        (relay as unknown as { convertPicture(): void }).convertPicture();
        await flush();
        expect(relay.isActive).toBe(true);
        expect(bridge.openAudioRelay).toHaveBeenLastCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
        // The converted stream starts at the second the jump asked for.
        expect(relay.timeline()?.offsetSeconds).toBe(72);
        expect(sourceOf(video)).toBe(`${RELAY}?start=72`);

        expect(bridge.closeAudioRelay).toHaveBeenCalledTimes(1);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        const n = asked.length;
        jest.advanceTimersByTime(SETTLE + RETRY[0] + RETRY[1] + 10);
        expect(asked.slice(n)).toStrictEqual([]);
        relay.destroy();
    });

    it('a failed opening and a stream broken while playing still give the film back at once: the opening', async () => {
        const { video, bridge, relay, warn, asked } = await relayFilm();

        refuse(video);

        expect(sourceOf(video)).toBe(FILM);
        jest.advanceTimersByTime(RETRY[0] + RETRY[1] + 10);
        expect(sourceOf(video)).toBe(FILM);
        expect(warn).not.toHaveBeenCalledWith(
            'Audio relay: a jump was refused; trying again'
        );
        expect(
            asked.filter((s) => s !== undefined && s.startsWith(RELAY))
        ).toEqual([]);
        expect(asked.filter(isJumpSource)).toEqual([]);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        relay.destroy();
    });

    it('a failed opening and a stream broken while playing still give the film back at once: the stream', async () => {
        const { video, relay, warn, asked } = await relayFilm();

        relay.seek(72);
        jest.advanceTimersByTime(SETTLE);
        video.dispatchEvent(new Event('error'));

        expect(sourceOf(video)).toBe(FILM);
        jest.advanceTimersByTime(RETRY[0] + RETRY[1] + 10);
        expect(sourceOf(video)).toBe(FILM);
        expect(warn).not.toHaveBeenCalledWith(
            'Audio relay: a jump was refused; trying again'
        );
        expect(
            asked.filter((s) => s !== undefined && s.startsWith(RELAY))
        ).toEqual([`${RELAY}?start=72`]);
        expect(asked.filter(isJumpSource)).toEqual([`${RELAY}?start=72`]);
        relay.destroy();
    });

    it('a burst ignores the error of the stream it let go', async () => {
        const { video, bridge, relay, warn, asked } = await relayFilm();

        const before = asked.length;
        relay.seek(47);
        const first = video.querySelector('source');
        expect(first?.getAttribute('src')).toBe(`${RELAY}?start=47`);
        jest.advanceTimersByTime(150);
        relay.seek(52);
        first?.dispatchEvent(new Event('error'));
        jest.advanceTimersByTime(SETTLE + RETRY[0] + RETRY[1] + 10);

        expect(asked.slice(before).filter(isJumpSource)).toEqual([
            `${RELAY}?start=47`,
            `${RELAY}?start=52`,
        ]);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalledWith(
            'Audio relay: a jump was refused; trying again'
        );
        relay.destroy();
    });

    it('a pause asked while a try waits holds through the try, and Play then plays the next one', async () => {
        const { video, relay, play, asked } = await relayFilm();

        relay.seek(72);
        jest.advanceTimersByTime(SETTLE);
        expect(video.paused).toBe(false);
        refuse(video);
        // Space on the black picture.
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: true,
        });
        play.mockClear();
        const n = asked.length;
        jest.advanceTimersByTime(RETRY[0]);
        expect(asked.slice(n)).toStrictEqual([`${RELAY}?start=72`]);
        expect(sourceOf(video)).toBe(`${RELAY}?start=72`);
        expect(play).not.toHaveBeenCalled();

        refuse(video);
        // Play while the next try waits.
        Object.defineProperty(video, 'paused', {
            configurable: true,
            writable: true,
            value: false,
        });
        const m = asked.length;
        jest.advanceTimersByTime(RETRY[1]);
        expect(asked.slice(m)).toStrictEqual([`${RELAY}?start=72`]);
        expect(sourceOf(video)).toBe(`${RELAY}?start=72`);
        expect(play).toHaveBeenCalledTimes(1);
        relay.destroy();
    });
});
