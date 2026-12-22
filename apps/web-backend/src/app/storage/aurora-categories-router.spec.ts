import express from 'express';
import { HOSTED_MIRROR_HEADER } from '@iptvnator/shared/interfaces';
import {
    AURORA_CATEGORY_ANSWER_TTL_MS,
    AURORA_CATEGORY_MAX_IDS,
    AURORA_CATEGORY_MAX_REQUESTS,
    AURORA_CATEGORY_PENDING_TTL_MS,
    AURORA_CATEGORY_REQUESTS_PATH,
} from '@iptvnator/shared/interfaces/aurora-categories';
import type { createWebBackendApp } from '../web-backend-app';
import { withServer } from '../web-backend-app.spec-helpers';
import { createAuroraCategoriesRouter } from './aurora-categories-router';
import type { ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';
import { storageErrorHandler } from './storage-route-errors';
import { mountServerStorage } from './mount-server-storage';

let clock = 0;
const app = (storage: ServerStorage) =>
    express()
        .use(
            '/v1',
            createAuroraCategoriesRouter(storage, () => clock)
        )
        .use(storageErrorHandler(() => undefined)) as ReturnType<
        typeof createWebBackendApp
    >;

const asked = {
    id: 'tel-1',
    account: 'compte-1',
    type: 'movies',
    hide: [12],
    show: [7, 8],
    shownByHand: [8],
};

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
            call(AURORA_CATEGORY_REQUESTS_PATH, {
                method: 'POST',
                body: JSON.stringify(body),
            }),
        read: (id: string) => call(`${AURORA_CATEGORY_REQUESTS_PATH}/${id}`),
        take: () => call(AURORA_CATEGORY_REQUESTS_PATH),
        answer: (id: string, body: unknown) =>
            call(`${AURORA_CATEGORY_REQUESTS_PATH}/${id}`, {
                method: 'PUT',
                body: JSON.stringify(body),
            }),
    };
}

/** A refusal: its status, its code, and its words for whoever reads it. */
const refusalOf = async (response: Response) => {
    const { code, message } = (await response.json()) as {
        code?: string;
        message?: string;
    };
    return { status: response.status, code, message };
};

const PC_ONLY = {
    status: 403,
    code: 'pc_only',
    message: 'Only the PC takes and answers the category requests.',
};
const UNKNOWN = {
    status: 404,
    code: 'unknown_request',
    message: 'No such category request (or it ran out).',
};
const BAD_ANSWER = {
    status: 400,
    code: 'invalid_body',
    message: 'Expected { ok: boolean }.',
};

describe('hidden and shown from the phone, written by the PC (3R-TEL-CATEGORIES-GERER-F5 — the server keeps the requests)', () => {
    beforeEach(() => {
        clock = 1_000_000;
    });

    it('the phone asks, the PC takes it once and answers, the phone reads the answer', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                const sent = await phone.ask(asked);
                expect(sent.status).toBe(202);
                expect(sent.headers.get('cache-control')).toBe('no-store');
                expect(await sent.json()).toEqual({ state: 'pending' });
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'pending',
                });

                const taken = await pc.take();
                expect(taken.status).toBe(200);
                expect(await taken.json()).toEqual({ requests: [asked] });
                // Taken once: a second read gives nothing (never written twice).
                expect(await (await pc.take()).json()).toEqual({
                    requests: [],
                });
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'taken',
                });

                expect((await pc.answer('tel-1', { ok: true })).status).toBe(
                    200
                );
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'done',
                    ok: true,
                });
            });
        }));

    it('a failure is an answer too', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                await client(url, id).ask(asked);
                await client(url, id, true).take();
                await client(url, id, true).answer('tel-1', { ok: false });
                expect(
                    await (await client(url, id).read('tel-1')).json()
                ).toEqual({ state: 'done', ok: false });
            });
        }));

    it('gives the PC the waiting requests in the order they were asked (a show after a hide wins)', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                await phone.ask({ ...asked, id: 'a' });
                await phone.ask({ ...asked, id: 'b' });
                const { requests } = (await (
                    await client(url, id, true).take()
                ).json()) as { requests: { id: string }[] };
                expect(requests.map((r) => r.id)).toEqual(['a', 'b']);
            });
        }));

    it('a request the PC does not take within 10 s is dropped: the phone hears 404, and the PC never writes it', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                await phone.ask(asked);
                clock += AURORA_CATEGORY_PENDING_TTL_MS - 1;
                expect((await phone.read('tel-1')).status).toBe(200);
                clock += 1;
                expect(await refusalOf(await phone.read('tel-1'))).toEqual(
                    UNKNOWN
                );
                expect(
                    await (await client(url, id, true).take()).json()
                ).toEqual({ requests: [] });
            });
        }));

    it('a taken request and its answer are kept 2 min, then gone', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                const pc = client(url, id, true);
                await phone.ask(asked);
                clock += AURORA_CATEGORY_PENDING_TTL_MS - 1;
                await pc.take();
                // Taken: no longer dropped at 10 s, the PC is at work.
                clock += AURORA_CATEGORY_ANSWER_TTL_MS - 1;
                expect((await pc.answer('tel-1', { ok: true })).status).toBe(
                    200
                );
                clock += AURORA_CATEGORY_ANSWER_TTL_MS - 1;
                expect((await phone.read('tel-1')).status).toBe(200);
                clock += 1;
                expect((await phone.read('tel-1')).status).toBe(404);
                expect((await pc.answer('tel-1', { ok: true })).status).toBe(
                    404
                );
            });
        }));

    it('only the PC takes and answers; a phone that tries is refused, nothing changes', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = client(url, id);
                await phone.ask(asked);
                expect(await refusalOf(await phone.take())).toEqual(PC_ONLY);
                expect(
                    await refusalOf(await phone.answer('tel-1', { ok: true }))
                ).toEqual(PC_ONLY);
                expect(await (await phone.read('tel-1')).json()).toEqual({
                    state: 'pending',
                });
            });
        }));

    it('refuses another server’s phone, a bad request, the same one twice, and too many at once', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                expect(
                    await refusalOf(
                        await client(url, 'another-server').ask(asked)
                    )
                ).toEqual({
                    status: 409,
                    code: 'instance_changed',
                    message:
                        'Verify the server identity before changing the categories.',
                });

                const phone = client(url, id);
                expect(
                    await refusalOf(await phone.ask({ ...asked, type: 'vod' }))
                ).toEqual({
                    status: 400,
                    code: 'invalid_body',
                    message:
                        'Expected { id, account, type, hide, show, shownByHand? }.',
                });

                expect((await phone.ask(asked)).status).toBe(202);
                expect(await refusalOf(await phone.ask(asked))).toEqual({
                    status: 409,
                    code: 'duplicate_request',
                    message: 'This request was already sent.',
                });

                for (let n = 1; n < AURORA_CATEGORY_MAX_REQUESTS; n++)
                    expect(
                        (await phone.ask({ ...asked, id: `n-${n}` })).status
                    ).toBe(202);
                expect(
                    await refusalOf(
                        await phone.ask({ ...asked, id: 'one-more' })
                    )
                ).toEqual({
                    status: 429,
                    code: 'too_many_requests',
                    message: 'Too many category requests wait.',
                });
                // Room again once the old ones ran out.
                clock += AURORA_CATEGORY_PENDING_TTL_MS;
                expect(
                    (await phone.ask({ ...asked, id: 'one-more' })).status
                ).toBe(202);
            });
        }));

    it('the PC’s answer says yes or no, nothing else; an unknown id is 404', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const pc = client(url, id, true);
                await client(url, id).ask(asked);
                await pc.take();
                for (const body of [{}, { ok: 'yes' }, { ok: 1 }])
                    expect(
                        await refusalOf(await pc.answer('tel-1', body))
                    ).toEqual(BAD_ANSWER);
                // `null`: Express's strict JSON refuses it before the route.
                expect(await refusalOf(await pc.answer('tel-1', null))).toEqual(
                    expect.objectContaining({
                        status: 400,
                        code: 'invalid_json',
                    })
                );
                // No JSON at all (no content type: Express 5 leaves no body):
                // refused the same, never a 500.
                const raw = await fetch(
                    `${url}${AURORA_CATEGORY_REQUESTS_PATH}/tel-1`,
                    {
                        method: 'PUT',
                        headers: {
                            'x-iptvnator-instance-id': id,
                            [HOSTED_MIRROR_HEADER]: '1',
                        },
                        body: 'ok',
                    }
                );
                expect(await refusalOf(raw)).toEqual(BAD_ANSWER);
                expect(
                    await (await client(url, id).read('tel-1')).json()
                ).toEqual({ state: 'taken' });
                expect(
                    await refusalOf(await pc.answer('nope', { ok: true }))
                ).toEqual(UNKNOWN);
                // Two segments: no route of ours, Express's own 404.
                expect((await pc.answer('a/b', { ok: true })).status).toBe(404);
            });
        }));

    it('takes the longest request a phone may send: three lists of 20 000 ids', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                // Big ids: about 480 KB of JSON, past Express's 100 KB default.
                const ids = (from: number) =>
                    Array.from(
                        { length: AURORA_CATEGORY_MAX_IDS },
                        (_, i) => from + i
                    );
                const longest = {
                    ...asked,
                    hide: ids(1_000_000),
                    show: ids(2_000_000),
                    shownByHand: ids(3_000_000),
                };
                expect((await client(url, id).ask(longest)).status).toBe(202);
                expect(
                    await (await client(url, id, true).take()).json()
                ).toEqual({ requests: [longest] });
            });
        }));

    it('is mounted with the server’s storage, behind its token', () =>
        withTempStorage(async (storage) => {
            const mounted = express();
            mountServerStorage(mounted, {
                corsMiddleware: (_req, _res, next) => next(),
                storage,
                accessToken: 'le-code',
                maxDocumentBytes: 1024,
            });
            await withServer(
                mounted as ReturnType<typeof createWebBackendApp>,
                async (url) => {
                    const body = JSON.stringify(asked);
                    const headers = {
                        'content-type': 'application/json',
                        'x-iptvnator-instance-id': storage.database.instanceId,
                    };
                    const without = await fetch(
                        `${url}${AURORA_CATEGORY_REQUESTS_PATH}`,
                        { method: 'POST', headers, body }
                    );
                    expect(without.status).toBe(401);
                    const withCode = await fetch(
                        `${url}${AURORA_CATEGORY_REQUESTS_PATH}`,
                        {
                            method: 'POST',
                            headers: {
                                ...headers,
                                Authorization: 'Bearer le-code',
                            },
                            body,
                        }
                    );
                    expect(withCode.status).toBe(202);
                }
            );
        }));
});
