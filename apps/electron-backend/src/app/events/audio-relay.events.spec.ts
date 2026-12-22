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

import type { AudioRelayServer } from '../services/audio-relay/audio-relay.server';
import {
    AUDIO_RELAY_CLOSE,
    AUDIO_RELAY_OPEN,
    openAudioRelay,
    registerAudioRelayEvents,
} from './audio-relay.events';

function fakeRelay(
    opened: { token: string; url: string } | null = {
        token: 'tok',
        url: 'http://127.0.0.1:5000/audio-relay/tok',
    },
    verdict = 'relay'
) {
    return {
        inspect: jest.fn().mockResolvedValue(verdict),
        open: jest.fn().mockResolvedValue(opened),
        close: jest.fn(),
        closeOwner: jest.fn(),
        shutdown: jest.fn(),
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
            3
        );
    });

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
        expect(relay.inspect).not.toHaveBeenCalled();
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
            expect(relay.inspect).toHaveBeenCalledWith(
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
            12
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
});
