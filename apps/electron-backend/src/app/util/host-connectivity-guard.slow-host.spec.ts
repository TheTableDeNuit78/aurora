/**
 * The guard against a real socket: a panel that accepts the connection and
 * then never answers (the "connection keeps dropping" reports) versus a port
 * nothing listens on. Real axios, real loopback servers, short timeouts.
 * And, on the same kind of socket, the connection portal requests share.
 */

import { createServer, Server } from 'node:http';
import { AddressInfo, Socket } from 'node:net';
import {
    beginGuardedHostRequest,
    releaseGuardedHostRequest,
    reportGuardedHostConnected,
    reportGuardedHostFailure,
    resetHostConnectivityGuardForTests,
} from './host-connectivity-guard';
import { requestWithValidatedRedirects } from './validated-axios';

const REQUEST_TIMEOUT_MS = 150;

async function withSilentServer<T>(
    run: (origin: string) => Promise<T>
): Promise<T> {
    const server: Server = createServer(() => undefined);
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    try {
        return await run(
            `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        );
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

/** One guarded request the way the Xtream handler issues it. */
async function guardedRequest(origin: string): Promise<string | undefined> {
    const url = `${origin}/player_api.php?action=get_vod_info`;
    let connected = false;
    const token = beginGuardedHostRequest(url);
    try {
        await requestWithValidatedRedirects(
            url,
            {
                method: 'GET',
                timeout: REQUEST_TIMEOUT_MS,
                onConnect: () => {
                    connected = true;
                    reportGuardedHostConnected(token);
                },
            },
            { allowPrivateNetworks: true }
        );
        return undefined;
    } catch (error) {
        reportGuardedHostFailure(token, error, {
            requestUrl: url,
            connected,
        });
        return (error as { code?: string }).code;
    } finally {
        releaseGuardedHostRequest(token);
    }
}

describe('host connectivity guard against a real socket', () => {
    let consoleWarnSpy: jest.SpyInstance;

    beforeEach(() => {
        resetHostConnectivityGuardForTests();
        consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
    });

    afterEach(() => {
        consoleWarnSpy.mockRestore();
        resetHostConnectivityGuardForTests();
    });

    it('keeps admitting a panel that accepts connections but never answers', async () => {
        await withSilentServer(async (origin) => {
            expect(await guardedRequest(origin)).toBe('ECONNABORTED');
            expect(await guardedRequest(origin)).toBe('ECONNABORTED');

            // Before the fix these two timeouts opened the breaker and this
            // third attempt threw the fast-fail without touching the socket.
            expect(() =>
                releaseGuardedHostRequest(
                    beginGuardedHostRequest(`${origin}/player_api.php`)
                )
            ).not.toThrow();
            expect(consoleWarnSpy).not.toHaveBeenCalled();
        });
    });

    it('lets an accepted-but-silent request clear a refused one, so refuse/accept/refuse is not a streak', async () => {
        // One origin that flaps: nothing listening, then a listener that
        // accepts and never answers, then nothing listening again. The
        // middle request proved the host alive, so the two refusals around
        // it are not two consecutive failures.
        const server = createServer(() => undefined);
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        const port = (server.address() as AddressInfo).port;
        const origin = `http://127.0.0.1:${port}`;
        const stop = () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            });
        await stop();
        try {
            expect(await guardedRequest(origin)).toBe('ECONNREFUSED');

            await new Promise<void>((resolve) =>
                server.listen(port, '127.0.0.1', resolve)
            );
            expect(await guardedRequest(origin)).toBe('ECONNABORTED');
            await stop();

            expect(await guardedRequest(origin)).toBe('ECONNREFUSED');
            expect(() =>
                releaseGuardedHostRequest(
                    beginGuardedHostRequest(`${origin}/player_api.php`)
                )
            ).not.toThrow();
            expect(consoleWarnSpy).not.toHaveBeenCalled();

            // A second refusal in a row is a streak again.
            expect(await guardedRequest(origin)).toBe('ECONNREFUSED');
            expect(() =>
                beginGuardedHostRequest(`${origin}/player_api.php`)
            ).toThrow(/not responding/);
        } finally {
            await stop().catch(() => undefined);
        }
    });

    it('still opens for a host that never accepts the connection', async () => {
        const origin = await withSilentServer(async (origin) => origin);

        expect(await guardedRequest(origin)).toBe('ECONNREFUSED');
        expect(await guardedRequest(origin)).toBe('ECONNREFUSED');

        expect(() =>
            beginGuardedHostRequest(`${origin}/player_api.php`)
        ).toThrow(/not responding/);
        expect(consoleWarnSpy).toHaveBeenCalledWith(
            expect.stringContaining('is not answering')
        );
    });
});

describe('the connection portal requests share', () => {
    /** Answers every request, except those `drops` closes the connection on. */
    async function withPanel(
        drops: (onThisConnection: number) => boolean,
        run: (
            ask: (method?: string) => Promise<number>,
            seen: { connections: number; requests: number }
        ) => Promise<void>
    ): Promise<void> {
        const seen = { connections: 0, requests: 0 };
        const asked = new WeakMap<object, number>();
        const server = createServer((request, response) => {
            const onThisConnection = (asked.get(request.socket) ?? 0) + 1;
            asked.set(request.socket, onThisConnection);
            seen.requests += 1;
            if (drops(onThisConnection)) request.socket.destroy();
            else response.end('{}');
        });
        server.on('connection', () => (seen.connections += 1));
        server.keepAliveTimeout = 60_000;
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        const { port } = server.address() as AddressInfo;
        const ask = async (method = 'GET') => {
            const onConnect = jest.fn();
            await requestWithValidatedRedirects(
                `http://127.0.0.1:${port}/player_api.php`,
                { method, timeout: 2_000, onConnect },
                { allowPrivateNetworks: true }
            );
            return onConnect.mock.calls.length;
        };
        try {
            await run(ask, seen);
        } finally {
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    }

    it('is opened once for requests that follow each other, each still told it is connected', async () => {
        await withPanel(
            () => false,
            async (ask, seen) => {
                expect([await ask(), await ask(), await ask()]).toEqual([
                    1, 1, 1,
                ]);
                expect(seen).toEqual({ connections: 1, requests: 3 });
            }
        );
    });

    it('is closed after 15 s of rest, a clock that never runs while it is being opened', async () => {
        const clocks = jest.spyOn(Socket.prototype, 'setTimeout');
        try {
            await withPanel(
                () => false,
                async (ask) => {
                    await ask();
                    expect(
                        clocks.mock.calls
                            .map(([ms]) => ms)
                            .filter((ms) => ms === 2_000 || ms === 15_000)
                    ).toEqual([2_000, 15_000]);
                }
            );
        } finally {
            clocks.mockRestore();
        }
    });

    it('is replaced without a word when the panel closed it meanwhile, for a read only', async () => {
        await withPanel(
            (onThisConnection) => onThisConnection > 1,
            async (ask, seen) => {
                await ask();
                await expect(ask()).resolves.toBeGreaterThan(0);
                expect(seen).toEqual({ connections: 2, requests: 3 });

                await ask();
                await expect(ask('POST')).rejects.toMatchObject({
                    code: 'ECONNRESET',
                });
            }
        );
    });

    it('is not asked twice when a fresh one is closed too', async () => {
        await withPanel(
            () => true,
            async (ask, seen) => {
                await expect(ask()).rejects.toMatchObject({
                    code: 'ECONNRESET',
                });
                expect(seen).toEqual({ connections: 1, requests: 1 });
            }
        );
    });
});
