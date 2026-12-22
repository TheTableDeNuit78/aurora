import { randomBytes } from 'node:crypto';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { gunzipSync, gzipSync } from 'node:zlib';
import express from 'express';
import {
    AURORA_CATALOG_COUNT_HEADER,
    AURORA_CATALOG_PATH,
    HOSTED_MIRROR_HEADER,
    parseAuroraCatalog,
    type AuroraCatalog,
} from '@iptvnator/shared/interfaces';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { createAuroraCatalogRouter } from './aurora-catalog-router';
import type { ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';
import { storageErrorHandler } from './storage-route-errors';

const ACCOUNT = 'account-1';
const source = {
    _id: ACCOUNT,
    title: 'Provider',
    type: 'xtream',
    serverUrl: 'https://provider.test',
    username: 'user',
    password: 'private',
};

const catalog = (
    version: string,
    items: unknown[] = [{ id: 1, title: 'Film', xtream_id: 2002 }]
): AuroraCatalog => ({
    version,
    type: 'movie',
    categories: [{ id: 7, category_name: 'Films' }],
    items,
});
/** As the PC writes it: the JSON opens on its version, then its type. */
const gzipOf = (value: unknown) => gzipSync(JSON.stringify(value));

const fullApp = (storage: ServerStorage) =>
    createWebBackendApp({
        clientOrigins: ['http://localhost:4200'],
        httpClient: new StubHttpClient(),
        resolveHostname: resolvePublicHost,
        storage,
        accessToken: 'test-token',
    });
const bareApp = (storage: ServerStorage, maxBytes?: number) =>
    express()
        .use('/v1', createAuroraCatalogRouter(storage, { maxBytes }))
        .use(storageErrorHandler(() => undefined)) as unknown as ReturnType<
        typeof createWebBackendApp
    >;

const pc = (storage: ServerStorage, extra: Record<string, string> = {}) => ({
    authorization: 'Bearer test-token',
    'x-iptvnator-instance-id': storage.database.instanceId,
    [HOSTED_MIRROR_HEADER]: '1',
    'content-type': 'application/json',
    'content-encoding': 'gzip',
    ...extra,
});
const phone = (storage: ServerStorage, extra: Record<string, string> = {}) => ({
    authorization: 'Bearer test-token',
    'x-iptvnator-instance-id': storage.database.instanceId,
    ...extra,
});

const without = (headers: Record<string, string>, name: string) =>
    Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name));

interface Answer {
    status: number;
    headers: IncomingHttpHeaders;
    /** The raw bytes: a gzip stays a gzip (`fetch` would inflate it). */
    body: Buffer;
}
const call = (
    url: string,
    method: string,
    headers: Record<string, string>,
    body?: Buffer
) =>
    new Promise<Answer>((resolve, reject) => {
        const req = httpRequest(
            url,
            {
                method,
                headers: body
                    ? { ...headers, 'content-length': String(body.length) }
                    : headers,
            },
            (res) => {
                const parts: Buffer[] = [];
                res.on('data', (chunk: Buffer) => parts.push(chunk));
                res.on('end', () =>
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        body: Buffer.concat(parts),
                    })
                );
                res.on('error', reject);
            }
        );
        req.on('error', reject);
        req.end(body);
    });

describe('the PC puts its catalog for its phone (3R-TEL-CATALOGUE)', () => {
    it('serves the very gzip the PC put, its version as ETag, and 304 for the same version', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(fullApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                const first = gzipOf(catalog('v1'));
                const put = await call(target, 'PUT', pc(storage), first);
                expect(put.status).toBe(204);
                expect(put.headers.etag).toBe('"v1"');

                const read = await call(target, 'GET', phone(storage));
                expect(read.status).toBe(200);
                expect(read.headers['content-encoding']).toBe('gzip');
                expect(read.headers['content-type']).toMatch(
                    /^application\/json/
                );
                expect(read.headers.etag).toBe('"v1"');
                expect(read.headers['cache-control']).toBe('no-store');
                expect(read.body.equals(first)).toBe(true);
                expect(
                    parseAuroraCatalog(
                        JSON.parse(gunzipSync(read.body).toString('utf8'))
                    )
                ).toEqual(catalog('v1'));

                for (const tag of ['"v1"', 'W/"v1"', '"v0", "v1"']) {
                    const same = await call(
                        target,
                        'GET',
                        phone(storage, { 'if-none-match': tag })
                    );
                    expect(same.status).toBe(304);
                    expect(same.body.length).toBe(0);
                }
                // How the PC asks before it puts: a HEAD, never the body.
                const held = await call(
                    target,
                    'HEAD',
                    pc(storage, { 'if-none-match': '"v1"' })
                );
                expect(held.status).toBe(304);
                const other = await call(
                    target,
                    'HEAD',
                    pc(storage, { 'if-none-match': '"v0"' })
                );
                expect(other.status).toBe(200);
                expect(other.body.length).toBe(0);
                expect(other.headers['content-length']).toBe(
                    String(first.length)
                );

                // A new version takes its place.
                const second = gzipOf(catalog('v2', []));
                expect(
                    (await call(target, 'PUT', pc(storage), second)).status
                ).toBe(204);
                const changed = await call(
                    target,
                    'GET',
                    phone(storage, { 'if-none-match': '"v1"' })
                );
                expect(changed.status).toBe(200);
                expect(changed.headers.etag).toBe('"v2"');
                expect(changed.body.equals(second)).toBe(true);
            });
        }));

    it('answers 404 while nothing was put, and for an account the server does not hold', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(fullApp(storage), async (url) => {
                const base = `${url}${AURORA_CATALOG_PATH}`;
                expect(
                    (
                        await call(
                            `${base}/${ACCOUNT}/movie`,
                            'GET',
                            phone(storage)
                        )
                    ).status
                ).toBe(404);
                expect(
                    (
                        await call(
                            `${base}/${ACCOUNT}/series`,
                            'GET',
                            phone(storage)
                        )
                    ).status
                ).toBe(404);
                expect(
                    (
                        await call(
                            `${base}/elsewhere/movie`,
                            'PUT',
                            pc(storage),
                            gzipOf(catalog('v1'))
                        )
                    ).status
                ).toBe(404);
                expect(
                    (
                        await call(
                            `${base}/elsewhere/movie`,
                            'GET',
                            phone(storage)
                        )
                    ).status
                ).toBe(404);
            });
        }));

    it('refuses an invalid type or account: 400', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(fullApp(storage), async (url) => {
                const base = `${url}${AURORA_CATALOG_PATH}`;
                for (const path of [
                    `/${ACCOUNT}/vod`,
                    `/${ACCOUNT}/movies`,
                    `/${ACCOUNT}/LIVE`,
                    `/%20${ACCOUNT}/movie`,
                    `/${'a'.repeat(257)}/movie`,
                ]) {
                    expect(
                        (await call(`${base}${path}`, 'GET', phone(storage)))
                            .status
                    ).toBe(400);
                    expect(
                        (
                            await call(
                                `${base}${path}`,
                                'PUT',
                                pc(storage),
                                gzipOf(catalog('v1'))
                            )
                        ).status
                    ).toBe(400);
                }
            });
        }));

    it('takes a catalog from the PC only, gzip, and only its own catalog', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(fullApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                const body = gzipOf(catalog('v1'));
                const notPc = without(pc(storage), HOSTED_MIRROR_HEADER);
                const noCode = without(pc(storage), 'authorization');
                const answers = [
                    // The phone (no PC header): never.
                    await call(target, 'PUT', notPc, body),
                    // Another server than the one verified.
                    await call(
                        target,
                        'PUT',
                        pc(storage, {
                            'x-iptvnator-instance-id': 'another-server',
                        }),
                        body
                    ),
                    // No access code.
                    await call(target, 'PUT', noCode, body),
                    // Not said gzip.
                    await call(
                        target,
                        'PUT',
                        pc(storage, { 'content-encoding': 'identity' }),
                        body
                    ),
                    // Said gzip, but not gzip.
                    await call(
                        target,
                        'PUT',
                        pc(storage),
                        Buffer.from(JSON.stringify(catalog('v1')))
                    ),
                    // Another type than the path's.
                    await call(
                        target,
                        'PUT',
                        pc(storage),
                        gzipOf({ ...catalog('v1'), type: 'series' })
                    ),
                    // Not the version first.
                    await call(
                        target,
                        'PUT',
                        pc(storage),
                        gzipOf({
                            type: 'movie',
                            version: 'v1',
                            categories: [],
                            items: [],
                        })
                    ),
                    // A version that could not be an ETag.
                    await call(
                        target,
                        'PUT',
                        pc(storage),
                        gzipOf(catalog('v 1'))
                    ),
                ].map((answer) => answer.status);
                expect(answers).toEqual([
                    403, 409, 401, 415, 400, 400, 400, 400,
                ]);
                expect((await call(target, 'GET', phone(storage))).status).toBe(
                    404
                );
                // A reader that names another server is refused too.
                expect(
                    (
                        await call(
                            target,
                            'GET',
                            phone(storage, {
                                'x-iptvnator-instance-id': 'another-server',
                            })
                        )
                    ).status
                ).toBe(409);
            });
        }));

    it('refuses a body past its limit: 413', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(bareApp(storage, 1024), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                const big = await call(
                    target,
                    'PUT',
                    pc(storage),
                    randomBytes(4096)
                );
                expect(big.status).toBe(413);
                const small = await call(
                    target,
                    'PUT',
                    pc(storage),
                    gzipOf(catalog('v1'))
                );
                expect(small.status).toBe(204);
            });
        }));

    it('keeps the catalog through a restart of the server (a new router, the same data)', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const body = gzipOf(catalog('v1'));
            await withServer(bareApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                expect(
                    (await call(target, 'PUT', pc(storage), body)).status
                ).toBe(204);
            });
            await withServer(bareApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                const read = await call(target, 'GET', phone(storage));
                expect(read.status).toBe(200);
                expect(read.headers.etag).toBe('"v1"');
                expect(read.body.equals(body)).toBe(true);
                expect(
                    (
                        await call(
                            target,
                            'GET',
                            phone(storage, { 'if-none-match': '"v1"' })
                        )
                    ).status
                ).toBe(304);
            });
        }));

    it('forgets the catalog of an account the server no longer holds', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(bareApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                expect(
                    (
                        await call(
                            target,
                            'PUT',
                            pc(storage),
                            gzipOf(catalog('v1'))
                        )
                    ).status
                ).toBe(204);
                storage.playlists.delete(ACCOUNT);
                expect((await call(target, 'GET', phone(storage))).status).toBe(
                    404
                );
                // The same id made again starts without the old catalog.
                storage.playlists.upsert(source, { keepPayload: false });
                expect((await call(target, 'GET', phone(storage))).status).toBe(
                    404
                );
            });
            await withServer(bareApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                expect((await call(target, 'GET', phone(storage))).status).toBe(
                    404
                );
            });
        }));
});

describe('the counts of the Comptes « Catalogue » box on the phone (T-TEL-COMPTES-CATALOGUE)', () => {
    /** As the PC writes it now: the count of its rows right after the type. */
    const counted = (value: AuroraCatalog, count = value.items.length) => ({
        version: value.version,
        type: value.type,
        count,
        categories: value.categories,
        items: value.items,
    });
    const threeFilms = catalog('v3', [
        { id: 1, title: 'Film 1', xtream_id: 2001 },
        { id: 2, title: 'Film 2', xtream_id: 2002 },
        { id: 3, title: 'Film 3', xtream_id: 2003 },
    ]);
    /** The phone's `GET /:account`, its JSON read. */
    const countsOf = async (
        url: string,
        storage: ServerStorage,
        account = ACCOUNT
    ) => {
        const answer = await call(
            `${url}${AURORA_CATALOG_PATH}/${encodeURIComponent(account)}`,
            'GET',
            phone(storage)
        );
        return { ...answer, body: JSON.parse(answer.body.toString('utf8')) };
    };
    const put = (
        url: string,
        storage: ServerStorage,
        type: string,
        body: Buffer
    ) =>
        call(
            `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/${type}`,
            'PUT',
            pc(storage),
            body
        );

    it('answers the count each catalog opens on, through the whole app, never stored by the browser', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(fullApp(storage), async (url) => {
                const body = gzipOf(counted(threeFilms));
                expect((await put(url, storage, 'movie', body)).status).toBe(
                    204
                );

                const res = await countsOf(url, storage);
                expect(res.status).toBe(200);
                expect(res.body).toEqual({
                    live: null,
                    movie: 3,
                    series: null,
                });
                expect(res.headers['cache-control']).toBe('no-store');
                expect(res.headers['content-type']).toMatch(
                    /^application\/json/
                );

                const live = {
                    ...counted(catalog('l1', [{ id: 9 }, { id: 10 }])),
                    type: 'live',
                };
                expect(
                    (await put(url, storage, 'live', gzipOf(live))).status
                ).toBe(204);
                expect((await countsOf(url, storage)).body).toEqual({
                    live: 2,
                    movie: 3,
                    series: null,
                });

                // The GET of a type serves what the PC put, byte for byte;
                // the phone's reading of it does not change.
                const served = await call(
                    `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`,
                    'GET',
                    phone(storage)
                );
                expect(served.status).toBe(200);
                expect(served.body).toEqual(body);
                expect(
                    parseAuroraCatalog(
                        JSON.parse(gunzipSync(served.body).toString('utf8'))
                    )
                ).toEqual(threeFilms);
            });
        }));

    it('a catalog put before the count: null for its type, its GET unchanged', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(bareApp(storage), async (url) => {
                const before = gzipOf(catalog('v1'));
                expect((await put(url, storage, 'movie', before)).status).toBe(
                    204
                );
                const res = await countsOf(url, storage);
                expect(res.status).toBe(200);
                expect(res.body.movie).toBeNull();
                expect(res.body).toEqual({
                    live: null,
                    movie: null,
                    series: null,
                });

                const served = (
                    await call(
                        `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`,
                        'GET',
                        phone(storage)
                    )
                ).body;
                expect(served).toEqual(before);
            });
        }));

    it('nothing put: the three null; an account the server does not hold: 404', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(fullApp(storage), async (url) => {
                const none = await countsOf(url, storage);
                expect(none.status).toBe(200);
                expect(none.body).toEqual({
                    live: null,
                    movie: null,
                    series: null,
                });

                const unknown = await countsOf(url, storage, 'account-2');
                expect(unknown.status).toBe(404);
                expect(unknown.body).toMatchObject({ code: 'no_catalog' });
                expect(unknown.headers['cache-control']).toBe('no-store');

                // A held account whose catalog is then left: 404 as well.
                expect(
                    (
                        await put(
                            url,
                            storage,
                            'movie',
                            gzipOf(counted(threeFilms))
                        )
                    ).status
                ).toBe(204);
                storage.playlists.delete(ACCOUNT);
                expect((await countsOf(url, storage)).status).toBe(404);
                storage.playlists.upsert(source, { keepPayload: false });
                expect((await countsOf(url, storage)).body).toEqual({
                    live: null,
                    movie: null,
                    series: null,
                });
            });
        }));

    it('refuses an invalid account: 400', () =>
        withTempStorage(async (storage) => {
            await withServer(bareApp(storage), async (url) => {
                const res = await countsOf(url, storage, ` ${ACCOUNT}`);
                expect(res.status).toBe(400);
                expect(res.body).toMatchObject({ code: 'invalid_target' });
            });
        }));

    it('reads the opening alone: a catalog cut after it still counts', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(bareApp(storage), async (url) => {
                const rows = Array.from({ length: 3_000 }, (_, index) => ({
                    id: index,
                    title: `Film ${index} ${randomBytes(8).toString('hex')}`,
                    xtream_id: 9000 + index,
                }));
                const whole = gzipOf(counted(catalog('big', rows)));
                const cut = whole.subarray(0, Math.floor(whole.length / 2));
                expect(() => gunzipSync(cut)).toThrow();
                expect((await put(url, storage, 'movie', cut)).status).toBe(
                    204
                );
                expect((await countsOf(url, storage)).body.movie).toBe(3_000);
            });
        }));

    it('keeps the count through a restart of the server (read from the disk)', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(bareApp(storage), async (url) => {
                expect(
                    (
                        await put(
                            url,
                            storage,
                            'movie',
                            gzipOf(counted(threeFilms))
                        )
                    ).status
                ).toBe(204);
            });
            await withServer(bareApp(storage), async (url) => {
                expect((await countsOf(url, storage)).body).toEqual({
                    live: null,
                    movie: 3,
                    series: null,
                });
            });
        }));

    it("answers the PC's HEAD 304 only when it keeps the count the PC says: one put before is put again", () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(bareApp(storage), async (url) => {
                const target = `${url}${AURORA_CATALOG_PATH}/${ACCOUNT}/movie`;
                const head = (extra: Record<string, string>) =>
                    call(target, 'HEAD', pc(storage, extra));
                // Put by a PC from before: no count.
                await put(url, storage, 'movie', gzipOf(threeFilms));
                const asked = {
                    'if-none-match': '"v3"',
                    [AURORA_CATALOG_COUNT_HEADER]: '3',
                };
                expect((await head(asked)).status).toBe(200);
                // Without the header, as before: the version alone.
                expect((await head({ 'if-none-match': '"v3"' })).status).toBe(
                    304
                );
                expect(
                    (
                        await call(
                            target,
                            'GET',
                            phone(storage, { 'if-none-match': '"v3"' })
                        )
                    ).status
                ).toBe(304);

                // Put again with its count: now the same.
                await put(url, storage, 'movie', gzipOf(counted(threeFilms)));
                expect((await head(asked)).status).toBe(304);
                expect(
                    (
                        await head({
                            ...asked,
                            [AURORA_CATALOG_COUNT_HEADER]: '4',
                        })
                    ).status
                ).toBe(200);
            });
        }));
});
