import express from 'express';
import {
    AURORA_PLAYING_PATH,
    AURORA_PLAYING_TTL_MS,
    type AuroraPlayingState,
} from '@iptvnator/shared/interfaces';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { createAuroraPlayingRouter } from './aurora-playing-router';
import type { ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';
import { storageErrorHandler } from './storage-route-errors';

const TV = 'http://provider.test/live/user/private/1001.ts';
const FILM = 'http://provider.test/movie/user/private/2002.mkv';

const fullApp = (storage: ServerStorage) =>
    createWebBackendApp({
        clientOrigins: ['http://localhost:4200'],
        httpClient: new StubHttpClient(),
        resolveHostname: resolvePublicHost,
        storage,
        accessToken: 'test-token',
    });
const headers = (instanceId: string) => ({
    authorization: 'Bearer test-token',
    'content-type': 'application/json',
    'x-iptvnator-instance-id': instanceId,
});
const put = (url: string, instanceId: string, body: unknown) =>
    fetch(`${url}${AURORA_PLAYING_PATH}`, {
        method: 'PUT',
        headers: headers(instanceId),
        body: JSON.stringify(body),
    });
const read = async (url: string, instanceId: string) => {
    const response = await fetch(`${url}${AURORA_PLAYING_PATH}`, {
        headers: headers(instanceId),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as AuroraPlayingState;
};

describe('the phone says what it plays (T3, step 5)', () => {
    it('keeps what a device plays, for every device, until it says it stopped', () =>
        withTempStorage(async (storage) => {
            await withServer(fullApp(storage), async (url) => {
                const id = storage.database.instanceId;
                expect(await read(url, id)).toEqual({
                    urls: [],
                    expiresInMs: null,
                });
                const told = await put(url, id, {
                    device: 'phone-1',
                    urls: [TV, TV],
                });
                expect(told.status).toBe(200);
                const after = (await told.json()) as AuroraPlayingState;
                expect(after.urls).toEqual([TV]);
                expect(after.expiresInMs).toBeGreaterThan(
                    AURORA_PLAYING_TTL_MS - 5_000
                );
                expect(after.expiresInMs).toBeLessThanOrEqual(
                    AURORA_PLAYING_TTL_MS
                );
                await put(url, id, { device: 'tablet', urls: [FILM] });
                expect((await read(url, id)).urls.sort()).toEqual(
                    [FILM, TV].sort()
                );
                // The phone stopped: the tablet's stream stays.
                await put(url, id, { device: 'phone-1', urls: [] });
                expect((await read(url, id)).urls).toEqual([FILM]);
                await put(url, id, { device: 'tablet', urls: [] });
                expect(await read(url, id)).toEqual({
                    urls: [],
                    expiresInMs: null,
                });
            });
        }));

    it('needs the access code and the server it verified', () =>
        withTempStorage(async (storage) => {
            await withServer(fullApp(storage), async (url) => {
                const id = storage.database.instanceId;
                const noCode = await fetch(`${url}${AURORA_PLAYING_PATH}`, {
                    method: 'PUT',
                    headers: {
                        'content-type': 'application/json',
                        'x-iptvnator-instance-id': id,
                    },
                    body: JSON.stringify({ device: 'p', urls: [TV] }),
                });
                expect(noCode.status).toBe(401);
                const otherServer = await put(url, 'another-server', {
                    device: 'p',
                    urls: [TV],
                });
                expect(otherServer.status).toBe(409);
                const noInstance = await fetch(`${url}${AURORA_PLAYING_PATH}`, {
                    headers: { authorization: 'Bearer test-token' },
                });
                expect(noInstance.status).toBe(409);
                expect((await read(url, id)).urls).toEqual([]);
            });
        }));

    it('refuses what is not a device and its stream addresses', () =>
        withTempStorage(async (storage) => {
            await withServer(fullApp(storage), async (url) => {
                const id = storage.database.instanceId;
                for (const body of [
                    {},
                    { device: 'p' },
                    { device: '', urls: [] },
                    { device: 'a b', urls: [] },
                    { device: 'x'.repeat(65), urls: [] },
                    { device: 'p', urls: 'http://x/1.ts' },
                    { device: 'p', urls: ['file:///C:/secret.txt'] },
                    { device: 'p', urls: [42] },
                    { device: 'p', urls: [`http://x/${'a'.repeat(2048)}`] },
                    { device: 'p', urls: [TV, FILM, TV, FILM, TV] },
                ]) {
                    const response = await put(url, id, body);
                    expect(response.status).toBe(400);
                }
                expect((await read(url, id)).urls).toEqual([]);
            });
        }));

    describe('with its clock', () => {
        let clock = 0;
        const app = (storage: ServerStorage) =>
            express()
                .use(
                    '/v1',
                    createAuroraPlayingRouter(storage, () => clock)
                )
                .use(storageErrorHandler(() => undefined));
        beforeEach(() => {
            clock = 1_000_000;
        });

        it('forgets a device that stopped saying it plays, and keeps one that says it again', () =>
            withTempStorage(async (storage) => {
                await withServer(
                    app(storage) as ReturnType<typeof createWebBackendApp>,
                    async (url) => {
                        const id = storage.database.instanceId;
                        const tell = (device: string, urls: string[]) =>
                            fetch(`${url}/v1/aurora/playing`, {
                                method: 'PUT',
                                headers: {
                                    'content-type': 'application/json',
                                    'x-iptvnator-instance-id': id,
                                },
                                body: JSON.stringify({ device, urls }),
                            });
                        const now = async () =>
                            (await (
                                await fetch(`${url}/v1/aurora/playing`, {
                                    headers: { 'x-iptvnator-instance-id': id },
                                })
                            ).json()) as AuroraPlayingState;
                        await tell('dies', [TV]);
                        clock += 30_000;
                        await tell('renews', [FILM]);
                        clock += AURORA_PLAYING_TTL_MS - 30_000 - 1;
                        expect(await now()).toEqual({
                            urls: [TV, FILM],
                            expiresInMs: 1,
                        });
                        clock += 1;
                        // The first one ran out; the second has 30 s left.
                        expect(await now()).toEqual({
                            urls: [FILM],
                            expiresInMs: 30_000,
                        });
                        await tell('renews', [FILM]);
                        clock += 40_000;
                        expect((await now()).urls).toEqual([FILM]);
                        clock += AURORA_PLAYING_TTL_MS;
                        expect(await now()).toEqual({
                            urls: [],
                            expiresInMs: null,
                        });
                    }
                );
            }));

        it('takes 16 devices at most, and a run-out one frees its room', () =>
            withTempStorage(async (storage) => {
                await withServer(
                    app(storage) as ReturnType<typeof createWebBackendApp>,
                    async (url) => {
                        const id = storage.database.instanceId;
                        const tell = (device: string) =>
                            fetch(`${url}/v1/aurora/playing`, {
                                method: 'PUT',
                                headers: {
                                    'content-type': 'application/json',
                                    'x-iptvnator-instance-id': id,
                                },
                                body: JSON.stringify({ device, urls: [TV] }),
                            });
                        for (let n = 0; n < 16; n++)
                            expect((await tell(`d${n}`)).status).toBe(200);
                        expect((await tell('one-more')).status).toBe(429);
                        // A device already kept may still say it again.
                        expect((await tell('d3')).status).toBe(200);
                        clock += AURORA_PLAYING_TTL_MS;
                        expect((await tell('one-more')).status).toBe(200);
                    }
                );
            }));
    });
});
