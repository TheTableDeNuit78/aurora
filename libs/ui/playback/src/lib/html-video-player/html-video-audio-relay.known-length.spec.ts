import type {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import {
    type AudioRelayBridge,
    HtmlVideoAudioRelay,
} from './html-video-audio-relay';
import { forgetSoundlessFilms } from './html-video-audio-relay-sound';

/**
 * 3R-REPRISE-BANDEAU-ABSENT (5 Dec 2026, « Le Message (1976) », AC-3): a film
 * resumed through the relay opened before the load, its probe cut at 8 s,
 * had no length — no seek, no « Reprise à … » bandeau. The length measured
 * at a viewing before is the relay's last resort. Helpers trimmed from
 * `html-video-audio-relay.spec.ts` to what these tests use (over 1 200
 * lines: nothing more goes in).
 */

const FILM = 'http://panel.example/movie/u/p/42.mkv';
const OTHER_FILM = 'http://panel.example/movie/u/p/43.mkv';
const RELAY = 'http://127.0.0.1:50123/audio-relay/abc';

afterEach(() => forgetSoundlessFilms());

function createVideo() {
    const video = document.createElement('video');
    // Chromium without the AudioVideoTracks feature, where the property is
    // missing (jsdom has an always-empty list of its own).
    Object.defineProperty(video, 'audioTracks', {
        configurable: true,
        value: undefined,
    });
    Object.defineProperty(video, 'duration', {
        configurable: true,
        value: 5400, // the last film's: before the load, the relay ignores it
    });
    Object.defineProperty(video, 'paused', {
        configurable: true,
        value: false,
    });
    video.load = jest.fn();
    return { video };
}

function sourceOf(video: HTMLVideoElement): string | undefined {
    return video.querySelector('source')?.getAttribute('src') ?? undefined;
}

function createBridge(result: AudioRelayOpenResult) {
    const bridge = {
        openAudioRelay: jest.fn<
            Promise<AudioRelayOpenResult>,
            [AudioRelayOpenPayload]
        >(async () => result),
        closeAudioRelay: jest.fn<Promise<void>, [string]>(
            async () => undefined
        ),
    } satisfies AudioRelayBridge;
    return bridge;
}

function createRelay(
    video: HTMLVideoElement,
    bridge: AudioRelayBridge,
    startTime: number
) {
    const relay = new HtmlVideoAudioRelay({
        video,
        getStartTime: () => startTime,
        onChange: jest.fn(),
        play: jest.fn(),
        bridge: () => bridge,
    });
    relay.attach();
    return { relay };
}

const flush = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('HtmlVideoAudioRelay, the length known from an earlier viewing (3R-REPRISE-BANDEAU-ABSENT)', () => {
    it('B1: takes the known length when the probe gives none, and sends nothing of it to the main process', async () => {
        const { video } = createVideo();
        const bridge = createBridge({ ok: true, token: 'abc', url: RELAY });
        const { relay } = createRelay(video, bridge, 14);
        video.appendChild(document.createElement('source'));

        relay.watch({
            url: FILM,
            userAgent: 'VLC/3.0',
            audioCodec: 'eac3',
            knownDurationSeconds: 10690,
        });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(1);
        expect(bridge.openAudioRelay).toHaveBeenCalledWith({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
            startSeconds: 14,
        });
        expect(sourceOf(video)).toBe(`${RELAY}?start=14`);
        expect(relay.timeline()).toEqual({
            offsetSeconds: 14,
            durationSeconds: 10690,
        });
    });

    it("B2: the probe's length wins over the known one (the provider's file may have changed)", async () => {
        const { video } = createVideo();
        const bridge = createBridge({
            ok: true,
            token: 'abc',
            url: RELAY,
            durationSeconds: 10688,
        });
        const { relay } = createRelay(video, bridge, 14);
        video.appendChild(document.createElement('source'));

        relay.watch({
            url: FILM,
            userAgent: 'VLC/3.0',
            audioCodec: 'eac3',
            knownDurationSeconds: 10690,
        });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(relay.timeline()).toEqual({
            offsetSeconds: 14,
            durationSeconds: 10688,
        });
    });

    it('B3: with no known length and no probed one, the length stays 0 as before', async () => {
        const { video } = createVideo();
        const bridge = createBridge({ ok: true, token: 'abc', url: RELAY });
        const { relay } = createRelay(video, bridge, 14);
        video.appendChild(document.createElement('source'));

        relay.watch({ url: FILM, userAgent: 'VLC/3.0', audioCodec: 'eac3' });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(relay.timeline()).toEqual({
            offsetSeconds: 14,
            durationSeconds: 0,
        });
    });

    it("B4: a film's known length never passes to the next film", async () => {
        const { video } = createVideo();
        const bridge = createBridge({ ok: true, token: 'abc', url: RELAY });
        const { relay } = createRelay(video, bridge, 14);
        video.appendChild(document.createElement('source'));

        relay.watch({
            url: FILM,
            userAgent: 'VLC/3.0',
            audioCodec: 'eac3',
            knownDurationSeconds: 10690,
        });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();
        expect(relay.timeline()).toEqual({
            offsetSeconds: 14,
            durationSeconds: 10690,
        });

        relay.reset();
        relay.watch({
            url: OTHER_FILM,
            userAgent: 'VLC/3.0',
            audioCodec: 'eac3',
            knownDurationSeconds: null,
        });
        expect(relay.openBeforeLoad()).toBe(true);
        await flush();

        expect(bridge.openAudioRelay).toHaveBeenCalledTimes(2);
        expect(bridge.openAudioRelay).toHaveBeenLastCalledWith({
            url: OTHER_FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
            startSeconds: 14,
        });
        expect(relay.timeline()).toEqual({
            offsetSeconds: 14,
            durationSeconds: 0,
        });
    });
});

describe('HtmlVideoAudioRelay, a resume from what the PC kept of the film (5-REPRISE-RELAYEE-PISTES-RELUES-F4)', () => {
    async function resumeAt(second: number) {
        const { video } = createVideo();
        const bridge = createBridge({
            ok: true,
            token: 'abc',
            url: RELAY,
            durationSeconds: 2650,
        });
        bridge.openAudioRelay.mockResolvedValueOnce({
            ok: true,
            token: 'kept',
            url: RELAY,
            durationSeconds: 2712,
            fromKept: true,
        });
        const { relay } = createRelay(video, bridge, second);
        relay.watch({ url: FILM, audioCodec: 'eac3' });
        relay.openBeforeLoad();
        await flush();
        return {
            video,
            bridge,
            fail: async () => {
                video
                    .querySelector('source')
                    ?.dispatchEvent(new Event('error'));
                await flush();
            },
            length: () => relay.timeline()?.durationSeconds,
            /** The second said at each opening; undefined: listed. */
            said: () =>
                bridge.openAudioRelay.mock.calls.map(
                    ([payload]) => payload.startSeconds
                ),
        };
    }

    it('that does not start is opened once more with its film listed again', async () => {
        const refused = await resumeAt(600);
        expect(refused.said()).toEqual([600]);
        expect(refused.length()).toBe(2712);
        await refused.fail();
        expect(refused.bridge.closeAudioRelay).toHaveBeenCalledWith('kept');
        expect(refused.said()).toEqual([600, undefined]);
        // Another file at the same address: its own length, never the one kept.
        expect(refused.length()).toBe(2650);
        expect(sourceOf(refused.video)).toBe(`${RELAY}?start=600`);
        // Listed, and it fails again: the film goes back as it was, as ever.
        await refused.fail();
        expect(refused.said()).toHaveLength(2);
        expect(sourceOf(refused.video)).toBe(FILM);

        // Started, then broken while playing: the same, at once.
        const broken = await resumeAt(600);
        broken.video.dispatchEvent(new Event('loadedmetadata'));
        await broken.fail();
        expect(broken.said()).toEqual([600]);
        expect(sourceOf(broken.video)).toBe(FILM);

        // From its first second, the film is listed.
        expect((await resumeAt(0)).said()).toEqual([undefined]);
    });
});
