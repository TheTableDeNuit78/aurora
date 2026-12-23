import express from 'express';
import {
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_PATH,
    AURORA_PLAYING_STOPPED_MS,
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
                await put(url, id, { device: 'phone-2', urls: [FILM] });
                expect((await read(url, id)).urls.sort()).toEqual(
                    [FILM, TV].sort()
                );
                // The phone stopped: the second's stream stays, the first's
                // is said stopped (C407 D).
                await put(url, id, { device: 'phone-1', urls: [] });
                const phoneStopped = await read(url, id);
                expect(phoneStopped.urls).toEqual([FILM]);
                expect(phoneStopped.stopped?.map((stop) => stop.url)).toEqual([
                    TV,
                ]);
                await put(url, id, { device: 'phone-2', urls: [] });
                expect(await read(url, id)).toEqual({
                    urls: [],
                    expiresInMs: null,
                    stopped: [
                        { url: TV, agoMs: expect.any(Number) },
                        { url: FILM, agoMs: expect.any(Number) },
                    ],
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
                    // Not text, though the pattern would read them as names.
                    { device: 123, urls: [] },
                    { device: ['tel-1'], urls: [] },
                    { device: 'p', urls: 'http://x/1.ts' },
                    { device: 'p', urls: ['file:///C:/secret.txt'] },
                    { device: 'p', urls: [42] },
                    { device: 'p', urls: [`http://x/${'a'.repeat(2048)}`] },
                    { device: 'p', urls: [TV, FILM, TV, FILM, TV] },
                    // Without a place: some of what it reads, nothing else.
                    { device: 'p', urls: [TV], lost: TV },
                    { device: 'p', urls: [TV], lost: [FILM] },
                    // The PC's name is its page's alone (C407 D).
                    { device: 'pc', urls: [TV] },
                    { device: 'pc', urls: [] },
                ]) {
                    const response = await put(url, id, body);
                    expect(response.status).toBe(400);
                }
                expect((await read(url, id)).urls).toEqual([]);
            });
        }));

    it('tells the PC’s own stops, given to the app, to the phone (C407 D, the other way)', () =>
        withTempStorage(async (storage) => {
            const at = Date.now() - 60_000;
            const app = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: 'test-token',
                pcStops: () => [{ url: FILM, at }],
            });
            await withServer(app, async (url) => {
                const id = storage.database.instanceId;
                const { stopped } = await read(url, id);
                expect(stopped).toHaveLength(1);
                expect(stopped?.[0].url).toBe(FILM);
                expect(stopped?.[0].agoMs).toBeGreaterThanOrEqual(60_000);
                expect(stopped?.[0].agoMs).toBeLessThan(70_000);
            });
        }));

    it('tells the places the PC lost a moment ago to the phone, never to the PC (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1)', () =>
        withTempStorage(async (storage) => {
            const now = Date.now();
            const app = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: 'test-token',
                pcLost: () => [
                    { url: TV, at: now - 7 * 60_000 },
                    { url: FILM, at: now - 60_000 },
                ],
            });
            await withServer(app, async (url) => {
                const id = storage.database.instanceId;
                const readFor = async (except: string) =>
                    (await (
                        await fetch(
                            `${url}${AURORA_PLAYING_PATH}?except=${except}`,
                            { headers: headers(id) }
                        )
                    ).json()) as AuroraPlayingState;
                const { pcLost, stopped } = await readFor('phone-1');
                expect(pcLost?.map((loss) => loss.url)).toEqual([FILM]);
                expect(pcLost?.[0].agoMs).toBeGreaterThanOrEqual(60_000);
                expect(pcLost?.[0].agoMs).toBeLessThan(70_000);
                // Never one of the stops, which the phone takes for Hugo's.
                expect(stopped).toBeUndefined();
                expect(await readFor('pc')).toEqual({
                    urls: [],
                    expiresInMs: null,
                });
            });
        }));

    it('tells what the PC reads now, given to the app, to the phone — never to the PC, each once, none when it reads nothing (4-IDEE-13 2/2)', () =>
        withTempStorage(async (storage) => {
            let reading: string[] = [TV, TV];
            const app = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: 'test-token',
                pcPlaying: () => reading,
            });
            await withServer(app, async (url) => {
                const id = storage.database.instanceId;
                const readFor = async (except: string) => {
                    const response = await fetch(
                        `${url}${AURORA_PLAYING_PATH}?except=${except}`,
                        { headers: headers(id) }
                    );
                    expect(response.status).toBe(200);
                    return (await response.json()) as AuroraPlayingState;
                };
                // The phone hears the PC's reading, each address once; its
                // own streams' list is not mixed with it.
                expect(await readFor('phone-1')).toEqual({
                    urls: [],
                    expiresInMs: null,
                    pc: [TV],
                });
                // The PC counts its own players itself.
                expect(await readFor('pc')).toEqual({
                    urls: [],
                    expiresInMs: null,
                });
                // The PC reads nothing: the answer as before.
                reading = [];
                expect(await readFor('phone-1')).toEqual({
                    urls: [],
                    expiresInMs: null,
                });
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

        describe('what a device said it stopped (C407 D)', () => {
            const withRoute = (
                run: (
                    tell: (
                        device: string,
                        urls: string[],
                        lost?: string[]
                    ) => Promise<Response>,
                    now: () => Promise<AuroraPlayingState>
                ) => Promise<void>
            ) =>
                withTempStorage(async (storage) => {
                    await withServer(
                        app(storage) as ReturnType<typeof createWebBackendApp>,
                        async (url) => {
                            const id = storage.database.instanceId;
                            const tell = (
                                device: string,
                                urls: string[],
                                lost?: string[]
                            ) =>
                                fetch(`${url}/v1/aurora/playing`, {
                                    method: 'PUT',
                                    headers: {
                                        'content-type': 'application/json',
                                        'x-iptvnator-instance-id': id,
                                    },
                                    body: JSON.stringify({
                                        device,
                                        urls,
                                        lost,
                                    }),
                                });
                            const now = async () =>
                                (await (
                                    await fetch(`${url}/v1/aurora/playing`, {
                                        headers: {
                                            'x-iptvnator-instance-id': id,
                                        },
                                    })
                                ).json()) as AuroraPlayingState;
                            await run(tell, now);
                        }
                    );
                });

            it('keeps each stop six minutes, by its age on the server', () =>
                withRoute(async (tell, now) => {
                    await tell('phone', [TV, FILM]);
                    clock += 10_000;
                    // It let TV go, reads FILM still.
                    await tell('phone', [FILM]);
                    clock += 20_000;
                    expect(await now()).toEqual({
                        urls: [FILM],
                        expiresInMs: AURORA_PLAYING_TTL_MS - 20_000,
                        stopped: [{ url: TV, agoMs: 20_000 }],
                    });
                    await tell('phone', []);
                    clock += AURORA_PLAYING_STOPPED_MS - 20_000 - 1;
                    expect((await now()).stopped).toEqual([
                        { url: TV, agoMs: AURORA_PLAYING_STOPPED_MS - 1 },
                        {
                            url: FILM,
                            agoMs: AURORA_PLAYING_STOPPED_MS - 20_001,
                        },
                    ]);
                    clock += 1;
                    expect((await now()).stopped).toEqual([
                        {
                            url: FILM,
                            agoMs: AURORA_PLAYING_STOPPED_MS - 20_000,
                        },
                    ]);
                    clock += 20_000;
                    expect(await now()).toEqual({
                        urls: [],
                        expiresInMs: null,
                    });
                }));

            // 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1 (22 Dec 2026).
            it('gives back no place for a film cut or refused on the phone', () =>
                withRoute(async (tell, now) => {
                    await tell('phone', [FILM, TV]);
                    expect((await now()).lost).toBeUndefined();
                    await tell('phone', [FILM, TV], [FILM]);
                    // Still read: the PC's downloads wait.
                    expect(await now()).toEqual({
                        urls: [FILM, TV],
                        expiresInMs: AURORA_PLAYING_TTL_MS,
                        lost: [FILM],
                    });
                    // Another phone holds a place with the same film.
                    await tell('phone-2', [FILM]);
                    expect((await now()).lost).toBeUndefined();
                    await tell('phone-2', [FILM], [FILM]);
                    await tell('phone-2', []);
                    await tell('phone', []);
                    expect((await now()).stopped).toEqual([
                        { url: TV, agoMs: 0 },
                    ]);

                    // Started again after the cut: his place, then his stop.
                    await tell('phone', [FILM], [FILM]);
                    await tell('phone', [FILM]);
                    await tell('phone', []);
                    expect((await now()).stopped).toEqual([
                        { url: TV, agoMs: 0 },
                        { url: FILM, agoMs: 0 },
                    ]);
                }));

            it('never takes a report that ran out for a stop: the phone may read out of reach', () =>
                withRoute(async (tell, now) => {
                    await tell('phone', [TV]);
                    clock += AURORA_PLAYING_TTL_MS;
                    expect(await now()).toEqual({
                        urls: [],
                        expiresInMs: null,
                    });
                    // Back in reach, it says nothing plays: what it read
                    // before is not known stopped now.
                    await tell('phone', []);
                    expect(await now()).toEqual({
                        urls: [],
                        expiresInMs: null,
                    });
                    // Nor a renewal, which changes nothing.
                    await tell('phone', [FILM]);
                    clock += 15_000;
                    await tell('phone', [FILM]);
                    expect((await now()).stopped).toBeUndefined();
                }));

            it('keeps one per stop, read again or not, as this app counts its own', () =>
                withRoute(async (tell, now) => {
                    await tell('phone', [FILM]);
                    await tell('phone', []);
                    clock += 1_000;
                    await tell('phone-2', [FILM]);
                    await tell('phone-2', []);
                    clock += 1_000;
                    // Read again: its stops stay, the provider keeps them.
                    await tell('phone', [FILM]);
                    expect(await now()).toEqual({
                        urls: [FILM],
                        expiresInMs: AURORA_PLAYING_TTL_MS,
                        stopped: [
                            { url: FILM, agoMs: 2_000 },
                            { url: FILM, agoMs: 1_000 },
                        ],
                    });
                }));

            it(`keeps the newest ${AURORA_PLAYING_MAX_STOPPED} stops at most`, () =>
                withRoute(async (tell, now) => {
                    const film = (n: number) =>
                        `http://provider.test/movie/user/private/${n}.mkv`;
                    for (let n = 0; n <= AURORA_PLAYING_MAX_STOPPED; n++) {
                        await tell('phone', [film(n)]);
                        clock += 1;
                    }
                    await tell('phone', []);
                    const { stopped } = await now();
                    expect(stopped).toHaveLength(AURORA_PLAYING_MAX_STOPPED);
                    // The first one went, the last one is there.
                    expect(stopped?.[0].url).toBe(film(1));
                    expect(stopped?.[AURORA_PLAYING_MAX_STOPPED - 1]).toEqual({
                        url: film(AURORA_PLAYING_MAX_STOPPED),
                        agoMs: 0,
                    });
                }));
        });

        describe('the PC’s own stops, and what a reader leaves out (C407 D, the other way)', () => {
            let pcList: { url: string; at: number }[] = [];
            beforeEach(() => {
                pcList = [];
            });
            const withPc = (
                run: (
                    tell: (device: string, urls: string[]) => Promise<Response>,
                    now: (except?: string) => Promise<AuroraPlayingState>
                ) => Promise<void>
            ) =>
                withTempStorage(async (storage) => {
                    const pcApp = express()
                        .use(
                            '/v1',
                            createAuroraPlayingRouter(
                                storage,
                                () => clock,
                                () => pcList
                            )
                        )
                        .use(storageErrorHandler(() => undefined));
                    await withServer(
                        pcApp as ReturnType<typeof createWebBackendApp>,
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
                            const now = async (except?: string) =>
                                (await (
                                    await fetch(
                                        `${url}/v1/aurora/playing${except === undefined ? '' : `?except=${encodeURIComponent(except)}`}`,
                                        {
                                            headers: {
                                                'x-iptvnator-instance-id': id,
                                            },
                                        }
                                    )
                                ).json()) as AuroraPlayingState;
                            await run(tell, now);
                        }
                    );
                });

            it('leaves out what the reader reads and stopped: the phone its own, the PC its own', () =>
                withPc(async (tell, now) => {
                    pcList = [{ url: FILM, at: clock - 60_000 }];
                    await tell('phone', [TV]);
                    await tell('phone', []);
                    await tell('phone-2', [FILM]);
                    // Everything, oldest stop first: the PC's, then the phone's.
                    expect(await now()).toEqual({
                        urls: [FILM],
                        expiresInMs: AURORA_PLAYING_TTL_MS,
                        stopped: [
                            { url: FILM, agoMs: 60_000 },
                            { url: TV, agoMs: 0 },
                        ],
                    });
                    expect(await now('phone')).toEqual({
                        urls: [FILM],
                        expiresInMs: AURORA_PLAYING_TTL_MS,
                        stopped: [{ url: FILM, agoMs: 60_000 }],
                    });
                    expect(await now('phone-2')).toEqual({
                        urls: [],
                        expiresInMs: null,
                        stopped: [
                            { url: FILM, agoMs: 60_000 },
                            { url: TV, agoMs: 0 },
                        ],
                    });
                    expect(await now('pc')).toEqual({
                        urls: [FILM],
                        expiresInMs: AURORA_PLAYING_TTL_MS,
                        stopped: [{ url: TV, agoMs: 0 }],
                    });
                    // A name no device can have leaves nothing out.
                    expect(await now('a b')).toEqual(await now());
                }));

            it('forgets a PC stop six minutes after it, by the same clock', () =>
                withPc(async (_tell, now) => {
                    pcList = [{ url: FILM, at: clock }];
                    clock += AURORA_PLAYING_STOPPED_MS - 1;
                    expect((await now('phone')).stopped).toEqual([
                        { url: FILM, agoMs: AURORA_PLAYING_STOPPED_MS - 1 },
                    ]);
                    clock += 1;
                    expect(await now('phone')).toEqual({
                        urls: [],
                        expiresInMs: null,
                    });
                }));

            it(`tells the newest ${AURORA_PLAYING_MAX_STOPPED} of all at most, and a report’s answer has them all`, () =>
                withPc(async (tell, now) => {
                    pcList = Array.from(
                        { length: AURORA_PLAYING_MAX_STOPPED },
                        (_, n) => ({
                            url: `http://provider.test/movie/user/private/${n}.mkv`,
                            at: clock - 1_000 + n,
                        })
                    );
                    await tell('phone', [TV]);
                    const answer = (await (
                        await tell('phone', [])
                    ).json()) as AuroraPlayingState;
                    const { stopped } = await now();
                    expect(answer.stopped).toEqual(stopped);
                    expect(stopped).toHaveLength(AURORA_PLAYING_MAX_STOPPED);
                    // The PC's oldest went; the phone's, the newest, stays.
                    expect(stopped?.[0].url).toBe(
                        'http://provider.test/movie/user/private/1.mkv'
                    );
                    expect(stopped?.[AURORA_PLAYING_MAX_STOPPED - 1]).toEqual({
                        url: TV,
                        agoMs: 0,
                    });
                }));
        });
    });
});
