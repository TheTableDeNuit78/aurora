import { Injector, runInInjectionContext } from '@angular/core';
import {
    rejectSourceInstance,
    verifySourceInstance,
} from './source-sync/source-authorization';
import { saveBrowserSourceConnection } from './source-sync/source-browser-settings';
import { prepareSourceConnection } from './source-sync/source-connection';
import { StreamProbeService } from './stream-probe.service';

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): what the
 * player asks after a failure is asked on the phone too, by its PC through the
 * server; the checks of a film's copies (`probe`, `isAvailable`) stay the
 * PC's, and the phone app's, which asks the provider itself (4.29, 4.34).
 */
const FILM = 'http://provider.example/movie/user/pass/7.mkv';
const ENDPOINT = 'http://192.168.1.94:4334/api/v1/aurora/stream-probe';

function service(): StreamProbeService {
    const injector = Injector.create({ providers: [] });
    return runInInjectionContext(injector, () => new StreamProbeService());
}

const answer = (status: number, body: unknown) =>
    jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: () => Promise.resolve(body),
    });

const sentBodies = (fetchMock: jest.Mock) =>
    fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

describe('StreamProbeService.probeOnDemand (C510 B)', () => {
    const originalFetch = globalThis.fetch;
    const host = window as unknown as { electron?: unknown };

    afterEach(async () => {
        delete host.electron;
        localStorage.clear();
        sessionStorage.clear();
        await prepareSourceConnection();
        globalThis.fetch = originalFetch;
    });

    describe('on the PC', () => {
        it('asks its own probe, exactly as `probe` — never the server', async () => {
            const probeStreamUrl = jest
                .fn()
                .mockResolvedValue({ status: 200, url: 'u', latencyMs: 9 });
            host.electron = { probeStreamUrl };
            const fetchMock = jest.fn();
            globalThis.fetch = fetchMock;
            const probes = service();

            expect(probes.isAvailable).toBe(true);
            expect(probes.onDemandAvailable).toBe(true);
            await expect(
                probes.probeOnDemand(FILM, 'GET', undefined, {
                    detectEmptyBody: true,
                })
            ).resolves.toEqual(
                expect.objectContaining({ status: 'ok', httpStatus: 200 })
            );
            expect(probeStreamUrl).toHaveBeenCalledWith(
                FILM,
                'GET',
                undefined,
                {
                    detectEmptyBody: true,
                }
            );
            expect(fetchMock).not.toHaveBeenCalled();
        });
    });

    describe('on the phone without its PC', () => {
        it('cannot ask: « unknown », nothing sent', async () => {
            const fetchMock = jest.fn();
            globalThis.fetch = fetchMock;
            const probes = service();

            expect(probes.isAvailable).toBe(false);
            expect(probes.onDemandAvailable).toBe(false);
            await expect(probes.probeOnDemand(FILM, 'GET')).resolves.toEqual({
                status: 'unknown',
            });
            expect(fetchMock).not.toHaveBeenCalled();
        });
    });

    describe('in the phone app, linked to a PC or not (4.34)', () => {
        const page = window as unknown as {
            AuroraPhone?: unknown;
            __IPTVNATOR_CONFIG__?: unknown;
        };

        beforeEach(() => {
            page.AuroraPhone = { tell: jest.fn() };
            page.__IPTVNATOR_CONFIG__ = { BACKEND_URL: '/api' };
        });

        afterEach(() => {
            delete page.AuroraPhone;
            delete page.__IPTVNATOR_CONFIG__;
        });

        it('« Vérifier » on another copy: the app asks the provider itself, with what its list plays with', async () => {
            const fetchMock = answer(200, { status: 200, latencyMs: 120 });
            globalThis.fetch = fetchMock;
            const probes = service();

            expect(probes.isAvailable).toBe(true);
            await expect(
                probes.probe(FILM, 'HEAD', { userAgent: 'VLC/3.0' })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'ok',
                    httpStatus: 200,
                    latencyMs: 120,
                })
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(fetchMock.mock.calls[0][0]).toBe(
                '/api/v1/aurora/stream-probe'
            );
            expect(sentBodies(fetchMock)).toEqual([
                expect.objectContaining({
                    url: FILM,
                    method: 'HEAD',
                    userAgent: 'VLC/3.0',
                }),
            ]);
        });

        it('an app that cannot say where its server is checks nothing', async () => {
            delete page.__IPTVNATOR_CONFIG__;
            const fetchMock = jest.fn();
            globalThis.fetch = fetchMock;
            const probes = service();

            expect(probes.isAvailable).toBe(false);
            await expect(probes.probe(FILM)).resolves.toEqual({
                status: 'unknown',
            });
            expect(fetchMock).not.toHaveBeenCalled();
        });
    });

    describe('on the phone with its PC', () => {
        beforeEach(async () => {
            saveBrowserSourceConnection(
                { apiUrl: 'http://192.168.1.94:4334/api', instanceId: 'pc' },
                '746918'
            );
            await prepareSourceConnection();
            verifySourceInstance({
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: 'pc',
                capabilities: ['sources-v1'],
            });
        });

        it('asks on demand only: the background checks never reach the server', async () => {
            const fetchMock = answer(200, { status: 200 });
            globalThis.fetch = fetchMock;
            const probes = service();

            expect(probes.isAvailable).toBe(false);
            expect(probes.onDemandAvailable).toBe(true);
            await expect(probes.probe(FILM, 'GET')).resolves.toEqual({
                status: 'unknown',
            });
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('a muted title, heard by the PC: its verdict, kept for the copied diagnostic', async () => {
            const fetchMock = answer(200, {
                status: 200,
                latencyMs: 380,
                emptyBody: true,
            });
            globalThis.fetch = fetchMock;
            const probes = service();
            probes.lastAnswer(FILM);

            const result = await probes.probeOnDemand(
                FILM,
                'GET',
                { userAgent: 'VLC/3.0' },
                { detectEmptyBody: true }
            );

            expect(result).toEqual({
                status: 'ok',
                httpStatus: 200,
                latencyMs: 380,
                probedAt: expect.any(String),
                emptyBody: true,
            });
            expect(fetchMock.mock.calls[0][0]).toBe(ENDPOINT);
            expect(sentBodies(fetchMock)).toEqual([
                {
                    url: FILM,
                    method: 'GET',
                    userAgent: 'VLC/3.0',
                    referer: null,
                    origin: null,
                    detectEmptyBody: true,
                },
            ]);
            expect(probes.lastAnswer(FILM)).toEqual({
                httpStatus: 200,
                emptyBody: true,
                at: expect.any(Number),
            });
            expect(probes.isUnreachable(FILM)).toBe(false);
            // The PC opened the stream on this very account: « Compte plein »
            // never takes it for somebody else's.
            expect(probes.openedWithin(60_000, Date.now())).toEqual([FILM]);
            expect(probes.streamsOpened()).toBe(1);
        });

        it('a server that lets nothing in: « Ton fournisseur ne répond pas » can be said', async () => {
            globalThis.fetch = answer(200, { status: 0, unreachable: true });
            const probes = service();

            await expect(probes.probeOnDemand(FILM, 'GET')).resolves.toEqual({
                status: 'unknown',
                httpStatus: 0,
                latencyMs: undefined,
                probedAt: expect.any(String),
                unreachable: true,
            });
            expect(probes.isUnreachable(FILM)).toBe(true);
            expect(probes.lastAnswer(FILM)).toEqual({
                httpStatus: 0,
                unreachable: true,
                at: expect.any(Number),
            });
            expect(probes.openedWithin(60_000, Date.now())).toEqual([]);
        });

        it('no PC behind the server (503): nothing heard, nothing kept, asked again next time', async () => {
            const fetchMock = answer(503, null);
            globalThis.fetch = fetchMock;
            const probes = service();

            await expect(probes.probeOnDemand(FILM, 'GET')).resolves.toEqual(
                expect.objectContaining({ status: 'unknown', httpStatus: 0 })
            );
            expect(probes.isUnreachable(FILM)).toBe(false);
            expect(probes.lastAnswer(FILM)).toBeNull();
            await probes.probeOnDemand(FILM, 'GET');
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('one ask for the same probe at once, and its answer kept as the PC keeps its own', async () => {
            const fetchMock = answer(200, { status: 404 });
            globalThis.fetch = fetchMock;
            const probes = service();

            const [first, second] = await Promise.all([
                probes.probeOnDemand(FILM, 'GET'),
                probes.probeOnDemand(FILM, 'GET'),
            ]);
            const third = await probes.probeOnDemand(FILM, 'GET');

            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(first).toEqual(
                expect.objectContaining({ status: 'fail', httpStatus: 404 })
            );
            expect(second).toBe(first);
            expect(third).toBe(first);
            expect(probes.peek(FILM, 'GET')).toBe(first);
        });

        it('a HEAD the provider refuses is asked again with a ranged GET, through the PC too', async () => {
            const fetchMock = jest
                .fn()
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ status: 405 }),
                })
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ status: 206 }),
                });
            globalThis.fetch = fetchMock;
            const probes = service();

            await expect(probes.probeOnDemand(FILM)).resolves.toEqual(
                expect.objectContaining({ status: 'ok', httpStatus: 206 })
            );
            expect(sentBodies(fetchMock).map((body) => body.method)).toEqual([
                'HEAD',
                'GET',
            ]);
            expect(probes.openedWithin(60_000, Date.now())).toEqual([FILM]);
        });

        it('no address: nothing asked', async () => {
            const fetchMock = jest.fn();
            globalThis.fetch = fetchMock;

            await expect(service().probeOnDemand('', 'GET')).resolves.toEqual({
                status: 'unknown',
            });
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('while the server refuses this device: cannot ask, nothing sent', async () => {
            const fetchMock = jest.fn();
            globalThis.fetch = fetchMock;
            const probes = service();
            rejectSourceInstance(401);

            expect(probes.onDemandAvailable).toBe(false);
            await expect(probes.probeOnDemand(FILM, 'GET')).resolves.toEqual({
                status: 'unknown',
            });
            expect(fetchMock).not.toHaveBeenCalled();
        });
    });
});
