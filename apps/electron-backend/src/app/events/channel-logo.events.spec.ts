const mockHandlers = new Map<
    string,
    (event: unknown, address: unknown) => Promise<unknown>
>();
const mockFetch = jest.fn();
jest.mock('electron', () => ({
    ipcMain: {
        handle: (
            channel: string,
            handler: (event: unknown, address: unknown) => Promise<unknown>
        ) => mockHandlers.set(channel, handler),
    },
    session: {
        defaultSession: { fetch: (...args: unknown[]) => mockFetch(...args) },
    },
}));
jest.mock('../services/moved-pictures', () => ({
    pictureAddress: (address: string) => address.replace('old.', 'new.'),
}));

import { CHANNEL_LOGO_BYTES } from '@iptvnator/shared/interfaces';
import {
    CHANNEL_LOGO_MAX_BYTES,
    registerChannelLogoHandlers,
} from './channel-logo.events';

/** The bytes of a logo the page shows (C678 B), as the page asks them. */
describe('channel-logo.events', () => {
    const ask = (address: unknown) => {
        registerChannelLogoHandlers();
        const handler = mockHandlers.get(CHANNEL_LOGO_BYTES);
        if (!handler) throw new Error('no handler registered');
        return handler({}, address);
    };
    const png = (size = 16) => {
        const bytes = Buffer.alloc(size);
        bytes.write('\x89PNG', 'latin1');
        return bytes;
    };

    beforeEach(() => mockFetch.mockReset());

    it('gives the logo the page has just loaded, from the cache first, at its new address', async () => {
        mockFetch.mockResolvedValue(new Response(png()));

        await expect(ask('https://old.example/3.png')).resolves.toEqual(png());

        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch).toHaveBeenCalledWith(
            'https://new.example/3.png',
            expect.objectContaining({
                cache: 'force-cache',
                credentials: 'omit',
                signal: expect.any(AbortSignal),
            })
        );
    });

    // The page must read nothing else of the network, or of the PC, through it.
    it.each([
        ['a web page', () => new Response('<!doctype html><title>Box</title>')],
        ['a refusal', () => new Response(png(), { status: 404 })],
        [
            'a file said too heavy',
            () =>
                new Response(png(), {
                    headers: {
                        'content-length': `${CHANNEL_LOGO_MAX_BYTES + 1}`,
                    },
                }),
        ],
        [
            'a file too heavy that does not say so',
            () => new Response(png(CHANNEL_LOGO_MAX_BYTES + 1)),
        ],
        ['a silent site', () => Promise.reject(new Error('timeout'))],
    ])('gives nothing for %s', async (_, answer) => {
        mockFetch.mockImplementation(async () => answer());
        await expect(ask('https://logos.example/3.png')).resolves.toBeNull();
        expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it.each(['file:///C:/Windows/win.ini', 'data:image/png;base64,AA', '', 3])(
        'asks nothing at %s',
        async (address) => {
            await expect(ask(address)).resolves.toBeNull();
            expect(mockFetch).not.toHaveBeenCalled();
        }
    );
});
