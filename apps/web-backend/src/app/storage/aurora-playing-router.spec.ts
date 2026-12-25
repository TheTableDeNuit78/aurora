import express from 'express';
import {
    AURORA_OTHERS_SEEN_MS,
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_PATH,
    AURORA_PLAYING_STOPPED_MS,
    AURORA_PLAYING_TTL_MS,
    HOSTED_MIRROR_HEADER,
    type AuroraOthersSeen,
    type AuroraOthersSeenAgo,
    type AuroraPlayingState,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_PATH,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { createAuroraPhoneFilmRouter } from './aurora-phone-film-router';
import { createAuroraPlayingRouter } from './aurora-playing-router';
import { createParentPcFilm } from './parent-pc-film';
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

    it('tells the places the PC lost a moment ago, and who it saw this evening, to the phone, never to the PC (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1)', () =>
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
                pcSeen: () => [{ username: 'u', at: now - 60_000 }],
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
                const { pcLost, stopped, othersSeen } =
                    await readFor('phone-1');
                expect(othersSeen).toEqual([
                    { username: 'u', agoMs: expect.any(Number) },
                ]);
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

    it('tells what the PC reads now, and the film it plays (idea 174), given to the app, to the phone — never to the PC, each once, none when it reads nothing (4-IDEE-13 2/2)', () =>
        withTempStorage(async (storage) => {
            let reading: string[] = [TV, TV];
            const parent = createParentPcFilm();
            const app = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: 'test-token',
                pcPlaying: () => reading,
                pcFilm: parent.film,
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
                // Its film: the message its server takes from it, no other;
                // a picture of the PC's own disk stays there.
                const image = 'http://img.test/42.jpg';
                expect(parent.receive({ pcStops: [] })).toBe(false);
                expect(
                    parent.receive({ pcFilm: { title: 'Le film', image } })
                ).toBe(true);
                expect((await readFor('phone-1')).pcFilm).toEqual({
                    title: 'Le film',
                    image,
                });
                expect(await readFor('pc')).not.toHaveProperty('pcFilm');
                parent.receive({
                    pcFilm: { title: 'Le film', image: 'file:///C:/42.jpg' },
                });
                expect((await readFor('phone-1')).pcFilm).toEqual({
                    title: 'Le film',
                });
                expect(parent.receive({ pcFilm: null })).toBe(true);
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

        it('tells the PC alone the film a phone plays, the last one started of two, as long as that phone says it (idea 174)', () =>
            withTempStorage(async (storage) => {
                await withServer(
                    app(storage) as ReturnType<typeof createWebBackendApp>,
                    async (url) => {
                        const id = storage.database.instanceId;
                        const tell = async (
                            device: string,
                            film: AuroraPlayingFilm | null,
                            urls: string[] = []
                        ) =>
                            expect(
                                (
                                    await fetch(`${url}/v1/aurora/playing`, {
                                        method: 'PUT',
                                        headers: {
                                            'content-type': 'application/json',
                                            'x-iptvnator-instance-id': id,
                                        },
                                        body: JSON.stringify({
                                            device,
                                            urls,
                                            film,
                                        }),
                                    })
                                ).status
                            ).toBe(200);
                        const heard = async (except = '?except=pc') =>
                            (
                                (await (
                                    await fetch(
                                        `${url}/v1/aurora/playing${except}`,
                                        {
                                            headers: {
                                                'x-iptvnator-instance-id': id,
                                            },
                                        }
                                    )
                                ).json()) as AuroraPlayingState
                            ).phoneFilm;
                        const image = 'http://img.test/42.jpg';
                        // Held open, paused before its first second: no
                        // address read, a film all the same.
                        await tell('tel-1', { title: 'Le film', image });
                        const first = {
                            device: 'tel-1',
                            title: 'Le film',
                            image,
                        };
                        expect(await heard()).toEqual(first);
                        // Never to a phone, itself nor another.
                        expect(await heard('')).toBeUndefined();
                        expect(await heard('?except=tel-1')).toBeUndefined();
                        expect(await heard('?except=tel-2')).toBeUndefined();

                        // Two phones: the last film started, and each one's
                        // renewal moves nothing.
                        await tell('tel-2', { title: 'Un autre' });
                        const second = { device: 'tel-2', title: 'Un autre' };
                        expect(await heard()).toEqual(second);
                        await tell('tel-1', { title: 'Le film', image });
                        expect(await heard()).toEqual(second);
                        // A phone known before, for its channel: its film
                        // is the last one all the same. Its own disk's
                        // picture stays there.
                        await tell('tel-1', null, [TV]);
                        await tell('tel-1', {
                            title: 'Le troisième',
                            image: 'file:///sdcard/3.jpg',
                        });
                        expect(await heard()).toEqual({
                            device: 'tel-1',
                            title: 'Le troisième',
                        });

                        // Closed there; then the other says nothing more.
                        await tell('tel-1', null);
                        expect(await heard()).toEqual(second);
                        clock += AURORA_PLAYING_TTL_MS - 1;
                        expect(await heard()).toEqual(second);
                        clock += 1;
                        expect(await heard()).toBeUndefined();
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
            let pcSeen: AuroraOthersSeen[] = [];
            beforeEach(() => {
                pcList = [];
                pcSeen = [];
            });
            const withPc = (
                run: (
                    tell: (
                        device: string,
                        urls: string[],
                        seen?: AuroraOthersSeenAgo[]
                    ) => Promise<Response>,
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
                                () => pcList,
                                undefined,
                                undefined,
                                undefined,
                                () => pcSeen
                            )
                        )
                        .use(storageErrorHandler(() => undefined));
                    await withServer(
                        pcApp as ReturnType<typeof createWebBackendApp>,
                        async (url) => {
                            const id = storage.database.instanceId;
                            const tell = (
                                device: string,
                                urls: string[],
                                seen?: AuroraOthersSeenAgo[]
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
                                        seen,
                                    }),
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

            // DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026): somebody the PC
            // saw was unknown to his phone, whose next start could cut them.
            it('tells who a device saw on an account this evening to the others, three hours; the PC’s own never to the PC', () =>
                withPc(async (tell, now) => {
                    pcSeen = [{ username: 'pc', at: clock - 60_000 }];
                    await tell('phone', [], [{ username: 'u', agoMs: 5_000 }]);
                    // Older than what is known: nothing to learn from it.
                    await tell(
                        'phone-2',
                        [],
                        [{ username: 'u', agoMs: 9_000 }]
                    );
                    // A report that says nobody takes nobody away.
                    await tell('phone', []);
                    expect(await now('phone-2')).toEqual({
                        urls: [],
                        expiresInMs: null,
                        othersSeen: [
                            { username: 'pc', agoMs: 60_000 },
                            { username: 'u', agoMs: 5_000 },
                        ],
                    });
                    expect((await now('pc')).othersSeen).toEqual([
                        { username: 'u', agoMs: 5_000 },
                    ]);
                    clock += AURORA_OTHERS_SEEN_MS - 5_001;
                    expect((await now('phone')).othersSeen).toEqual([
                        { username: 'u', agoMs: AURORA_OTHERS_SEEN_MS - 1 },
                    ]);
                    clock += 1;
                    expect((await now('phone')).othersSeen).toBeUndefined();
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

describe('the PC takes the film a phone plays (idea 174)', () => {
    const GIVEN = {
        playlistId: 'a',
        position: {
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 641,
        },
        at: 1,
        url: '/workspace/xtream/a/vod/1/42',
        state: null,
    };
    const calls = (url: string, instanceId: string) => {
        const at = `${url}${AURORA_PHONE_FILM_PATH}`;
        const send = (
            method: string,
            body: unknown,
            more = {},
            signal?: AbortSignal
        ) =>
            fetch(at, {
                method,
                headers: { ...headers(instanceId), ...more },
                body: JSON.stringify(body),
                signal,
            });
        return {
            listen: (device: string, signal?: AbortSignal) =>
                fetch(`${at}?device=${encodeURIComponent(device)}`, {
                    headers: headers(instanceId),
                    signal,
                }),
            ask: (
                device?: string,
                more: object = { [HOSTED_MIRROR_HEADER]: '1' },
                signal?: AbortSignal
            ) => send('POST', { device }, more, signal),
            give: (device: string, film: unknown) =>
                send('PUT', { device, film }),
        };
    };
    /**
     * The route alone, its two times short or long; `reached` waits until it
     * took that many requests in, `left` until one of them is over.
     */
    const withRoute = (
        run: (
            route: ReturnType<typeof calls> & {
                reached(count: number): Promise<void>;
                left(count: number): Promise<void>;
            }
        ) => Promise<void>,
        {
            holdMs = 60_000,
            waitMs = 60_000,
            stopping = undefined as AbortSignal | undefined,
        } = {}
    ) =>
        withTempStorage(async (storage) => {
            let taken = 0;
            let over = 0;
            const until = async (done: () => boolean) => {
                while (!done())
                    await new Promise((resolve) => setTimeout(resolve, 2));
            };
            const app = express()
                .use(express.json({ limit: '1mb' }))
                .use((_req, res, next) => {
                    res.once('close', () => over++);
                    next();
                    taken++;
                })
                .use(
                    '/v1',
                    createAuroraPhoneFilmRouter(
                        storage,
                        stopping,
                        holdMs,
                        waitMs
                    )
                )
                .use(storageErrorHandler(() => undefined));
            await withServer(
                app as ReturnType<typeof createWebBackendApp>,
                (url) =>
                    run({
                        ...calls(url, storage.database.instanceId),
                        reached: (count) => until(() => taken >= count),
                        left: (count) => until(() => over >= count),
                    })
            );
        });
    const json = async (answer: Promise<Response>) => (await answer).json();

    it('in the whole server, a sheet of 200 kB with it: the phone hears the PC at once and gives its film', () =>
        withTempStorage(async (storage) => {
            await withServer(fullApp(storage), async (url) => {
                const phone = calls(url, storage.database.instanceId);
                const heard = phone.listen('tel');
                const taken = phone.ask('tel');
                expect(await json(heard)).toEqual({ take: true });
                const film = { ...GIVEN, state: { item: 'x'.repeat(200_000) } };
                expect((await phone.give('tel', film)).status).toBe(200);
                expect(await json(taken)).toEqual({ film });
            });
        }));

    it('hears it at its next request too, once, and says when it plays none any more', () =>
        withRoute(
            async ({ ask, listen, give, reached }) => {
                const taken = ask('tel');
                await reached(1);
                expect(await json(listen('tel'))).toEqual({ take: true });
                // The same question, never twice: its film would be closed
                // again, started since.
                expect(await json(listen('tel'))).toEqual({ take: false });
                await give('tel', null);
                expect(await json(taken)).toEqual({ film: null });

                // Not a film of the app's: as none.
                const again = ask('tel');
                await json(listen('tel'));
                await give('tel', { ...GIVEN, url: 'http://elsewhere.test/' });
                expect(await json(again)).toEqual({ film: null });
            },
            { holdMs: 20 }
        ));

    it('gives up on a phone that sleeps, and never closes its film later for nothing', () =>
        withRoute(
            async ({ ask, listen, give }) => {
                const asleep = await ask('tel');
                expect(asleep.status).toBe(504);
                expect(await asleep.json()).toMatchObject({
                    code: 'phone_away',
                });
                expect(await json(listen('tel'))).toEqual({ take: false });

                // Heard, then silent: the same, and its film comes too late.
                const silent = ask('tel');
                expect(await json(listen('tel'))).toEqual({ take: true });
                expect((await silent).status).toBe(504);
                expect((await give('tel', GIVEN)).status).toBe(409);
            },
            { holdMs: 40, waitMs: 40 }
        ));

    it('takes only the film it asked for, from the phone it asked', () =>
        withRoute(
            async ({ ask, listen, give, reached }) => {
                const timers = jest.spyOn(globalThis, 'setTimeout');
                const waits = () =>
                    timers.mock.calls.filter(([, ms]) => ms === 60_000 - 1)
                        .length;
                expect((await give('tel', GIVEN)).status).toBe(409);
                const taken = ask('tel');
                await reached(2);
                expect(waits()).toBe(1);
                // Asked, not heard yet.
                expect((await give('tel', GIVEN)).status).toBe(409);
                void listen('tel-2').catch(() => undefined);
                await reached(4);
                expect((await give('tel-2', GIVEN)).status).toBe(409);
                expect(await json(listen('tel'))).toEqual({ take: true });
                // Heard late, it has its whole time to close and give.
                expect(waits()).toBe(2);
                timers.mockRestore();
                expect((await give('tel', GIVEN)).status).toBe(200);
                expect(await json(taken)).toEqual({ film: GIVEN });
            },
            { waitMs: 60_000 - 1 }
        ));

    it('the last request counts: of two pages of a phone, of two clicks on the PC, never one whose page went', () =>
        withRoute(async ({ ask, listen, give, reached, left }) => {
            const older = listen('tel');
            await reached(1);
            const page = new AbortController();
            const newer = listen('tel', page.signal).catch(() => 'gone');
            expect(await json(older)).toEqual({ take: false });
            await reached(2);
            page.abort();
            expect(await newer).toBe('gone');
            await left(2);

            const click = ask('tel');
            await reached(3);
            // Kept for the page that listens, not told to the one that went.
            expect(await json(listen('tel'))).toEqual({ take: true });
            const second = ask('tel');
            expect((await click).status).toBe(504);
            await reached(5);
            expect(await json(listen('tel'))).toEqual({ take: true });
            await give('tel', GIVEN);
            expect(await json(second)).toEqual({ film: GIVEN });
            await left(7);

            // The PC went before its phone listened: that film stays open.
            const app = new AbortController();
            const dropped = ask('tel', undefined, app.signal).catch(
                () => 'gone'
            );
            await reached(8);
            app.abort();
            expect(await dropped).toBe('gone');
            await left(8);
            void listen('tel').catch(() => undefined);
            await reached(9);
            expect((await give('tel', GIVEN)).status).toBe(409);
        }));

    it('is the PC’s to ask, of a phone, at the server they verified', () =>
        withRoute(async (route) => {
            expect((await route.ask('tel', {})).status).toBe(403);
            for (const name of ['pc', 'a b', '']) {
                expect((await route.ask(name)).status).toBe(400);
                expect((await route.listen(name)).status).toBe(400);
                expect((await route.give(name, GIVEN)).status).toBe(400);
            }
            expect((await route.ask()).status).toBe(400);
            const other = { 'x-iptvnator-instance-id': 'another-server' };
            expect(
                (
                    await route.ask('tel', {
                        ...other,
                        [HOSTED_MIRROR_HEADER]: '1',
                    })
                ).status
            ).toBe(409);
        }));

    it('holds 16 phones at most, and one that listens again keeps its room', () =>
        withRoute(async ({ listen, reached }) => {
            const open = Array.from({ length: 16 }, (_, n) =>
                listen(`tel-${n}`).catch(() => undefined)
            );
            await reached(16);
            expect((await listen('one-more')).status).toBe(429);
            void listen('tel-3').catch(() => undefined);
            const older = (await open[3]) as Response;
            expect(await older.json()).toEqual({ take: false });
        }));

    it('keeps nothing open once the server stops: it would hold the stop back', () => {
        const stopping = new AbortController();
        return withRoute(
            async ({ ask, listen, reached }) => {
                const phone = listen('tel');
                const pc = ask('tel-2');
                await reached(2);
                stopping.abort();
                const told = await phone;
                expect(await told.json()).toEqual({ take: false });
                expect(told.headers.get('connection')).toBe('close');
                expect((await pc).status).toBe(504);
                // One that comes just after: not kept either.
                expect((await listen('tel')).status).toBe(503);
            },
            { stopping: stopping.signal }
        );
    });
});
