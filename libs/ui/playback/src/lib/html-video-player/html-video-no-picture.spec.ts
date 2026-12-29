import type { AudioRelayOpenResult } from '@iptvnator/shared/interfaces';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';
import {
    forgetNoPictureFilms,
    NO_PICTURE_GRACE_MS,
    NO_PICTURE_POLL_MS,
    noPictureNotice,
} from './html-video-no-picture';

/**
 * C367 C (3R-RELAIS-IMAGE, 3B-LECTURE-FIGEE-H264-BASELINE): Dragon Ball Z,
 * episode 1, stayed black at 0:00 for ever — Chromium's D3D11 decoder took
 * its H.264 Baseline picture and gave no frame back, without an error. The
 * film arriving and no frame decoded: the relay restarts it at the same
 * second with its picture converted, once, and the session remembers it.
 */

const FILM = 'http://provider.example/series/u/p/1.mkv';
const RELAY = 'http://127.0.0.1:5000/audio-relay/abc';
const CONVERTED = 'http://127.0.0.1:5000/audio-relay/def';

interface FilmState {
    /** Frames the element decoded (`getVideoPlaybackQuality`). */
    frames: number;
    /** The film buffered from `bufferedFrom` up to this second; 0: nothing. */
    bufferedTo: number;
    /** Where the buffered film starts (Chromium's estimate from bytes). */
    bufferedFrom: number;
    /** A seek running (`video.seeking`). */
    seeking: boolean;
    /** Bytes the picture's decoder took. */
    videoBytes: number;
    currentTime: number;
    /** 0: no picture at all (a radio). */
    width: number;
}

function createFilm(state: Partial<FilmState> = {}) {
    const film: FilmState = {
        frames: 0,
        bufferedTo: 0,
        bufferedFrom: 0,
        seeking: false,
        videoBytes: 0,
        currentTime: 0,
        width: 640,
        ...state,
    };
    const video = document.createElement('video');
    const define = (name: string, get: () => unknown) =>
        Object.defineProperty(video, name, { configurable: true, get });
    define('videoWidth', () => film.width);
    define('duration', () => 1320);
    define('paused', () => false);
    // A sound Chromium plays: the sound's own check leaves the film.
    define('audioTracks', () => ({ length: 1 }));
    define('webkitVideoDecodedByteCount', () => film.videoBytes);
    define('buffered', () => {
        const ranges: TimeRanges = {
            length: film.bufferedTo > 0 ? 1 : 0,
            start: () => film.bufferedFrom,
            end: () => film.bufferedTo,
        };
        return ranges;
    });
    define('seeking', () => film.seeking);
    Object.defineProperty(video, 'currentTime', {
        configurable: true,
        get: () => film.currentTime,
        set: (seconds: number) => {
            film.currentTime = seconds;
        },
    });
    video.getVideoPlaybackQuality = () => ({
        creationTime: 0,
        corruptedVideoFrames: 0,
        droppedVideoFrames: 0,
        totalVideoFrames: film.frames,
    });
    video.load = jest.fn();
    return { video, film };
}

function createBridge(...results: AudioRelayOpenResult[]): AudioRelayBridge & {
    openAudioRelay: jest.Mock;
    closeAudioRelay: jest.Mock;
} {
    const openAudioRelay = jest.fn();
    for (const result of results) openAudioRelay.mockResolvedValueOnce(result);
    openAudioRelay.mockResolvedValue({
        ok: true,
        token: 'def',
        url: CONVERTED,
    });
    return {
        openAudioRelay,
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
    };
}

function createRelay(
    video: HTMLVideoElement,
    bridge: AudioRelayBridge,
    startTime = 0
) {
    const onPictureFailed = jest.fn();
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => startTime,
        onChange: jest.fn(),
        play: jest.fn(),
        bridge: () => bridge,
        onPictureFailed,
    });
    relay.attach();
    return { relay, onPictureFailed };
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

/** The bridge's answer and what follows it. */
async function settle(): Promise<void> {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

/** A film started as it is, at `second` (the session put it there). */
function startFilm(
    state: Partial<FilmState>,
    second = 754,
    bridge = createBridge()
) {
    const { video, film } = createFilm({ currentTime: second, ...state });
    const { relay, onPictureFailed } = createRelay(video, bridge, second);
    relay.watch({ url: FILM, mimeType: 'video/x-matroska' });
    expect(relay.openBeforeLoad()).toBe(false);
    video.dispatchEvent(new Event('loadedmetadata'));
    return { video, film, relay, bridge, onPictureFailed };
}

beforeEach(() => jest.useFakeTimers());

afterEach(() => {
    jest.useRealTimers();
    forgetNoPictureFilms();
    forgetSoundlessFilms();
});

describe('HtmlVideoAudioRelay: a film that arrives without a picture', () => {
    it('restarts it once by the relay, picture converted, at the same second (octets reçus, aucune image à 4 s)', async () => {
        const { video, bridge } = startFilm({ bufferedTo: 790 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(4000);
        await settle();

        expect(openAudioRelay).toHaveBeenCalledTimes(1);
        expect(openAudioRelay).toHaveBeenCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
        expect(openAudioRelay).toHaveBeenCalledWith({
            url: FILM,
            userAgent: null,
            referer: null,
            origin: null,
            convertVideo: true,
            startSeconds: 754,
        });
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=754`);

        // One attempt: the converted relay's own load is never watched.
        video.dispatchEvent(new Event('loadedmetadata'));
        jest.advanceTimersByTime(30000);
        await settle();
        expect(openAudioRelay).toHaveBeenCalledTimes(1);
    });

    it('does not wait 4 s when the film is there and no frame came (Hugo, 7 Dec at 02:41: « si on peut être rapide »)', async () => {
        const { bridge } = startFilm({ bufferedTo: 790 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(NO_PICTURE_POLL_MS + NO_PICTURE_GRACE_MS);
        await settle();

        expect(NO_PICTURE_POLL_MS + NO_PICTURE_GRACE_MS).toBeLessThan(4000);
        expect(openAudioRelay).toHaveBeenCalledTimes(1);
        expect(openAudioRelay).toHaveBeenCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
    });

    it('also tells it from the bytes its decoder takes, nothing buffered', async () => {
        const { film, bridge } = startFilm({ bufferedTo: 0 });
        const openAudioRelay = bridge.openAudioRelay;
        for (let at = 0; at < 4000; at += NO_PICTURE_POLL_MS) {
            film.videoBytes += 40000;
            jest.advanceTimersByTime(NO_PICTURE_POLL_MS);
        }
        await settle();

        expect(openAudioRelay).toHaveBeenCalledTimes(1);
        expect(openAudioRelay).toHaveBeenCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
    });

    it('leaves a film whose picture is decoded', async () => {
        const { bridge } = startFilm({ bufferedTo: 790, frames: 25 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(30000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('leaves a film whose first frame comes late on a slow network', async () => {
        const { film, bridge } = startFilm({ bufferedTo: 0 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(3000);
        // Its first second at last, then its first frame.
        film.bufferedTo = 755.2;
        jest.advanceTimersByTime(1000);
        film.frames = 1;
        jest.advanceTimersByTime(30000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('leaves a film without a frame AND without bytes: the network, not the decoder', async () => {
        const { bridge } = startFilm({ bufferedTo: 0, videoBytes: 0 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(4000);
        jest.advanceTimersByTime(60000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    // 3R-RELAIS-IMAGE-DBZ-EP1-REPRISE (the 1, 7 Dec 2026 at 18:43): resumed
    // at 42 s after a restart, the seek never ended; Chromium put the data
    // it estimated from bytes at 46.5 s on, growing to 626 s, no frame.
    it('converts a resumed film whose seek never ends while its data arrives a few seconds past the asked second', async () => {
        const { video, bridge } = startFilm(
            { seeking: true, bufferedFrom: 46.5, bufferedTo: 71.9 },
            42
        );
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(NO_PICTURE_POLL_MS + NO_PICTURE_GRACE_MS);
        await settle();

        expect(openAudioRelay).toHaveBeenCalledTimes(1);
        expect(openAudioRelay).toHaveBeenCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=42`);
    });

    it('leaves a resumed film whose first frame comes as its seek data arrives slowly', async () => {
        const { film, bridge } = startFilm(
            { seeking: true, bufferedFrom: 46.5, bufferedTo: 0 },
            42
        );
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(3000);
        // Its first second at last, then its first frame: the seek ends.
        film.bufferedTo = 47.6;
        jest.advanceTimersByTime(2 * NO_PICTURE_POLL_MS);
        film.frames = 1;
        film.seeking = false;
        jest.advanceTimersByTime(30000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('also converts a film resumed deep in it, its data estimated far past the asked second', async () => {
        const { video, bridge } = startFilm(
            { seeking: true, bufferedFrom: 900, bufferedTo: 930 },
            754
        );
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(NO_PICTURE_POLL_MS + NO_PICTURE_GRACE_MS);
        await settle();

        expect(openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=754`);
    });

    it('leaves a resumed film whose seek data has not come yet', async () => {
        const { bridge } = startFilm(
            { seeking: true, bufferedFrom: 46.5, bufferedTo: 0 },
            42
        );
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(60000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('takes data past the current second only during a seek', async () => {
        const { bridge } = startFilm(
            { seeking: false, bufferedFrom: 46.5, bufferedTo: 71.9 },
            42
        );
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(30000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('never restarts a stream without a picture (a radio, a sound alone)', async () => {
        const { bridge } = startFilm({ bufferedTo: 790, width: 0 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(30000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('stops when the playback is left before 4 s', async () => {
        const { relay, bridge } = startFilm({ bufferedTo: 790 });
        const openAudioRelay = bridge.openAudioRelay;

        jest.advanceTimersByTime(NO_PICTURE_POLL_MS);
        relay.destroy();
        jest.advanceTimersByTime(30000);
        await settle();

        expect(openAudioRelay).not.toHaveBeenCalled();
    });

    it('closes the converted relay of a playback left while it opened', async () => {
        let answer: (result: AudioRelayOpenResult) => void = () => undefined;
        const bridge = createBridge();
        bridge.openAudioRelay.mockReturnValueOnce(
            new Promise<AudioRelayOpenResult>((resolve) => (answer = resolve))
        );
        const { video, relay } = startFilm({ bufferedTo: 790 }, 754, bridge);

        jest.advanceTimersByTime(4000);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        relay.destroy();
        answer({ ok: true, token: 'def', url: CONVERTED });
        await settle();

        // Its ffmpeg never runs: the element never asks for the stream.
        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('def');
        expect(sourceOf(video)).toBeUndefined();
    });

    it('gives the film back with today’s notice when ffmpeg is missing, once', async () => {
        const bridge = createBridge({ ok: false, reason: 'unavailable' });
        const { video, onPictureFailed } = startFilm(
            { bufferedTo: 790 },
            754,
            bridge
        );

        jest.advanceTimersByTime(4000);
        await settle();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(onPictureFailed).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(FILM);
        // The film given back is never watched again: no loop.
        video.dispatchEvent(new Event('loadedmetadata'));
        jest.advanceTimersByTime(60000);
        await settle();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(onPictureFailed).toHaveBeenCalledTimes(1);
    });

    it('gives the film back with today’s notice when the converting ffmpeg fails', async () => {
        const { video, bridge, onPictureFailed } = startFilm({
            bufferedTo: 790,
        });

        jest.advanceTimersByTime(4000);
        await settle();
        video.lastElementChild?.dispatchEvent(new Event('error'));

        expect(onPictureFailed).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(FILM);
        video.dispatchEvent(new Event('loadedmetadata'));
        jest.advanceTimersByTime(60000);
        await settle();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
    });

    it('opens the same title, reopened this session, converted at once', async () => {
        const first = startFilm({ bufferedTo: 790 });
        jest.advanceTimersByTime(4000);
        await settle();
        expect(first.bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        first.relay.destroy();

        const { video } = createFilm();
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge, 0);
        relay.watch({ url: FILM, mimeType: 'video/x-matroska' });
        expect(relay.openBeforeLoad()).toBe(true);
        await settle();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(bridge.openAudioRelay).toHaveBeenCalledWith(
            expect.objectContaining({ url: FILM, convertVideo: true })
        );
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=0`);
    });

    it('never converts another title on that memory', async () => {
        const first = startFilm({ bufferedTo: 790 });
        jest.advanceTimersByTime(4000);
        await settle();
        first.relay.destroy();

        const { video } = createFilm();
        const { relay } = createRelay(video, createBridge(), 0);
        relay.watch({ url: `${FILM}?other`, mimeType: 'video/x-matroska' });
        expect(relay.openBeforeLoad()).toBe(false);
    });

    it('keeps the sound converted and adds the picture when the sound’s relay already plays it', async () => {
        const bridge = createBridge({ ok: true, token: 'abc', url: RELAY });
        const { video, film } = createFilm({
            currentTime: 300,
            bufferedTo: 0,
        });
        // No sound Chromium plays: the sound's relay takes the film.
        Object.defineProperty(video, 'audioTracks', {
            configurable: true,
            value: { length: 0 },
        });
        const { relay } = createRelay(video, bridge, 0);
        relay.watch({ url: FILM, mimeType: 'video/x-matroska' });
        video.dispatchEvent(new Event('loadedmetadata'));
        await settle();
        expect(sourceOf(video)).toBe(`${RELAY}?start=300`);
        expect(bridge.openAudioRelay).toHaveBeenLastCalledWith(
            expect.not.objectContaining({ convertVideo: true })
        );

        // The relay's stream: its 0 is the film's 300 s; it arrives, black.
        film.currentTime = 0;
        film.bufferedTo = 30;
        video.dispatchEvent(new Event('loadedmetadata'));
        jest.advanceTimersByTime(4000);
        await settle();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(bridge.openAudioRelay).toHaveBeenLastCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=300`);
        expect(relay.timeline()).toEqual({
            offsetSeconds: 300,
            durationSeconds: 1320,
        });
    });
});

describe('noPictureNotice', () => {
    it('is today’s « could not decode » notice, no new text', () => {
        expect(noPictureNotice(FILM)).toMatchObject({
            code: 'media-decode-error',
        });
    });
});
