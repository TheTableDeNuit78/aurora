import type { AudioRelayOpenResult } from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import {
    RELAY_CUT_END_MARGIN_SECONDS,
    RELAY_CUT_PROGRESS_SECONDS,
    RelayCutStream,
} from './html-video-audio-relay-cut';
import { AUDIO_RELAY_JUMP_SETTLE_MS as SETTLE } from './html-video-audio-relay-jumps';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';
import { HtmlVideoElementSession } from './html-video-element-session';

/**
 * 3R-TEL-REPRISE-1MIN-F4 (Hugo, 10 Dec 2026 at 17:13: « j'étais à 26
 * minutes. Et quand je suis retourné sur Google pour terminer l'épisode, il
 * m'a mis à 1 minute »). A relay's stream that ends short of the film was
 * cut (its ffmpeg stopped): the relay restarts where the element was, and
 * the session does not say the film ended. The helpers follow
 * `html-video-audio-relay-jumps.spec.ts`'s.
 */

const FILM = 'http://panel.example/series/u/p/921628.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';
const LENGTH = 2612;

afterEach(() => forgetSoundlessFilms());

function setVideo(video: HTMLVideoElement, name: string, value: unknown) {
    Object.defineProperty(video, name, {
        configurable: true,
        writable: true,
        value,
    });
}

/** An element at `currentTime`, nobody told of its cuts. */
function videoAt(currentTime: number): { video: HTMLVideoElement } {
    const video = document.createElement('video');
    setVideo(video, 'currentTime', currentTime);
    return { video };
}

/** A relay whose stream started at `offset`; a seek starts it elsewhere. */
function fakeRelay(offset: number) {
    const relay = {
        offset,
        timeline: () => ({
            offsetSeconds: relay.offset,
            durationSeconds: LENGTH,
        }),
        seek: jest.fn((seconds: number) => {
            relay.offset = seconds;
            return true;
        }),
    };
    return relay;
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

/**
 * An episode the relay took at its metadata, with the player's session on
 * the same element (the session first, as the player attaches them) and its
 * restart wired as the player does; each later load() recorded.
 */
async function relayEpisode(
    durationSeconds = LENGTH,
    film = FILM,
    onCut?: (url: string) => void
) {
    const video = document.createElement('video');
    setVideo(video, 'audioTracks', { length: 0 });
    setVideo(video, 'duration', durationSeconds);
    setVideo(video, 'paused', false);
    setVideo(video, 'currentTime', 0);
    const asked: (string | undefined)[] = [];
    let tracking = false;
    video.load = jest.fn(() => {
        if (tracking) asked.push(sourceOf(video));
        // As Chromium's load(): back to 0, paused.
        setVideo(video, 'currentTime', 0);
        setVideo(video, 'paused', true);
        setVideo(video, 'ended', false);
    });
    const bridge = {
        openAudioRelay: jest.fn().mockResolvedValue({
            ok: true,
            token: 'abc',
            url: RELAY,
        } satisfies AudioRelayOpenResult),
        closeAudioRelay: jest.fn().mockResolvedValue(undefined),
    } satisfies AudioRelayBridge;
    const play = jest.fn(() => setVideo(video, 'paused', false));
    const ended = jest.fn();
    const times: PlayerTimeUpdate[] = [];
    let relay: HtmlVideoAudioRelay | null = null;
    const session = new HtmlVideoElementSession({
        video,
        getChannelUrl: () => film,
        getStartTime: () => 0,
        emitPlaybackIssue: jest.fn(),
        emitTimeUpdate: (time) => times.push(time),
        emitPlaybackEnded: ended,
        timeline: () => relay?.timeline() ?? null,
        restartCutStream: () => relay?.restartCutStream() ?? false,
    });
    relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => 0,
        onChange: jest.fn(),
        play,
        bridge: () => bridge,
        warn: jest.fn(),
        onCut,
    });
    session.attach();
    relay.attach();
    relay.watch({ url: film });
    video.dispatchEvent(new Event('loadedmetadata'));
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(relay.isActive).toBe(true);
    tracking = true;
    return { video, relay, session, play, ended, asked, times };
}

/** The element reached the end of the relay's stream, `played` into it. */
function streamEnds(video: HTMLVideoElement, played: number): void {
    setVideo(video, 'currentTime', played);
    // Chromium: paused, then `ended`.
    setVideo(video, 'paused', true);
    setVideo(video, 'ended', true);
    video.dispatchEvent(new Event('ended'));
}

describe('RelayCutStream', () => {
    it('restarts a stream that ended short of the film, at the second reached', () => {
        expect(new RelayCutStream().restartAt(60, 1500, LENGTH)).toBe(1560);
    });

    it('believes an end within the margin of the film, or of a film of unknown length', () => {
        const cut = new RelayCutStream();
        const lastBelieved = LENGTH - RELAY_CUT_END_MARGIN_SECONDS;
        expect(cut.restartAt(60, lastBelieved - 60, LENGTH)).toBeNull();
        expect(cut.restartAt(60, lastBelieved - 60 - 0.5, LENGTH)).toBe(
            lastBelieved - 0.5
        );
        expect(cut.restartAt(60, 1500, 0)).toBeNull();
        expect(cut.restartAt(60, 1500, -1)).toBeNull();
        expect(cut.restartAt(60, 1500, Number.NaN)).toBeNull();
        expect(cut.restartAt(60, 1500, Number.POSITIVE_INFINITY)).toBeNull();
        expect(cut.restartAt(60, Number.NaN, LENGTH)).toBeNull();
    });

    it('restarts the relay at the second reached, playing', () => {
        const relay = fakeRelay(60);
        expect(new RelayCutStream().restart(relay, videoAt(1500))).toBe(true);
        expect(relay.seek.mock.calls).toEqual([[1560, true]]);
    });

    it('takes the restart’s stream ending again without moving on for the film’s end', () => {
        const cut = new RelayCutStream();
        const relay = fakeRelay(0);
        expect(cut.restart(relay, videoAt(1560))).toBe(true);
        // The restart at 1560 ended at once: the provider's file stops there.
        expect(cut.restart(relay, videoAt(RELAY_CUT_PROGRESS_SECONDS))).toBe(
            false
        );
        expect(relay.seek).toHaveBeenCalledTimes(1);
        // It moved on past the tolerance: another cut.
        expect(
            cut.restart(relay, videoAt(RELAY_CUT_PROGRESS_SECONDS + 1))
        ).toBe(true);
        expect(relay.seek).toHaveBeenLastCalledWith(
            1560 + RELAY_CUT_PROGRESS_SECONDS + 1,
            true
        );
    });

    it('a stream started elsewhere — a jump of the viewer’s, another film — is a new one', () => {
        const cut = new RelayCutStream();
        const relay = fakeRelay(0);
        cut.restart(relay, videoAt(1560));
        // Nobody was told: it restarted already.
        expect(cut.resume(relay)).toBe(false);
        relay.offset = 1500;
        expect(cut.restart(relay, videoAt(1))).toBe(true);
        expect(relay.seek).toHaveBeenLastCalledWith(1501, true);
    });

    it('a cut told is forgotten once restarted: read again from the second its stream began at, the film does not jump to it', () => {
        const cut = new RelayCutStream();
        const relay = fakeRelay(0);
        const told = { ...videoAt(1560), onCut: jest.fn() };
        expect(cut.restart(relay, told, FILM)).toBe(true);
        expect(cut.resume(relay)).toBe(true);
        // Back to the film's start, whose connection fails this time.
        relay.offset = 0;
        expect(cut.resume(relay)).toBe(false);
        expect(relay.seek.mock.calls).toEqual([[1560, true]]);
    });

    it('does nothing without a relay', () => {
        const cut = new RelayCutStream();
        const seek = jest.fn(() => true);
        expect(cut.restart(null, videoAt(1500))).toBe(false);
        expect(cut.restart({ timeline: () => null, seek }, videoAt(1500))).toBe(
            false
        );
        expect(seek).not.toHaveBeenCalled();
    });
});

describe('HtmlVideoAudioRelay — its stream cut mid-film (3R-TEL-REPRISE-1MIN-F4)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('restarts where the element was, playing, and the film does not end', async () => {
        const { video, relay, play, ended, asked } = await relayEpisode();
        // Taken over at 1 min, played to 26 min.
        relay.seek(60);
        jest.advanceTimersByTime(SETTLE);
        asked.length = 0;
        play.mockClear();

        streamEnds(video, 1500);

        expect(ended).not.toHaveBeenCalled();
        expect(asked).toEqual([`${RELAY}?start=1560`]);
        expect(relay.timeline()?.offsetSeconds).toBe(1560);
        expect(play).toHaveBeenCalledTimes(1);
    });

    it('the film’s real end still ends it — its next episode may follow', async () => {
        const { video, relay, ended, asked } = await relayEpisode();
        relay.seek(2000);
        jest.advanceTimersByTime(SETTLE);
        asked.length = 0;

        streamEnds(video, LENGTH - 2000 - 1);

        expect(ended).toHaveBeenCalledTimes(1);
        expect(asked).toEqual([]);
    });

    it('a restart that ends again without moving on is the end', async () => {
        const { video, ended, asked } = await relayEpisode();
        streamEnds(video, 1560);
        expect(asked).toEqual([`${RELAY}?start=1560`]);
        expect(ended).not.toHaveBeenCalled();

        streamEnds(video, 1);

        expect(ended).toHaveBeenCalledTimes(1);
        expect(asked).toEqual([`${RELAY}?start=1560`]);
    });

    it('after a jump of the viewer’s, a new cut restarts again', async () => {
        const { video, relay, ended, asked } = await relayEpisode();
        streamEnds(video, 1560);
        relay.seek(600);
        jest.advanceTimersByTime(SETTLE);
        asked.length = 0;

        streamEnds(video, 900);

        expect(ended).not.toHaveBeenCalled();
        expect(asked).toEqual([`${RELAY}?start=1500`]);
    });

    // 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1 (Hugo, 22 Dec 2026, #2628):
    // his parents share the account, and its provider keeps the most recent
    // connection: a relay restarted at once cut them.
    it('on an account, tells the cut and restarts the same relay once it has a place', async () => {
        const onCut = jest.fn();
        const { video, relay, session, play, ended, asked, times } =
            await relayEpisode(LENGTH, FILM, onCut);
        video.dispatchEvent(new Event('playing'));
        relay.seek(60);
        jest.advanceTimersByTime(SETTLE);
        video.dispatchEvent(new Event('playing'));
        asked.length = 0;
        play.mockClear();

        streamEnds(video, 1500);

        expect(onCut.mock.calls).toEqual([[FILM]]);
        expect([ended.mock.calls, asked]).toEqual([[], []]);
        // Paused by its end, not by him: a film he paused stays cut.
        expect(session.moment()).toMatchObject({
            phase: 'play',
            positionSeconds: 1560,
        });
        expect(session.moment().paused).toBeUndefined();

        times.length = 0;
        expect(relay.resumeCut()).toBe(true);
        expect(asked).toEqual([`${RELAY}?start=1560`]);
        expect(play).toHaveBeenCalledTimes(1);
        // What load() left behind is no picture: « Reconnexion… » stays.
        video.dispatchEvent(new Event('timeupdate'));
        video.dispatchEvent(new Event('playing'));
        video.dispatchEvent(new Event('timeupdate'));
        expect(times.map(({ playing }) => playing)).toEqual([false, true]);
        // Once per cut told.
        expect(relay.resumeCut()).toBe(false);

        // Its restart ends without moving on: the film's end, told as such.
        streamEnds(video, 1);
        expect(ended).toHaveBeenCalledTimes(1);
        expect(onCut).toHaveBeenCalledTimes(1);
        expect(asked).toHaveLength(1);
    });

    it('a cut told, then a jump or another film: nothing of it restarts', async () => {
        const { video, relay, asked } = await relayEpisode(
            LENGTH,
            FILM,
            jest.fn()
        );
        streamEnds(video, 1500);
        relay.seek(600);
        jest.advanceTimersByTime(SETTLE);
        asked.length = 0;
        expect(relay.resumeCut()).toBe(false);

        streamEnds(video, 1500);
        relay.watch({ url: `${FILM}2` });
        expect(relay.resumeCut()).toBe(false);
        expect(asked).toEqual([]);
    });

    it('a file on nobody’s account restarts at once, as before', async () => {
        const onCut = jest.fn();
        const { video, ended, asked } = await relayEpisode(
            LENGTH,
            'http://files.example/921628.mkv',
            onCut
        );

        streamEnds(video, 1500);

        expect(asked).toEqual([`${RELAY}?start=1500`]);
        expect([ended.mock.calls, onCut.mock.calls]).toEqual([[], []]);
    });

    it('a film of unknown length believes its end', async () => {
        const { video, ended, asked } = await relayEpisode(Number.NaN);

        streamEnds(video, 1500);

        expect(ended).toHaveBeenCalledTimes(1);
        expect(asked).toEqual([]);
    });

    it('a film played as it is (no relay) ends as before', () => {
        const video = document.createElement('video');
        const ended = jest.fn();
        const relay = new HtmlVideoAudioRelay({
            video,
            getStartTime: () => 0,
            onChange: jest.fn(),
            play: jest.fn(),
            bridge: () => null,
        });
        const session = new HtmlVideoElementSession({
            video,
            getChannelUrl: () => FILM,
            getStartTime: () => 0,
            emitPlaybackIssue: jest.fn(),
            emitTimeUpdate: jest.fn(),
            emitPlaybackEnded: ended,
            restartCutStream: () => relay.restartCutStream(),
        });
        session.attach();
        relay.attach();
        relay.watch({ url: FILM });
        setVideo(video, 'duration', LENGTH);
        streamEnds(video, 1500);

        expect(ended).toHaveBeenCalledTimes(1);
    });
});
