import {
    type AudioRelayOpenResult,
    type AudioRelaySubtitlesUpdate,
    relayStartName,
} from '@iptvnator/shared/interfaces';
import {
    FILM_SUBTITLES_READ_INTERVAL_MS,
    isRetiredFilmSubtitleTrack,
} from '../web-video-support/web-video-film-subtitles';
import { setNativeVideoSource } from '../web-video-support/web-video-native-source.util';
import {
    AUDIO_RELAY_SILENCE_SECONDS,
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
    readAudioRelayBridge,
} from './html-video-audio-relay';
import { AUDIO_RELAY_JUMP_SETTLE_MS } from './html-video-audio-relay-jumps';
import {
    announcedSoundIsDropped,
    forgetSoundlessFilms,
    isSoundlessFilm,
    rememberSoundlessFilm,
    SOUNDLESS_FILMS_KEPT,
    soundToKeep,
} from './html-video-audio-relay-sound';

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';

// The session's memory of soundless films is the module's: each test that
// relays FILM by its metadata would send the next ones before the load.
afterEach(() => forgetSoundlessFilms());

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
            startSeconds: 600,
        });
        expect(sourceOf(video)).toBe(`${RELAY}?start=600`);
        expect(video.querySelector('source')?.getAttribute('type')).toBe(
            'video/mp4'
        );
        // 3R-FILM-SANS-SON-UN-DEPART: emptied at the metadata, then the relay.
        expect(load).toHaveBeenCalledTimes(2);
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
        // The emptying, the relay, the jump.
        expect(load).toHaveBeenCalledTimes(3);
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

        // Emptied at the metadata (the answer comes after), then given back.
        expect(sourceOf(video)).toBe(FILM);
        expect(load).toHaveBeenCalledTimes(2);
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
        // The emptying, the relay, the film given back.
        expect(load).toHaveBeenCalledTimes(3);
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

describe('HtmlVideoAudioRelay, the sound the provider announces (C329 a)', () => {
    const relayed = (durationSeconds?: number) =>
        createBridge({
            ok: true,
            token: 'abc',
            url: RELAY,
            ...(durationSeconds ? { durationSeconds } : {}),
        });

    it('opens the relay before the file loads: the film of before stops, the sound is there from the first frame', async () => {
        const { video, load } = createVideo({ audioTracks: null });
        const bridge = relayed(2712);
        const { relay, play } = createRelay(video, bridge, 600);
        video.appendChild(document.createElement('source'));

        relay.watch({ url: FILM, userAgent: 'VLC/3.0', audioCodec: 'eac3' });
        expect(relay.openBeforeLoad()).toBe(true);

        // Emptied at once, before the bridge answers.
        expect(sourceOf(video)).toBeUndefined();
        expect(load).toHaveBeenCalledTimes(1);
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledWith({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
            startSeconds: 600,
        });
        expect(sourceOf(video)).toBe(`${RELAY}?start=600`);
        expect(load).toHaveBeenCalledTimes(2);
        expect(play).toHaveBeenCalledTimes(1);
        // Its length is the relay's: the element's is the last film's.
        expect(relay.timeline()).toEqual({
            offsetSeconds: 600,
            durationSeconds: 2712,
        });
    });

    it.each([
        ['refuses', () => createBridge({ ok: false, reason: 'no-audio' })],
        [
            'throws',
            () => ({
                openAudioRelay: jest.fn().mockRejectedValue(new Error('gone')),
                closeAudioRelay: jest.fn().mockResolvedValue(undefined),
            }),
        ],
    ])(
        'loads the file as it is when the relay %s, and tries no second time',
        async (_label, makeBridge) => {
            const { video, load } = createVideo({ audioTracks: 0 });
            const bridge = makeBridge();
            const { relay, play } = createRelay(video, bridge, 600);

            relay.watch({
                url: FILM,
                mimeType: 'video/mp4',
                audioCodec: 'ac3',
            });
            expect(relay.openBeforeLoad()).toBe(true);
            await flush();

            expect(sourceOf(video)).toBe(FILM);
            expect(load).toHaveBeenCalledTimes(2);
            expect(play).toHaveBeenCalledTimes(1);
            expect(relay.timeline()).toBeNull();
            video.dispatchEvent(new Event('loadedmetadata'));
            await flush();
            expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
            // Given back at its resume second (the session does it too).
            expect(video.currentTime).toBe(600);
        }
    );

    it.each([
        ['a sound every browser plays', 'aac', ''],
        ['no announced sound', null, ''],
        ['a browser that plays it (an iPhone)', 'eac3', 'probably'],
    ])('loads the file itself with %s', (_label, audioCodec, canPlay) => {
        const { video, load } = createVideo({ audioTracks: 0 });
        video.canPlayType = jest.fn().mockReturnValue(canPlay);
        const bridge = relayed();
        const { relay } = createRelay(video, bridge);

        relay.watch({ url: FILM, audioCodec });

        expect(relay.openBeforeLoad()).toBe(false);
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
        expect(load).not.toHaveBeenCalled();
    });

    it('loads the file itself without a relay (a browser with no server)', () => {
        const { video } = createVideo();
        const { relay } = createRelay(video, null);

        relay.watch({ url: FILM, audioCodec: 'dts' });

        expect(relay.openBeforeLoad()).toBe(false);
    });

    it('closes a relay that opened after its film was left, and loads nothing of it', async () => {
        const { video, load } = createVideo();
        let answer: (result: AudioRelayOpenResult) => void = () => undefined;
        const bridge = {
            openAudioRelay: jest.fn(
                () =>
                    new Promise<AudioRelayOpenResult>(
                        (resolve) => (answer = resolve)
                    )
            ),
            closeAudioRelay: jest.fn().mockResolvedValue(undefined),
        };
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM, audioCodec: 'eac3' });
        relay.openBeforeLoad();

        relay.watch({ url: 'http://panel.example/movie/u/p/43.mp4' });
        answer({ ok: true, token: 'late', url: RELAY });
        await flush();

        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('late');
        expect(sourceOf(video)).toBeUndefined();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['EAC3 ', true],
        ['e-ac-3', true],
        ['E-AC3', true],
        ['ac3', true],
        ['dts', true],
        ['truehd', true],
        ['aac', false],
        ['mp3', false],
        [undefined, false],
    ])('reads the announced sound %p as dropped: %p', (codec, dropped) => {
        expect(announcedSoundIsDropped(codec, createVideo().video)).toBe(
            dropped
        );
    });
});

describe('HtmlVideoAudioRelay, a film that does not announce its sound (3R-FILM-SANS-SON-UN-DEPART)', () => {
    /**
     * The browser's load(): the element's second and length go back to 0
     * and NaN — what the relay reads after it is no longer the film's.
     */
    function browserLoad(video: HTMLVideoElement, load: jest.Mock): void {
        load.mockImplementation(() => {
            video.currentTime = 0;
            Object.defineProperty(video, 'duration', {
                configurable: true,
                writable: true,
                value: Number.NaN,
            });
        });
    }

    /** A bridge whose answer the test gives by hand. */
    function pendingBridge() {
        let answer: (result: AudioRelayOpenResult) => void = () => undefined;
        const bridge = createBridge();
        bridge.openAudioRelay.mockReturnValue(
            new Promise<AudioRelayOpenResult>((resolve) => {
                answer = resolve;
            })
        );
        return {
            bridge,
            answer: (result: AudioRelayOpenResult) => answer(result),
        };
    }

    /**
     * The film played as it is, as the player gives it, reaches its
     * metadata — the session already put it at its resume second.
     */
    function startFilm(
        bridge: AudioRelayBridge | null,
        audioTracks: number | null = 0
    ) {
        const { video, load } = createVideo({ audioTracks });
        browserLoad(video, load);
        setNativeVideoSource(video, FILM, 'video/x-matroska');
        const created = createRelay(video, bridge, 600);
        created.relay.watch({ url: FILM });
        video.currentTime = 600;
        video.dispatchEvent(new Event('loadedmetadata'));
        return { ...created, video, load };
    }

    const RELAYED: AudioRelayOpenResult = {
        ok: true,
        token: 'abc',
        url: RELAY,
    };

    it('A. empties the element at once, then starts the relay at the resume second', async () => {
        const { bridge, answer } = pendingBridge();
        const { relay, video, load, play } = startFilm(bridge);
        await flush();

        // The direct lets go of its connection before the bridge answers.
        expect(sourceOf(video)).toBeUndefined();
        expect(load).toHaveBeenCalledTimes(1);
        expect(play).not.toHaveBeenCalled();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);

        answer(RELAYED);
        await flush();

        expect(sourceOf(video)).toBe(`${RELAY}?start=600`);
        expect(load).toHaveBeenCalledTimes(2);
        expect(play).toHaveBeenCalledTimes(1);
        // The length the element read before it was emptied.
        expect(relay.timeline()).toEqual({
            offsetSeconds: 600,
            durationSeconds: 5400,
        });
        relay.destroy();
    });

    it.each([
        ['refuses', () => createBridge({ ok: false, reason: 'no-audio' })],
        [
            'throws',
            () => ({
                openAudioRelay: jest.fn().mockRejectedValue(new Error('gone')),
                closeAudioRelay: jest.fn().mockResolvedValue(undefined),
            }),
        ],
    ])(
        'B. gives the film back at its resume second when the relay %s, and plays it',
        async (_label, makeBridge) => {
            const bridge = makeBridge();
            const { relay, video, load, play } = startFilm(bridge);
            await flush();

            expect(sourceOf(video)).toBe(FILM);
            expect(load).toHaveBeenCalledTimes(2);
            expect(play).toHaveBeenCalledTimes(1);
            expect(relay.timeline()).toBeNull();

            video.dispatchEvent(new Event('loadedmetadata'));
            await flush();
            expect(video.currentTime).toBe(600);
            // One relay per film.
            expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
            relay.destroy();
        }
    );

    it('B. gives the film back without a second jump when the session already put it at its second', async () => {
        const { video, load } = createVideo({ audioTracks: 0 });
        browserLoad(video, load);
        const writes: number[] = [];
        let time = 0;
        Object.defineProperty(video, 'currentTime', {
            configurable: true,
            get: () => time,
            set: (value: number) => {
                writes.push(value);
                time = value;
            },
        });
        // The session listens before the relay (the player attaches it first).
        video.addEventListener('loadedmetadata', () => {
            video.currentTime = 600;
        });
        const bridge = createBridge({ ok: false, reason: 'no-audio' });
        const { relay } = createRelay(video, bridge, 600);
        setNativeVideoSource(video, FILM);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();
        expect(sourceOf(video)).toBe(FILM);

        writes.length = 0;
        video.dispatchEvent(new Event('loadedmetadata'));
        expect(writes).toEqual([600]);
        relay.destroy();
    });

    it('C. starts that film by the relay at once for the rest of the session, and no other', async () => {
        const { bridge, answer } = pendingBridge();
        const { relay } = startFilm(bridge);
        answer(RELAYED);
        await flush();
        expect(relay.isActive).toBe(true);

        relay.reset();
        relay.watch({ url: FILM });
        expect(relay.openBeforeLoad()).toBe(true);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);

        relay.reset();
        relay.watch({ url: 'http://panel.example/movie/u/p/43.mkv' });
        expect(relay.openBeforeLoad()).toBe(false);
        // In memory only: the film's URL carries the account's password.
        expect(localStorage.length).toBe(0);
        relay.destroy();
    });

    it('C. remembers a film the relay took after 3 s of silence (no audioTracks) as well', async () => {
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
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        video.currentTime = AUDIO_RELAY_SILENCE_SECONDS + 0.2;
        video.dispatchEvent(new Event('timeupdate'));
        await flush();
        expect(relay.isActive).toBe(true);

        relay.reset();
        relay.watch({ url: FILM });
        expect(relay.openBeforeLoad()).toBe(true);
        relay.destroy();
    });

    it(`C. keeps the last ${SOUNDLESS_FILMS_KEPT} films, the oldest forgotten`, () => {
        const film = (id: number) => `http://panel.example/movie/u/p/${id}.mkv`;
        for (let id = 0; id <= SOUNDLESS_FILMS_KEPT; id += 1) {
            rememberSoundlessFilm(film(id));
        }

        expect(isSoundlessFilm(film(0))).toBe(false);
        expect(isSoundlessFilm(film(1))).toBe(true);
        expect(isSoundlessFilm(film(SOUNDLESS_FILMS_KEPT))).toBe(true);

        // Seen again, a film is the newest: the next one forgets another.
        rememberSoundlessFilm(film(1));
        rememberSoundlessFilm(film(SOUNDLESS_FILMS_KEPT + 1));
        expect(isSoundlessFilm(film(1))).toBe(true);
        expect(isSoundlessFilm(film(2))).toBe(false);
    });

    // 5-FILM-SON-RETENU-APRES-FERMETURE: the app closed, the session's memory
    // is gone; the film's row brings the sound the relay read.
    it('C. tells the sound the relay read, and starts by the relay at once with it after a restart', async () => {
        const { bridge, answer } = pendingBridge();
        const { relay } = startFilm(bridge);
        answer({ ...RELAYED, audioCodecs: ['ac3', 'dts'] });
        await flush();
        expect(relay.timeline()).toEqual({
            offsetSeconds: 600,
            durationSeconds: 5400,
            audioCodec: 'ac3',
        });
        relay.destroy();
        forgetSoundlessFilms();

        const { video } = createVideo();
        const again = createRelay(video, createBridge(), 600).relay;
        again.watch({ url: FILM });
        expect(again.openBeforeLoad()).toBe(false);
        again.watch({ url: FILM, audioCodec: 'ac3' });
        expect(again.openBeforeLoad()).toBe(true);
        again.destroy();
    });

    it.each([
        // Found soundless by the element: none plays, whatever is listed.
        ['soundless', undefined, ['mp2', 'ac3'], 'ac3'],
        ['soundless', undefined, ['mp2'], undefined],
        // Sent by its row, another day: kept while the file has it, else
        // what the file has now.
        ['sent by its row', 'ac3', ['mp2', 'ac3'], 'ac3'],
        ['sent by its row', 'ac3', ['aac'], 'aac'],
        // Relayed for its subtitles or a language: it starts as it is.
        ['played as it is', undefined, ['ac3', 'aac'], 'aac'],
        ['played as it is', 'aac', ['dts', 'ac3'], 'dts'],
        ['played as it is', undefined, [], undefined],
        ['played as it is', undefined, undefined, undefined],
    ])(
        'C. keeps the sound that decides the next start (%s, known %p, read %p)',
        (how, audioCodec, codecs, kept) => {
            if (how === 'soundless') rememberSoundlessFilm(FILM);
            expect(
                soundToKeep(
                    { url: FILM, audioCodec },
                    createVideo().video,
                    codecs
                )
            ).toEqual(kept ? { audioCodec: kept } : {});
        }
    );

    it('C. does not remember a film relayed for its subtitles (its sound plays)', async () => {
        const bridge = {
            ...createBridge(),
            readAudioRelaySubtitles: jest
                .fn<
                    Promise<AudioRelaySubtitlesUpdate | null>,
                    [string, number]
                >()
                .mockResolvedValue({ tracks: [], cues: [], next: 0 }),
        } satisfies AudioRelayBridge;
        const { video } = createVideo({ audioTracks: 1 });
        const { relay } = createRelay(video, bridge);
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        relay.relayForSubtitles();
        await flush();
        expect(relay.isActive).toBe(true);

        relay.reset();
        relay.watch({ url: FILM });
        expect(relay.openBeforeLoad()).toBe(false);
        relay.destroy();
    });

    it('D. leaves a film whose sound plays alone: not emptied, not remembered', async () => {
        const bridge = createBridge();
        const { relay, video, load, play } = startFilm(bridge, 1);
        await flush();

        expect(sourceOf(video)).toBe(FILM);
        expect(load).not.toHaveBeenCalled();
        expect(play).not.toHaveBeenCalled();
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();

        relay.reset();
        relay.watch({ url: FILM });
        expect(relay.openBeforeLoad()).toBe(false);
        relay.destroy();
    });

    it('D. leaves the film playing as it is without a bridge (the web, an older preload)', async () => {
        const { relay, video, load } = startFilm(null);
        await flush();

        expect(sourceOf(video)).toBe(FILM);
        expect(load).not.toHaveBeenCalled();
        relay.destroy();
    });

    it('E. loads nothing and closes the relay when the film is left while it opens', async () => {
        const { bridge, answer } = pendingBridge();
        const { relay, video, load, play } = startFilm(bridge);
        await flush();
        expect(sourceOf(video)).toBeUndefined();

        relay.reset();
        answer(RELAYED);
        await flush();

        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(sourceOf(video)).toBeUndefined();
        expect(play).not.toHaveBeenCalled();
        expect(load).toHaveBeenCalledTimes(1);
        expect(relay.timeline()).toBeNull();
        relay.destroy();
    });

    it('E. gives nothing back when the film is left and the relay then refuses', async () => {
        const { bridge, answer } = pendingBridge();
        const { relay, video, load, play } = startFilm(bridge);
        await flush();

        relay.reset();
        answer({ ok: false, reason: 'no-audio' });
        await flush();

        expect(sourceOf(video)).toBeUndefined();
        expect(play).not.toHaveBeenCalled();
        expect(load).toHaveBeenCalledTimes(1);
        relay.destroy();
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

        french.mode = 'showing';
        relay.seek(630);
        expect(cueTimes(french)).toEqual([[10, 12]]);
        relay.seek(0);
        expect(cueTimes(french)).toEqual([
            [601, 603],
            [640, 642],
        ]);
        relay.destroy();
    });

    // 5-REPRISE-RELAYEE-IMAGE-CLE-F3 (C658 B). The phone's bridge does not say
    // `startsNear`: exact, as every other test here.
    it('a resume and a far place on the bar start on the keyframe before; the clock and the lines follow the second the stream says', async () => {
        const bridge = { ...createSubtitleBridge(FRENCH), startsNear: true };
        const { relay, video, onChange, addTextTrack } = await relayFilm(
            bridge,
            600
        );
        const french = addTextTrack.mock.results[0]?.value as FakeTextTrack;
        french.mode = 'showing';
        /** Its metadata, the picture's track named so. */
        const startsAt = (second: number) => {
            Object.defineProperty(video, 'videoTracks', {
                configurable: true,
                value: [{ label: relayStartName(second) }],
            });
            video.dispatchEvent(new Event('loadedmetadata'));
        };
        const seek = (second: number, pointed?: boolean) => {
            // No burst: the jump before is settled.
            jest.advanceTimersByTime(AUDIO_RELAY_JUMP_SETTLE_MS);
            relay.seek(second, true, pointed);
            return sourceOf(video);
        };

        expect(sourceOf(video)).toBe(`${RELAY}?start=600&near=1`);
        onChange.mockClear();
        startsAt(596);
        expect(relay.timeline()?.offsetSeconds).toBe(596);
        // DEFAUT-REPRISE-BARRE-TROIS-SECONDES-AVANT-F4: « Tu reprends à » too.
        expect(relay.timeline()?.resumedSeconds).toBe(596);
        expect(onChange).toHaveBeenCalled();
        expect(cueTimes(french)).toEqual([
            [5, 7],
            [44, 46],
        ]);

        expect(seek(640, true)).toBe(`${RELAY}?start=640&near=1`);
        startsAt(638);
        expect(relay.timeline()?.offsetSeconds).toBe(638);
        // A jump is no resume: what was said of it stays.
        expect(relay.timeline()?.resumedSeconds).toBe(596);

        // Closer, the viewer looks for a scene; or a step, a cut's restart.
        expect(seek(660, true)).toBe(`${RELAY}?start=660`);
        startsAt(656);
        expect(relay.timeline()?.offsetSeconds).toBe(660);
        expect(seek(1800)).toBe(`${RELAY}?start=1800`);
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

    it('says « no subtitles » for a film it relayed by itself, and nothing while their list is unknown', async () => {
        const none = await relayFilm(
            createSubtitleBridge({ tracks: [], cues: [], next: 0 })
        );
        expect(none.relay.filmSubtitlesState()).toBe('none');
        none.relay.destroy();

        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: it has some, in pictures.
        const pictures = await relayFilm(
            createSubtitleBridge({
                tracks: [],
                pictureSubtitlesOnly: true,
                cues: [],
                next: 0,
            })
        );
        expect(pictures.relay.filmSubtitlesState()).toBe('pictures');
        pictures.relay.destroy();

        const unknown = await relayFilm(
            createSubtitleBridge({ tracks: null, cues: [], next: 0 })
        );
        expect(unknown.relay.filmSubtitlesState()).toBeNull();
        unknown.relay.destroy();
    });

    describe('asked from the menu for a film played as it is (C301 step 2)', () => {
        /** A film whose sound Chromium decodes: the relay leaves it alone. */
        function playAsIs(bridge: AudioRelayBridge | null) {
            const { video, load } = createVideo({ audioTracks: 1 });
            const addTextTrack = jest.fn(
                (_kind: string, label: string, language: string) =>
                    new FakeTextTrack(label, language)
            );
            Object.defineProperty(video, 'addTextTrack', {
                configurable: true,
                value: addTextTrack,
            });
            const created = createRelay(video, bridge);
            created.relay.watch({ url: FILM, mimeType: 'video/mp4' });
            video.dispatchEvent(new Event('loadedmetadata'));
            return { ...created, video, load, addTextTrack };
        }

        it('offers them, then relays the film at the second reached and lists its languages', async () => {
            const bridge = createSubtitleBridge(FRENCH);
            const { relay, video, play, onChange, addTextTrack } =
                playAsIs(bridge);
            await flush();
            expect(bridge.openAudioRelay).not.toHaveBeenCalled();
            expect(relay.filmSubtitlesState()).toBe('offer');

            video.currentTime = 1234;
            relay.relayForSubtitles();
            expect(relay.filmSubtitlesState()).toBe('loading');
            await flush();
            await flush();

            expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
            expect(sourceOf(video)).toBe(`${RELAY}?start=1234`);
            expect(relay.timeline()?.offsetSeconds).toBe(1234);
            expect(play).toHaveBeenCalledTimes(1);
            expect(bridge.readAudioRelaySubtitles).toHaveBeenCalledWith(
                'abc',
                0
            );
            expect(addTextTrack).toHaveBeenCalledTimes(1);
            expect(relay.filmSubtitlesState()).toBeNull();
            expect(onChange).toHaveBeenCalled();
            relay.destroy();
        });

        it('waits for the list, then says the film has none and tells the controls', async () => {
            const bridge = createSubtitleBridge({
                tracks: [],
                cues: [],
                next: 0,
            });
            bridge.readAudioRelaySubtitles.mockResolvedValueOnce({
                tracks: null,
                cues: [],
                next: 0,
            });
            const { relay, onChange } = playAsIs(bridge);
            relay.relayForSubtitles();
            await flush();
            await flush();
            expect(relay.isActive).toBe(true);
            expect(relay.filmSubtitlesState()).toBe('loading');

            onChange.mockClear();
            jest.advanceTimersByTime(FILM_SUBTITLES_READ_INTERVAL_MS);
            await flush();
            expect(relay.filmSubtitlesState()).toBe('none');
            expect(onChange).toHaveBeenCalled();

            // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: the controls, told
            // once, read « pictures » at that very moment.
            relay.watch({ url: `${FILM}?2`, mimeType: 'video/mp4' });
            bridge.readAudioRelaySubtitles.mockResolvedValue({
                tracks: [],
                pictureSubtitlesOnly: true,
                cues: [],
                next: 0,
            });
            const told: unknown[] = [];
            onChange.mockImplementation(() =>
                told.push(relay.filmSubtitlesState())
            );
            relay.relayForSubtitles();
            await flush();
            await flush();
            expect(told).toContain('pictures');
            expect(told).not.toContain('none');
            relay.destroy();
        });

        it('keeps a paused film paused, and opens one relay however often it is asked', async () => {
            const bridge = createSubtitleBridge(FRENCH);
            const { relay, video, play } = playAsIs(bridge);
            Object.defineProperty(video, 'paused', { value: true });
            video.currentTime = 90;
            relay.relayForSubtitles();
            relay.relayForSubtitles();
            await flush();
            await flush();
            relay.relayForSubtitles();
            await flush();

            expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
            expect(sourceOf(video)).toBe(`${RELAY}?start=90`);
            expect(play).not.toHaveBeenCalled();
            relay.destroy();
        });

        it('says when the relay refused, leaves the film as it was, and can be asked again', async () => {
            const bridge = createSubtitleBridge(FRENCH);
            bridge.openAudioRelay.mockResolvedValueOnce({
                ok: false,
                reason: 'unavailable',
            });
            bridge.openAudioRelay.mockRejectedValueOnce(new Error('IPC'));
            const { relay, load, onChange } = playAsIs(bridge);

            relay.relayForSubtitles();
            await flush();
            expect(relay.isActive).toBe(false);
            expect(relay.filmSubtitlesState()).toBe('failed');
            expect(onChange).toHaveBeenCalled();

            relay.relayForSubtitles();
            await flush();
            expect(relay.filmSubtitlesState()).toBe('failed');
            expect(load).not.toHaveBeenCalled();

            relay.relayForSubtitles();
            await flush();
            await flush();
            expect(relay.isActive).toBe(true);
            expect(relay.filmSubtitlesState()).toBeNull();
            relay.destroy();
        });

        it('offers nothing on a bridge that cannot read subtitles (the phone), without a bridge, or without a film', async () => {
            const phone = createBridge();
            const onPhone = playAsIs(phone);
            expect(onPhone.relay.filmSubtitlesState()).toBeNull();
            onPhone.relay.relayForSubtitles();
            await flush();
            expect(phone.openAudioRelay).not.toHaveBeenCalled();

            expect(playAsIs(null).relay.filmSubtitlesState()).toBeNull();

            const { video } = createVideo({ audioTracks: 1 });
            const noFilm = createRelay(video, createSubtitleBridge(FRENCH));
            expect(noFilm.relay.filmSubtitlesState()).toBeNull();
        });

        it('says « loading » while a relay the film needs opens, and offers them once refused: the menu is told (3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5)', async () => {
            const bridge = createSubtitleBridge(FRENCH);
            bridge.openAudioRelay.mockResolvedValueOnce({
                ok: false,
                reason: 'no-audio',
            });
            const { video } = createVideo({ audioTracks: 0 });
            const { relay, onChange } = createRelay(video, bridge);
            relay.watch({ url: FILM, audioCodec: 'ac3' });
            expect(relay.openBeforeLoad()).toBe(true);
            // A touch would do nothing while it opens: no line to touch.
            expect(relay.filmSubtitlesState()).toBe('loading');

            const told: unknown[] = [];
            onChange.mockImplementation(() =>
                told.push(relay.filmSubtitlesState())
            );
            await flush();
            expect(relay.isActive).toBe(false);
            expect(told).toEqual(['offer']);
            relay.destroy();
        });

        it('offers them again once the relay broke and the film went back as it was', async () => {
            const bridge = createSubtitleBridge(FRENCH);
            const { relay, video } = playAsIs(bridge);
            relay.relayForSubtitles();
            await flush();
            await flush();
            expect(relay.isActive).toBe(true);

            video.dispatchEvent(new Event('error'));
            expect(relay.isActive).toBe(false);
            // Not « loading » for ever: the ask ended when the relay opened.
            expect(relay.filmSubtitlesState()).toBe('offer');
            relay.destroy();
        });

        it('offers them again for the next film', async () => {
            const bridge = createSubtitleBridge(FRENCH);
            const { relay } = playAsIs(bridge);
            relay.relayForSubtitles();
            await flush();
            await flush();
            expect(relay.isActive).toBe(true);

            relay.watch({ url: `${FILM}?2`, mimeType: 'video/mp4' });
            expect(relay.isActive).toBe(false);
            expect(relay.filmSubtitlesState()).toBe('offer');
            relay.destroy();
        });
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
