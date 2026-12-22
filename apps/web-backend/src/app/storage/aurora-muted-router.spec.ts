import {
    auroraMutedKey,
    auroraMutedPass,
    auroraMutedRebase,
    parseAuroraMutedList,
    parseAuroraMutedState,
    type AuroraMutedMemory,
    type AuroraMutedState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import {
    AURORA_MUTED_LEFT_KEPT_MS,
    AURORA_MUTED_MAX_ENTRIES,
    AURORA_MUTED_PRUNED_KEY,
    pruneEntries,
} from './aurora-muted-router';
import { deletePlaylistWithState, type ServerStorage } from './server-storage';
import { withTempStorage } from './server-storage.spec-helpers';

const account = (id: string) => ({
    _id: id,
    title: 'Provider',
    type: 'xtream',
    serverUrl: 'https://provider.test',
    username: 'user',
    password: 'private',
});
const app = (storage: ServerStorage) =>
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

/** A device as the PC page and the phone are: lists in its storage. */
function device(url: string, instanceId: string) {
    const storage = new Map<string, string>();
    let memory: AuroraMutedMemory | null = null;
    const call = async (path: string, body?: unknown) => {
        const response = await fetch(`${url}/v1${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: headers(instanceId),
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        expect(response.status).toBe(200);
        return parseAuroraMutedState(await response.json()) as AuroraMutedState;
    };
    let during: (() => void) | undefined;
    return {
        list: (id: string, kind: 'live' | 'vod' = 'live') =>
            parseAuroraMutedList(storage.get(auroraMutedKey(id, kind))),
        set: (id: string, ids: number[], kind: 'live' | 'vod' = 'live') =>
            storage.set(auroraMutedKey(id, kind), JSON.stringify(ids)),
        /** The checker writing while the pass waits for the server. */
        meanwhile: (work: () => void) => (during = work),
        pass: async () => {
            const result = await auroraMutedPass({
                read: (since) => call(`/aurora/muted?since=${since}`),
                apply: async (request) => {
                    const answer = await call('/aurora/muted', request);
                    during?.();
                    during = undefined;
                    return answer;
                },
                sources: null,
                readLocal: async (sources) =>
                    Object.fromEntries(
                        sources.map((id) => [
                            id,
                            {
                                live: parseAuroraMutedList(
                                    storage.get(auroraMutedKey(id, 'live'))
                                ),
                                vod: parseAuroraMutedList(
                                    storage.get(auroraMutedKey(id, 'vod'))
                                ),
                            },
                        ])
                    ),
                writeLocal: async (writes) => {
                    for (const { sourceId, kind, read, target } of writes) {
                        const key = auroraMutedKey(sourceId, kind);
                        const next = auroraMutedRebase(
                            target,
                            read,
                            parseAuroraMutedList(storage.get(key))
                        );
                        if (next.length || storage.has(key))
                            storage.set(key, JSON.stringify(next));
                    }
                    return writes.length;
                },
                memory,
            });
            memory = result.memory;
            return result;
        },
    };
}

describe('C246 a — the ⚠ titles on the PC’s server', () => {
    it('asks the access code and this server’s identity', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                expect((await fetch(`${url}/v1/aurora/muted`)).status).toBe(
                    401
                );
                expect(
                    (
                        await fetch(`${url}/v1/aurora/muted`, {
                            headers: headers('another'),
                        })
                    ).status
                ).toBe(409);
            });
        }));

    it('a ⚠ of the PC reaches the phone, one that answers again leaves both, and back', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const pc = device(url, id);
                const phone = device(url, id);
                pc.set('acc', [11, 12]);
                pc.set('acc', [30], 'vod');
                expect((await pc.pass()).sent).toBe(3);
                await phone.pass();
                expect(phone.list('acc')).toEqual([11, 12]);
                expect(phone.list('acc', 'vod')).toEqual([30]);

                pc.set('acc', [12]); // 11 answers again on the PC
                await pc.pass();
                await phone.pass();
                expect(phone.list('acc')).toEqual([12]);

                phone.set('acc', [12, 50]);
                await phone.pass();
                await pc.pass();
                expect(pc.list('acc')).toEqual([12, 50]);
                // Quiet: nothing sent, nothing moves.
                expect((await pc.pass()).sent).toBe(0);
                expect((await phone.pass()).sent).toBe(0);
                expect(pc.list('acc')).toEqual([12, 50]);
                expect(phone.list('acc')).toEqual([12, 50]);
            });
        }));

    it('the last change of a title wins, and the checker’s write during a pass is kept', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const pc = device(url, id);
                const phone = device(url, id);
                pc.set('acc', [5]);
                await pc.pass();
                await phone.pass();
                phone.set('acc', []); // later, 5 answers on the phone
                await phone.pass();
                await pc.pass();
                expect(pc.list('acc')).toEqual([]);

                // The checker mutes 77 while the PC's pass is away.
                pc.set('acc', [6]);
                pc.meanwhile(() => pc.set('acc', [6, 77]));
                await pc.pass();
                expect(pc.list('acc')).toEqual([6, 77]);
                expect((await pc.pass()).sent).toBe(1); // 77, next pass
                await phone.pass();
                expect(phone.list('acc')).toEqual([6, 77]);
            });
        }));

    it('a device’s first pass takes the server’s word for what it knows', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const pc = device(url, id);
                pc.set('acc', [7, 3]);
                await pc.pass();
                pc.set('acc', [3]); // 7 answers again
                await pc.pass();
                const phone = device(url, id);
                phone.set('acc', [7, 8]); // old 7, its own 8
                expect((await phone.pass()).sent).toBe(1);
                expect(phone.list('acc')).toEqual([8, 3]);
                await pc.pass();
                expect(pc.list('acc')).toEqual([3, 8]);
            });
        }));

    it('an account the server takes later brings its earlier ⚠ to a device already in step', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const pc = device(url, id);
                const phone = device(url, id);
                await pc.pass();
                await phone.pass();
                storage.playlists.upsert(account('new'), {
                    keepPayload: false,
                });
                pc.set('new', [21, 22]);
                await pc.pass(); // learns the account
                expect((await pc.pass()).sent).toBe(2);
                // The phone learns it after its ⚠ were posted: it still
                // takes them, though they are older than its revision.
                await phone.pass();
                await phone.pass();
                expect(phone.list('new')).toEqual([21, 22]);
                expect((await phone.pass()).sent).toBe(0);
                expect(phone.list('new')).toEqual([21, 22]);
            });
        }));

    it('takes nothing for an unknown account; a deleted account’s titles go with it; the user-state routes never show them', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const post = (body: unknown) =>
                    fetch(`${url}/v1/aurora/muted`, {
                        method: 'POST',
                        headers: headers(id),
                        body: JSON.stringify(body),
                    });
                const answer = (await (
                    await post({
                        since: 0,
                        sources: {
                            acc: { live: { 4: true } },
                            ghost: { live: { 9: true } },
                        },
                    })
                ).json()) as AuroraMutedState;
                expect(answer.known).toEqual(['acc']);
                expect(Object.keys(answer.sources)).toEqual(['acc']);
                const userState = await (
                    await fetch(`${url}/v1/user-state`, {
                        headers: headers(id),
                    })
                ).text();
                expect(userState).not.toContain('aurora-muted');

                deletePlaylistWithState(storage, 'acc');
                const after = (await (
                    await fetch(`${url}/v1/aurora/muted?since=0`, {
                        headers: headers(id),
                    })
                ).json()) as AuroraMutedState;
                expect(after.known).toEqual([]);
                expect(after.sources).toEqual({});
            });
        }));

    it('refuses what is not a list of titles', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                for (const body of [
                    { since: -1, sources: {} },
                    { since: 0, sources: [] },
                    { since: 0, sources: { acc: { movies: { 1: true } } } },
                    { since: 0, sources: { acc: { live: { 0: true } } } },
                    { since: 0, sources: { acc: { live: { 1: 'yes' } } } },
                ])
                    expect(
                        (
                            await fetch(`${url}/v1/aurora/muted`, {
                                method: 'POST',
                                headers: headers(id),
                                body: JSON.stringify(body),
                            })
                        ).status
                    ).toBe(400);
                expect(
                    (
                        await fetch(`${url}/v1/aurora/muted?since=x`, {
                            headers: headers(id),
                        })
                    ).status
                ).toBe(400);
            });
        }));

    it('forgets old left titles and answers everything to a device away longer', () =>
        withTempStorage(async (storage) => {
            const at = 10 * AURORA_MUTED_LEFT_KEPT_MS;
            const entries: Record<string, [0 | 1, number, number]> = {
                1: [0, at - AURORA_MUTED_LEFT_KEPT_MS - 1, 4],
                2: [0, at - 5, 5],
                3: [1, 0, 2],
            };
            expect(pruneEntries(entries, at)).toBe(4);
            expect(Object.keys(entries)).toEqual(['2', '3']);

            const many: Record<string, [0 | 1, number, number]> = {};
            for (let index = 1; index <= AURORA_MUTED_MAX_ENTRIES + 2; index++)
                many[index] = [index <= 2 ? 1 : 0, index, index];
            // Past the cap, the oldest left titles go first.
            expect(pruneEntries(many, AURORA_MUTED_MAX_ENTRIES + 10)).toBe(4);
            expect(many[1]).toBeDefined();
            expect(many[3]).toBeUndefined();

            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                await fetch(`${url}/v1/aurora/muted`, {
                    method: 'POST',
                    headers: headers(id),
                    body: JSON.stringify({
                        since: 0,
                        sources: { acc: { live: { 1: true, 2: true } } },
                    }),
                });
                storage.playlists.setAppState(AURORA_MUTED_PRUNED_KEY, '1');
                const read = async (since: number) =>
                    (await (
                        await fetch(`${url}/v1/aurora/muted?since=${since}`, {
                            headers: headers(id),
                        })
                    ).json()) as AuroraMutedState;
                expect((await read(0)).full).toBe(true);
                const recent = await read(1);
                expect(recent.full).toBe(false);
                expect(Object.keys(recent.sources['acc'].live ?? {})).toEqual([
                    '2',
                ]);
                // A revision ahead of the server's (another database): all.
                expect((await read(99)).full).toBe(true);
            });
        }));
});
