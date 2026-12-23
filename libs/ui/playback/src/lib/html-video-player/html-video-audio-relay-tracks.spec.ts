import type {
    AudioRelayAudioTrack,
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitleTrack,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import { WebVideoFilmSubtitles } from '../web-video-support/web-video-film-subtitles';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import { relayStreamUrl } from './html-video-audio-relay-jumps';
import {
    FILM_AUDIO_CHOICES_KEPT,
    filmPayload,
    filmSubtitleLines,
    forgetFilmAudios,
    RelayFilmAudio,
    type RelayFilmAudioHost,
    rememberedFilmAudio,
    rememberFilmAudio,
} from './html-video-audio-relay-tracks';

/**
 * C416 A — the film's language on the phone (Hugo, 8 Dec 2026 at 22:48:
 * « B , fait aussi l'audio dutelephone »). Chrome on a phone lists no sound
 * track: the PC reads them when ⚙ opens, and a choice restarts the film
 * through its relay with that sound only.
 */

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const RELAY = 'http://192.168.1.20:8765/audio-relay/stream/abc';
const FRENCH: AudioRelayAudioTrack = { index: 0, language: 'fre', title: '' };
const ENGLISH: AudioRelayAudioTrack = { index: 1, language: 'eng', title: '' };
const TWO: AudioRelayFilmTracks = { audioTracks: [FRENCH, ENGLISH] };

afterEach(() => forgetFilmAudios());

const flush = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

/** A phone's <video>: no `audioTracks` at all (Chrome on Android). */
function phoneVideo(own?: { length: number }) {
    const video = document.createElement('video');
    Object.defineProperty(video, 'audioTracks', {
        configurable: true,
        value: own,
    });
    Object.defineProperty(video, 'duration', {
        configurable: true,
        writable: true,
        value: 5400,
    });
    Object.defineProperty(video, 'paused', {
        configurable: true,
        writable: true,
        value: false,
    });
    video.load = jest.fn();
    return video;
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

function phoneBridge(
    open: AudioRelayOpenResult = { ok: true, token: 'abc', url: RELAY },
    tracks: AudioRelayFilmTracks | null = TWO
) {
    return {
        openAudioRelay: jest.fn().mockResolvedValue(open),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
        listAudioRelayTracks: jest.fn().mockResolvedValue(tracks),
    } satisfies AudioRelayBridge;
}

/** A bridge that also reads the film's subtitles (the line « Film subtitles »). */
function subtitlesBridge(
    open: AudioRelayOpenResult = { ok: true, token: 'abc', url: RELAY }
) {
    return {
        ...phoneBridge(open),
        readAudioRelaySubtitles: jest.fn<
            Promise<AudioRelaySubtitlesUpdate | null>,
            [string, number]
        >(() => Promise.resolve(null)),
    } satisfies AudioRelayBridge;
}

function phoneRelay(
    bridge: AudioRelayBridge | (() => AudioRelayBridge | null),
    video = phoneVideo(),
    startTime = 0
) {
    const onChange = jest.fn();
    const play = jest.fn();
    const warn = jest.fn();
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => startTime,
        onChange,
        play,
        warn,
        bridge: typeof bridge === 'function' ? bridge : () => bridge,
    });
    relay.attach();
    return { relay, video, onChange, play, warn };
}

describe('relayStreamUrl (C416 A)', () => {
    it('adds the chosen sound to the stream address, 0 included', () => {
        expect(relayStreamUrl({ url: RELAY, offsetSeconds: 0 }, 12)).toBe(
            `${RELAY}?start=12`
        );
        expect(
            relayStreamUrl({ url: RELAY, offsetSeconds: 0, audioTrack: 2 }, 40)
        ).toBe(`${RELAY}?start=40&audio=2`);
        expect(
            relayStreamUrl({ url: RELAY, offsetSeconds: 0, audioTrack: 0 }, 0)
        ).toBe(`${RELAY}?start=0&audio=0`);
    });
});

describe('the session memory of the chosen sound (C416 A)', () => {
    it('keeps a choice per film, forgets the first sound, and the oldest past the cap', () => {
        rememberFilmAudio(FILM, 2);
        expect(rememberedFilmAudio(FILM)).toBe(2);
        rememberFilmAudio(FILM, 0);
        expect(rememberedFilmAudio(FILM)).toBe(0);

        for (let n = 0; n <= FILM_AUDIO_CHOICES_KEPT; n += 1)
            rememberFilmAudio(`${FILM}?n=${n}`, 1);
        expect(rememberedFilmAudio(`${FILM}?n=0`)).toBe(0);
        expect(rememberedFilmAudio(`${FILM}?n=1`)).toBe(1);
        expect(
            rememberedFilmAudio(`${FILM}?n=${FILM_AUDIO_CHOICES_KEPT}`)
        ).toBe(1);
    });

    it('moves a film chosen again to the newest place', () => {
        rememberFilmAudio(FILM, 1);
        for (let n = 1; n < FILM_AUDIO_CHOICES_KEPT; n += 1)
            rememberFilmAudio(`${FILM}?n=${n}`, 1);
        rememberFilmAudio(FILM, 1);
        rememberFilmAudio(`${FILM}?n=last`, 1);
        expect(rememberedFilmAudio(FILM)).toBe(1);
        expect(rememberedFilmAudio(`${FILM}?n=1`)).toBe(0);
    });

    it('takes no place for a film back to its first sound', () => {
        for (let n = 0; n < FILM_AUDIO_CHOICES_KEPT; n += 1)
            rememberFilmAudio(`${FILM}?n=${n}`, 1);
        rememberFilmAudio(FILM, 0);
        // A full memory: a kept 0 would have pushed the oldest out.
        expect(rememberedFilmAudio(`${FILM}?n=0`)).toBe(1);
    });

    it('sends the PC the address and the headers, empty ones as null', () => {
        expect(
            filmPayload({ url: FILM, userAgent: 'VLC/3.0', referer: '' })
        ).toEqual({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
        });
    });
});

/** The relay as `RelayFilmAudio` reaches it, every part of it at hand. */
function fakeHost(
    video = phoneVideo(),
    bridge: AudioRelayBridge | null = phoneBridge()
) {
    const state = {
        film: filmPayload({ url: FILM }) as AudioRelayOpenPayload | null,
        relayed: null as { offsetSeconds: number; audioTrack?: number } | null,
        opening: false,
        taken: true,
    };
    const host = {
        video,
        film: () => state.film,
        relayed: () => state.relayed,
        opening: () => state.opening,
        bridge: () => bridge,
        seek: jest.fn(),
        takeOver: jest.fn(() => Promise.resolve(state.taken)),
        onChange: jest.fn(),
    } satisfies RelayFilmAudioHost;
    const audio = new RelayFilmAudio(host);
    audio.reset(FILM);
    return { audio, host, state };
}

describe('RelayFilmAudio (C416 A)', () => {
    it('lists nothing until read, nor a single sound, nor where the element lists its own', () => {
        const { audio, state } = fakeHost();
        expect(audio.menu()).toEqual([]);
        audio.take([FRENCH]);
        expect(audio.menu()).toEqual([]);
        audio.take([FRENCH, ENGLISH]);
        const own = fakeHost(phoneVideo({ length: 2 })).audio;
        own.take([FRENCH, ENGLISH]);
        expect(own.menu()).toEqual([]);

        // The one checked is the one heard: the relay's, or the first.
        expect(audio.menu().map((line) => line.selected)).toEqual([
            true,
            false,
        ]);
        state.relayed = { offsetSeconds: 0, audioTrack: 1 };
        const lines = audio.menu();
        expect(lines.map((line) => [line.id, line.selected])).toEqual([
            [0, false],
            [1, true],
        ]);
        expect(lines.map((line) => line.language)).toEqual(['fre', 'eng']);
        // Named from their languages, French as VFF (C313).
        expect(lines.map((line) => line.label)).toEqual(['VFF', 'English']);
    });

    it('asks the PC as soon as it is made, before any reset', () => {
        const bridge = phoneBridge();
        const { host } = fakeHost(phoneVideo(), bridge);
        new RelayFilmAudio(host).list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(1);
    });

    it('reads a null answer as unread, without an error; ⚙ told when the read starts and when it ends (3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5)', () => {
        const answer = Promise.resolve<AudioRelayFilmTracks | null>(null);
        const then = jest.spyOn(answer, 'then');
        const bridge = phoneBridge();
        bridge.listAudioRelayTracks.mockReturnValue(answer);
        const { audio, host } = fakeHost(phoneVideo(), bridge);
        expect(audio.reading()).toBe(false);
        // What ⚙ reads each time it is told.
        const told: boolean[] = [];
        host.onChange.mockImplementation(() => told.push(audio.reading()));
        audio.list();
        expect(told).toEqual([true]);
        const onAnswer = then.mock.calls[0]?.[0];
        expect(onAnswer).toEqual(expect.any(Function));
        expect(() => onAnswer?.(null)).not.toThrow();
        expect(audio.menu()).toEqual([]);
        expect(told).toEqual([true, false]);
    });

    it('lets the failed question of the film before not ask twice for the next', async () => {
        const bridge = phoneBridge();
        let fail: (error: Error) => void = () => undefined;
        bridge.listAudioRelayTracks
            .mockReturnValueOnce(
                new Promise((_, reject) => {
                    fail = reject;
                })
            )
            .mockReturnValueOnce(new Promise(() => undefined));
        const { audio, host, state } = fakeHost(phoneVideo(), bridge);
        audio.list();
        audio.reset(`${FILM}?next`);
        expect(audio.reading()).toBe(false);
        state.film = filmPayload({ url: `${FILM}?next` });
        audio.list();
        host.onChange.mockClear();
        fail(new Error('down'));
        await flush();
        expect(host.onChange).not.toHaveBeenCalled();
        // The next film's question still waits: no second one.
        expect(audio.reading()).toBe(true);
        audio.list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(2);
    });

    it('keeps no choice for a film whose address it was not told', () => {
        for (let n = 0; n < FILM_AUDIO_CHOICES_KEPT; n += 1)
            rememberFilmAudio(`${FILM}?n=${n}`, 1);
        const { audio, host } = fakeHost();
        audio.reset(null);
        audio.take([FRENCH, ENGLISH]);
        audio.select(1);
        expect(audio.choice).toBe(1);
        expect(host.takeOver).toHaveBeenCalledTimes(1);
        // Nothing written: the oldest film keeps its place.
        expect(rememberedFilmAudio(`${FILM}?n=0`)).toBe(1);
    });

    it('asks the PC once per film; a failure lets the next ⚙ ask again', async () => {
        const bridge = phoneBridge(undefined, null);
        const { audio, host } = fakeHost(phoneVideo(), bridge);

        audio.list();
        audio.list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(1);
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledWith(
            filmPayload({ url: FILM })
        );
        // ⚙ is told of each read's start and end, failed or not.
        expect(host.onChange).toHaveBeenCalledTimes(1);
        await flush();
        expect(host.onChange).toHaveBeenCalledTimes(2);

        bridge.listAudioRelayTracks.mockRejectedValueOnce(new Error('down'));
        audio.list();
        expect(audio.reading()).toBe(true);
        await flush();
        expect(audio.reading()).toBe(false);
        expect(host.onChange).toHaveBeenCalledTimes(4);

        bridge.listAudioRelayTracks.mockResolvedValueOnce(TWO);
        audio.list();
        await flush();
        expect(host.onChange).toHaveBeenCalledTimes(6);
        // Read: no fourth ask.
        audio.list();
        expect(audio.reading()).toBe(false);
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(3);
        expect(audio.menu()).toHaveLength(2);
    });

    it('drops an answer that comes after another film started', async () => {
        const { audio, host } = fakeHost();
        audio.list();
        audio.reset(`${FILM}?next`);
        host.onChange.mockClear();
        await flush();
        expect(host.onChange).not.toHaveBeenCalled();
        expect(audio.menu()).toEqual([]);
    });

    it('asks nothing without a film, of a relayed or opening one, nor of the PC', async () => {
        const bridge = phoneBridge();
        const { audio, host, state } = fakeHost(phoneVideo(), bridge);
        state.film = null;
        audio.list();
        state.film = filmPayload({ url: FILM });
        state.relayed = { offsetSeconds: 0 };
        audio.list();
        state.relayed = null;
        state.opening = true;
        audio.list();
        fakeHost(phoneVideo({ length: 2 }), bridge).audio.list();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(audio.reading()).toBe(false);
        expect(host.onChange).not.toHaveBeenCalled();

        const pc: AudioRelayBridge = {
            openAudioRelay: jest.fn(),
            closeAudioRelay: jest.fn(),
        };
        expect(() => fakeHost(phoneVideo(), pc).audio.list()).not.toThrow();
        expect(() => fakeHost(phoneVideo(), null).audio.list()).not.toThrow();
    });

    it('chooses only a listed sound and keeps it for the film', async () => {
        const { audio, host } = fakeHost();
        audio.select(1);
        audio.take([FRENCH, ENGLISH]);
        audio.select(5);
        expect(host.takeOver).not.toHaveBeenCalled();
        expect(audio.choice).toBe(0);

        audio.select(1);
        expect(host.takeOver).toHaveBeenCalledTimes(1);
        expect(audio.choice).toBe(1);
        expect(rememberedFilmAudio(FILM)).toBe(1);
        await flush();
        expect(audio.choice).toBe(1);

        const next = fakeHost().audio;
        expect(next.choice).toBe(1);
        next.reset(null);
        expect(next.choice).toBe(0);
    });

    it('keeps the sound heard for the next start, and restarts nothing', () => {
        const { audio, host } = fakeHost();
        audio.take([FRENCH, ENGLISH]);
        audio.select(0);
        expect(host.onChange).toHaveBeenCalledTimes(1);
        expect(host.takeOver).not.toHaveBeenCalled();
        expect(host.seek).not.toHaveBeenCalled();
    });

    it('restarts a relayed film at the second reached, with the sound set on it', () => {
        const { audio, host, state } = fakeHost();
        audio.take([FRENCH, ENGLISH]);
        const relayed: { offsetSeconds: number; audioTrack?: number } = {
            offsetSeconds: 300,
        };
        state.relayed = relayed;
        host.video.currentTime = 20;
        audio.select(1);
        expect(relayed.audioTrack).toBe(1);
        expect(host.seek).toHaveBeenCalledWith(320);
        expect(host.takeOver).not.toHaveBeenCalled();
    });

    it('gives the choice of before back when the relay is refused — not for another film', async () => {
        const { audio, host, state } = fakeHost();
        state.taken = false;
        audio.take([FRENCH, ENGLISH]);
        audio.select(1);
        expect(host.onChange).toHaveBeenCalledTimes(1);
        await flush();
        expect(audio.choice).toBe(0);
        expect(rememberedFilmAudio(FILM)).toBe(0);
        expect(host.onChange).toHaveBeenCalledTimes(2);

        audio.select(1);
        audio.reset(`${FILM}?next`);
        await flush();
        expect(rememberedFilmAudio(FILM)).toBe(1);
        expect(host.onChange).toHaveBeenCalledTimes(3);
    });

    it('chooses nothing while a relay opens, nor without a film, nor on the PC', () => {
        const { audio, host, state } = fakeHost();
        audio.take([FRENCH, ENGLISH]);
        state.opening = true;
        audio.select(1);
        state.opening = false;
        state.film = null;
        audio.select(1);
        const own = fakeHost(phoneVideo({ length: 2 }));
        own.audio.take([FRENCH, ENGLISH]);
        own.audio.select(1);
        expect(audio.choice).toBe(0);
        expect(own.audio.choice).toBe(0);
        expect(host.takeOver).not.toHaveBeenCalled();
        expect(own.host.takeOver).not.toHaveBeenCalled();
    });
});

describe('HtmlVideoAudioRelay — the phone chooses its language (C416 A)', () => {
    it('reads the sounds when ⚙ opens, then moves the film to the relay with the one chosen', async () => {
        const bridge = phoneBridge();
        const { relay, video, onChange, play } = phoneRelay(bridge);
        relay.watch({ url: FILM, userAgent: 'VLC/3.0' });
        // A film played as it is: no connection to the PC before ⚙.
        expect(relay.filmAudio.menu()).toEqual([]);
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();

        relay.filmAudio.list();
        await flush();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledWith({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
        });
        expect(onChange).toHaveBeenCalled();
        expect(relay.filmAudio.menu().map((line) => line.selected)).toEqual([
            true,
            false,
        ]);

        video.currentTime = 1234;
        relay.filmAudio.select(1);
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=1234&audio=1`);
        expect(play).toHaveBeenCalledTimes(1);
        expect(relay.filmAudio.menu().map((line) => line.selected)).toEqual([
            false,
            true,
        ]);
        expect(rememberedFilmAudio(FILM)).toBe(1);
    });

    it('keeps a paused film paused when it moves to the relay', async () => {
        const bridge = phoneBridge();
        const { relay, video, play } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        Object.defineProperty(video, 'paused', { value: true });
        relay.filmAudio.select(1);
        await flush();
        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=1`);
        expect(play).not.toHaveBeenCalled();
    });

    it('gives the choice of before back when the PC refuses, the film untouched', async () => {
        const bridge = subtitlesBridge({ ok: false, reason: 'unavailable' });
        const { relay, video, play } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        relay.filmAudio.select(1);
        // 3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5: the relay opening, a touch
        // on the subtitles line would do nothing: none to touch.
        expect(relay.filmSubtitlesState()).toBe('loading');
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBeUndefined();
        expect(play).not.toHaveBeenCalled();
        expect(relay.isActive).toBe(false);
        expect(relay.filmAudio.menu().map((line) => line.selected)).toEqual([
            true,
            false,
        ]);
        expect(rememberedFilmAudio(FILM)).toBe(0);
        // A language refused says nothing of the film's subtitles.
        expect(relay.filmSubtitlesState()).toBe('offer');

        // The next choice opens again.
        bridge.openAudioRelay.mockResolvedValueOnce({
            ok: true,
            token: 'abc',
            url: RELAY,
        });
        relay.filmAudio.select(1);
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=1`);
    });

    it('gives the choice back when the PC is gone, and opens once it is back', async () => {
        const bridge = phoneBridge();
        let reach: AudioRelayBridge | null = bridge;
        const { relay, video, warn } = phoneRelay(() => reach);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        reach = null;
        relay.filmAudio.select(1);
        await flush();
        expect(relay.filmAudio.choice).toBe(0);
        expect(rememberedFilmAudio(FILM)).toBe(0);
        // Nothing was tried without the PC: nothing failed.
        expect(warn).not.toHaveBeenCalled();

        reach = bridge;
        relay.filmAudio.select(1);
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=1`);
        expect(relay.filmAudio.choice).toBe(1);
    });

    it('opens one relay for quick choices, the same one twice included', async () => {
        const bridge = phoneBridge();
        const { relay } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        relay.filmAudio.select(1);
        relay.filmAudio.select(1);
        relay.filmAudio.select(0);
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
    });

    it('opens no second relay when the film subtitles are asked while a language opens', async () => {
        const bridge = subtitlesBridge();
        const { relay, video } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        relay.filmAudio.select(1);
        relay.relayForSubtitles();
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=1`);
        expect(relay.isActive).toBe(true);
    });

    it('leaves the film subtitles line off « loading » once their relay opened, then fell', async () => {
        const bridge = subtitlesBridge();
        const { relay, video } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.relayForSubtitles();
        expect(relay.filmSubtitlesState()).toBe('loading');
        await flush();
        expect(relay.isActive).toBe(true);
        // The relay fails: the film plays as it is again, and the line asks
        // again instead of waiting for a relay that is gone.
        video.dispatchEvent(new Event('error'));
        expect(relay.isActive).toBe(false);
        expect(sourceOf(video)).toBe(FILM);
        expect(relay.filmSubtitlesState()).toBe('offer');
    });

    it('restarts a relayed film at the second reached with the sound chosen, and back', async () => {
        const bridge = phoneBridge({
            ok: true,
            token: 'abc',
            url: RELAY,
            audioTracks: [FRENCH, ENGLISH],
        });
        const { relay, video } = phoneRelay(bridge);
        relay.watch({ url: FILM, audioCodec: 'ac3' });
        // The provider announces a sound the phone drops: relayed at once,
        // its sounds told with the opening — ⚙ asks the PC nothing more.
        Object.defineProperty(video, 'canPlayType', { value: () => '' });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();
        expect(sourceOf(video)).toBe(`${RELAY}?start=0`);
        relay.filmAudio.list();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(relay.filmAudio.menu()).toHaveLength(2);

        video.currentTime = 300;
        relay.filmAudio.select(1);
        expect(sourceOf(video)).toBe(`${RELAY}?start=300&audio=1`);
        expect(relay.timeline()?.offsetSeconds).toBe(300);
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);

        video.currentTime = 20;
        relay.filmAudio.select(0);
        await new Promise((resolve) => setTimeout(resolve, 450));
        expect(sourceOf(video)).toBe(`${RELAY}?start=320&audio=0`);
        expect(relay.filmAudio.menu().map((line) => line.selected)).toEqual([
            true,
            false,
        ]);
    });

    it('starts the same film again by the relay with the sound chosen before', async () => {
        const bridge = phoneBridge();
        const first = phoneRelay(bridge);
        first.relay.watch({ url: FILM });
        first.relay.filmAudio.list();
        await flush();
        first.relay.filmAudio.select(1);
        await flush();

        const again = phoneRelay(bridge, phoneVideo(), 900);
        again.relay.watch({ url: FILM });
        // Emptied before its load, the element says paused: it plays.
        Object.defineProperty(again.video, 'paused', { value: true });
        expect(again.relay.openBeforeLoad()).toBe(true);
        await flush();
        expect(sourceOf(again.video)).toBe(`${RELAY}?start=900&audio=1`);
        expect(again.play).toHaveBeenCalledTimes(1);

        const other = phoneRelay(bridge);
        other.relay.watch({ url: `${FILM}?other` });
        expect(other.relay.openBeforeLoad()).toBe(false);
    });

    it('changes nothing where the element lists its own sounds (the PC)', async () => {
        const bridge = phoneBridge();
        const { relay } = phoneRelay(bridge, phoneVideo({ length: 2 }));
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(relay.filmAudio.menu()).toEqual([]);
        relay.filmAudio.select(1);
        await flush();
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
    });

    it('lists nothing and opens nothing without a film', async () => {
        const bridge = phoneBridge();
        const { relay } = phoneRelay(bridge);
        relay.filmAudio.list();
        relay.filmAudio.select(1);
        await flush();
        expect(relay.filmAudio.menu()).toEqual([]);
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
    });
});

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5 (C416 A, its rest: « à l'ouverture de ⚙ […]
 * « Sous-titres : Français, Anglais… », sans la ligne « Sous-titres du film »
 * à toucher d'abord »): the PC's reading of the sounds names the film's
 * subtitles too; ⚙ lists them at once, and one chosen moves the film to the
 * relay with that one shown.
 */
const SUB_FRENCH: AudioRelaySubtitleTrack = {
    index: 0,
    language: 'fre',
    title: '',
};
const SUB_ENGLISH: AudioRelaySubtitleTrack = {
    index: 2,
    language: 'eng',
    title: 'SDH',
};
const SUBS = [SUB_FRENCH, SUB_ENGLISH];
const WITH_SUBS: AudioRelayFilmTracks = {
    audioTracks: [FRENCH],
    subtitleTracks: SUBS,
};

const lineIds = (lines: { id: number }[]) => lines.map((line) => line.id);
const checked = (lines: { selected: boolean }[]) =>
    lines.map((line) => line.selected);

describe('filmSubtitleLines (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
    it("names them as the relay's tracks will be, their ids the film's indexes, the one wanted checked", () => {
        expect(
            filmSubtitleLines(
                [
                    ...SUBS,
                    // Idea 17: a DVD's, which are pictures.
                    {
                        index: 4,
                        language: '',
                        title: 'Commentaire',
                        picture: 'dvd',
                    },
                ],
                'fr',
                2
            )
        ).toStrictEqual([
            { id: 0, label: 'Français', selected: false, language: 'fre' },
            { id: 2, label: 'Anglais · SDH', selected: true, language: 'eng' },
            {
                id: 4,
                label: 'Commentaire',
                selected: false,
                picture: true,
            },
        ]);
        expect(checked(filmSubtitleLines(SUBS, 'en', null))).toEqual([
            false,
            false,
        ]);
        expect(filmSubtitleLines([], 'en', 0)).toEqual([]);
    });
});

describe('RelayFilmAudio, the film subtitles (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
    it('keeps the ones read with the sounds, and lists them for ⚙ until relayed', async () => {
        const bridge = phoneBridge(undefined, WITH_SUBS);
        const { audio, host, state } = fakeHost(phoneVideo(), bridge);
        expect(audio.filmSubtitles()).toBeNull();
        expect(audio.subtitleLines()).toEqual([]);

        audio.list();
        await flush();
        // The read's start, its end.
        expect(host.onChange).toHaveBeenCalledTimes(2);
        expect(audio.filmSubtitles()).toEqual(SUBS);
        const lines = audio.subtitleLines();
        expect(lineIds(lines)).toEqual([0, 2]);
        // The page's language names them (jsdom's <html> has none: English).
        expect(lines.map((line) => line.label)).toEqual([
            'French',
            'English · SDH',
        ]);
        expect(checked(lines)).toEqual([false, false]);

        audio.wantSubtitle(2);
        expect(checked(audio.subtitleLines())).toEqual([false, true]);
        audio.wantSubtitle(null);
        expect(checked(audio.subtitleLines())).toEqual([false, false]);

        // Relayed: the relay's own tracks are the menu's; still known.
        state.relayed = { offsetSeconds: 0 };
        expect(audio.subtitleLines()).toEqual([]);
        expect(audio.filmSubtitles()).toEqual(SUBS);
        state.relayed = null;
        audio.list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(1);
    });

    it('has none where the element lists its own sounds (the PC)', () => {
        const { audio } = fakeHost(phoneVideo({ length: 2 }));
        audio.takeSubtitles({ subtitleTracks: SUBS });
        expect(audio.filmSubtitles()).toBeNull();
        expect(audio.subtitleLines()).toEqual([]);
    });

    it('asks an older PC that names none only once; the opening may name them later', async () => {
        const bridge = phoneBridge(undefined, TWO);
        const { audio } = fakeHost(phoneVideo(), bridge);
        audio.list();
        await flush();
        audio.list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(1);
        expect(audio.filmSubtitles()).toBeNull();

        audio.takeSubtitles({ subtitleTracks: [] });
        expect(audio.filmSubtitles()).toEqual([]);
        expect(audio.subtitleLines()).toEqual([]);
    });

    it('asks nothing once the opening named the sounds, the subtitles with them or not (C423 B: no second read)', () => {
        const bridge = phoneBridge(undefined, WITH_SUBS);
        const { audio } = fakeHost(phoneVideo(), bridge);
        audio.take([FRENCH, ENGLISH]);
        audio.takeSubtitles({ subtitleTracks: SUBS });
        audio.list();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();

        // The same PC serves this page and opened the relay: a second read
        // would name no more.
        const soundsOnly = fakeHost(phoneVideo(), bridge).audio;
        soundsOnly.take([FRENCH, ENGLISH]);
        soundsOnly.list();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(soundsOnly.filmSubtitles()).toBeNull();
        expect(soundsOnly.subtitleLines()).toEqual([]);

        // Reset for another film: asked again.
        soundsOnly.reset('http://panel.example/movie/u/p/43.mkv');
        soundsOnly.list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(1);
    });

    it('forgets them, the line chosen and the answer at the next film', async () => {
        const bridge = phoneBridge(undefined, WITH_SUBS);
        const { audio, state } = fakeHost(phoneVideo(), bridge);
        audio.list();
        await flush();
        audio.wantSubtitle(2);

        audio.reset(`${FILM}?next`);
        state.film = filmPayload({ url: `${FILM}?next` });
        expect(audio.filmSubtitles()).toBeNull();
        audio.takeSubtitles({ subtitleTracks: SUBS });
        expect(checked(audio.subtitleLines())).toEqual([false, false]);
        // Its own question: the film before's answer does not count.
        audio.list();
        expect(bridge.listAudioRelayTracks).toHaveBeenCalledTimes(2);
    });
});

describe('HtmlVideoAudioRelay — the film subtitles listed at once on the phone (3R-TEL-SOUS-TITRES-EMBLEE-F5)', () => {
    afterEach(() => jest.restoreAllMocks());

    function readingSubs(
        open?: AudioRelayOpenResult,
        tracks: AudioRelayFilmTracks = WITH_SUBS
    ) {
        const bridge = subtitlesBridge(open);
        bridge.listAudioRelayTracks.mockResolvedValue(tracks);
        return bridge;
    }

    it('says « loading » while the PC reads, never a line to touch first (3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5), then names them before any relay; one chosen opens one relay, that one wanted', async () => {
        const want = jest.spyOn(WebVideoFilmSubtitles.prototype, 'want');
        const bridge = readingSubs();
        const { relay, onChange } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        expect(relay.filmSubtitlesState()).toBe('offer');

        // A read that fails: the line to touch is back, the way left.
        const told: unknown[] = [];
        onChange.mockImplementation(() =>
            told.push(relay.filmSubtitlesState())
        );
        bridge.listAudioRelayTracks.mockResolvedValueOnce(null);
        relay.filmAudio.list();
        await flush();
        expect(told).toEqual(['loading', 'offer']);

        relay.filmAudio.list();
        expect(relay.filmSubtitlesState()).toBe('loading');
        await flush();
        expect(told).toEqual(['loading', 'offer', 'loading', 'offer']);
        expect(lineIds(relay.filmAudio.subtitleLines())).toEqual([0, 2]);
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();

        onChange.mockClear();
        relay.relayForSubtitles(2);
        expect(onChange).toHaveBeenCalled();
        expect(want).toHaveBeenLastCalledWith(2);
        expect(relay.filmSubtitlesState()).toBe('loading');
        expect(checked(relay.filmAudio.subtitleLines())).toEqual([false, true]);
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(relay.isActive).toBe(true);
        // Relayed: the relay's own tracks take the menu.
        expect(relay.filmAudio.subtitleLines()).toEqual([]);
    });

    it('says « none » when the PC read none, with no relay opened', async () => {
        const bridge = readingSubs(undefined, {
            audioTracks: [FRENCH],
            subtitleTracks: [],
        });
        const { relay } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        expect(relay.filmSubtitlesState()).toBe('none');

        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: picture ones, said so —
        // and forgotten at the next film, that has none.
        relay.watch({ url: `${FILM}?2` });
        bridge.listAudioRelayTracks.mockResolvedValueOnce({
            audioTracks: [FRENCH],
            subtitleTracks: [],
            pictureSubtitlesOnly: true,
        });
        relay.filmAudio.list();
        await flush();
        expect(relay.filmSubtitlesState()).toBe('pictures');
        relay.watch({ url: `${FILM}?3` });
        relay.filmAudio.list();
        await flush();
        expect(relay.filmSubtitlesState()).toBe('none');
        expect(bridge.openAudioRelay).not.toHaveBeenCalled();
    });

    it('gives the line chosen back when the relay is refused: ⚙ says it failed', async () => {
        const want = jest.spyOn(WebVideoFilmSubtitles.prototype, 'want');
        const bridge = readingSubs({ ok: false, reason: 'unavailable' });
        const { relay } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        relay.relayForSubtitles(2);
        await flush();
        expect(relay.isActive).toBe(false);
        expect(relay.filmSubtitlesState()).toBe('failed');
        expect(checked(relay.filmAudio.subtitleLines())).toEqual([
            false,
            false,
        ]);
        expect(want).toHaveBeenLastCalledWith(null);
    });

    it('a menu ask without a line wants none', () => {
        const want = jest.spyOn(WebVideoFilmSubtitles.prototype, 'want');
        const { relay } = phoneRelay(readingSubs());
        relay.watch({ url: FILM });
        relay.relayForSubtitles();
        expect(want).toHaveBeenLastCalledWith(null);
    });

    it('keeps the ones the opening named: after the relay fell, ⚙ lists them and asks nothing', async () => {
        const bridge = readingSubs({
            ok: true,
            token: 'abc',
            url: RELAY,
            audioTracks: [FRENCH, ENGLISH],
            subtitleTracks: SUBS,
        });
        const { relay, video } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.relayForSubtitles();
        await flush();
        expect(relay.isActive).toBe(true);

        video.dispatchEvent(new Event('error'));
        expect(relay.isActive).toBe(false);
        expect(lineIds(relay.filmAudio.subtitleLines())).toEqual([0, 2]);
        relay.filmAudio.list();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();

        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: picture ones as well.
        bridge.openAudioRelay.mockResolvedValue({
            ok: true,
            token: 'abc',
            url: RELAY,
            subtitleTracks: [],
            pictureSubtitlesOnly: true,
        });
        relay.watch({ url: `${FILM}?2` });
        relay.relayForSubtitles();
        await flush();
        video.dispatchEvent(new Event('error'));
        expect(relay.isActive).toBe(false);
        expect(relay.filmSubtitlesState()).toBe('pictures');
    });

    it('an opening that names none keeps the ones ⚙ read: after the relay fell, ⚙ lists them still', async () => {
        const bridge = readingSubs();
        const { relay, video } = phoneRelay(bridge);
        relay.watch({ url: FILM });
        relay.filmAudio.list();
        await flush();
        relay.relayForSubtitles(2);
        await flush();
        expect(relay.isActive).toBe(true);

        video.dispatchEvent(new Event('error'));
        expect(relay.isActive).toBe(false);
        expect(lineIds(relay.filmAudio.subtitleLines())).toEqual([0, 2]);
    });
});
