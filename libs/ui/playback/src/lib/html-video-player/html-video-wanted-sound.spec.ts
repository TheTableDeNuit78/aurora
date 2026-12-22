import { signal } from '@angular/core';
import type {
    AudioRelayAudioTrack,
    AudioRelayFilmTracks,
    AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import type { TitleMemoryStore } from '../player-controls/controls-title-memory';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import {
    forgetSoundlessFilms,
    rememberSoundlessFilm,
} from './html-video-audio-relay-sound';
import {
    forgetFilmAudios,
    rememberFilmAudio,
} from './html-video-audio-relay-tracks';
import {
    relaySoundLines,
    titleWantedSound,
    type WantedSound,
    wantedRelayTrack,
} from './html-video-wanted-sound';

/**
 * C423 B (Hugo, 9 Dec 2026 at 01:45: « Pour le premier choix, le B. »): on
 * the phone, the language remembered for a title, or the settings' one,
 * plays from the film's first frame — no cut when ⚙ opens.
 */

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const RELAY = 'http://192.168.1.20:8765/audio-relay/stream/abc';
const FRENCH: AudioRelayAudioTrack = { index: 0, language: 'fre', title: '' };
const ENGLISH: AudioRelayAudioTrack = { index: 1, language: 'eng', title: '' };
const GERMAN: AudioRelayAudioTrack = { index: 2, language: 'ger', title: '' };
const LISTED = [FRENCH, ENGLISH, GERMAN];
const OPENED: AudioRelayOpenResult = {
    ok: true,
    token: 'abc',
    url: RELAY,
    audioTracks: LISTED,
};
/**
 * The menu's own names (`nameAudioTracks`), whatever the test's locale —
 * named in `beforeEach`, inside each test (C441 A): named while Jest
 * collected the tests, or in a `beforeAll`, the naming code ran outside any
 * test, and Stryker took its mutants for « static » ones.
 */
let FRENCH_LINE: string;
let ENGLISH_LINE: string;
let GERMAN_LINE: string;

beforeEach(() => {
    [FRENCH_LINE, ENGLISH_LINE, GERMAN_LINE] = relaySoundLines(LISTED, -1).map(
        (line) => line.label
    );
});

afterEach(() => {
    forgetFilmAudios();
    forgetSoundlessFilms();
});

const flush = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

describe('wantedRelayTrack (C423 B)', () => {
    it('finds the remembered line first, then the settings language', () => {
        expect(wantedRelayTrack(LISTED, { label: ENGLISH_LINE })).toBe(1);
        expect(
            wantedRelayTrack(LISTED, { label: GERMAN_LINE, language: 'en' })
        ).toBe(2);
        // A line this listing does not name: the settings decide.
        expect(
            wantedRelayTrack(LISTED, { label: 'Klingon', language: 'de' })
        ).toBe(2);
        expect(wantedRelayTrack(LISTED, { language: 'en' })).toBe(1);
        // Two sounds are a choice already.
        expect(wantedRelayTrack([FRENCH, ENGLISH], { language: 'en' })).toBe(1);
    });

    it('says 0 — the film as it starts — when nothing is wanted, found or to choose', () => {
        expect(wantedRelayTrack(LISTED, null)).toBe(0);
        expect(wantedRelayTrack(LISTED, {})).toBe(0);
        expect(wantedRelayTrack(LISTED, { language: '' })).toBe(0);
        expect(wantedRelayTrack(LISTED, { label: FRENCH_LINE })).toBe(0);
        expect(wantedRelayTrack(LISTED, { language: 'ja' })).toBe(0);
        expect(wantedRelayTrack([ENGLISH], { language: 'en' })).toBe(0);
        expect(wantedRelayTrack(undefined, { language: 'en' })).toBe(0);
    });

    it('finds a sound remembered under the name it had before (3R-NOMS-PISTES-REDITE-F5)', () => {
        const lang = document.documentElement.lang;
        document.documentElement.lang = 'fr';
        try {
            const titled: AudioRelayAudioTrack[] = [
                {
                    index: 0,
                    language: 'eng',
                    title: 'English - AAC LC 2.0 @ 128 kb/s',
                },
                {
                    index: 1,
                    language: 'fre',
                    title: 'French - AAC LC 2.0 @ 128 kb/s',
                },
            ];
            expect(
                relaySoundLines(titled, -1).map((line) => line.label)
            ).toEqual(['Anglais', 'VFF']);
            // The lines' names until 9 Dec 2026.
            expect(
                wantedRelayTrack(titled, {
                    label: 'VFF · AAC LC 2.0 @ 128 kb/s',
                })
            ).toBe(1);
            expect(
                wantedRelayTrack(titled, {
                    label: 'Anglais · English - AAC LC 2.0 @ 128 kb/s',
                    language: 'fr',
                })
            ).toBe(0);
        } finally {
            document.documentElement.lang = lang;
        }
    });

    it('names the lines as the « Language » menu does, the one heard checked', () => {
        const lines = relaySoundLines([FRENCH, ENGLISH], 1);
        expect(lines.map((line) => line.id)).toEqual([0, 1]);
        expect(lines.map((line) => line.selected)).toEqual([false, true]);
        expect(lines.map((line) => line.language)).toEqual(['fre', 'eng']);
        expect(new Set(lines.map((line) => line.label)).size).toBe(2);
    });
});

describe('titleWantedSound (C423 B)', () => {
    const memory = (saved: Record<string, string>): TitleMemoryStore => ({
        read: (key) => (key in saved ? { audio: saved[key], at: 1 } : null),
        write: jest.fn(),
    });
    const title = (key: string) => ({ playbackSessionKey: signal(key) });
    const languages = (audio: string) => ({
        audio: signal(audio),
        subtitles: signal(''),
    });

    it('reads the line remembered for the title, with the settings language', () => {
        expect(
            titleWantedSound(
                title('film-42'),
                languages('fr'),
                memory({ 'film-42': ENGLISH_LINE })
            )
        ).toEqual({ label: ENGLISH_LINE, language: 'fr' });
    });

    it('reads an episode under its series, as the controls write it', () => {
        // `createPlaybackSessionKey` parts: episode | source | id | series.
        const episode = '7:episode|3:acc|2:e1|4:s-99';
        expect(
            titleWantedSound(
                title(episode),
                null,
                memory({ 'series|acc|s-99': GERMAN_LINE })
            )
        ).toEqual({ label: GERMAN_LINE, language: '' });
    });

    it('falls back on the settings language, and says null when nothing is wanted', () => {
        // No `label` key at all: nothing remembered is not an empty line.
        expect(
            titleWantedSound(title('film-42'), languages('en'), memory({}))
        ).toStrictEqual({ language: 'en' });
        expect(
            titleWantedSound(null, languages('en'), memory({}))
        ).toStrictEqual({ language: 'en' });
        expect(
            titleWantedSound(title('film-42'), languages(''), memory({}))
        ).toBeNull();
        expect(titleWantedSound(null, null, memory({}))).toBeNull();
    });
});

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

/** A phone's <video> showing picture without a byte of sound. */
function mutePhoneVideo() {
    const video = phoneVideo();
    Object.defineProperty(video, 'webkitAudioDecodedByteCount', {
        configurable: true,
        value: 0,
    });
    Object.defineProperty(video, 'webkitVideoDecodedByteCount', {
        configurable: true,
        value: 812_000,
    });
    return video;
}

/** 3 s of the film with picture and no sound. */
async function playMute(video: HTMLVideoElement) {
    video.dispatchEvent(new Event('loadedmetadata'));
    video.currentTime = 3.2;
    video.dispatchEvent(new Event('timeupdate'));
    await flush();
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

function phoneBridge(
    open: AudioRelayOpenResult = OPENED,
    tracks: AudioRelayFilmTracks | null = { audioTracks: LISTED }
) {
    return {
        openAudioRelay: jest.fn().mockResolvedValue(open),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
        listAudioRelayTracks: jest.fn().mockResolvedValue(tracks),
    } satisfies AudioRelayBridge;
}

function relayWanting(
    wanted: WantedSound | null,
    bridge: AudioRelayBridge = phoneBridge(),
    video = phoneVideo(),
    startTime = 0
) {
    const play = jest.fn();
    const wantedSound = jest.fn(() => wanted);
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => startTime,
        onChange: jest.fn(),
        play,
        bridge: () => bridge,
        wantedSound,
    });
    relay.attach();
    return { relay, video, play, wantedSound };
}

describe('the relay plays the wanted sound from the first frame (C423 B)', () => {
    it('opens a film played as it is through the relay, in the remembered language, before it loads', async () => {
        const bridge = phoneBridge();
        const { relay, video } = relayWanting(
            { label: ENGLISH_LINE },
            bridge,
            phoneVideo(),
            25
        );
        relay.watch({ url: FILM });

        expect(relay.openBeforeLoad()).toBe(true);
        // The element let go at once: one connection, the PC's.
        expect(sourceOf(video)).toBeUndefined();
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        expect(sourceOf(video)).toBe(`${RELAY}?start=25&audio=1`);
        expect(relay.filmAudio.menu().find((line) => line.selected)?.id).toBe(
            1
        );
    });

    it('gives the file back as it is when the wanted sound is its first, the list kept for ⚙', async () => {
        const bridge = phoneBridge();
        const { relay, video, play } = relayWanting(
            { language: 'fr' },
            bridge,
            phoneVideo(),
            25
        );
        relay.watch({ url: FILM });

        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(relay.isActive).toBe(false);
        expect(sourceOf(video)).toBe(FILM);
        expect(play).toHaveBeenCalled();
        // ⚙ lists them at once: no second read by the PC.
        relay.filmAudio.list();
        expect(bridge.listAudioRelayTracks).not.toHaveBeenCalled();
        expect(relay.filmAudio.menu().find((line) => line.selected)?.id).toBe(
            0
        );

        // Nothing is still opening: ⚙'s choice opens the relay at once.
        relay.filmAudio.select(1);
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=1`);
    });

    it('gives the file back when the film has a single sound, or the relay is refused', async () => {
        const single = phoneBridge({ ok: true, token: 'abc', url: RELAY });
        const first = relayWanting({ language: 'en' }, single);
        first.relay.watch({ url: FILM });
        expect(first.relay.openBeforeLoad()).toBe(true);
        await flush();
        expect(single.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(sourceOf(first.video)).toBe(FILM);

        const refused = phoneBridge({ ok: false, reason: 'unavailable' });
        const second = relayWanting({ language: 'en' }, refused);
        second.relay.watch({ url: FILM });
        expect(second.relay.openBeforeLoad()).toBe(true);
        await flush();
        expect(sourceOf(second.video)).toBe(FILM);
    });

    it('still watches the file given back for a sound it cannot play', async () => {
        const bridge = phoneBridge();
        const video = mutePhoneVideo();
        const { relay } = relayWanting({ language: 'fr' }, bridge, video);
        relay.watch({ url: FILM });
        relay.openBeforeLoad();
        await flush();
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);

        await playMute(video);

        // As before C423 B: 3 s without a byte of sound, the relay.
        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(relay.isActive).toBe(true);
    });

    it('still watches the file given back after a refused relay', async () => {
        const bridge = phoneBridge();
        bridge.openAudioRelay.mockResolvedValueOnce({
            ok: false,
            reason: 'unavailable',
        });
        const video = mutePhoneVideo();
        const { relay } = relayWanting({ language: 'en' }, bridge, video);
        relay.watch({ url: FILM });
        relay.openBeforeLoad();
        await flush();
        expect(sourceOf(video)).toBe(FILM);

        await playMute(video);

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(relay.isActive).toBe(true);
    });

    it('leaves the sound to the controls on the PC, even for a film relayed anyway', async () => {
        rememberSoundlessFilm(FILM);
        const bridge = phoneBridge();
        const { relay, video } = relayWanting(
            { language: 'de' },
            bridge,
            phoneVideo({ length: 2 })
        );
        relay.watch({ url: FILM });

        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        // Every sound in the MP4: Chromium lists them, the menu chooses.
        expect(sourceOf(video)).toBe(`${RELAY}?start=0`);
    });

    it('poses the wanted sound on a film relayed anyway, with no second opening', async () => {
        rememberSoundlessFilm(FILM);
        const bridge = phoneBridge();
        const { relay, video } = relayWanting({ language: 'de' }, bridge);
        relay.watch({ url: FILM });

        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(bridge.closeAudioRelay).not.toHaveBeenCalled();
        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=2`);
    });

    it('lets a choice made this session win over the memory', async () => {
        rememberFilmAudio(FILM, 1);
        const bridge = phoneBridge();
        const { relay, video } = relayWanting({ language: 'de' }, bridge);
        relay.watch({ url: FILM });

        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(sourceOf(video)).toBe(`${RELAY}?start=0&audio=1`);
    });

    it('asks nothing without a wanted sound, on the PC, or without a bridge', async () => {
        const none = phoneBridge();
        const nothing = relayWanting(null, none);
        nothing.relay.watch({ url: FILM });
        expect(nothing.relay.openBeforeLoad()).toBe(false);
        // An empty line and no language want nothing either.
        const empty = relayWanting({ label: '', language: '' }, none);
        empty.relay.watch({ url: FILM });
        expect(empty.relay.openBeforeLoad()).toBe(false);

        // The PC's Chromium lists its own sounds: the controls choose.
        const pc = phoneBridge();
        const own = relayWanting(
            { language: 'en' },
            pc,
            phoneVideo({ length: 2 })
        );
        own.relay.watch({ url: FILM });
        expect(own.relay.openBeforeLoad()).toBe(false);

        const alone = new HtmlVideoAudioRelay({
            video: phoneVideo(),
            getStartTime: () => 0,
            onChange: jest.fn(),
            play: jest.fn(),
            bridge: () => null,
            wantedSound: () => ({ language: 'en' }),
        });
        alone.watch({ url: FILM });
        expect(alone.openBeforeLoad()).toBe(false);

        await flush();
        expect(none.openAudioRelay).not.toHaveBeenCalled();
        expect(pc.openAudioRelay).not.toHaveBeenCalled();
    });

    it('drops the answer of a film left meanwhile', async () => {
        let answer: (result: AudioRelayOpenResult) => void = () => undefined;
        const bridge = {
            ...phoneBridge(),
            openAudioRelay: jest.fn(
                () =>
                    new Promise<AudioRelayOpenResult>((resolve) => {
                        answer = resolve;
                    })
            ),
        } satisfies AudioRelayBridge;
        const { relay, video, play } = relayWanting({ language: 'fr' }, bridge);
        relay.watch({ url: FILM });
        relay.openBeforeLoad();
        relay.watch({ url: `${FILM}?other` });

        answer(OPENED);
        await flush();

        expect(sourceOf(video)).toBeUndefined();
        expect(play).not.toHaveBeenCalled();
        expect(bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
    });
});
