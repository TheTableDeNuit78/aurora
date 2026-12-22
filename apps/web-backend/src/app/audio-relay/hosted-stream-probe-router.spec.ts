import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { HostedAudioRelayAnswer } from '@iptvnator/shared/interfaces';
import {
    createHostedStreamProbeRouter,
    HOSTED_STREAM_PROBE_ANSWER_MS,
    streamProbeAskOf,
} from './hosted-stream-probe-router';
import type { AudioRelayAsk, AudioRelayLink } from './parent-audio-relay-link';

const CODE = '746918';
const AUTH = { Authorization: `Bearer ${CODE}` };
const FILM = 'http://provider.example/movie/u/p/7.mkv';

let servers: Server[] = [];
afterEach(async () => {
    await Promise.all(
        servers.map((server) => {
            server.closeAllConnections();
            return new Promise<void>((resolve) =>
                server.close(() => resolve())
            );
        })
    );
    servers = [];
});

async function started(
    answer: (ask: AudioRelayAsk) => HostedAudioRelayAnswer | null,
    options: { link?: false } = {}
) {
    const asks: { ask: AudioRelayAsk; timeoutMs?: number }[] = [];
    const link: AudioRelayLink = {
        ask: async (ask, timeoutMs) => {
            asks.push({ ask, timeoutMs });
            return answer(ask);
        },
    };
    const logged = jest
        .spyOn(console, 'log')
        .mockImplementation(() => undefined);
    const warned = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
    const errors = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
    const app = express();
    app.use(
        '/api',
        createHostedStreamProbeRouter({
            accessToken: CODE,
            link: options.link === false ? null : link,
        })
    );
    const server = createServer(app);
    servers.push(server);
    const port = await new Promise<number>((resolve) =>
        server.listen(0, '127.0.0.1', () =>
            resolve((server.address() as AddressInfo).port)
        )
    );
    const probe = (body: unknown, headers: Record<string, string> = AUTH) =>
        fetch(`http://127.0.0.1:${port}/api/v1/aurora/stream-probe`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    const printed = () =>
        [logged, warned, errors]
            .flatMap((spy) => spy.mock.calls)
            .map((call) => call.map(String).join(' '))
            .join('\n');
    return { asks, probe, printed };
}

const answered = (
    status: number,
    more: object = {}
): HostedAudioRelayAnswer => ({
    id: 1,
    kind: 'probe',
    response: { status, ...more },
});

describe("the phone's probe through the PC (C510 B)", () => {
    afterEach(() => jest.restoreAllMocks());

    it("asks the PC with the phone's stream and headers, waits a probe's time, and gives its four facts", async () => {
        const { asks, probe } = await started(() =>
            answered(200, { latencyMs: 812, emptyBody: true })
        );

        const response = await probe({
            url: FILM,
            method: 'GET',
            userAgent: 'VLC/3.0',
            referer: 'http://panel.example/',
            origin: 'http://panel.example',
            detectEmptyBody: true,
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.json()).toEqual({
            status: 200,
            latencyMs: 812,
            emptyBody: true,
        });
        expect(asks).toEqual([
            {
                ask: {
                    kind: 'probe',
                    probe: {
                        url: FILM,
                        method: 'GET',
                        userAgent: 'VLC/3.0',
                        referer: 'http://panel.example/',
                        origin: 'http://panel.example',
                        detectEmptyBody: true,
                    },
                },
                timeoutMs: HOSTED_STREAM_PROBE_ANSWER_MS,
            },
        ]);
    });

    it('passes « unreachable » only with a status 0, and drops what is not one of the four facts', async () => {
        const { probe } = await started(() => ({
            id: 1,
            kind: 'probe',
            response: {
                status: 0,
                unreachable: true,
                url: FILM,
                error: 'connect ECONNREFUSED',
            } as never,
        }));
        expect(
            await (await probe({ url: FILM, method: 'HEAD' })).json()
        ).toEqual({
            status: 0,
            unreachable: true,
        });

        const { probe: other } = await started(() =>
            answered(403, { unreachable: true, latencyMs: Number.NaN })
        );
        expect(
            await (await other({ url: FILM, method: 'HEAD' })).json()
        ).toEqual({
            status: 403,
        });
    });

    it('asks for the access code, like the rest of the server', async () => {
        const { asks, probe } = await started(() => answered(200));

        expect((await probe({ url: FILM, method: 'HEAD' }, {})).status).toBe(
            401
        );
        expect(
            (
                await probe(
                    { url: FILM, method: 'HEAD' },
                    { Authorization: 'Bearer 000000' }
                )
            ).status
        ).toBe(401);
        expect(asks).toEqual([]);
    });

    it.each([
        ['no address', { method: 'GET' }],
        ['a file', { url: 'file:///C:/films/1.mkv', method: 'GET' }],
        ['a page of the app', { url: 'javascript:alert(1)', method: 'GET' }],
        ['not an address', { url: 'provider.example/1.ts', method: 'GET' }],
        ['another method', { url: FILM, method: 'POST' }],
        ['no method', { url: FILM }],
    ])('refuses %s without asking the PC (400)', async (_name, body) => {
        const { asks, probe } = await started(() => answered(200));

        const response = await probe(body);

        expect(response.status).toBe(400);
        expect(await response.json()).toBeNull();
        expect(asks).toEqual([]);
    });

    it('says « could not check » (503, null) without a PC, without its answer, or with another answer', async () => {
        const none = await started(() => answered(200), { link: false });
        const noAnswer = await started(() => null);
        const nullAnswer = await started(() => ({
            id: 1,
            kind: 'probe',
            response: null,
        }));
        const wrongKind = await started(() => ({ id: 1, kind: 'close' }));

        for (const { probe } of [none, noAnswer, nullAnswer, wrongKind]) {
            const response = await probe({ url: FILM, method: 'GET' });
            expect(response.status).toBe(503);
            expect(await response.json()).toBeNull();
        }
    });

    it('never prints the address: it holds the account', async () => {
        const { probe, printed } = await started(() => answered(0));

        await probe({ url: FILM, method: 'GET' });
        await probe({ url: 'file:///C:/u/p/secret.mkv', method: 'GET' });

        expect(printed()).not.toContain('provider.example');
        expect(printed()).not.toContain('secret');
    });
});

describe('streamProbeAskOf', () => {
    it('keeps « detectEmptyBody » for true only, and a wait that is a number', () => {
        expect(
            streamProbeAskOf({
                url: FILM,
                method: 'GET',
                detectEmptyBody: 'true',
                waitMs: '25000',
                userAgent: 7,
            })
        ).toEqual({
            url: FILM,
            method: 'GET',
            userAgent: null,
            referer: null,
            origin: null,
        });
        expect(
            streamProbeAskOf({
                url: 'https://provider.example/live/u/p/9.ts',
                method: 'GET',
                detectEmptyBody: true,
                waitMs: 25_000,
            })
        ).toEqual({
            url: 'https://provider.example/live/u/p/9.ts',
            method: 'GET',
            userAgent: null,
            referer: null,
            origin: null,
            detectEmptyBody: true,
            waitMs: 25_000,
        });
        expect(
            streamProbeAskOf({ url: FILM, method: 'GET', waitMs: Infinity })
        ).not.toHaveProperty('waitMs');
    });

    it.each([[null], [42], ['text'], [[FILM]]])('refuses %p', (body) => {
        expect(streamProbeAskOf(body)).toBeNull();
    });
});
