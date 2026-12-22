import { EventEmitter } from 'node:events';

const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                mockHandlers.set(channel, handler);
            }
        ),
    },
}));

import type {
    AudioRelayServer,
    AudioRelayServerDeps,
} from '../services/audio-relay/audio-relay.server';
import {
    AUDIO_RELAY_CLOSE,
    AUDIO_RELAY_OPEN,
    AUDIO_RELAY_SUBTITLES,
    audioRelay,
    openAudioRelay,
    registerAudioRelayEvents,
} from './audio-relay.events';

const FRE = { index: 0, language: 'fre', title: '' };

function fakeRelay(
    opened: { token: string; url: string } | null = {
        token: 'tok',
        url: 'http://127.0.0.1:5000/audio-relay/tok',
    },
    verdict = 'relay'
) {
    return {
        // The listing reads the subtitle tracks only when it read the film.
        inspectDetails: jest.fn().mockResolvedValue({
            verdict,
            durationSeconds: null,
            ...(verdict === 'unknown' ? {} : { subtitles: [FRE] }),
        }),
        open: jest.fn().mockResolvedValue(opened),
        close: jest.fn(),
        closeOwner: jest.fn(),
        shutdown: jest.fn(),
        readSubtitles: jest.fn().mockReturnValue({
            tracks: [FRE],
            cues: [],
            next: 0,
        }),
    };
}

const asServer = (relay: ReturnType<typeof fakeRelay>) =>
    relay as unknown as AudioRelayServer;

describe('openAudioRelay', () => {
    it('opens a relay for an http(s) film, a panel on the home network included', async () => {
        const relay = fakeRelay();

        const result = await openAudioRelay(
            {
                url: 'http://192.168.1.20:8080/movie/u/p/42.mkv',
                userAgent: 'VLC/3.0',
                referer: 'http://192.168.1.20/',
                origin: 7 as never,
            },
            3,
            asServer(relay)
        );

        expect(result).toEqual({
            ok: true,
            token: 'tok',
            url: 'http://127.0.0.1:5000/audio-relay/tok',
        });
        expect(relay.open).toHaveBeenCalledWith(
            {
                url: 'http://192.168.1.20:8080/movie/u/p/42.mkv',
                userAgent: 'VLC/3.0',
                referer: 'http://192.168.1.20/',
                origin: null,
            },
            3,
            // C291 b: the text subtitle tracks the listing read.
            { subtitleTracks: [FRE] }
        );
    });

    it.each([
        [2712.5, { durationSeconds: 2712.5 }],
        [0, {}],
        [Number.NaN, {}],
        [null, {}],
    ])(
        'C329 a: gives the length the listing read (%p), the only one of a relay opened before the file loads',
        async (duration, expected) => {
            const relay = fakeRelay();
            relay.inspectDetails.mockResolvedValue({
                verdict: 'relay',
                durationSeconds: duration,
            });

            await expect(
                openAudioRelay(
                    { url: 'http://10.0.0.2/series/u/p/7.mkv' },
                    -1,
                    asServer(relay)
                )
            ).resolves.toEqual({
                ok: true,
                token: 'tok',
                url: 'http://127.0.0.1:5000/audio-relay/tok',
                ...expected,
            });
        }
    );

    it.each([
        ['a file path', 'file:///C:/Windows/win.ini'],
        ['an ffmpeg protocol', 'concat:/a|/b'],
        ['embedded credentials', 'http://user:pass@192.168.1.20/movie.mkv'],
        ['no URL at all', ''],
    ])('refuses %s and starts nothing', async (_label, url) => {
        const relay = fakeRelay();

        await expect(
            openAudioRelay({ url }, 1, asServer(relay))
        ).resolves.toEqual({
            ok: false,
            reason: 'invalid-url',
        });
        expect(relay.open).not.toHaveBeenCalled();
        expect(relay.inspectDetails).not.toHaveBeenCalled();
    });

    it.each(['no-audio', 'unsupported-video'])(
        'opens nothing when the tracks say %s: the film plays as it is',
        async (verdict) => {
            const relay = fakeRelay(undefined, verdict);

            await expect(
                openAudioRelay(
                    { url: 'http://10.0.0.2/movie.webm', userAgent: 'VLC/3.0' },
                    1,
                    asServer(relay)
                )
            ).resolves.toEqual({ ok: false, reason: verdict });
            // The listing reads the source with the playlist's headers too.
            expect(relay.inspectDetails).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'http://10.0.0.2/movie.webm',
                    userAgent: 'VLC/3.0',
                })
            );
            expect(relay.open).not.toHaveBeenCalled();
        }
    );

    it('still tries the relay when the tracks could not be read', async () => {
        const relay = fakeRelay(undefined, 'unknown');

        await expect(
            openAudioRelay(
                { url: 'http://10.0.0.2/movie.mkv' },
                1,
                asServer(relay)
            )
        ).resolves.toMatchObject({ ok: true, token: 'tok' });
        expect(relay.open).toHaveBeenCalledTimes(1);
        // Its subtitle tracks unread: the relay's first request lists them.
        expect(relay.open).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'http://10.0.0.2/movie.mkv' }),
            1,
            { subtitleTracks: null }
        );
    });

    it('says unavailable when this build has no ffmpeg', async () => {
        await expect(
            openAudioRelay(
                { url: 'http://10.0.0.2/movie.mkv' },
                1,
                asServer(fakeRelay(null, 'unknown'))
            )
        ).resolves.toEqual({ ok: false, reason: 'unavailable' });
    });
});

describe('registerAudioRelayEvents', () => {
    it('closes on request, and closes everything a page left when it is destroyed', async () => {
        const relay = fakeRelay();
        registerAudioRelayEvents(asServer(relay));
        const sender = Object.assign(new EventEmitter(), { id: 12 });
        const event = { sender };

        await mockHandlers.get(AUDIO_RELAY_OPEN)?.(event, {
            url: 'http://10.0.0.2/movie.mkv',
        });
        await mockHandlers.get(AUDIO_RELAY_OPEN)?.(event, {
            url: 'http://10.0.0.2/movie2.mkv',
        });
        expect(relay.open).toHaveBeenLastCalledWith(
            expect.objectContaining({ url: 'http://10.0.0.2/movie2.mkv' }),
            12,
            { subtitleTracks: [FRE] }
        );
        // One watcher per page, however many films it opened.
        expect(sender.listenerCount('destroyed')).toBe(1);

        mockHandlers.get(AUDIO_RELAY_CLOSE)?.(event, 'tok');
        mockHandlers.get(AUDIO_RELAY_CLOSE)?.(event, { not: 'a token' });
        expect(relay.close).toHaveBeenCalledTimes(1);
        expect(relay.close).toHaveBeenCalledWith('tok');

        sender.emit('destroyed');
        expect(relay.closeOwner).toHaveBeenCalledWith(12);
    });

    it('C291 b: reads the lines since `after` for the asking page only; anything but a token gives null', async () => {
        const relay = fakeRelay();
        registerAudioRelayEvents(asServer(relay));
        const event = { sender: Object.assign(new EventEmitter(), { id: 12 }) };
        const read = mockHandlers.get(AUDIO_RELAY_SUBTITLES);

        await expect(Promise.resolve(read?.(event, 'tok', 4))).resolves.toEqual(
            {
                tracks: [FRE],
                cues: [],
                next: 0,
            }
        );
        // The owner is the asking page, never a value it sends.
        expect(relay.readSubtitles).toHaveBeenLastCalledWith('tok', 12, 4);
        read?.(event, 'tok', '4');
        expect(relay.readSubtitles).toHaveBeenLastCalledWith('tok', 12, 0);
        expect(read?.(event, { not: 'a token' }, 0)).toBeNull();
        expect(relay.readSubtitles).toHaveBeenCalledTimes(2);
        // Reading opens nothing: no watcher for a page that only reads.
        expect(event.sender.listenerCount('destroyed')).toBe(0);
    });

    it("the player's relay writes every sound track and the film's subtitles (the TV's, built in cast.events, sets neither)", () => {
        const deps = (audioRelay as unknown as { deps: AudioRelayServerDeps })
            .deps;
        expect(deps.everyAudioTrack).toBe(true);
        expect(deps.filmSubtitles).toBe(true);
    });
});
