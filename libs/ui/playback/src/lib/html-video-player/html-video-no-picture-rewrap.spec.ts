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
    pictureNeedsRewrap,
    rememberNoPictureFilm,
} from './html-video-no-picture';

/**
 * 3R-DBZ-NAL-3-OCTETS, 3R-RELAIS-IMAGE-DBZ-REPRISE-VITE: Dragon Ball Z,
 * episode 1, resumed after a restart of Aurora, had its picture 12.2 s
 * after the click (the 1, 7 Dec 2026 at 18:52): 4.6 s of the file played
 * as it is, black, before the watch sent it to the converting relay. Its
 * provider's scan states `nal_length_size=3` — read in Aurora's exe, no
 * frame in 8 s copied, the first at 102 ms re-wrapped. Announced so, the
 * film goes to the relay before the file loads, its picture re-wrapped.
 */

const FILM = 'http://provider.example/series/u/p/1.mkv';
const REWRAPPED = 'http://127.0.0.1:5000/audio-relay/abc';
const CONVERTED = 'http://127.0.0.1:5000/audio-relay/def';

function createFilm() {
    const film = { frames: 0, bufferedTo: 0, currentTime: 0 };
    const video = document.createElement('video');
    const define = (name: string, get: () => unknown) =>
        Object.defineProperty(video, name, { configurable: true, get });
    define('videoWidth', () => 640);
    define('duration', () => 1417);
    define('paused', () => false);
    // A sound Chromium plays (Vorbis): the sound's own check leaves it.
    define('audioTracks', () => ({ length: 1 }));
    define('webkitVideoDecodedByteCount', () => 0);
    define('buffered', () => {
        const ranges: TimeRanges = {
            length: film.bufferedTo > 0 ? 1 : 0,
            start: () => 0,
            end: () => film.bufferedTo,
        };
        return ranges;
    });
    define('seeking', () => false);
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

const REWRAP_OPENED: AudioRelayOpenResult = {
    ok: true,
    token: 'abc',
    url: REWRAPPED,
};

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

async function settle(): Promise<void> {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

/** The episode handed to the player, resumed at 42 s. */
function startEpisode(
    videoNalLengthSize: number | null | undefined,
    bridge = createBridge(REWRAP_OPENED)
) {
    const { video, film } = createFilm();
    const onPictureFailed = jest.fn();
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => 42,
        onChange: jest.fn(),
        play: jest.fn(),
        bridge: () => bridge,
        onPictureFailed,
    });
    relay.attach();
    relay.watch({
        url: FILM,
        mimeType: 'video/x-matroska',
        ...(videoNalLengthSize !== undefined ? { videoNalLengthSize } : {}),
    });
    const opened = relay.openBeforeLoad();
    return { video, film, relay, bridge, onPictureFailed, opened };
}

beforeEach(() => jest.useFakeTimers());

afterEach(() => {
    jest.useRealTimers();
    forgetNoPictureFilms();
    forgetSoundlessFilms();
});

describe('pictureNeedsRewrap: the 3-byte NAL lengths only', () => {
    it.each([
        [3, true],
        [4, false],
        [2, false],
        [1, false],
        [null, false],
        [undefined, false],
    ])('%p → %p', (size, expected) => {
        expect(pictureNeedsRewrap(size)).toBe(expected);
    });
});

describe('HtmlVideoAudioRelay: a picture announced with 3-byte NAL lengths', () => {
    it('goes to the relay before the file loads, re-wrapped, at its resume second', async () => {
        const { video, bridge, opened } = startEpisode(3);
        await settle();

        expect(opened).toBe(true);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(bridge.openAudioRelay).toHaveBeenCalledWith({
            url: FILM,
            userAgent: null,
            referer: null,
            origin: null,
            rewrapVideo: true,
            startSeconds: 42,
        });
        expect(sourceOf(video)).toBe(`${REWRAPPED}?start=42`);
    });

    it.each([[4], [2], [null], [undefined]])(
        'loads a film announced with %p as it is, as before',
        async (size) => {
            const { bridge, opened } = startEpisode(size);
            await settle();

            expect(opened).toBe(false);
            expect(bridge.openAudioRelay).not.toHaveBeenCalled();
        }
    );

    it('converts, never re-wraps, a title seen without a picture this session', async () => {
        rememberNoPictureFilm(FILM);
        const { video, bridge, opened } = startEpisode(3, createBridge());
        await settle();

        expect(opened).toBe(true);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        const payload = bridge.openAudioRelay.mock.calls[0][0];
        expect(payload).toEqual(
            expect.objectContaining({ url: FILM, convertVideo: true })
        );
        expect(payload).not.toHaveProperty('rewrapVideo');
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=42`);
    });

    it('still watches the re-wrapped picture: none decoded, it converts it once', async () => {
        const { video, film, bridge } = startEpisode(3);
        await settle();
        expect(sourceOf(video)).toBe(`${REWRAPPED}?start=42`);

        // The relay's stream: its 0 is 42 s; it arrives, no frame comes.
        film.currentTime = 0;
        film.bufferedTo = 20;
        video.dispatchEvent(new Event('loadedmetadata'));
        jest.advanceTimersByTime(NO_PICTURE_POLL_MS + NO_PICTURE_GRACE_MS);
        await settle();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(bridge.openAudioRelay).toHaveBeenLastCalledWith(
            expect.objectContaining({ convertVideo: true })
        );
        expect(bridge.openAudioRelay.mock.calls[1][0]).not.toHaveProperty(
            'rewrapVideo'
        );
        expect(sourceOf(video)).toBe(`${CONVERTED}?start=42`);
    });

    it('leaves the re-wrapped picture once a frame comes', async () => {
        const { video, film, bridge } = startEpisode(3);
        await settle();

        film.currentTime = 0;
        film.bufferedTo = 20;
        film.frames = 1;
        video.dispatchEvent(new Event('loadedmetadata'));
        jest.advanceTimersByTime(30000);
        await settle();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${REWRAPPED}?start=42`);
    });

    it('refused, gives the file back at its second, with today’s notice', async () => {
        const { video, bridge, onPictureFailed } = startEpisode(
            3,
            createBridge({ ok: false, reason: 'unavailable' })
        );
        await settle();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(FILM);
        expect(onPictureFailed).toHaveBeenCalledTimes(1);
    });

    it('its ffmpeg failing, gives the file back with today’s notice', async () => {
        const { video, onPictureFailed } = startEpisode(3);
        await settle();

        video.lastElementChild?.dispatchEvent(new Event('error'));

        expect(onPictureFailed).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(FILM);
    });
});
