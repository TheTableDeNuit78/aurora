import {
    EnvironmentInjector,
    Injector,
    createEnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import { DataService } from './data.service';
import { PortalStatusService } from './portal-status.service';
import { XtreamConnectionTestService } from './xtream-connection-test.service';

describe('explicit Xtream connection test', () => {
    const connection = {
        serverUrl: 'https://panel.test/base/get.php?type=m3u',
        username: ' user ',
        password: ' pass ',
    };
    const active = { payload: { user_info: { auth: 1, status: 'Active' } } };
    const refused = { connectionFailure: { kind: 'connection' } };
    // The TV servers still send the old permission: nothing reads it any more.
    const refusedByTv = {
        connectionFailure: { kind: 'connection', canTryHttp: true },
    };
    let send: jest.Mock;
    let probe: jest.Mock;
    let service: XtreamConnectionTestService;
    let portalStatus: PortalStatusService;
    beforeEach(() => {
        probe = jest.fn();
        send = jest.fn((type, payload) =>
            type === 'XTREAM_REQUEST' ? probe(payload) : Promise.resolve()
        );
        const injector = createEnvironmentInjector(
            [
                PortalStatusService,
                { provide: DataService, useValue: { sendIpcEvent: send } },
            ],
            Injector.NULL as unknown as EnvironmentInjector
        );
        portalStatus = injector.get(PortalStatusService);
        service = runInInjectionContext(
            injector,
            () => new XtreamConnectionTestService()
        );
    });

    it('sends the trimmed form User-Agent as a header and publishes matching cache evidence', async () => {
        probe.mockResolvedValueOnce(active);
        const result = await service.test({
            ...connection,
            userAgent:
                ' Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ',
        });
        expect(result.status).toBe('active');
        expect(probe).toHaveBeenCalledTimes(1);
        for (const [payload] of probe.mock.calls) {
            expect(payload.userAgent).toBe(
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            );
            expect(payload.params).not.toHaveProperty('userAgent');
        }
        expect(
            portalStatus.getCachedStatus(
                'https://panel.test/base',
                'user',
                'pass',
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            )
        ).toBe('active');
    });

    it('replaces stale status and expiration for the tested address', async () => {
        const serverUrl = 'https://panel.test/base';
        probe.mockResolvedValueOnce({
            payload: { user_info: { auth: 0 } },
        });
        await portalStatus.checkPortalStatus(serverUrl, 'user', 'pass');
        const expires = Math.floor(Date.now() / 1000) + 3600;
        probe.mockResolvedValueOnce({
            payload: {
                user_info: {
                    auth: 1,
                    status: 'Active',
                    exp_date: String(expires),
                },
            },
        });
        await service.test(connection);
        const calls = probe.mock.calls.length;
        expect(
            await portalStatus.checkPortalStatusDetails(
                serverUrl,
                ' user ',
                ' pass '
            )
        ).toEqual({ status: 'active', expiresAtSeconds: expires });
        expect(probe).toHaveBeenCalledTimes(calls);
    });

    it('does not publish a response after the form has changed', async () => {
        let current = true;
        probe.mockImplementation(() => {
            current = false;
            return active;
        });
        await service.test(connection, () => current);
        expect(
            portalStatus.getCachedStatus(
                'https://panel.test/base',
                'user',
                'pass'
            )
        ).toBeNull();
    });

    it('keeps explicit evidence when an older passive check completes later', async () => {
        let finish!: (value: unknown) => void;
        probe.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const oldCheck = portalStatus.checkPortalStatus(
            'https://panel.test/base',
            'user',
            'pass'
        );
        probe.mockResolvedValueOnce(active);
        await service.test(connection);
        finish({ payload: { user_info: { auth: 0 } } });
        expect(await oldCheck).toBe('active');
        expect(
            portalStatus.getCachedStatus(
                'https://panel.test/base',
                'user',
                'pass'
            )
        ).toBe('active');
    });

    it('does not substitute an expired entry while a replacement check is pending', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(0);
        try {
            probe.mockResolvedValueOnce({
                payload: { user_info: { auth: 0 } },
            });
            await portalStatus.checkPortalStatus(
                'https://panel.test/base',
                'user',
                'pass'
            );
            now.mockReturnValue(31_000);
            let finishOld!: (value: unknown) => void;
            let finishNew!: (value: unknown) => void;
            let newStarted!: () => void;
            const started = new Promise<void>((resolve) => {
                newStarted = resolve;
            });
            probe.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finishOld = resolve;
                    })
            );
            const oldCheck = portalStatus.checkPortalStatus(
                'https://panel.test/base',
                'user',
                'pass'
            );
            probe.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finishNew = resolve;
                        newStarted();
                    })
            );
            const replacement = portalStatus.checkPortalStatus(
                'https://panel.test/base',
                'user',
                'pass',
                { skipCache: true }
            );
            await started;
            finishOld(active);
            expect(await oldCheck).toBe('active');
            finishNew(active);
            expect(await replacement).toBe('active');
        } finally {
            now.mockRestore();
        }
    });

    it.each(['transport', 'http', 'malformed', 'exception'])(
        'replaces cached active evidence after a final %s failure',
        async (kind) => {
            probe.mockResolvedValueOnce(active);
            await portalStatus.checkPortalStatus(
                'https://panel.test/base',
                'user',
                'pass'
            );
            if (kind === 'exception')
                probe.mockRejectedValue(new Error('offline'));
            else
                probe.mockResolvedValue(
                    kind === 'transport'
                        ? {
                              connectionFailure: {
                                  kind: 'tls',
                              },
                          }
                        : kind === 'http'
                          ? {
                                connectionFailure: {
                                    kind: 'http',
                                    status: 500,
                                },
                            }
                          : { payload: '<html>not an account</html>' }
                );
            expect((await service.test(connection)).status).toBe('unavailable');
            const calls = probe.mock.calls.length;
            expect(
                await portalStatus.checkPortalStatusDetails(
                    'https://panel.test/base',
                    'user',
                    'pass'
                )
            ).toEqual({ status: 'unavailable', expiresAtSeconds: null });
            expect(probe).toHaveBeenCalledTimes(calls);
        }
    );

    it('preserves action compatibility for legacy IPC exceptions, on the typed address', async () => {
        probe
            .mockRejectedValueOnce(new Error('legacy action failed'))
            .mockResolvedValueOnce(active);
        expect((await service.test(connection)).status).toBe('active');
        expect(probe.mock.calls[1][0].params).not.toHaveProperty('action');
        probe.mockReset();
        probe
            .mockRejectedValueOnce(new Error('legacy action failed'))
            .mockResolvedValueOnce(refused);
        expect((await service.test(connection)).failure?.kind).toBe(
            'connection'
        );
        expect(probe.mock.calls.map(([p]) => p.url)).toEqual([
            'https://panel.test/base',
            'https://panel.test/base',
        ]);
    });

    it('stops at a transport failure after an HTTP 500, on the typed address', async () => {
        probe
            .mockResolvedValueOnce({
                connectionFailure: {
                    kind: 'http',
                    status: 500,
                },
            })
            .mockResolvedValueOnce(refused);
        expect((await service.test(connection)).failure?.kind).toBe(
            'connection'
        );
        expect(probe.mock.calls.map(([p]) => p.url)).toEqual([
            'https://panel.test/base',
            'https://panel.test/base',
        ]);
    });

    it('does not publish a failed test after the form has changed', async () => {
        probe.mockResolvedValueOnce(active);
        await portalStatus.checkPortalStatus(
            'https://panel.test/base',
            'user',
            'pass'
        );
        let current = true;
        probe.mockImplementation(() => {
            current = false;
            return refused;
        });
        await service.test(connection, () => current);
        expect(
            portalStatus.getCachedStatus(
                'https://panel.test/base',
                'user',
                'pass'
            )
        ).toBe('active');
    });

    it('tests a working address once and names it, normalized', async () => {
        probe.mockResolvedValue(active);
        expect(await service.test(connection)).toEqual({
            status: 'active',
            serverUrl: 'https://panel.test/base',
            failure: undefined,
        });
        expect(probe).toHaveBeenCalledTimes(1);
    });

    // 3B-BIENVENUE-MAQUETTE (essai 15): the welcome's third line shows the
    // end date and the connections of the accepted `user_info`.
    it('reads the end date and the connections of the accepted account', async () => {
        probe.mockResolvedValue({
            payload: {
                user_info: {
                    auth: 1,
                    status: 'Active',
                    exp_date: '1804982400',
                    max_connections: '2',
                },
            },
        });
        const result = await service.test(connection);
        expect(result.status).toBe('active');
        expect(result.account).toEqual({
            expiresAt: 1804982400 * 1000,
            maxConnections: 2,
        });
    });

    it('gives no account details when the server sends none', async () => {
        probe.mockResolvedValue(active);
        const result = await service.test(connection);
        expect(result.status).toBe('active');
        expect(result.account).toBeUndefined();
    });

    it('keeps the end date of an expired account, and only what is readable', async () => {
        probe.mockResolvedValue({
            payload: {
                user_info: {
                    auth: 1,
                    status: 'Expired',
                    exp_date: 1600000000,
                    max_connections: 'illisible',
                },
            },
        });
        const result = await service.test(connection);
        expect(result.status).toBe('expired');
        expect(result.account).toEqual({ expiresAt: 1600000000 * 1000 });
    });

    // 3R-ENLEVER-TESTER-HTTPS-HTTP-F4: « Tester HTTPS et HTTP » asked for the
    // same address over plain HTTP once HTTPS was refused, and returned it.
    it('never tries the same address over HTTP when HTTPS is refused', async () => {
        probe.mockResolvedValueOnce(refused).mockResolvedValueOnce(active);
        const result = await service.test(connection);
        expect(result).toMatchObject({
            status: 'unavailable',
            serverUrl: 'https://panel.test/base',
            failure: { kind: 'connection' },
        });
        expect(result).not.toHaveProperty('usedHttpFallback');
        expect(probe.mock.calls.map(([p]) => p.url)).toEqual([
            'https://panel.test/base',
        ]);
        expect(probe.mock.calls[0][0]).toMatchObject({
            connectionTest: true,
            params: { username: 'user', password: 'pass' },
        });
        expect(
            send.mock.calls
                .filter(([t]) => t === 'CONNECTIVITY_GUARD_RESET')
                .map(([, p]) => p.url)
        ).toEqual(['https://panel.test/base']);

        // Asked the old way, with the permission the button passed: the same.
        probe.mockReset();
        probe.mockResolvedValueOnce(refusedByTv).mockResolvedValueOnce(active);
        const oldCall = service.test as unknown as (
            ...args: unknown[]
        ) => Promise<{ status: string; serverUrl: string }>;
        expect(
            await oldCall.call(service, connection, () => true, true)
        ).toMatchObject({
            status: 'unavailable',
            serverUrl: 'https://panel.test/base',
        });
        expect(probe.mock.calls.map(([p]) => p.url)).toEqual([
            'https://panel.test/base',
        ]);
    });

    it.each([
        { connectionFailure: { kind: 'http', status: 403 } },
        { connectionFailure: { kind: 'tls' } },
        { payload: { user_info: { auth: 0 } } },
        { payload: { user_info: { auth: 1, status: 'Expired' } } },
        { payload: '<html>challenge</html>' },
    ])(
        'stays on the typed address for a responsive or uncertified portal',
        async (response) => {
            probe.mockResolvedValue(response);
            const result = await service.test(connection);
            expect(result.serverUrl).toBe('https://panel.test/base');
            expect(probe.mock.calls.length).toBeGreaterThan(0);
            expect(
                probe.mock.calls.every(([p]) => p.url.startsWith('https:'))
            ).toBe(true);
        }
    );

    it('still tries account action variants when the panel omits account info', async () => {
        probe
            .mockResolvedValueOnce({ payload: [] })
            .mockResolvedValueOnce(active);
        expect((await service.test(connection)).status).toBe('active');
        expect(probe.mock.calls[1][0].params).not.toHaveProperty('action');
    });

    it('tries no further account action after the form is edited', async () => {
        let current = true;
        probe.mockImplementation(() => {
            current = false;
            return { payload: [] };
        });
        await service.test(connection, () => current);
        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('fails closed with an old backend or IPC exception', async () => {
        probe.mockRejectedValue(new Error('ECONNREFUSED'));
        const result = await service.test(connection);
        expect(result.status).toBe('unavailable');
        expect(result.failure).toBeUndefined();
        expect(probe).toHaveBeenCalledTimes(3);
        expect(
            probe.mock.calls.every(([p]) => p.url.startsWith('https:'))
        ).toBe(true);
    });
    it('stops at a refused connection after an earlier account action answered', async () => {
        probe
            .mockResolvedValueOnce({ payload: [] })
            .mockResolvedValueOnce(refused);
        const result = await service.test(connection);
        expect(result.failure?.kind).toBe('connection');
        expect(probe).toHaveBeenCalledTimes(2);
        expect(
            probe.mock.calls.every(([p]) => p.url.startsWith('https:'))
        ).toBe(true);
    });

    it.each([400, 401, 403, 404, 405, 429, 500, 503])(
        'preserves account-action compatibility for an HTTP %i response',
        async (status) => {
            probe
                .mockResolvedValueOnce({
                    connectionFailure: { kind: 'http', status },
                })
                .mockResolvedValueOnce(active);
            expect((await service.test(connection)).status).toBe('active');
            expect(probe.mock.calls[1][0].params).not.toHaveProperty('action');
        }
    );
});
