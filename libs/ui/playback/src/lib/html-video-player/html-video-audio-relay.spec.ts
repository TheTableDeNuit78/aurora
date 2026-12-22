import type {
    AudioRelayOpenResult,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import {
    FILM_SUBTITLES_READ_INTERVAL_MS,
    isRetiredFilmSubtitleTrack,
} from '../web-video-support/web-video-film-subtitles';
import {
    AUDIO_RELAY_SILENCE_SECONDS,
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
    readAudioRelayBridge,
} from './html-video-audio-relay';

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';

function createVideo(
    options: { audioTracks?: number | null; duration?: number } = {}
) {
    const video = document.createElement('video');
    const audioTracks =
        options.audioTracks === undefined ? 0 : options.audioTracks;
    // null: Chromium without the AudioVideoTracks feature, where the property
    // is missing (jsdom has an always-empty list of its own).
    Object.defineProperty(video, 'audioTracks', {
        configurable: true,
        value: audioTracks === null ? undefined : { length: audioTracks },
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

function createBridge(
    result: AudioRelayOpenResult = {
        ok: true,
        token: 'abc',
        url: RELAY,
    }
) {
    const bridge = {
        openAudioRelay: jest.fn().mockResolvedValue(result),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
    } satisfies AudioRelayBridge;
    return bridge;
}

function createRelay(
    video: HTMLVideoElement,
    bridge: AudioRelayBridge | null,
    startTime = 0
) {
    const onChange = jest.fn();
    const play = jest.fn();
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => startTime,
        onChange,
        play,
        bridge: () => bridge,
    });
    relay.attach();
    return { relay, onChange, play };
}

const flush = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('HtmlVideoAudioRelay', () => {
    it('hands a film with no audio track Chromium can decode to the relay, at its resume point', async () => {
        const { video, load } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay, onChange, play } = createRelay(video, bridge, 600);

        relay.watch({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: '',
            origin: null,
        });
        video.currentTime = 600;
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledWith({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
        });
        expect(sourceOf(video)).toBe(`${RELAY}?start=600`);
        expect(video.querySelector('source')?.getAttribute('type')).toBe(
            'video/mp4'
        );
        expect(load).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalled();
        expect(relay.timeline()).toEqual({
            offsetSeconds: 600,
            durationSeconds: 5400,
        });
    });

    it('uses the resume point even when the session has not moved the element yet', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge, 1234.5);

        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        expect(sourceOf(video)).toBe(`${RELAY}?start=1234.5`);
    });

    it('leaves a film whose sound Chromium decodes alone', async () => {
        const { video, load } = createVideo({ audioTracks: 1 });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge);

        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        video.currentTime = 10;
        video.dispatchEvent(new Event('timeupdate'));
        await flush();

        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
        expect(load).not.toHaveBeenCalled();
        expect(relay.timeline()).toBeNull();
    });

    it('does nothing without a source to watch or without the Electron bridge', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        createRelay(video, bridge);
        video.dispatchEvent(new Event('loadedmetadata'));

        const { video: web } = createVideo({ audioTracks: 0 });
        const { relay } = createRelay(web, null);
        relay.watch({ url: FILM });
        web.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
        expect(relay.timeline()).toBeNull();
    });

    it('without audioTracks, steps in after 3 s of picture without a byte of sound', async () => {
        const { video } = createVideo({ audioTracks: null });
        Object.defineProperty(video, 'webkitAudioDecodedByteCount', {
            configurable: true,
            value: 0,
        });
        Object.defineProperty(video, 'webkitVideoDecodedByteCount', {
            configurable: true,
            value: 812_000,
        });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge, 0);

        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        video.currentTime = AUDIO_RELAY_SILENCE_SECONDS - 0.5;
        video.dispatchEvent(new Event('timeupdate'));
        await flush();
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();

        video.currentTime = AUDIO_RELAY_SILENCE_SECONDS + 0.2;
        video.dispatchEvent(new Event('timeupdate'));
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=3.2`);
    });

    it('without audioTracks, leaves a film that decodes sound alone', async () => {
        const { video } = createVideo({ audioTracks: null });
        Object.defineProperty(video, 'webkitAudioDecodedByteCount', {
            configurable: true,
            value: 43_591,
        });
        Object.defineProperty(video, 'webkitVideoDecodedByteCount', {
            configurable: true,
            value: 812_000,
        });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge);

        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        video.currentTime = 5;
        video.dispatchEvent(new Event('timeupdate'));
        await flush();

        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
    });

    it('jumps by restarting the relay at the film second, keeping pause and speed', async () => {
        const { video, load } = createVideo({ audioTracks: 0, duration: 5400 });
        const bridge = createBridge();
        const { relay, play } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        video.playbackRate = 1.5;
        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: true,
        });
        play.mockClear();

        expect(relay.seek(1800)).toBe(true);

        expect(sourceOf(video)).toBe(`${RELAY}?start=1800`);
        expect(load).toHaveBeenCalledTimes(2);
        expect(video.playbackRate).toBe(1.5);
        expect(play).not.toHaveBeenCalled();
        expect(relay.timeline()?.offsetSeconds).toBe(1800);

        relay.seek(99_999);
        expect(relay.timeline()?.offsetSeconds).toBe(5399);
        relay.seek(-30);
        expect(relay.timeline()?.offsetSeconds).toBe(0);
    });

    it('answers false to a jump when it is not relaying', () => {
        const { video } = createVideo({ audioTracks: 1 });
        const { relay } = createRelay(video, createBridge());

        expect(relay.seek(10)).toBe(false);
    });

    it('closes the relay when another film starts, and opens one relay per film only', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        // The relay's own stream has a sound: no second relay for it.
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);

        relay.reset();
        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(relay.timeline()).toBeNull();
    });

    it('closes a relay that opened after its film was left', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        let release: (value: AudioRelayOpenResult) => void = () => undefined;
        const bridge = createBridge();
        bridge.openAudioRelay.mockReturnValue(
            new Promise<AudioRelayOpenResult>((resolve) => {
                release = resolve;
            })
        );
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));

        relay.watch({ url: 'http://panel.example/movie/u/p/43.mp4' });
        release({ ok: true, token: 'late', url: RELAY });
        await flush();

        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('late');
        expect(sourceOf(video)).toBeUndefined();
        expect(relay.timeline()).toBeNull();
    });

    it('keeps the film as it was when this build has no relay', async () => {
        const { video, load } = createVideo({ audioTracks: 0 });
        const bridge = createBridge({ ok: false, reason: 'unavailable' });
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        expect(load).not.toHaveBeenCalled();
        expect(relay.timeline()).toBeNull();
    });

    it('goes back to the film as it was, at the reached second, when the relay fails', async () => {
        const { video, load } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay, play } = createRelay(video, bridge, 600);
        relay.watch({ url: FILM, mimeType: undefined });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        video.currentTime = 4;

        // As Chromium does: on the <source>, not on the element.
        video.querySelector('source')?.dispatchEvent(new Event('error'));

        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(sourceOf(video)).toBe(FILM);
        expect(load).toHaveBeenCalledTimes(2);
        expect(play).toHaveBeenCalledTimes(2);
        expect(relay.timeline()).toBeNull();

        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        expect(video.currentTime).toBe(604);
        // No second try on the same film.
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
    });

    it('goes back to the film as well when the relayed stream breaks while playing', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge, 600);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        video.dispatchEvent(new Event('error'));

        expect(sourceOf(video)).toBe(FILM);
        expect(relay.timeline()).toBeNull();
    });

    it('ignores the error of a relay <source> a jump already replaced', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        const before = video.querySelector('source');

        relay.seek(120);
        before?.dispatchEvent(new Event('error'));

        expect(sourceOf(video)).toBe(`${RELAY}?start=120`);
        expect(relay.timeline()).toEqual({
            offsetSeconds: 120,
            durationSeconds: 5400,
        });
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
    });

    it('closes the relay and lets go of the element when destroyed', async () => {
        const { video } = createVideo({ audioTracks: 0 });
        const bridge = createBridge();
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        relay.destroy();
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
    });
});

describe('readAudioRelayBridge', () => {
    const original = (window as { electron?: unknown }).electron;
    afterEach(() => {
        (window as { electron?: unknown }).electron = original;
    });

    it('is null on the web build and with a preload that has no relay', () => {
        (window as { electron?: unknown }).electron = undefined;
        expect(readAudioRelayBridge()).toBeNull();
        (window as { electron?: unknown }).electron = {
            openAudioRelay: jest.fn(),
        };
        expect(readAudioRelayBridge()).toBeNull();
    });

    it('calls the preload with its own receiver', async () => {
        const api = {
            openAudioRelay: jest.fn(function (this: unknown) {
                return Promise.resolve({
                    ok: true,
                    token: 't',
                    url: RELAY,
                    self: this,
                });
            }),
            closeAudioRelay: jest.fn().mockResolvedValue(undefined),
        };
        (window as { electron?: unknown }).electron = api;

        const result = (await readAudioRelayBridge()?.openAudioRelay({
            url: FILM,
        })) as unknown as { self: unknown };

        expect(result.self).toBe(api);
    });
});

describe('HtmlVideoAudioRelay film subtitles', () => {
    class FakeVTTCue {
        constructor(
            public startTime: number,
            public endTime: number,
            public text: string
        ) {}
    }

    class FakeTextTrack {
        kind = 'subtitles';
        mode: TextTrackMode = 'hidden';
        readonly added: FakeVTTCue[] = [];

        constructor(
            public label: string,
            public language: string
        ) {}

        addCue(cue: FakeVTTCue): void {
            this.added.push(cue);
        }

        removeCue(cue: FakeVTTCue): void {
            const index = this.added.indexOf(cue);
            if (index >= 0) {
                this.added.splice(index, 1);
            }
        }
    }

    const FRENCH: AudioRelaySubtitlesUpdate = {
        tracks: [{ index: 0, language: 'fre', title: '' }],
        cues: [
            { track: 0, startSeconds: 601, endSeconds: 603, text: 'Bonjour' },
            { track: 0, startSeconds: 640, endSeconds: 642, text: 'Encore' },
        ],
        next: 2,
    };

    function createSubtitleBridge(
        update: AudioRelaySubtitlesUpdate = { tracks: [], cues: [], next: 0 }
    ) {
        const bridge = {
            ...createBridge(),
            readAudioRelaySubtitles: jest
                .fn<
                    Promise<AudioRelaySubtitlesUpdate | null>,
                    [string, number]
                >()
                .mockResolvedValue(update),
        } satisfies AudioRelayBridge;
        return bridge;
    }

    /** A film the relay takes, on an element that can carry text tracks. */
    async function relayFilm(bridge: AudioRelayBridge, startTime = 0) {
        const { video } = createVideo({ audioTracks: 0 });
        const addTextTrack = jest.fn(
            (_kind: string, label: string, language: string) =>
                new FakeTextTrack(label, language)
        );
        Object.defineProperty(video, 'addTextTrack', {
            configurable: true,
            value: addTextTrack,
        });
        const created = createRelay(video, bridge, startTime);
        created.relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        await flush();
        return { ...created, video, addTextTrack };
    }

    function cueTimes(track: FakeTextTrack | undefined): number[][] {
        return (track?.added ?? []).map((cue) => [cue.startTime, cue.endTime]);
    }

    beforeEach(() => {
        jest.useFakeTimers();
        (globalThis as { VTTCue?: unknown }).VTTCue = FakeVTTCue;
    });

    afterEach(() => {
        jest.useRealTimers();
        delete (globalThis as { VTTCue?: unknown }).VTTCue;
    });

    it('starts reading the film subtitles with its token when it takes the film', async () => {
        const bridge = createSubtitleBridge();
        const { relay } = await relayFilm(bridge);

        expect(bridge.readAudioRelaySubtitles).toHaveBeenCalledWith('abc', 0);
        relay.destroy();
    });

    it('puts each line at the film second minus the relay start, and again after a jump', async () => {
        const bridge = createSubtitleBridge(FRENCH);
        const { relay, addTextTrack } = await relayFilm(bridge, 600);
        const french = addTextTrack.mock.results[0]?.value as FakeTextTrack;

        expect(addTextTrack).toHaveBeenCalledTimes(1);
        expect(addTextTrack.mock.calls[0]?.[2]).toBe('fr');
        expect(cueTimes(french)).toEqual([
            [1, 3],
            [40, 42],
        ]);

        relay.seek(630);
        expect(cueTimes(french)).toEqual([[10, 12]]);
        relay.seek(0);
        expect(cueTimes(french)).toEqual([
            [601, 603],
            [640, 642],
        ]);
        relay.destroy();
    });

    type StopRelay = (
        relay: HtmlVideoAudioRelay,
        video: HTMLVideoElement
    ) => void;
    const stops: Array<[string, StopRelay]> = [
        ['reset', (relay) => relay.reset()],
        ['destroy', (relay) => relay.destroy()],
        ['another film', (relay) => relay.watch({ url: `${FILM}?2` })],
        [
            'a broken relay stream',
            (_relay, video) => video.dispatchEvent(new Event('error')),
        ],
    ];

    it.each(stops)(
        'stops reading and lets the film tracks go on %s',
        async (_name, stop) => {
            const bridge = createSubtitleBridge(FRENCH);
            const { relay, video, addTextTrack } = await relayFilm(bridge, 600);
            const french = addTextTrack.mock.results[0]?.value as FakeTextTrack;

            stop(relay, video);
            expect(relay.isActive).toBe(false);
            expect(french.mode).toBe('disabled');
            expect(cueTimes(french)).toEqual([]);
            expect(
                isRetiredFilmSubtitleTrack(french as unknown as TextTrack)
            ).toBe(true);
            jest.advanceTimersByTime(5 * FILM_SUBTITLES_READ_INTERVAL_MS);
            await flush();
            expect(bridge.readAudioRelaySubtitles).toHaveBeenCalledTimes(1);
            relay.destroy();
        }
    );

    it('relays a film just the same with a bridge that cannot read subtitles', async () => {
        const bridge = createBridge();
        const { relay, video, addTextTrack } = await relayFilm(bridge, 600);

        expect(relay.isActive).toBe(true);
        expect(sourceOf(video)).toBe(`${RELAY}?start=600`);
        jest.advanceTimersByTime(5 * FILM_SUBTITLES_READ_INTERVAL_MS);
        await flush();
        expect(relay.seek(700)).toBe(true);
        expect(() => relay.reset()).not.toThrow();
        expect(addTextTrack).not.toHaveBeenCalled();
    });
});

describe('readAudioRelayBridge film subtitles', () => {
    const original = (window as { electron?: unknown }).electron;
    afterEach(() => {
        (window as { electron?: unknown }).electron = original;
    });

    it('reads the film subtitles through the preload with its own receiver, and has no read in an older preload', async () => {
        const api = {
            openAudioRelay: jest.fn(),
            closeAudioRelay: jest.fn(),
            readAudioRelaySubtitles: jest.fn(function (this: unknown) {
                return Promise.resolve({
                    tracks: null,
                    cues: [],
                    next: 0,
                    self: this,
                });
            }),
        };
        (window as { electron?: unknown }).electron = api;

        const result = (await readAudioRelayBridge()?.readAudioRelaySubtitles?.(
            't',
            3
        )) as unknown as { self: unknown };

        expect(api.readAudioRelaySubtitles).toHaveBeenCalledWith('t', 3);
        expect(result.self).toBe(api);

        (window as { electron?: unknown }).electron = {
            openAudioRelay: jest.fn(),
            closeAudioRelay: jest.fn(),
        };
        const older = readAudioRelayBridge();
        expect(older).not.toBeNull();
        expect(older?.readAudioRelaySubtitles).toBeUndefined();
    });
});
