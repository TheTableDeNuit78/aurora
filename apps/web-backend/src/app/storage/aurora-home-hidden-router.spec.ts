import { AURORA_HOME_HIDDEN_STORAGE_KEY } from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMark,
    auroraHomeHiddenMarksOf,
    auroraHomeHiddenPass,
    auroraHomeHiddenWrite,
    auroraTitleListsPass,
    auroraTitleListsShown,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraHomeHiddenState,
    parseAuroraHomeHiddenStore,
    parseAuroraTitleLists,
    parseAuroraTitleListsState,
    setAuroraListedTitle,
    type AuroraHomeHiddenMemory,
    type AuroraHomeHiddenState,
    type AuroraTitleListsMemory,
    type AuroraTitleListsState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import {
    AURORA_HOME_HIDDEN_MAX_ENTRIES,
    pruneHomeHidden,
} from './aurora-home-hidden-router';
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
const T1 = 1_776_765_600; // 2026-04-21T10:00:00Z, in seconds

/** A device as the PC page and the phone are: its marks in its storage. */
function device(url: string, instanceId: string) {
    const storage = new Map<string, string>();
    let memory: AuroraHomeHiddenMemory | null = null;
    const call = async (path: string, body?: unknown) => {
        const response = await fetch(`${url}/v1${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: headers(instanceId),
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        expect(response.status).toBe(200);
        return parseAuroraHomeHiddenState(
            await response.json()
        ) as AuroraHomeHiddenState;
    };
    const store = () =>
        parseAuroraHomeHiddenStore(storage.get(AURORA_HOME_HIDDEN_STORAGE_KEY));
    return {
        marks: (id: string) => auroraHomeHiddenMarksOf(store())[id] ?? {},
        hide: (id: string, title: string, second: number) =>
            storage.set(
                AURORA_HOME_HIDDEN_STORAGE_KEY,
                JSON.stringify([
                    ...store(),
                    auroraHomeHiddenMark(id, title, second),
                ])
            ),
        pass: async () => {
            const result = await auroraHomeHiddenPass({
                read: (since) => call(`/aurora/home-hidden?since=${since}`),
                apply: (body) => call('/aurora/home-hidden', body),
                sources: null,
                readLocal: async (sources) => {
                    const all = auroraHomeHiddenMarksOf(store());
                    const mine = Object.create(null);
                    for (const id of sources) if (all[id]) mine[id] = all[id];
                    return mine;
                },
                writeLocal: async (incoming) => {
                    const { next, added } = auroraHomeHiddenWrite(
                        storage.get(AURORA_HOME_HIDDEN_STORAGE_KEY),
                        incoming
                    );
                    if (next !== null)
                        storage.set(AURORA_HOME_HIDDEN_STORAGE_KEY, next);
                    return added;
                },
                memory,
            });
            memory = result.memory;
            return result;
        },
    };
}

const read = async (url: string, id: string, since = 0) =>
    (await (
        await fetch(`${url}/v1/aurora/home-hidden?since=${since}`, {
            headers: headers(id),
        })
    ).json()) as AuroraHomeHiddenState;

describe('C277 b1 — « Retirer de ton accueil » on the PC’s server', () => {
    it('asks the access code and this server’s identity', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const wrongServer = await fetch(
                    `${url}/v1/aurora/home-hidden?since=0`,
                    { headers: headers('another-server') }
                );
                expect(wrongServer.status).toBe(409);
                const noCode = await fetch(
                    `${url}/v1/aurora/home-hidden?since=0`,
                    {
                        headers: {
                            'x-iptvnator-instance-id':
                                storage.database.instanceId,
                        },
                    }
                );
                expect(noCode.status).toBe(401);
            });
        }));

    it('a mark of one device reaches the other by `since`, and back', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = device(url, id);
                const pc = device(url, id);
                await phone.pass();
                await pc.pass();

                phone.hide('acc', 'movie:7091', T1);
                expect((await phone.pass()).sent).toBe(1);
                expect((await pc.pass()).written).toBe(1);
                expect(pc.marks('acc')).toEqual({ 'movie:7091': T1 });

                pc.hide('acc', 'live:12', T1 + 5);
                await pc.pass();
                await phone.pass();
                expect(phone.marks('acc')).toEqual({
                    'movie:7091': T1,
                    'live:12': T1 + 5,
                });
                // In step: a pass sends nothing and writes nothing.
                expect(await phone.pass()).toMatchObject({
                    sent: 0,
                    written: 0,
                });
            });
        }));

    it('the newer view of a title wins, whichever device writes last; the same one spends no revision', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = device(url, id);
                const pc = device(url, id);
                await phone.pass();
                await pc.pass();

                phone.hide('acc', 'movie:7091', T1 + 60);
                await phone.pass();
                // The PC, behind in its history, hides an older view after.
                pc.hide('acc', 'movie:7091', T1);
                await pc.pass();
                expect(pc.marks('acc')).toEqual({ 'movie:7091': T1 + 60 });
                await phone.pass();
                expect(phone.marks('acc')).toEqual({ 'movie:7091': T1 + 60 });

                const before = (await read(url, id)).revision;
                const again = await fetch(`${url}/v1/aurora/home-hidden`, {
                    method: 'POST',
                    headers: headers(id),
                    body: JSON.stringify({
                        since: before,
                        sources: { acc: { 'movie:7091': T1 + 60 } },
                    }),
                });
                expect(again.status).toBe(200);
                const after = (await again.json()) as AuroraHomeHiddenState;
                expect(after.revision).toBe(before);
                expect(after.sources).toEqual({});
            });
        }));

    it('a device’s first pass takes the server’s marks and sends only its newer ones', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const pc = device(url, id);
                pc.hide('acc', 'movie:1', T1);
                pc.hide('acc', 'movie:2', T1 + 10);
                await pc.pass();

                const phone = device(url, id);
                phone.hide('acc', 'movie:2', T1 + 10);
                phone.hide('acc', 'series:3', T1 + 20);
                const first = await phone.pass();
                expect(first.sent).toBe(1);
                expect(phone.marks('acc')).toEqual({
                    'movie:1': T1,
                    'movie:2': T1 + 10,
                    'series:3': T1 + 20,
                });
            });
        }));

    it('takes nothing for an unknown account; a deleted account’s marks go with it; the user-state routes never show them', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const posted = await fetch(`${url}/v1/aurora/home-hidden`, {
                    method: 'POST',
                    headers: headers(id),
                    body: JSON.stringify({
                        since: 0,
                        sources: {
                            acc: { 'movie:5': T1 },
                            ghost: { 'movie:6': T1 },
                        },
                    }),
                });
                expect(posted.status).toBe(200);
                const answer = (await posted.json()) as AuroraHomeHiddenState;
                expect(answer.known).toEqual(['acc']);
                expect(Object.keys(answer.sources)).toEqual(['acc']);
                const userState = await (
                    await fetch(`${url}/v1/user-state`, {
                        headers: headers(id),
                    })
                ).text();
                expect(userState).not.toContain('aurora-home-hidden');

                deletePlaylistWithState(storage, 'acc');
                const after = await read(url, id);
                expect(after.known).toEqual([]);
                expect(after.sources).toEqual({});
            });
        }));

    it('refuses what is not a list of marks', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const post = (body: unknown) =>
                    fetch(`${url}/v1/aurora/home-hidden`, {
                        method: 'POST',
                        headers: headers(id),
                        body: JSON.stringify(body),
                    }).then((response) => response.status);
                expect(await post({ since: -1, sources: {} })).toBe(400);
                expect(await post({ since: 0, sources: [] })).toBe(400);
                for (const titles of [
                    { 'film:1': T1 },
                    { 'movie:0': T1 },
                    { 'movie:abc': T1 },
                    { 'movie:1': 0 },
                    { 'movie:1': 1.5 },
                    { 'movie:1': '1776765600' },
                    { 'movie:1': false },
                ])
                    expect(
                        await post({ since: 0, sources: { acc: titles } })
                    ).toBe(400);
                expect(
                    (
                        await fetch(`${url}/v1/aurora/home-hidden?since=x`, {
                            headers: headers(id),
                        })
                    ).status
                ).toBe(400);
                expect((await read(url, id)).revision).toBe(0);
            });
        }));

    // C346 a (Hugo, 4 Dec 2026 at 02:54): a value carries its version.
    it('past the cap, drops by the second hidden, whatever the version: an « Annuler » leaves first', () => {
        const STEP = 2 ** 32;
        const entries: Record<string, [number, number]> = {};
        for (let i = 1; i <= AURORA_HOME_HIDDEN_MAX_ENTRIES; i++)
            entries[`movie:${i}`] = [T1 + i, i];
        // An « Annuler » (version 1, hides nothing), and an old view hidden
        // again after one (version 1): the first leaves, the second stays.
        entries['movie:90001'] = [STEP, 90001];
        entries['movie:90002'] = [STEP + T1 + 5000, 90002];

        expect(pruneHomeHidden(entries)).toBe(90001);
        expect(entries['movie:90001']).toBeUndefined();
        expect(entries['movie:1']).toBeUndefined();
        expect(entries['movie:90002']).toEqual([STEP + T1 + 5000, 90002]);
        expect(entries['movie:2']).toEqual([T1 + 2, 2]);
    });

    it('keeps the newest views past the cap, and answers everything to a device older than that', () => {
        const entries: Record<string, [number, number]> = {};
        for (let i = 1; i <= AURORA_HOME_HIDDEN_MAX_ENTRIES + 2; i++)
            entries[`movie:${i}`] = [T1 + i, i];
        expect(pruneHomeHidden(entries)).toBe(2);
        expect(Object.keys(entries)).toHaveLength(
            AURORA_HOME_HIDDEN_MAX_ENTRIES
        );
        expect(entries['movie:1']).toBeUndefined();
        expect(entries['movie:2']).toBeUndefined();
        expect(entries['movie:3']).toEqual([T1 + 3, 3]);
        expect(pruneHomeHidden({ 'movie:1': [T1, 1] })).toBe(0);

        return withTempStorage(async (storage) => {
            storage.playlists.upsert(account('acc'), { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const titles: Record<string, number> = {};
                for (let i = 1; i <= AURORA_HOME_HIDDEN_MAX_ENTRIES + 1; i++)
                    titles[`movie:${i}`] = T1 + i;
                const posted = await fetch(`${url}/v1/aurora/home-hidden`, {
                    method: 'POST',
                    headers: headers(id),
                    body: JSON.stringify({
                        since: 0,
                        sources: { acc: titles },
                    }),
                });
                expect(posted.status).toBe(200);
                const all = await read(url, id);
                expect(all.full).toBe(true);
                expect(Object.keys(all.sources['acc'])).toHaveLength(
                    AURORA_HOME_HIDDEN_MAX_ENTRIES
                );
                expect(all.sources['acc']['movie:1']).toBeUndefined();
                // A device away since before the pruned one gets everything.
                expect((await read(url, id, 0)).full).toBe(true);
                expect((await read(url, id, all.revision)).full).toBe(false);
                expect((await read(url, id, all.revision + 1)).full).toBe(true);
            });
        });
    });
});

/** Idea 122: a device's own lists of titles, in its storage. */
function listsDevice(url: string, instanceId: string) {
    let text: string | null = null;
    let memory: AuroraTitleListsMemory | null = null;
    const kept = () => parseAuroraTitleLists(text);
    const call = async (query: string, body?: unknown) => {
        const response = await fetch(`${url}/v1/aurora/title-lists${query}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: headers(instanceId),
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        expect(response.status).toBe(200);
        return parseAuroraTitleListsState(
            await response.json()
        ) as AuroraTitleListsState;
    };
    return {
        text: () => text,
        later: () =>
            auroraTitleListsShown(kept())[0].titles.map(({ id }) => id),
        put: (id: string, on: boolean, now: number) => {
            const title = { account: 'acc', type: 'movie', id, name: id };
            text = auroraTitleListsText(
                setAuroraListedTitle(
                    kept(),
                    'later',
                    title as Parameters<typeof setAuroraListedTitle>[2],
                    on,
                    now
                ) ?? []
            );
        },
        pass: async () => {
            const result = await auroraTitleListsPass({
                read: (since) => call(`?since=${since}`),
                apply: (body) => call('', body),
                readLocal: async () => kept(),
                writeLocal: async (theirs) => {
                    text = auroraTitleListsText(
                        mergeAuroraTitleLists(kept(), theirs)
                    );
                },
                memory,
            });
            memory = result.memory;
            return { sent: result.sent, written: result.written };
        },
    };
}

describe('idea 122 — his lists of titles on the PC’s server', () => {
    it('a title put in a list on one device is in the other’s, taken off there it leaves both; in step, nothing is sent nor written', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = listsDevice(url, id);
                const pc = listsDevice(url, id);
                expect(await phone.pass()).toEqual({
                    sent: false,
                    written: false,
                });

                pc.put('1', true, 100);
                expect(await pc.pass()).toEqual({ sent: true, written: false });
                expect(await phone.pass()).toEqual({
                    sent: false,
                    written: true,
                });
                expect(phone.later()).toEqual(['1']);

                // Each one apart, then the PC's own taken off by the phone.
                pc.put('2', true, 200);
                phone.put('3', true, 300);
                phone.put('1', false, 310);
                await pc.pass();
                expect(await phone.pass()).toEqual({
                    sent: true,
                    written: true,
                });
                await pc.pass();
                expect(pc.later()).toEqual(['3', '2']);
                expect(phone.text()).toBe(pc.text());
                for (const device of [phone, pc, phone, pc])
                    expect(await device.pass()).toEqual({
                        sent: false,
                        written: false,
                    });

                // A phone that forgot everything takes them all back.
                const opened = listsDevice(url, id);
                await opened.pass();
                expect(opened.text()).toBe(pc.text());
            });
        }));

    it('moves on only for what it did not know, and hands back only what the device lacks', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const phone = listsDevice(url, id);
                phone.put('1', true, 100);
                await phone.pass();
                const post = async (lists: string | null, since = 0) =>
                    (
                        await fetch(`${url}/v1/aurora/title-lists`, {
                            method: 'POST',
                            headers: headers(id),
                            body: JSON.stringify({ since, lists }),
                        })
                    ).json();
                expect(await post(phone.text())).toEqual({
                    revision: 1,
                    lists: null,
                });
                expect(await post('[]')).toEqual({
                    revision: 1,
                    lists: phone.text(),
                });
                const seen = async (since: number) =>
                    (
                        await fetch(
                            `${url}/v1/aurora/title-lists?since=${since}`,
                            { headers: headers(id) }
                        )
                    ).json();
                expect(await seen(1)).toEqual({ revision: 1, lists: null });
                // A revision of before this server's own data: all of it.
                expect(await seen(7)).toEqual({
                    revision: 1,
                    lists: phone.text(),
                });
            });
        }));

    it('asks the access code and this server’s identity, and refuses what is not a text of lists', () =>
        withTempStorage(async (storage) => {
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const status = async (
                    path: string,
                    sent: Record<string, string>,
                    body?: unknown
                ) =>
                    (
                        await fetch(`${url}/v1/aurora/title-lists${path}`, {
                            headers: sent,
                            ...(body === undefined
                                ? {}
                                : {
                                      method: 'POST',
                                      body: JSON.stringify(body),
                                  }),
                        })
                    ).status;
                expect(await status('', headers('another-server'))).toBe(409);
                expect(
                    await status('', { 'x-iptvnator-instance-id': id })
                ).toBe(401);
                expect(await status('?since=x', headers(id))).toBe(400);
                for (const body of [
                    { since: -1, lists: '[]' },
                    { since: 0 },
                    { since: 0, lists: [] },
                    { since: 0, lists: '{' },
                    { since: 0, lists: '{}' },
                ])
                    expect(await status('', headers(id), body)).toBe(400);
            });
        }));
});
