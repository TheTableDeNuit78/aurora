import { TestBed } from '@angular/core/testing';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';

const STREAM_URL = 'http://portal.example:8080/live/ch1.ts';
const GATED_PLAYBACK = {
    streamUrl: STREAM_URL,
    title: 'Gated Channel',
    headers: {
        'User-Agent': 'MAG250',
        Referer: 'http://portal.example',
        Cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01; stb_lang=en_US',
        Authorization: 'Bearer TOKEN123',
    },
};

/** Two players: the one on screen, and the one it replaces. */
const PLAYER = {};
const OTHER_PLAYER = {};

describe('ElectronStreamHeadersService', () => {
    let service: ElectronStreamHeadersService;
    let setUserAgent: jest.Mock;

    beforeEach(() => {
        setUserAgent = jest.fn().mockResolvedValue(true);
        (window as unknown as { electron?: unknown }).electron = {
            setUserAgent,
        };
        service = TestBed.inject(ElectronStreamHeadersService);
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it.each<{ origin?: string; headers: Record<string, string> }>([
        {
            origin: 'https://explicit.example',
            headers: { Origin: 'https://fallback.example' },
        },
        { headers: { oRiGiN: 'https://explicit.example' } },
    ])(
        'forwards an explicit or case-insensitive Origin override',
        async (metadata) => {
            await service.apply(
                {
                    streamUrl: STREAM_URL,
                    title: 'Synthetic stream',
                    referer: 'https://referer.example/watch',
                    ...metadata,
                },
                PLAYER
            );
            expect(setUserAgent).toHaveBeenCalledWith(
                undefined,
                'https://referer.example/watch',
                STREAM_URL,
                undefined,
                'https://explicit.example'
            );
        }
    );

    it('forwards an Origin-only override without inventing a Referer', async () => {
        await service.apply(
            {
                streamUrl: STREAM_URL,
                title: 'Synthetic stream',
                origin: 'https://explicit.example',
            },
            PLAYER
        );
        expect(setUserAgent).toHaveBeenCalledWith(
            undefined,
            undefined,
            STREAM_URL,
            undefined,
            'https://explicit.example'
        );
    });

    it('returns null without an Electron bridge (PWA)', () => {
        delete (window as unknown as { electron?: unknown }).electron;

        expect(service.apply(GATED_PLAYBACK, PLAYER)).toBeNull();
        service.prepare();
        expect(service.needsNothing(GATED_PLAYBACK)).toBe(true);
        expect(setUserAgent).not.toHaveBeenCalled();
    });

    // 5-DIRECT-F5: a channel waited for an answer nothing depended on.
    it('waits for nothing between two playbacks without a header', async () => {
        const plain = { streamUrl: STREAM_URL, title: 'Plain Channel' };
        // What the slot holds is not known before the first one.
        await expect(service.apply(plain, PLAYER)).resolves.toBe(true);
        expect(service.apply(plain, OTHER_PLAYER)).toBeNull();
        // Told all the same: the slot has other owners (M3U).
        expect(setUserAgent).toHaveBeenCalledTimes(2);

        // The headers of the one before could still be there.
        expect(service.apply(GATED_PLAYBACK, PLAYER)).not.toBeNull();
        service.clear(PLAYER);
        expect(service.apply(plain, OTHER_PLAYER)).not.toBeNull();
        expect(service.apply(plain, PLAYER)).toBeNull();
    });

    // 5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4: the film asked in the
    // click cannot wait for that first answer.
    it('waits for nothing at the first playback either, once prepared', async () => {
        const plain = { streamUrl: STREAM_URL, title: 'Plain Film' };
        expect(service.needsNothing(plain)).toBe(false);
        service.prepare();
        service.prepare();
        // No scope of its own, the global override (M3U) left alone.
        expect(setUserAgent.mock.calls).toEqual([[undefined, undefined, '']]);
        expect(service.needsNothing(plain)).toBe(false);
        await new Promise((answered) => setTimeout(answered));
        expect(service.needsNothing(plain)).toBe(true);
        expect(service.needsNothing(GATED_PLAYBACK)).toBe(false);
        expect(service.apply(plain, PLAYER)).toBeNull();

        // A playback that sets its headers says what the slot holds.
        void service.apply(GATED_PLAYBACK, PLAYER);
        service.prepare();
        expect(setUserAgent).toHaveBeenCalledTimes(3);
        expect(service.needsNothing(plain)).toBe(false);
    });

    it('leaves the last word to a playback that came while it was prepared', async () => {
        service.prepare();
        const gated = service.apply(GATED_PLAYBACK, PLAYER);
        await expect(gated).resolves.toBe(true);
        expect(
            service.needsNothing({ streamUrl: STREAM_URL, title: 'Plain Film' })
        ).toBe(false);
    });

    it.each(['User-Agent', 'Referer', 'Origin', 'Cookie', 'Authorization'])(
        'waits for its %s alone',
        (name) => {
            const plain = { streamUrl: STREAM_URL, title: 'Plain Channel' };
            void service.apply(plain, PLAYER);
            const gated = { ...plain, headers: { [name]: 'one' } };
            expect(service.apply(gated, PLAYER)).not.toBeNull();
        }
    );

    it('extracts the full header set and scopes it to the stream URL', async () => {
        await expect(service.apply(GATED_PLAYBACK, PLAYER)).resolves.toBe(true);

        expect(setUserAgent).toHaveBeenCalledWith(
            'MAG250',
            'http://portal.example',
            STREAM_URL,
            {
                authorization: 'Bearer TOKEN123',
                cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01; stb_lang=en_US',
            },
            undefined
        );
    });

    it('prefers explicit userAgent/referer fields over the headers map', async () => {
        await service.apply(
            {
                ...GATED_PLAYBACK,
                userAgent: 'ExplicitAgent/1.0',
                referer: 'http://explicit.example',
            },
            PLAYER
        );

        expect(setUserAgent).toHaveBeenCalledWith(
            'ExplicitAgent/1.0',
            'http://explicit.example',
            STREAM_URL,
            expect.anything(),
            undefined
        );
    });

    it('omits the credentials object when the playback carries none', async () => {
        await service.apply(
            {
                streamUrl: 'https://example.com/live/plain.m3u8',
                title: 'Plain Channel',
                userAgent: 'PlainAgent/1.0',
            },
            PLAYER
        );

        expect(setUserAgent).toHaveBeenCalledWith(
            'PlainAgent/1.0',
            undefined,
            'https://example.com/live/plain.m3u8',
            undefined,
            undefined
        );
    });

    it('reports a superseded apply as not current', async () => {
        const resolvers: Array<() => void> = [];
        setUserAgent.mockImplementation(
            () =>
                new Promise<boolean>((resolve) =>
                    resolvers.push(() => resolve(true))
                )
        );

        const first = service.apply(GATED_PLAYBACK, PLAYER);
        const second = service.apply(
            {
                ...GATED_PLAYBACK,
                streamUrl: 'http://portal.example:8080/live/ch2.ts',
            },
            OTHER_PLAYER
        );

        resolvers[0]();
        resolvers[1]();

        await expect(first).resolves.toBe(false);
        await expect(second).resolves.toBe(true);
    });

    it('clears the override only while the caller still owns the slot, and never twice', async () => {
        await service.apply(GATED_PLAYBACK, PLAYER);
        setUserAgent.mockClear();

        // A stale consumer (e.g. a destroyed component) must not wipe the
        // override a newer playback configured.
        service.clear(OTHER_PLAYER);
        expect(setUserAgent).not.toHaveBeenCalled();

        service.clear(PLAYER);
        expect(setUserAgent).toHaveBeenCalledWith(
            undefined,
            undefined,
            STREAM_URL
        );

        setUserAgent.mockClear();
        service.clear(PLAYER);
        expect(setUserAgent).not.toHaveBeenCalled();
    });

    // 4b-1 — the channel of the PC's mini, started again from Favorites: one
    // address, two players. The mini goes while the new one waits for its
    // headers (18 Dec 2026: no source, a black screen).
    it('keeps a new player on the same address when the one it replaces goes', async () => {
        await service.apply(GATED_PLAYBACK, OTHER_PLAYER);
        setUserAgent.mockClear();

        const started = service.apply(GATED_PLAYBACK, PLAYER);
        service.clear(OTHER_PLAYER);

        await expect(started).resolves.toBe(true);
        // Its own headers alone: none wiped behind it.
        expect(setUserAgent).toHaveBeenCalledTimes(1);

        service.clear(PLAYER);
        expect(setUserAgent).toHaveBeenLastCalledWith(
            undefined,
            undefined,
            STREAM_URL
        );
    });

    it('resolves instead of throwing when the bridge rejects', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* silence */
        });
        setUserAgent.mockRejectedValue(new Error('ipc down'));

        await expect(service.apply(GATED_PLAYBACK, PLAYER)).resolves.toBe(true);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
