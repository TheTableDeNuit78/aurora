/// <reference lib="es2021.promise" />
import {
    CONNECTIVITY_GUARD_RESET,
    XTREAM_CANCEL_SESSION,
    buildHostConnectivityFastFailMessage,
} from '@iptvnator/shared/interfaces';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import { PROVIDER_HTTP_ERROR_MESSAGE } from '@iptvnator/shared/interfaces/provider-http-error';

const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>();
const axiosMock = Object.assign(jest.fn(), {
    isAxiosError: jest.fn(),
});
const PERF_CAPTURE_ENV = 'IPTVNATOR_PERF_CAPTURE';
const originalPerformanceCaptureValue = process.env[PERF_CAPTURE_ENV];

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                registeredHandlers.set(channel, handler);
            }
        ),
    },
}));

jest.mock('axios', () => ({
    __esModule: true,
    default: axiosMock,
}));

jest.mock('./portal-debug.events', () => ({
    emitPortalDebugEvent: jest.fn(),
}));

// The transport's connect observer, captured per request so a test can play
// the panel that accepts the connection and then goes quiet.
const mockConnectHooks: Array<() => void> = [];
jest.mock('@iptvnator/shared/host-health', () => {
    const actual = jest.requireActual('@iptvnator/shared/host-health');
    return {
        ...actual,
        observeAgentSocketConnections: jest.fn(
            (agent: unknown, onConnect: () => void) => {
                mockConnectHooks.push(onConnect);
                return agent;
            }
        ),
    };
});

describe('XtreamEvents session cancellation', () => {
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(async () => {
        jest.resetModules();
        delete process.env[PERF_CAPTURE_ENV];
        registeredHandlers.clear();
        axiosMock.mockReset();
        axiosMock.isAxiosError.mockReset();
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();

        await import('./xtream.events');
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
    });

    afterAll(() => {
        if (originalPerformanceCaptureValue === undefined) {
            delete process.env[PERF_CAPTURE_ENV];
        } else {
            process.env[PERF_CAPTURE_ENV] = originalPerformanceCaptureValue;
        }
    });

    it.each([false, true])(
        'returns structured refused-port evidence (redirected=%s)',
        async (redirected) => {
            if (redirected)
                axiosMock.mockResolvedValueOnce({
                    status: 302,
                    headers: {
                        location: 'https://other.example/player_api.php',
                    },
                });
            axiosMock.mockRejectedValueOnce(
                Object.assign(new Error('private credentials'), {
                    code: 'ECONNREFUSED',
                })
            );
            const result = await registeredHandlers.get('XTREAM_REQUEST')?.(
                {},
                {
                    url: 'https://example.com',
                    params: { username: 'user', password: 'secret' },
                    connectionTest: true,
                }
            );
            expect(result).toMatchObject({
                connectionFailure: {
                    kind: 'connection',
                    canTryHttp: !redirected,
                },
            });
            expect(JSON.stringify(result)).not.toContain('secret');
            expect(JSON.stringify(result)).not.toContain('private credentials');
        }
    );

    it.each(['ECONNREFUSED', 'ETIMEDOUT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'])(
        'classifies native aggregate failures before IPC (%s)',
        async (code) => {
            const failure = Object.assign(
                new AggregateError([
                    Object.assign(new Error('private address'), {
                        code: 'ECONNREFUSED',
                    }),
                    Object.assign(new Error('other private address'), { code }),
                ]),
                { code: 'ECONNREFUSED' }
            );
            axiosMock.mockRejectedValueOnce(failure);
            const result = await registeredHandlers.get('XTREAM_REQUEST')?.(
                {},
                {
                    url: 'https://example.com',
                    params: {},
                    connectionTest: true,
                }
            );
            expect(result).toMatchObject({
                connectionFailure: {
                    kind:
                        code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
                            ? 'tls'
                            : 'connection',
                    canTryHttp: code === 'ECONNREFUSED',
                },
            });
            expect(JSON.stringify(result)).not.toContain('private address');
        }
    );

    it.each<[string | undefined, number]>([
        [undefined, 1],
        ['file:///private/secret', 1],
        ['http://[', 1],
        ['https://example.com/player_api.php', 6],
    ])(
        'keeps local redirect failure %s out of provider HTTP evidence',
        async (location, requests) => {
            axiosMock.mockResolvedValue({ status: 302, headers: { location } });
            const result = await registeredHandlers.get('XTREAM_REQUEST')?.(
                {},
                {
                    url: 'https://example.com',
                    params: {},
                    connectionTest: true,
                }
            );
            expect(result).toHaveProperty('connectionFailure', {
                kind: 'connection',
                canTryHttp: false,
            });
            expect(axiosMock).toHaveBeenCalledTimes(requests);
            expect(JSON.stringify(result)).not.toContain('secret');
        }
    );

    it.each([500, 502, 503])(
        'preserves rejected Axios HTTP %s in the health-probe error',
        async (status) => {
            const error = { message: 'Request failed', response: { status } };
            axiosMock.mockRejectedValueOnce(error);
            axiosMock.isAxiosError.mockImplementation(
                (value) => value === error
            );
            await expect(
                registeredHandlers.get('XTREAM_REQUEST')?.(
                    { sender: { id: 7 } },
                    {
                        url: 'https://example.com',
                        params: {},
                        suppressErrorLog: true,
                        probe: {
                            requestId: 'status',
                            deadlineAt: Date.now() + 5000,
                        },
                    }
                )
            ).rejects.toThrow(`HTTP Error ${status}`);
        }
    );

    it.each([401, 403])(
        'resolves a health-probe HTTP %s as a structured failure carrying the status',
        async (status) => {
            axiosMock.mockResolvedValueOnce({
                status,
                statusText: 'refused',
                headers: {},
                data: '',
            });
            await expect(
                registeredHandlers.get('XTREAM_REQUEST')?.(
                    { sender: { id: 7 } },
                    {
                        url: 'https://example.com',
                        params: {},
                        suppressErrorLog: true,
                        probe: {
                            requestId: 'status',
                            deadlineAt: Date.now() + 5000,
                        },
                    }
                )
            ).resolves.toEqual({
                portalRequestFailure: {
                    kind: 'http',
                    status,
                    statusText: 'refused',
                },
            });
        }
    );

    it('returns the provider HTTP error without enabling fallback', async () => {
        axiosMock.mockResolvedValueOnce({
            status: 403,
            statusText: 'Forbidden',
            headers: {},
            data: '<html>blocked</html>',
        });
        expect(
            await registeredHandlers.get('XTREAM_REQUEST')?.(
                {},
                { url: 'https://example.com', params: {}, connectionTest: true }
            )
        ).toMatchObject({
            connectionFailure: { kind: 'http', status: 403, canTryHttp: false },
        });
    });

    it.each([
        [
            ' Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ],
        ['   ', 'VLC/3.0.18 LibVLC/3.0.18'],
        [undefined, 'VLC/3.0.18 LibVLC/3.0.18'],
    ])(
        'uses the playlist User-Agent or fallback (%s)',
        async (userAgent, expected) => {
            axiosMock.mockResolvedValue({ status: 200, data: {}, headers: {} });
            await registeredHandlers.get('XTREAM_REQUEST')?.(
                {},
                {
                    url: 'https://example.com',
                    params: {},
                    userAgent,
                }
            );
            expect(axiosMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    headers: {
                        'User-Agent': expected,
                        Accept: 'application/json',
                    },
                })
            );
        }
    );

    it('normalizes full Xtream API URLs before appending player_api.php', async () => {
        const requestHandler = registeredHandlers.get('XTREAM_REQUEST');
        expect(requestHandler).toBeDefined();

        axiosMock.mockResolvedValue({
            status: 200,
            data: { ok: true },
            headers: {},
        });

        await requestHandler?.(
            {},
            {
                url: 'https://example.com/base/player_api.php?username=old&password=old',
                params: {
                    action: 'get_account_info',
                    password: ' pass ',
                    username: ' user ',
                },
                suppressErrorLog: true,
            }
        );

        const requestedUrl = new URL(axiosMock.mock.calls[0][0].url);
        expect(`${requestedUrl.origin}${requestedUrl.pathname}`).toBe(
            'https://example.com/base/player_api.php'
        );
        expect(requestedUrl.searchParams.get('action')).toBe(
            'get_account_info'
        );
        expect(requestedUrl.searchParams.get('password')).toBe('pass');
        expect(requestedUrl.searchParams.get('username')).toBe('user');
    });

    it('sends a player-style User-Agent instead of a truncated browser string', async () => {
        // Regression: some Xtream panels sit behind a WAF (e.g. Cloudflare)
        // that challenges generic/incomplete browser User-Agents but
        // allowlists known IPTV player clients. The previous hardcoded
        // 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        // string was rejected by such panels even though curl/Safari worked.
        const requestHandler = registeredHandlers.get('XTREAM_REQUEST');
        expect(requestHandler).toBeDefined();

        axiosMock.mockResolvedValue({
            status: 200,
            data: { user_info: { auth: 1, status: 'Active' } },
            headers: {},
        });

        await requestHandler?.(
            {},
            {
                url: 'https://example.com',
                params: {
                    action: 'get_account_info',
                    password: 'pass',
                    username: 'user',
                },
                suppressErrorLog: true,
            }
        );

        const requestConfig = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
        };
        const userAgent = requestConfig.headers?.['User-Agent'];
        expect(userAgent).toBeDefined();
        expect(userAgent).not.toBe(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        );
        expect(userAgent).not.toMatch(/^Mozilla\/5\.0 /);
    });

    it('aborts requests that were registered with only a session id', async () => {
        const requestHandler = registeredHandlers.get('XTREAM_REQUEST');
        const cancelHandler = registeredHandlers.get(XTREAM_CANCEL_SESSION);
        const pendingRequest = createDeferred<{
            status: number;
            data: unknown;
        }>();
        const cancelError = Object.assign(new Error('cancelled'), {
            code: 'ERR_CANCELED',
        });
        let abortSignal: AbortSignal | undefined;

        expect(requestHandler).toBeDefined();
        expect(cancelHandler).toBeDefined();

        axiosMock.mockImplementation((config: { signal?: AbortSignal }) => {
            abortSignal = config.signal;
            return pendingRequest.promise;
        });
        axiosMock.isAxiosError.mockImplementation(
            (error: unknown) => error === cancelError
        );

        const requestPromise = requestHandler?.(
            {},
            {
                url: 'http://localhost:3211',
                params: {
                    action: 'get_live_categories',
                    password: 'secret',
                    username: 'user1',
                },
                sessionId: 'session-1',
                suppressErrorLog: true,
            }
        ) as Promise<unknown>;

        await Promise.resolve();
        expect(abortSignal?.aborted).toBe(false);

        const cancelResult = (await cancelHandler?.({}, 'session-1')) as {
            success: boolean;
            cancelled: number;
        };

        expect(cancelResult).toEqual({ success: true, cancelled: 1 });
        expect(abortSignal?.aborted).toBe(true);

        pendingRequest.reject(cancelError);

        // Resolved, not rejected: Electron logs every rejected handler as an
        // error, and a cancellation is the renderer's own doing. The envelope
        // is still not an answer — the renderer rethrows it as an AbortError.
        await expect(requestPromise).resolves.toEqual({
            portalRequestFailure: { kind: 'cancelled' },
        });
    });

    it('counts every matching in-flight request for the same session', async () => {
        const requestHandler = registeredHandlers.get('XTREAM_REQUEST');
        const cancelHandler = registeredHandlers.get(XTREAM_CANCEL_SESSION);
        const firstRequest = createDeferred<{
            status: number;
            data: unknown;
        }>();
        const secondRequest = createDeferred<{
            status: number;
            data: unknown;
        }>();
        const cancelError = Object.assign(new Error('cancelled'), {
            code: 'ERR_CANCELED',
        });
        const abortSignals: AbortSignal[] = [];

        expect(requestHandler).toBeDefined();
        expect(cancelHandler).toBeDefined();

        axiosMock
            .mockImplementationOnce((config: { signal?: AbortSignal }) => {
                if (config.signal) {
                    abortSignals.push(config.signal);
                }
                return firstRequest.promise;
            })
            .mockImplementationOnce((config: { signal?: AbortSignal }) => {
                if (config.signal) {
                    abortSignals.push(config.signal);
                }
                return secondRequest.promise;
            });
        axiosMock.isAxiosError.mockImplementation(
            (error: unknown) => error === cancelError
        );

        const firstPromise = requestHandler?.(
            {},
            {
                url: 'http://localhost:3211',
                params: {
                    action: 'get_live_categories',
                    password: 'secret',
                    username: 'user1',
                },
                sessionId: 'session-2',
                suppressErrorLog: true,
            }
        ) as Promise<unknown>;
        const secondPromise = requestHandler?.(
            {},
            {
                url: 'http://localhost:3211',
                params: {
                    action: 'get_vod_streams',
                    password: 'secret',
                    username: 'user1',
                },
                sessionId: 'session-2',
                suppressErrorLog: true,
            }
        ) as Promise<unknown>;

        await Promise.resolve();
        const cancelResult = (await cancelHandler?.({}, 'session-2')) as {
            success: boolean;
            cancelled: number;
        };

        expect(cancelResult).toEqual({ success: true, cancelled: 2 });
        expect(abortSignals).toHaveLength(2);
        expect(abortSignals.every((signal) => signal.aborted)).toBe(true);

        firstRequest.reject(cancelError);
        secondRequest.reject(cancelError);

        await expect(firstPromise).resolves.toEqual({
            portalRequestFailure: { kind: 'cancelled' },
        });
        await expect(secondPromise).resolves.toEqual({
            portalRequestFailure: { kind: 'cancelled' },
        });
    });
});

describe('XtreamEvents expected outcomes', () => {
    const TRACE_IPC_ENV = 'IPTVNATOR_TRACE_IPC';
    const originalTraceIpc = process.env[TRACE_IPC_ENV];
    let consoleErrorSpy: jest.SpyInstance;
    let consoleWarnSpy: jest.SpyInstance;
    let consoleLogSpy: jest.SpyInstance;
    let requestHandler: (...args: unknown[]) => unknown;

    /** axios' rejection once the request's abort signal fired. */
    const cancelled = () =>
        Object.assign(new Error('canceled'), {
            code: 'ERR_CANCELED',
            name: 'CanceledError',
        });

    const request = (overrides: Record<string, unknown> = {}) =>
        requestHandler(
            { sender: { id: 7 } },
            {
                url: 'http://panel.example.com:8080',
                params: {
                    action: 'get_live_streams',
                    password: 'secret-password',
                    username: 'secret-user',
                },
                ...overrides,
            }
        ) as Promise<unknown>;

    const allOutput = () =>
        JSON.stringify([
            ...consoleLogSpy.mock.calls,
            ...consoleWarnSpy.mock.calls,
            ...consoleErrorSpy.mock.calls,
        ]);

    beforeEach(async () => {
        jest.resetModules();
        delete process.env[PERF_CAPTURE_ENV];
        delete process.env[TRACE_IPC_ENV];
        registeredHandlers.clear();
        axiosMock.mockReset();
        axiosMock.isAxiosError.mockReset();
        axiosMock.isAxiosError.mockImplementation(
            (value: unknown) =>
                !!value && typeof value === 'object' && 'code' in value
        );
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
        consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
        consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

        await import('./xtream.events');
        requestHandler = registeredHandlers.get('XTREAM_REQUEST') as (
            ...args: unknown[]
        ) => unknown;
        expect(requestHandler).toBeDefined();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
        consoleWarnSpy.mockRestore();
        consoleLogSpy.mockRestore();
        if (originalTraceIpc === undefined) {
            delete process.env[TRACE_IPC_ENV];
        } else {
            process.env[TRACE_IPC_ENV] = originalTraceIpc;
        }
    });

    it('resolves a probe whose deadline already passed as cancelled, silently', async () => {
        // The real probe control aborts the signal before axios is reached.
        axiosMock.mockImplementation((config: { signal?: AbortSignal }) => {
            expect(config.signal?.aborted).toBe(true);
            return Promise.reject(cancelled());
        });

        const result = await request({
            probe: { requestId: 'health', deadlineAt: Date.now() - 1 },
        });

        expect(result).toEqual({ portalRequestFailure: { kind: 'cancelled' } });
        expect(result).not.toHaveProperty('payload');
        expect(allOutput()).toBe('[]');
    });

    it('traces a cancellation only under the IPC trace flag, without credentials', async () => {
        process.env[TRACE_IPC_ENV] = '1';
        axiosMock.mockRejectedValue(cancelled());

        await request({ sessionId: 'session-9' });

        expect(consoleLogSpy).toHaveBeenCalledTimes(1);
        const line = String(consoleLogSpy.mock.calls[0][0]);
        expect(line).toContain('[XTREAM_REQUEST] cancelled');
        expect(line).toContain('panel.example.com:8080');
        expect(line).not.toContain('secret-');
        expect(line).not.toContain('?');
        expect(consoleWarnSpy).not.toHaveBeenCalled();
        expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it.each([
        [401, 'Unauthorized'],
        [403, 'Forbidden'],
    ])(
        'resolves HTTP %s as a structured failure with one credential-free warning',
        async (status, statusText) => {
            axiosMock.mockResolvedValue({
                status,
                statusText,
                data: '',
                headers: {},
            });

            await expect(request()).resolves.toEqual({
                portalRequestFailure: { kind: 'http', status, statusText },
            });

            expect(consoleWarnSpy).toHaveBeenCalledTimes(1);
            expect(consoleWarnSpy.mock.calls[0][0]).toBe(
                '[XTREAM_REQUEST] Refused'
            );
            expect(consoleWarnSpy.mock.calls[0][1]).toMatchObject({
                action: 'get_live_streams',
                host: 'panel.example.com:8080',
                pathname: '/player_api.php',
                status,
            });
            const output = allOutput();
            expect(output).not.toContain('secret-');
            expect(output).not.toContain('player_api.php?');
            expect(consoleErrorSpy).not.toHaveBeenCalled();
        }
    );

    it('honours suppressErrorLog for the refusal warning too', async () => {
        axiosMock.mockResolvedValue({
            status: 401,
            statusText: 'Unauthorized',
            data: '',
            headers: {},
        });

        await expect(request({ suppressErrorLog: true })).resolves.toEqual({
            portalRequestFailure: {
                kind: 'http',
                status: 401,
                statusText: 'Unauthorized',
            },
        });
        expect(allOutput()).toBe('[]');
    });

    it('still rejects a 404 with its status and logs it as an error', async () => {
        axiosMock.mockResolvedValue({
            status: 404,
            statusText: 'Not Found',
            data: '',
            headers: {},
        });

        await expect(request()).rejects.toMatchObject({ status: 404 });
        expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
        expect(consoleErrorSpy.mock.calls[0][0]).toBe(
            '[XTREAM_REQUEST] Failed'
        );
        expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    it.each([
        [
            'a 5xx',
            Object.assign(new Error('Request failed with status code 502'), {
                code: 'ERR_BAD_RESPONSE',
                response: { status: 502, statusText: 'Bad Gateway', data: {} },
            }),
            { status: 502 },
        ],
        [
            'a connection failure',
            Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:8080'), {
                code: 'ECONNREFUSED',
            }),
            { message: 'connect ECONNREFUSED 10.0.0.1:8080' },
        ],
        [
            'a timeout',
            Object.assign(new Error('timeout of 30000ms exceeded'), {
                code: 'ECONNABORTED',
            }),
            { message: 'timeout of 30000ms exceeded' },
        ],
    ])(
        'still rejects %s and logs it as an error',
        async (_label, error, shape) => {
            axiosMock.mockRejectedValue(error);

            await expect(request()).rejects.toMatchObject(shape);
            expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
            expect(consoleErrorSpy.mock.calls[0][0]).toBe(
                '[XTREAM_REQUEST] Failed'
            );
            expect(consoleWarnSpy).not.toHaveBeenCalled();
        }
    );

    // 3R-BANDEAU-XTREAM-TECHNIQUE-F4 (the 4th window, 10 Dec 2026, seen in
    // the packaged app): a film card opened with the provider down showed
    // « Échec de la requête Xtream : Échec de la connexion au serveur Xtream »
    // — the renderer read `[object Object]`, all Electron hands it of a
    // rejection (its `toString()`), for each failure before the guard opens.
    describe('a portal that let no connection in', () => {
        it.each([
            ['refused', 'ECONNREFUSED', 'connect ECONNREFUSED 10.0.0.1:8080'],
            [
                'a name gone',
                'ENOTFOUND',
                'getaddrinfo ENOTFOUND panel.example.com',
            ],
            [
                'no connection in time',
                'ECONNABORTED',
                'timeout of 30000ms exceeded',
            ],
        ])(
            'says so where Electron reads it (%s), without the address — its fields as before',
            async (_label, code, message) => {
                axiosMock.mockRejectedValue(
                    Object.assign(new Error(message), { code })
                );

                const rejection = await request().then(
                    () => {
                        throw new Error('resolved');
                    },
                    (error: unknown) => error
                );

                expect(String(rejection)).toBe(HOST_UNREACHABLE_MESSAGE);
                expect(`${rejection}`).not.toMatch(
                    /10\.0\.0\.1|panel\.example|ECONN|ENOTFOUND|\[object/
                );
                expect(rejection).toEqual(
                    expect.objectContaining({
                        type: 'ERROR',
                        status: 500,
                        message,
                    })
                );
                expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
            }
        );

        it.each([
            [
                'a reset — live hosts do that too',
                Object.assign(new Error('socket hang up'), {
                    code: 'ECONNRESET',
                }),
                false,
                500,
            ],
        ])(
            'keeps the plain rejection for %s',
            async (_label, error, connected, status) => {
                mockConnectHooks.length = 0;
                axiosMock.mockImplementation(() => {
                    if (connected) mockConnectHooks.at(-1)?.();
                    return Promise.reject(error);
                });

                const rejection = await request().then(
                    () => {
                        throw new Error('resolved');
                    },
                    (failure: unknown) => failure
                );

                expect(String(rejection)).toBe('[object Object]');
                expect(rejection).toEqual({
                    type: 'ERROR',
                    message: error.message,
                    status,
                });
            }
        );

        // 3R-PC-XTREAM-DELAI-APRES-CONNEXION-F5: a panel that accepted the
        // connection, then ran out of time — slow, not gone (the guard does
        // not count it) — read `[object Object]` too, and the toast blamed
        // the connection. It says its own words where Electron reads them.
        it.each([
            ['axios’s budget', 'ECONNABORTED', 'timeout of 30000ms exceeded'],
            ['the system’s', 'ETIMEDOUT', 'read ETIMEDOUT'],
        ])(
            'says a timeout once the panel accepted the connection (%s) where Electron reads it — its fields as before',
            async (_label, code, message) => {
                mockConnectHooks.length = 0;
                axiosMock.mockImplementation(() => {
                    mockConnectHooks.at(-1)?.();
                    return Promise.reject(
                        Object.assign(new Error(message), { code })
                    );
                });

                const rejection = await request().then(
                    () => {
                        throw new Error('resolved');
                    },
                    (failure: unknown) => failure
                );

                expect(String(rejection)).toBe(message);
                expect(String(rejection)).not.toBe(HOST_UNREACHABLE_MESSAGE);
                expect(rejection).toEqual(
                    expect.objectContaining({
                        type: 'ERROR',
                        status: 500,
                        message,
                    })
                );
                expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
            }
        );

        // 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5: a panel that answered with an
        // error status read `[object Object]`, and the toast blamed the
        // connection, which had worked.
        it.each([
            [502, false],
            [503, true],
        ])(
            'says the panel answered with an error (%s) where Electron reads it — its fields as before',
            async (status, connected) => {
                const message = `Request failed with status code ${status}`;
                mockConnectHooks.length = 0;
                axiosMock.mockImplementation(() => {
                    if (connected) mockConnectHooks.at(-1)?.();
                    return Promise.reject(
                        Object.assign(new Error(message), {
                            code: 'ERR_BAD_RESPONSE',
                            response: { status, data: {} },
                        })
                    );
                });

                const rejection = await request().then(
                    () => {
                        throw new Error('resolved');
                    },
                    (failure: unknown) => failure
                );

                expect(String(rejection)).toBe(
                    `${PROVIDER_HTTP_ERROR_MESSAGE} (${status})`
                );
                expect(rejection).toEqual(
                    expect.objectContaining({ type: 'ERROR', status, message })
                );
            }
        );

        it('keeps the probe rejection as it was', async () => {
            axiosMock.mockRejectedValue(
                Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:8080'), {
                    code: 'ECONNREFUSED',
                })
            );

            await expect(
                request({
                    probe: {
                        requestId: 'health',
                        deadlineAt: Date.now() + 5000,
                    },
                })
            ).rejects.toThrow('connect ECONNREFUSED 10.0.0.1:8080');
        });
    });
});

describe('XtreamEvents host connectivity guard', () => {
    const GUARD_DISABLED_ENV = 'IPTVNATOR_DISABLE_CONNECTIVITY_GUARD';
    const SERVER_URL = 'http://dead-panel.example.com:8080';
    const SERVER_ENDPOINT = 'http://dead-panel.example.com:8080';
    let consoleErrorSpy: jest.SpyInstance;
    let consoleWarnSpy: jest.SpyInstance;
    let requestHandler: (...args: unknown[]) => unknown;
    let resetHandler: (...args: unknown[]) => unknown;

    const timedOut = () =>
        Object.assign(new Error('timeout of 30000ms exceeded'), {
            code: 'ETIMEDOUT',
        });

    const request = (url = SERVER_URL) =>
        requestHandler(
            {},
            {
                url,
                params: {
                    action: 'get_live_categories',
                    password: 'secret',
                    username: 'user1',
                },
                suppressErrorLog: true,
            }
        ) as Promise<unknown>;

    beforeEach(async () => {
        jest.resetModules();
        delete process.env[PERF_CAPTURE_ENV];
        delete process.env[GUARD_DISABLED_ENV];
        registeredHandlers.clear();
        axiosMock.mockReset();
        axiosMock.isAxiosError.mockReset();
        axiosMock.isAxiosError.mockReturnValue(true);
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
        consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();

        await import('./xtream.events');
        // Same fresh module registry as the handler above, so both talk to the
        // same guard instance.
        const guardEvents = await import('./connectivity-guard.events');
        guardEvents.registerConnectivityGuardHandlers();
        requestHandler = registeredHandlers.get('XTREAM_REQUEST') as (
            ...args: unknown[]
        ) => unknown;
        resetHandler = registeredHandlers.get(CONNECTIVITY_GUARD_RESET) as (
            ...args: unknown[]
        ) => unknown;
        expect(requestHandler).toBeDefined();
        expect(resetHandler).toBeDefined();
    });

    afterEach(() => {
        consoleErrorSpy.mockRestore();
        consoleWarnSpy.mockRestore();
        delete process.env[GUARD_DISABLED_ENV];
    });

    it.each(['success', 'failure', 'cancel', 'redirect-failure'])(
        'holds a long request or redirect-chain trial until %s settles',
        async (outcome) => {
            let now = 1_000;
            const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
            const finalHop = createDeferred<unknown>();
            const arrived = createDeferred<void>();
            let trial: Promise<unknown> | undefined;
            const expectedCalls = outcome === 'failure' ? 3 : 5;
            try {
                axiosMock.mockRejectedValue(timedOut());
                await expect(request()).rejects.toBeDefined();
                await expect(request()).rejects.toBeDefined();
                now += 30_001;
                // Direct failure uses a slow pending transfer. Other outcomes
                // traverse the real validated-axios loop with two 25 s hops.
                if (outcome !== 'failure') {
                    axiosMock
                        .mockImplementationOnce(async () => {
                            now += 25_000;
                            return {
                                status: 302,
                                headers: { location: '/second' },
                            };
                        })
                        .mockImplementationOnce(async () => {
                            now += 25_000;
                            return {
                                status: 302,
                                headers: { location: '/third' },
                            };
                        });
                }
                axiosMock.mockImplementationOnce(() => {
                    if (outcome === 'failure') now += 50_000;
                    arrived.resolve();
                    return finalHop.promise;
                });
                trial = request().then(
                    (value) => ({ value }),
                    (error) => ({ error })
                );
                await arrived.promise;
                await expect(request()).rejects.toThrow(
                    buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
                );
                expect(axiosMock).toHaveBeenCalledTimes(expectedCalls);
                if (outcome === 'success') {
                    finalHop.resolve({ status: 200, data: [], headers: {} });
                } else {
                    finalHop.reject(
                        Object.assign(timedOut(), {
                            code:
                                outcome === 'cancel'
                                    ? 'ERR_CANCELED'
                                    : 'ETIMEDOUT',
                            config: {
                                url:
                                    outcome === 'redirect-failure'
                                        ? `${SERVER_URL}/third`
                                        : `${SERVER_URL}/player_api.php`,
                            },
                        })
                    );
                }
                await trial;
                if (outcome === 'failure') {
                    await expect(request()).rejects.toThrow(
                        buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
                    );
                    now += 30_001;
                }
                axiosMock.mockResolvedValue({
                    status: 200,
                    data: [],
                    headers: {},
                });
                await expect(request()).resolves.toMatchObject({ payload: [] });
                expect(axiosMock).toHaveBeenCalledTimes(expectedCalls + 1);
            } finally {
                finalHop.resolve({ status: 200, data: [], headers: {} });
                await trial;
                clock.mockRestore();
            }
        }
    );

    it('ignores an old pending trial failure after reset while a replacement is active', async () => {
        let now = 1_000;
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        const old = createDeferred<unknown>();
        const replacement = createDeferred<unknown>();
        const oldStarted = createDeferred<void>();
        const replacementStarted = createDeferred<void>();
        let oldRequest: Promise<unknown> | undefined;
        let newRequest: Promise<unknown> | undefined;
        try {
            axiosMock.mockRejectedValue(timedOut());
            await expect(request()).rejects.toBeDefined();
            await expect(request()).rejects.toBeDefined();
            now += 30_001;
            axiosMock.mockImplementationOnce(() => {
                oldStarted.resolve();
                return old.promise;
            });
            oldRequest = request().catch((error) => error);
            await oldStarted.promise;
            await resetHandler({}, { url: SERVER_URL });
            await expect(request()).rejects.toBeDefined();
            await expect(request()).rejects.toBeDefined();
            now += 30_001;
            axiosMock.mockImplementationOnce(() => {
                replacementStarted.resolve();
                return replacement.promise;
            });
            newRequest = request();
            await replacementStarted.promise;
            old.reject(timedOut());
            await oldRequest;
            now += 45_001;
            await expect(request()).rejects.toThrow(
                buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
            );
            expect(axiosMock).toHaveBeenCalledTimes(6);
            replacement.resolve({ status: 200, data: [], headers: {} });
            await expect(newRequest).resolves.toMatchObject({ payload: [] });
        } finally {
            old.resolve({ status: 200, data: [], headers: {} });
            replacement.resolve({ status: 200, data: [], headers: {} });
            await Promise.all([oldRequest, newRequest]);
            clock.mockRestore();
        }
    });

    it('releases the trial in finally when debug reporting throws before the outcome report', async () => {
        let now = 1_000;
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        const debug = await import('./portal-debug.events');
        const reportingError = new Error('debug reporting failed');
        try {
            axiosMock.mockRejectedValue(timedOut());
            await expect(request()).rejects.toBeDefined();
            await expect(request()).rejects.toBeDefined();
            now += 30_001;
            jest.mocked(debug.emitPortalDebugEvent).mockImplementationOnce(
                () => {
                    throw reportingError;
                }
            );
            await expect(
                requestHandler(
                    {},
                    {
                        url: SERVER_URL,
                        params: { action: 'get_live_categories' },
                        requestId: 'debug-trial',
                    }
                )
            ).rejects.toBe(reportingError);
            axiosMock.mockResolvedValue({ status: 200, data: [], headers: {} });
            await expect(request()).resolves.toBeDefined();
            expect(axiosMock).toHaveBeenCalledTimes(4);
        } finally {
            jest.mocked(debug.emitPortalDebugEvent).mockReset();
            clock.mockRestore();
        }
    });

    it('stops contacting a panel that timed out twice in a row', async () => {
        axiosMock.mockRejectedValue(timedOut());

        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();
        expect(axiosMock).toHaveBeenCalledTimes(2);

        await expect(request()).rejects.toThrow(
            buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
        );
        // The whole point: no third 30-second wait.
        expect(axiosMock).toHaveBeenCalledTimes(2);
    });

    it('keeps other panels reachable', async () => {
        axiosMock.mockRejectedValue(timedOut());
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();

        // The normal axios path rejects with a plain object, not an Error —
        // only the guard's own rejection is an Error instance.
        await expect(
            request('http://other-panel.example.com')
        ).rejects.toMatchObject({ message: 'timeout of 30000ms exceeded' });
        expect(axiosMock).toHaveBeenCalledTimes(3);
    });

    it('treats a 5xx as proof the panel is alive', async () => {
        const serverError = Object.assign(new Error('Request failed'), {
            code: 'ERR_BAD_RESPONSE',
            response: { status: 502, statusText: 'Bad Gateway', data: {} },
        });
        axiosMock
            .mockRejectedValue(timedOut())
            .mockRejectedValueOnce(timedOut())
            .mockRejectedValueOnce(serverError);

        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();

        // Two timeouts happened, but the 502 between them broke the streak.
        await expect(request()).rejects.toBeDefined();
        expect(axiosMock).toHaveBeenCalledTimes(4);
    });

    it('does not count a cancelled request against the panel', async () => {
        const cancelled = Object.assign(new Error('canceled'), {
            code: 'ERR_CANCELED',
        });
        axiosMock.mockRejectedValue(cancelled);

        const cancelledEnvelope = {
            portalRequestFailure: { kind: 'cancelled' },
        };
        await expect(request()).resolves.toEqual(cancelledEnvelope);
        await expect(request()).resolves.toEqual(cancelledEnvelope);
        await expect(request()).resolves.toEqual(cancelledEnvelope);

        expect(axiosMock).toHaveBeenCalledTimes(3);
    });

    it('does not log a line per skipped request', async () => {
        // suppressErrorLog is set above, so assert on the unsuppressed path.
        axiosMock.mockRejectedValue(timedOut());
        const loud = () =>
            requestHandler(
                {},
                {
                    url: SERVER_URL,
                    params: { action: 'get_vod_streams' },
                }
            ) as Promise<unknown>;

        await expect(loud()).rejects.toBeDefined();
        await expect(loud()).rejects.toBeDefined();
        expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
        consoleErrorSpy.mockClear();

        await expect(loud()).rejects.toBeDefined();

        expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it('keeps contacting a panel that accepts the connection and then times out', async () => {
        // The reported symptom: a live but overloaded panel. axios raises the
        // same code as for an unanswered SYN, but the socket did connect.
        mockConnectHooks.length = 0;
        axiosMock.mockImplementation(() => {
            mockConnectHooks.at(-1)?.();
            return Promise.reject(timedOut());
        });

        await expect(request()).rejects.toMatchObject({
            message: 'timeout of 30000ms exceeded',
        });
        await expect(request()).rejects.toMatchObject({
            message: 'timeout of 30000ms exceeded',
        });
        await expect(request()).rejects.toMatchObject({
            message: 'timeout of 30000ms exceeded',
        });

        expect(mockConnectHooks).toHaveLength(3);
        expect(axiosMock).toHaveBeenCalledTimes(3);
        expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    it('does not let a hung request that connected earlier reopen a host that died meanwhile', async () => {
        mockConnectHooks.length = 0;
        const hung = createDeferred<never>();
        // A: the panel accepts the connection, then never answers.
        axiosMock.mockImplementationOnce(() => {
            mockConnectHooks.at(-1)?.();
            return hung.promise;
        });
        const first = request().then(
            () => undefined,
            (error) => error
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(mockConnectHooks).toHaveLength(1);

        // B and C: the host is gone, nothing connects.
        axiosMock.mockRejectedValueOnce(timedOut());
        axiosMock.mockRejectedValueOnce(timedOut());
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toThrow(
            buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
        );

        // A's timeout settles last; its connect is older than B's and C's
        // failures and must not clear them.
        hung.reject(timedOut());
        await first;
        await expect(request()).rejects.toThrow(
            buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
        );
        expect(axiosMock).toHaveBeenCalledTimes(3);
    });

    it('contacts the panel again once the guard is reset', async () => {
        axiosMock.mockRejectedValue(timedOut());
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toThrow(
            buildHostConnectivityFastFailMessage(SERVER_ENDPOINT)
        );

        await expect(resetHandler({}, { url: SERVER_URL })).resolves.toEqual({
            success: true,
        });

        await expect(request()).rejects.toMatchObject({
            message: 'timeout of 30000ms exceeded',
        });
        expect(axiosMock).toHaveBeenCalledTimes(3);
    });

    it('reports a reset it could not apply instead of pretending it worked', async () => {
        await expect(resetHandler({}, { url: 'not a url' })).resolves.toEqual({
            success: false,
        });
        await expect(resetHandler({}, {})).resolves.toEqual({
            success: false,
        });
        await expect(resetHandler({}, undefined)).resolves.toEqual({
            success: false,
        });
    });

    it('never blocks a request while the kill switch is set', async () => {
        process.env[GUARD_DISABLED_ENV] = '1';
        axiosMock.mockRejectedValue(timedOut());

        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toBeDefined();
        await expect(request()).rejects.toMatchObject({
            message: 'timeout of 30000ms exceeded',
        });

        expect(axiosMock).toHaveBeenCalledTimes(3);
    });
});
