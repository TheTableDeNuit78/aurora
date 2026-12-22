import type { AudioRelayOpenResult } from '@iptvnator/shared/interfaces';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import { SOURCE_REACH_WAIT_MS } from './html-video-audio-relay-element';
import {
    AUDIO_RELAY_JUMP_RETRY_DELAYS_MS as RETRY,
    AUDIO_RELAY_JUMP_SETTLE_MS as SETTLE,
} from './html-video-audio-relay-jumps';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';
import { forgetNoPictureFilms } from './html-video-no-picture';

/**
 * 3R-SAUT-BLOQUE-RELAIS-F4 (the case: « un saut pendant que le fournisseur
 * refuse, quand le son passe par le relais du PC […] puis dire la vraie
 * cause »): the relay failed — a refused jump after its tries, its stream
 * broken, its ffmpeg failing — and the film's server lets no connection in.
 * Given back mute, the film would wait 10 s, then say « La lecture s'est
 * coupée »: the player says « Ton fournisseur ne répond pas » at once
 * instead. Any other answer, none within 2 s, or nobody to ask: as before.
 * The helpers follow `html-video-audio-relay.spec.ts`'s.
 */

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const OTHER = 'http://panel.example/movie/u/p/43.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';

beforeEach(() => jest.useFakeTimers());

afterEach(() => {
    jest.useRealTimers();
    forgetSoundlessFilms();
    forgetNoPictureFilms();
});

function createVideo() {
    const video = document.createElement('video');
    Object.defineProperty(video, 'audioTracks', {
        configurable: true,
        value: { length: 0 },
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
    const load = jest.fn();
    video.load = load;
    return { video, load };
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

function createBridge(
    result: AudioRelayOpenResult = { ok: true, token: 'abc', url: RELAY }
) {
    return {
        openAudioRelay: jest.fn().mockResolvedValue(result),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
    } satisfies AudioRelayBridge;
}

const flush = async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

function refuse(video: HTMLVideoElement): void {
    // As Chromium does: on the <source>, not on the element.
    video.querySelector('source')?.dispatchEvent(new Event('error'));
}

/** A film the relay took at its metadata; the server's answer is `answer`. */
async function relayedFilm(
    answer: () => Promise<boolean>,
    options: { bridge?: AudioRelayBridge; asks?: boolean } = {}
) {
    const { video, load } = createVideo();
    const bridge = options.bridge ?? createBridge();
    const play = jest.fn();
    const onChange = jest.fn();
    const onPictureFailed = jest.fn();
    const sourceUnreachable = jest.fn(answer);
    const onSourceUnreachable = jest.fn();
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => 0,
        onChange,
        play,
        bridge: () => bridge,
        onPictureFailed,
        ...(options.asks === false
            ? {}
            : { sourceUnreachable, onSourceUnreachable }),
    });
    relay.attach();
    relay.watch({ url: FILM });
    video.dispatchEvent(new Event('loadedmetadata'));
    await flush();
    expect(sourceOf(video)).toBe(`${RELAY}?start=0`);
    play.mockClear();
    load.mockClear();
    return {
        video,
        load,
        bridge,
        relay,
        play,
        onPictureFailed,
        sourceUnreachable,
        onSourceUnreachable,
    };
}

describe('HtmlVideoAudioRelay: its failure, the film’s server letting no connection in (3R-SAUT-BLOQUE-RELAIS-F4)', () => {
    it('says it at once, and never gives the film back mute', async () => {
        const film = await relayedFilm(() => Promise.resolve(true));

        refuse(film.video);
        await flush();

        expect(film.bridge.closeAudioRelay).toHaveBeenCalledWith('abc');
        expect(film.relay.timeline()).toBeNull();
        expect(film.sourceUnreachable).toHaveBeenCalledTimes(1);
        expect(film.sourceUnreachable).toHaveBeenCalledWith(FILM);
        expect(film.onSourceUnreachable).toHaveBeenCalledTimes(1);
        expect(film.onSourceUnreachable).toHaveBeenCalledWith(FILM);
        expect(sourceOf(film.video)).not.toBe(FILM);
        expect(film.load).not.toHaveBeenCalled();
        expect(film.play).not.toHaveBeenCalled();
        // Its full wait passes: nothing more comes.
        jest.advanceTimersByTime(SOURCE_REACH_WAIT_MS + 10);
        await flush();
        expect(film.onSourceUnreachable).toHaveBeenCalledTimes(1);
        expect(film.load).not.toHaveBeenCalled();
    });

    it.each([
        ['answers', () => Promise.resolve(false)],
        [
            'cannot be asked (the ask fails)',
            () => Promise.reject(new Error('x')),
        ],
        [
            'cannot be asked (the ask throws)',
            (): Promise<boolean> => {
                throw new Error('x');
            },
        ],
    ])(
        'gives the film back as before when the server %s',
        async (_case, answer) => {
            const film = await relayedFilm(answer);
            film.video.currentTime = 4;

            refuse(film.video);
            await flush();

            expect(film.sourceUnreachable).toHaveBeenCalledTimes(1);
            expect(film.onSourceUnreachable).not.toHaveBeenCalled();
            expect(sourceOf(film.video)).toBe(FILM);
            expect(film.load).toHaveBeenCalledTimes(1);
            expect(film.play).toHaveBeenCalledTimes(1);
            film.video.dispatchEvent(new Event('loadedmetadata'));
            expect(film.video.currentTime).toBe(4);
        }
    );

    it('gives the film back as before when no answer comes within its wait, and a late one changes nothing', async () => {
        let answer: (value: boolean) => void = () => undefined;
        const film = await relayedFilm(
            () => new Promise<boolean>((resolve) => (answer = resolve))
        );

        refuse(film.video);
        await flush();
        jest.advanceTimersByTime(SOURCE_REACH_WAIT_MS - 1);
        await flush();
        expect(sourceOf(film.video)).not.toBe(FILM);
        expect(film.play).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1);
        await flush();
        expect(sourceOf(film.video)).toBe(FILM);
        expect(film.play).toHaveBeenCalledTimes(1);

        answer(true);
        await flush();
        expect(film.onSourceUnreachable).not.toHaveBeenCalled();
        expect(film.load).toHaveBeenCalledTimes(1);
    });

    it('leaves another film started during the ask alone', async () => {
        let answer: (value: boolean) => void = () => undefined;
        const film = await relayedFilm(
            () => new Promise<boolean>((resolve) => (answer = resolve))
        );

        refuse(film.video);
        await flush();
        film.relay.reset();
        film.relay.watch({ url: OTHER });
        answer(true);
        await flush();
        jest.advanceTimersByTime(SOURCE_REACH_WAIT_MS + 10);
        await flush();

        expect(film.onSourceUnreachable).not.toHaveBeenCalled();
        expect(film.load).not.toHaveBeenCalled();
        expect(film.play).not.toHaveBeenCalled();
    });

    it('asks after a refused jump’s last try, not before', async () => {
        const film = await relayedFilm(() => Promise.resolve(true));

        expect(film.relay.seek(72)).toBe(true);
        jest.advanceTimersByTime(SETTLE);
        refuse(film.video);
        jest.advanceTimersByTime(RETRY[0]);
        refuse(film.video);
        jest.advanceTimersByTime(RETRY[1]);
        await flush();
        expect(film.sourceUnreachable).not.toHaveBeenCalled();
        refuse(film.video);
        await flush();

        expect(film.sourceUnreachable).toHaveBeenCalledTimes(1);
        expect(film.onSourceUnreachable).toHaveBeenCalledWith(FILM);
        expect(sourceOf(film.video)).not.toBe(FILM);
    });

    it('asks too when its stream breaks while playing', async () => {
        const film = await relayedFilm(() => Promise.resolve(true));

        film.video.dispatchEvent(new Event('error'));
        await flush();

        expect(film.onSourceUnreachable).toHaveBeenCalledTimes(1);
        expect(sourceOf(film.video)).not.toBe(FILM);
    });

    it('gives the film back at once, without asking, to a host that gives no question', async () => {
        const film = await relayedFilm(() => Promise.resolve(true), {
            asks: false,
        });

        refuse(film.video);

        expect(sourceOf(film.video)).toBe(FILM);
        expect(film.play).toHaveBeenCalledTimes(1);
        expect(film.sourceUnreachable).not.toHaveBeenCalled();
    });

    it('never asks when the relay is refused at its opening: the film is given back at once, as before', async () => {
        const { video } = createVideo();
        const sourceUnreachable = jest.fn(() => Promise.resolve(true));
        const onSourceUnreachable = jest.fn();
        const bridge = createBridge({ ok: false, reason: 'unavailable' });
        const relay = new HtmlVideoAudioRelay({
            video,
            getStartTime: () => 0,
            onChange: jest.fn(),
            play: jest.fn(),
            bridge: () => bridge,
            sourceUnreachable,
            onSourceUnreachable,
        });
        relay.attach();
        relay.watch({ url: FILM });
        video.dispatchEvent(new Event('loadedmetadata'));
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(sourceOf(video)).toBe(FILM);
        expect(sourceUnreachable).not.toHaveBeenCalled();
        expect(onSourceUnreachable).not.toHaveBeenCalled();
    });
});

describe('HtmlVideoAudioRelay: a re-wrapped picture’s relay failing (C367 C kept)', () => {
    async function rewrapped(answer: () => Promise<boolean>) {
        const { video } = createVideo();
        const bridge = createBridge();
        const onPictureFailed = jest.fn();
        const onSourceUnreachable = jest.fn();
        const relay = new HtmlVideoAudioRelay({
            video,
            getStartTime: () => 42,
            onChange: jest.fn(),
            play: jest.fn(),
            bridge: () => bridge,
            onPictureFailed,
            sourceUnreachable: answer,
            onSourceUnreachable,
        });
        relay.attach();
        relay.watch({ url: FILM, videoNalLengthSize: 3 });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();
        expect(sourceOf(video)).toBe(`${RELAY}?start=42`);
        video.lastElementChild?.dispatchEvent(new Event('error'));
        await flush();
        return { video, onPictureFailed, onSourceUnreachable };
    }

    it('the server answering: the film back with today’s notice, as before', async () => {
        const film = await rewrapped(() => Promise.resolve(false));

        expect(sourceOf(film.video)).toBe(FILM);
        expect(film.onPictureFailed).toHaveBeenCalledTimes(1);
        expect(film.onSourceUnreachable).not.toHaveBeenCalled();
    });

    it('the server letting nobody in: that alone is said', async () => {
        const film = await rewrapped(() => Promise.resolve(true));

        expect(sourceOf(film.video)).not.toBe(FILM);
        expect(film.onPictureFailed).not.toHaveBeenCalled();
        expect(film.onSourceUnreachable).toHaveBeenCalledWith(FILM);
    });
});
