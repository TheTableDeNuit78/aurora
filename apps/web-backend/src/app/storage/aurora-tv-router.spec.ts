import express from 'express';
import {
    AURORA_TV_ANSWER_TTL_MS,
    AURORA_TV_MAX_REQUESTS,
    AURORA_TV_PENDING_TTL_MS,
    AURORA_TV_REQUESTS_PATH,
    AURORA_TV_STATUS_PATH,
    HOSTED_MIRROR_HEADER,
    type AuroraTvAnswer,
    type AuroraTvStatusState,
    type CastPlaybackStatus,
} from '@iptvnator/shared/interfaces';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { createAuroraTvRouter } from './aurora-tv-router';
import type { ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';
import { storageErrorHandler } from './storage-route-errors';

const film = { url: 'http://provider.test/movie/u/p/42.mkv', title: 'Le film' };
const playing: CastPlaybackStatus = {
    state: 'playing',
    deviceName: 'Freebox Player POP',
    title: 'Le film',
    subtitle: null,
    positionSeconds: 12,
    durationSeconds: 5400,
    index: 0,
    count: 1,
    streamUrl: film.url,
};

let clock = 0;
const app = (storage: ServerStorage) =>
    express()
        .use(
            '/v1',
            createAuroraTvRouter(storage, () => clock)
        )
        .use(storageErrorHandler(() => undefined)) as ReturnType<
        typeof createWebBackendApp
    >;

/** The phone (no mirror header) and the PC (its mirror header). */
function client(url: string, instanceId: string, pc = false) {
    const headers = {
        'content-type': 'application/json',
        'x-iptvnator-instance-id': instanceId,
        ...(pc ? { [HOSTED_MIRROR_HEADER]: '1' } : {}),
    };
    const call = (path: string, init: RequestInit = {}) =>
        fetch(`${url}${path}`, { ...init, headers });
    return {
        ask: (body: unknown) =>
            call(AURORA_TV_REQUESTS_PATH, {
                method: 'POST',
                body: JSON.stringify(body),
            }),
        read: (id: string) => call(`${AURORA_TV_REQUESTS_PATH}/${id}`),
        take: () => call(AURORA_TV_REQUESTS_PATH),
        answer: (id: string, body: unknown) =>
            call(`${AURORA_TV_REQUESTS_PATH}/${id}`, {
                method: 'PUT',
                body: JSON.stringify(body),
            }),
        status: () => call(AURORA_TV_STATUS_PATH),
        tell: (body: unknown) =>
            call(AURORA_TV_STATUS_PATH, {
                method: 'PUT',
                body: JSON.stringify(body),
            }),
    };
}

describe('the TV from the phone, through the PC (C249 b — the server keeps the requests)', () => {
    beforeEach(() => {
        clock = 1_000_000;
    });

    it('the phone asks, the PC takes it once and answers, the phone reads the answer', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                const asked = await phone.ask({
                    id: 'tel-1',
                    kind: 'start',
                    start: { deviceId: 'tv-1', queue: [film] },
                });
                expect(asked.status).toBe(202);
                expect(asked.headers.get('cache-control')).toBe('no-store');
                expect(await asked.json()).toEqual({ state: 'pending' });
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'pending',
                });

                const taken = await pc.take();
                expect(taken.status).toBe(200);
                expect(await taken.json()).toEqual({
                    requests: [
                        {
                            id: 'tel-1',
                            kind: 'start',
                            start: { deviceId: 'tv-1', queue: [film] },
                        },
                    ],
                });
                // Taken once: a second read gives nothing (never sent twice).
                expect(await (await pc.take()).json()).toEqual({
                    requests: [],
                });
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'taken',
                });

                const result = { kind: 'start', result: { ok: true } };
                expect((await pc.answer('tel-1', { result })).status).toBe(200);
                expect(
                    (await (await phone.read('tel-1')).json()) as AuroraTvAnswer
                ).toEqual({ state: 'done', result });
            });
        }));

    it('« Continuer ici » goes the same way: the phone reads the film the PC let go (idea 174)', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                const request = { id: 'tel-1', kind: 'take-film' };
                expect((await phone.ask(request)).status).toBe(202);
                expect(await (await pc.take()).json()).toEqual({
                    requests: [request],
                });
                const result = {
                    kind: 'take-film',
                    film: {
                        playlistId: 'a',
                        url: '/workspace/xtream/a/vod/1/42',
                    },
                };
                expect((await pc.answer('tel-1', { result })).status).toBe(200);
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'done',
                    result,
                });
            });
        }));

    it('gives the PC the waiting requests in the order they were asked (a stop after a start stops it)', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                await phone.ask({
                    id: 'a',
                    kind: 'start',
                    start: { deviceId: 'tv-1', queue: [film] },
                });
                await phone.ask({
                    id: 'b',
                    kind: 'control',
                    control: { type: 'stop' },
                });
                const { requests } = (await (
                    await client(url, id, true).take()
                ).json()) as { requests: { id: string }[] };
                expect(requests.map((r) => r.id)).toEqual(['a', 'b']);
            });
        }));

    it('a request the PC does not take within 10 s is dropped: the phone hears 404, and it never reaches the TV', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                await phone.ask({ id: 'tel-1', kind: 'discover' });
                clock += AURORA_TV_PENDING_TTL_MS - 1;
                expect((await phone.read('tel-1')).status).toBe(200);
                clock += 1;
                const gone = await phone.read('tel-1');
                expect(gone.status).toBe(404);
                expect(await gone.json()).toEqual(
                    expect.objectContaining({ code: 'unknown_request' })
                );
                expect(
                    await (await client(url, id, true).take()).json()
                ).toEqual({
                    requests: [],
                });
            });
        }));

    it('keeps an answer a minute for the phone, then forgets it', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                await phone.ask({ id: 'tel-1', kind: 'discover' });
                await pc.take();
                await pc.answer('tel-1', {
                    result: { kind: 'discover', devices: [] },
                });
                clock += AURORA_TV_ANSWER_TTL_MS - 1;
                expect((await phone.read('tel-1')).status).toBe(200);
                clock += 1;
                expect((await phone.read('tel-1')).status).toBe(404);
                expect(
                    (await pc.answer('tel-1', { result: { kind: 'control' } }))
                        .status
                ).toBe(404);
            });
        }));

    it('only the PC takes, answers and says what the TV does; the phone asks and reads', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                await phone.ask({ id: 'tel-1', kind: 'discover' });
                expect((await phone.take()).status).toBe(403);
                expect(
                    (
                        await phone.answer('tel-1', {
                            result: { kind: 'control' },
                        })
                    ).status
                ).toBe(403);
                expect((await phone.tell({ status: playing })).status).toBe(
                    403
                );
                // Still waiting for the PC: the phone took nothing.
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'pending',
                });
                expect(await (await phone.status()).json()).toEqual({
                    status: null,
                });
            });
        }));

    it('the PC says what the TV does, the phone reads it; null when it stopped', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                expect((await pc.tell({ status: playing })).status).toBe(200);
                const read = await phone.status();
                expect(read.headers.get('cache-control')).toBe('no-store');
                expect((await read.json()) as AuroraTvStatusState).toEqual({
                    status: playing,
                });
                expect((await pc.tell({ status: null })).status).toBe(200);
                expect(await (await phone.status()).json()).toEqual({
                    status: null,
                });
                for (const body of [
                    {},
                    { status: 'playing' },
                    { status: {} },
                    { status: { state: 3 } },
                ])
                    expect((await pc.tell(body)).status).toBe(400);
                expect(await (await phone.status()).json()).toEqual({
                    status: null,
                });
            });
        }));

    it('refuses a wrong request, a request sent twice, and more than 32 waiting', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                for (const body of [
                    {},
                    { id: 'a b', kind: 'discover' },
                    { id: 'x', kind: 'launch' },
                    {
                        id: 'x',
                        kind: 'start',
                        start: {
                            deviceId: 'tv-1',
                            queue: [{ url: 'file:///C:/x', title: 'x' }],
                        },
                    },
                ])
                    expect((await phone.ask(body)).status).toBe(400);
                expect(
                    (await phone.ask({ id: 'same', kind: 'discover' })).status
                ).toBe(202);
                expect(
                    (await phone.ask({ id: 'same', kind: 'discover' })).status
                ).toBe(409);
                for (let n = 1; n < AURORA_TV_MAX_REQUESTS; n++)
                    expect(
                        (await phone.ask({ id: `r${n}`, kind: 'discover' }))
                            .status
                    ).toBe(202);
                expect(
                    (await phone.ask({ id: 'one-more', kind: 'discover' }))
                        .status
                ).toBe(429);
                // Run-out requests free their room.
                clock += AURORA_TV_PENDING_TTL_MS;
                expect(
                    (await phone.ask({ id: 'one-more', kind: 'discover' }))
                        .status
                ).toBe(202);
                // The PC's answer must say what it is.
                await pc.take();
                for (const body of [
                    {},
                    { result: 'ok' },
                    { result: { kind: 'launch' } },
                ])
                    expect((await pc.answer('one-more', body)).status).toBe(
                        400
                    );
                expect(
                    (
                        await pc.answer('unknown', {
                            result: { kind: 'control' },
                        })
                    ).status
                ).toBe(404);
                expect((await phone.read('a%20b')).status).toBe(404);
            });
        }));

    it('needs the access code and the server the phone verified', () =>
        withTempStorage(async (storage) => {
            const full = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: 'test-token',
            });
            await withServer(full, async (url) => {
                const id = storage.database.instanceId;
                const ask = (headers: Record<string, string>) =>
                    fetch(`${url}${AURORA_TV_REQUESTS_PATH}`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            ...headers,
                        },
                        body: JSON.stringify({ id: 'tel-1', kind: 'discover' }),
                    });
                expect(
                    (await ask({ 'x-iptvnator-instance-id': id })).status
                ).toBe(401);
                expect(
                    (
                        await ask({
                            authorization: 'Bearer test-token',
                            'x-iptvnator-instance-id': 'another',
                        })
                    ).status
                ).toBe(409);
                expect(
                    (await ask({ authorization: 'Bearer test-token' })).status
                ).toBe(409);
                expect(
                    (
                        await ask({
                            authorization: 'Bearer test-token',
                            'x-iptvnator-instance-id': id,
                        })
                    ).status
                ).toBe(202);
            });
        }));
});
