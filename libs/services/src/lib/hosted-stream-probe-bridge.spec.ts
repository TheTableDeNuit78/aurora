import {
    HOSTED_STREAM_PROBE_TIMEOUT_MS,
    hostedStreamProbeBridge,
    readStreamProbeResponse,
} from './hosted-stream-probe-bridge';
import {
    rejectSourceInstance,
    verifySourceInstance,
} from './source-sync/source-authorization';
import { saveBrowserSourceConnection } from './source-sync/source-browser-settings';
import {
    invalidateSourceVerification,
    prepareSourceConnection,
} from './source-sync/source-connection';

const FILM = 'http://provider.example/movie/user/pass/7.mkv';
const ENDPOINT = 'http://192.168.1.94:4334/api/v1/aurora/stream-probe';

describe('hostedStreamProbeBridge (C510 B, the phone asks its PC to probe)', () => {
    const originalFetch = globalThis.fetch;
    const originalElectron = window.electron;
    const connection = {
        apiUrl: 'http://192.168.1.94:4334/api',
        instanceId: 'pc',
    };
    const instance = {
        service: 'iptvnator',
        apiVersion: 1,
        storage: 'server',
        instanceId: 'pc',
        capabilities: ['sources-v1'],
    };
    const answer = (status: number, body: unknown) =>
        jest.fn().mockResolvedValue({
            ok: status >= 200 && status < 300,
            status,
            json: () => Promise.resolve(body),
        });

    beforeEach(async () => {
        Reflect.deleteProperty(window, 'electron');
        saveBrowserSourceConnection(connection, '746918');
        await prepareSourceConnection();
        verifySourceInstance(instance);
    });
    afterEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        await prepareSourceConnection();
        window.electron = originalElectron;
        globalThis.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it("asks the server with the code, the playlist's headers and the probe's own options", async () => {
        const fetchMock = answer(200, {
            status: 200,
            latencyMs: 412,
            emptyBody: true,
        });
        globalThis.fetch = fetchMock;
        const timeout = jest.spyOn(AbortSignal, 'timeout');

        await expect(
            hostedStreamProbeBridge()?.probeStreamUrl(
                FILM,
                'GET',
                { userAgent: 'VLC/3.0', referer: 'http://ref.example' },
                { detectEmptyBody: true }
            )
        ).resolves.toEqual({ status: 200, latencyMs: 412, emptyBody: true });

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(ENDPOINT);
        expect(init.method).toBe('POST');
        expect(init.redirect).toBe('error');
        expect(init.headers).toEqual({
            Authorization: 'Bearer 746918',
            'Content-Type': 'application/json',
            'X-IPTVnator-Instance-Id': 'pc',
        });
        expect(JSON.parse(init.body)).toEqual({
            url: FILM,
            method: 'GET',
            userAgent: 'VLC/3.0',
            referer: 'http://ref.example',
            origin: null,
            detectEmptyBody: true,
        });
        // Longer than the server's 45 s for the PC: its 503 is heard.
        expect(HOSTED_STREAM_PROBE_TIMEOUT_MS).toBe(50_000);
        expect(timeout).toHaveBeenCalledWith(HOSTED_STREAM_PROBE_TIMEOUT_MS);
        expect(init.signal).toBe(timeout.mock.results[0].value);
    });

    it('asks for the body only when the caller does, as the PC’s own bridge', async () => {
        const fetchMock = answer(200, { status: 405 });
        globalThis.fetch = fetchMock;
        const bridge = hostedStreamProbeBridge();

        await bridge?.probeStreamUrl(FILM, 'HEAD');
        await bridge?.probeStreamUrl(FILM, 'GET', undefined, {
            detectEmptyBody: false,
        });

        const [bare, notAsked] = fetchMock.mock.calls.map(([, init]) =>
            JSON.parse(init.body)
        );
        expect(bare).toEqual({
            url: FILM,
            method: 'HEAD',
            userAgent: null,
            referer: null,
            origin: null,
        });
        expect(notAsked).toEqual({ ...bare, method: 'GET' });
    });

    it('passes « no way in » on: the PC let no connection reach the provider', async () => {
        globalThis.fetch = answer(200, { status: 0, unreachable: true });

        await expect(
            hostedStreamProbeBridge()?.probeStreamUrl(FILM, 'GET')
        ).resolves.toEqual({ status: 0, unreachable: true });
    });

    it.each([
        ['no PC (503)', 503, null],
        ['a refused code (401)', 401, { status: 200 }],
        ['a refused probe (400)', 400, null],
    ])('says nothing was heard on %s', async (_label, status, body) => {
        globalThis.fetch = answer(status, body);

        await expect(
            hostedStreamProbeBridge()?.probeStreamUrl(FILM, 'GET')
        ).resolves.toEqual({ status: 0 });
    });

    it('says nothing was heard when the network fails or the wait runs out', async () => {
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new TypeError('offline'));
        await expect(
            hostedStreamProbeBridge()?.probeStreamUrl(FILM, 'GET')
        ).resolves.toEqual({ status: 0 });

        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new DOMException('late', 'TimeoutError'));
        await expect(
            hostedStreamProbeBridge()?.probeStreamUrl(FILM, 'GET')
        ).resolves.toEqual({ status: 0 });
    });

    it("never sends the stream (the provider's credentials) to a server this device has not verified", async () => {
        const fetchMock = answer(200, { status: 200 });
        globalThis.fetch = fetchMock;
        const bridge = hostedStreamProbeBridge();
        invalidateSourceVerification();

        await expect(bridge?.probeStreamUrl(FILM, 'GET')).resolves.toEqual({
            status: 0,
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('in the phone app (4.29), asks the app itself, linked to a PC or not, and gives it no code', async () => {
        const page = window as {
            AuroraPhone?: unknown;
            __IPTVNATOR_CONFIG__?: unknown;
        };
        page.AuroraPhone = { tell: jest.fn() };
        page.__IPTVNATOR_CONFIG__ = { BACKEND_URL: '/api' };
        try {
            const fetchMock = answer(200, { status: 0, unreachable: true });
            globalThis.fetch = fetchMock;
            await expect(
                hostedStreamProbeBridge()?.probeStreamUrl(FILM, 'GET')
            ).resolves.toEqual({ status: 0, unreachable: true });
            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe('/api/v1/aurora/stream-probe');
            expect(init.headers).toEqual({
                'Content-Type': 'application/json',
            });
            expect(JSON.parse(init.body).url).toBe(FILM);

            localStorage.clear();
            await prepareSourceConnection();
            fetchMock.mockClear();
            await hostedStreamProbeBridge()?.probeStreamUrl(FILM, 'HEAD');
            expect(fetchMock.mock.calls[0][0]).toBe(
                '/api/v1/aurora/stream-probe'
            );
        } finally {
            delete page.AuroraPhone;
            delete page.__IPTVNATOR_CONFIG__;
        }
    });

    it('is null on the PC (its own probe), without a server, before its PC is known, and while the server refuses this device', async () => {
        window.electron = {} as typeof window.electron;
        expect(hostedStreamProbeBridge()).toBeNull();
        Reflect.deleteProperty(window, 'electron');
        expect(hostedStreamProbeBridge()).not.toBeNull();

        rejectSourceInstance(401);
        expect(hostedStreamProbeBridge()).toBeNull();

        localStorage.clear();
        saveBrowserSourceConnection(
            { apiUrl: connection.apiUrl, instanceId: 'pending:abc' },
            '746918'
        );
        await prepareSourceConnection();
        expect(hostedStreamProbeBridge()).toBeNull();

        localStorage.clear();
        await prepareSourceConnection();
        expect(hostedStreamProbeBridge()).toBeNull();
    });
});

describe('readStreamProbeResponse (C510 B, the server’s answer checked)', () => {
    it('keeps the four facts the PC heard', () => {
        expect(
            readStreamProbeResponse({
                status: 206,
                latencyMs: 0,
                emptyBody: false,
            })
        ).toEqual({ status: 206, latencyMs: 0, emptyBody: false });
        expect(
            readStreamProbeResponse({ status: 0, unreachable: true })
        ).toEqual({ status: 0, unreachable: true });
        expect(readStreamProbeResponse({ status: 999 })).toEqual({
            status: 999,
        });
    });

    it.each([
        ['no object', null],
        ['a text', '200'],
        ['no status', { latencyMs: 3 }],
        ['a status in text', { status: '200' }],
        ['a negative status', { status: -1 }],
        ['a broken status', { status: 200.5 }],
        ['no HTTP status', { status: 1000 }],
        ['an endless status', { status: Number.POSITIVE_INFINITY }],
    ])('hears nothing in %s', (_label, body) => {
        expect(readStreamProbeResponse(body)).toEqual({ status: 0 });
    });

    it('drops a wrong fact beside a good status', () => {
        expect(
            readStreamProbeResponse({
                status: 200,
                latencyMs: -4,
                emptyBody: 'yes',
                unreachable: true,
                url: 'http://provider.example/movie/user/pass/7.mkv',
                error: 'boom',
            })
        ).toEqual({ status: 200 });
        expect(
            readStreamProbeResponse({ status: 200, latencyMs: Number.NaN })
        ).toEqual({ status: 200 });
        expect(
            readStreamProbeResponse({ status: 0, unreachable: 'true' })
        ).toEqual({ status: 0 });
    });
});
