import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMark,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraHomeHiddenStore,
    parseAuroraTitleLists,
    setAuroraListedTitle,
    type AuroraHomeHiddenRequest,
    type AuroraHomeHiddenState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    AURORA_HOME_HIDDEN_SYNC_MS,
    AuroraHomeHiddenRouteMissing,
    auroraHomeHiddenMemoryKey,
    readAuroraHomeHiddenMemory,
    startAuroraHomeHiddenSync,
    syncAuroraHomeHiddenOnce,
    type AuroraHomeHiddenSyncWindow,
} from './aurora-home-hidden-sync';
import { startAuroraTitleListsSync } from './aurora-title-lists-sync';

const KEY = AURORA_HOME_HIDDEN_STORAGE_KEY;
let MEMORY: string;
beforeEach(() => {
    MEMORY = auroraHomeHiddenMemoryKey('server-1');
});
const T1 = 1_776_765_600; // 2026-04-21T10:00:00Z, in seconds
/** A mark of before: a row of this device only (C137 b). */
const OLD = JSON.stringify([
    'm3u',
    'm3u-1',
    'live',
    'u1',
    '2026-04-21T08:00:00.000Z',
]);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The phone's `localStorage`. */
function fakeStorage(list?: string[]) {
    const items = new Map<string, string>();
    if (list) items.set(KEY, JSON.stringify(list));
    const setItem = jest.fn((key: string, value: string) => {
        items.set(key, value);
    });
    const storage = {
        getItem: (key: string) => items.get(key) ?? null,
        setItem,
        removeItem: (key: string) => void items.delete(key),
        clear: () => items.clear(),
        key: () => null,
        length: 0,
    } as unknown as Storage;
    return {
        storage,
        items,
        setItem,
        list: () => parseAuroraHomeHiddenStore(items.get(KEY)),
        hide: (title: string, second: number) =>
            items.set(
                KEY,
                JSON.stringify([
                    ...parseAuroraHomeHiddenStore(items.get(KEY)),
                    auroraHomeHiddenMark('srv-1', title, second),
                ])
            ),
    };
}

/** The PC's server, as `requestSourceServer` reaches it. */
function fakeServer(status = 200) {
    const server = { status, failWith: null as Error | null };
    let revision = 0;
    const entries = new Map<string, [number, number]>();
    const requests: SourceServerRequest[] = [];
    const answer = (since: number): AuroraHomeHiddenState => {
        const sources: AuroraHomeHiddenState['sources'] = {};
        for (const [key, entry] of entries) {
            if (entry[1] <= since) continue;
            const [source, title] = key.split('/');
            (sources[source] ??= {})[title] = entry;
        }
        return { revision, full: false, known: ['srv-1'], sources };
    };
    const set = (key: string, second: number) => {
        if ((entries.get(key)?.[0] ?? 0) >= second) return;
        entries.set(key, [second, ++revision]);
    };
    const request = jest.fn(
        async (req: SourceServerRequest): Promise<SourceServerResponse> => {
            requests.push(req);
            if (server.failWith) throw server.failWith;
            if (server.status !== 200) return { status: server.status };
            if (req.operation === 'home-hidden-apply') {
                const body = req.homeHidden as AuroraHomeHiddenRequest;
                for (const [source, titles] of Object.entries(body.sources))
                    for (const [title, second] of Object.entries(titles))
                        set(`${source}/${title}`, second);
                return { status: 200, body: answer(body.since) };
            }
            return { status: 200, body: answer(Number(req.cursor ?? 0)) };
        }
    );
    /** Only this key's calls: the phone runs other syncs beside it. */
    const mine = () =>
        requests.filter((req) => req.operation.startsWith('home-hidden'));
    const applies = () =>
        mine()
            .filter((req) => req.operation === 'home-hidden-apply')
            .map((req) => req.homeHidden as AuroraHomeHiddenRequest);
    const titles = () => [...entries.keys()].sort();
    return Object.assign(server, {
        request,
        mine,
        applies,
        titles,
        set,
        revision: () => revision,
    });
}

const deps = (
    server: ReturnType<typeof fakeServer>,
    phone: ReturnType<typeof fakeStorage>,
    instanceId: string | null = 'server-1'
) => ({
    storage: phone.storage,
    request: server.request,
    instanceId: () => instanceId,
});

/** The phone's window: its events are real, its clock is the test's. */
function fakeWindow(visibility: DocumentVisibilityState = 'visible') {
    const target = new EventTarget();
    const doc = Object.assign(new EventTarget(), {
        visibilityState: visibility,
    });
    let tick: () => void = () => undefined;
    let every = 0;
    const clearInterval = jest.fn();
    const win = {
        setInterval: (run: () => void, ms: number) => {
            tick = run;
            every = ms;
            return 7;
        },
        clearInterval,
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
        document: doc,
    } as unknown as AuroraHomeHiddenSyncWindow;
    return {
        win,
        doc,
        clearInterval,
        every: () => every,
        tick: () => tick(),
        /** What the Home does after « Retirer de ton accueil ». */
        homeChanged: () =>
            target.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT)),
        /** The Home's own listener: how many times it is told to read again. */
        heard: () => {
            const counter = { n: 0 };
            target.addEventListener(
                AURORA_HOME_HIDDEN_EVENT,
                () => counter.n++
            );
            return counter;
        },
    };
}

describe('C277 b1 — the phone’s « Retirer de ton accueil » with the PC', () => {
    it('the PC’s mark lands in the phone’s list beside its marks of before, and the phone’s own goes to the server', async () => {
        const server = fakeServer();
        server.set('srv-1/movie:7091', T1);
        const phone = fakeStorage([
            OLD,
            auroraHomeHiddenMark('srv-1', 'series:40', T1 + 5),
        ]);

        expect(await syncAuroraHomeHiddenOnce(deps(server, phone))).toBe(1);

        expect(phone.list()).toEqual([
            OLD,
            auroraHomeHiddenMark('srv-1', 'series:40', T1 + 5),
            auroraHomeHiddenMark('srv-1', 'movie:7091', T1),
        ]);
        expect(server.mine()[0]).toEqual({
            operation: 'home-hidden-read',
            cursor: '0',
        });
        expect(server.applies().map(({ sources }) => sources)).toEqual([
            { 'srv-1': { 'series:40': T1 + 5 } },
        ]);
        expect(server.titles()).toEqual([
            'srv-1/movie:7091',
            'srv-1/series:40',
        ]);
    });

    it('the next pass asks only what changed since the agreement, and in step writes nothing', async () => {
        const server = fakeServer();
        server.set('srv-1/movie:7091', T1);
        const phone = fakeStorage([]);
        await syncAuroraHomeHiddenOnce(deps(server, phone));
        const writes = phone.setItem.mock.calls.filter(
            ([key]) => key === KEY
        ).length;

        expect(await syncAuroraHomeHiddenOnce(deps(server, phone))).toBe(0);

        expect(server.mine().slice(-1)).toEqual([
            {
                operation: 'home-hidden-read',
                cursor: String(server.revision()),
            },
        ]);
        expect(
            phone.setItem.mock.calls.filter(([key]) => key === KEY)
        ).toHaveLength(writes);
        expect(JSON.parse(phone.items.get(MEMORY)!)).toMatchObject({
            revision: server.revision(),
            known: ['srv-1'],
            marks: { 'srv-1': { 'movie:7091': T1 } },
        });
    });

    it('a failed pass keeps the last agreement: the server refuses, or the phone’s storage is full', async () => {
        const server = fakeServer();
        const phone = fakeStorage([]);
        await syncAuroraHomeHiddenOnce(deps(server, phone));
        const agreed = phone.items.get(MEMORY);

        server.status = 500;
        await expect(
            syncAuroraHomeHiddenOnce(deps(server, phone))
        ).rejects.toThrow('home hidden: 500');
        expect(phone.items.get(MEMORY)).toBe(agreed);

        server.status = 200;
        server.set('srv-1/movie:9', T1);
        phone.setItem.mockImplementationOnce(() => {
            throw new Error('quota');
        });
        await expect(
            syncAuroraHomeHiddenOnce(deps(server, phone))
        ).rejects.toThrow('quota');
        expect(phone.items.get(MEMORY)).toBe(agreed);
        expect(phone.list()).toEqual([]);

        // The next pass still brings it: nothing was taken as agreed.
        expect(await syncAuroraHomeHiddenOnce(deps(server, phone))).toBe(1);
        expect(phone.list()).toEqual([
            auroraHomeHiddenMark('srv-1', 'movie:9', T1),
        ]);
    });

    it('asks nothing while the phone is joined to no server', async () => {
        const server = fakeServer();
        const phone = fakeStorage([]);
        expect(await syncAuroraHomeHiddenOnce(deps(server, phone, null))).toBe(
            'offline'
        );
        expect(server.request).not.toHaveBeenCalled();
    });

    it('an old IPTVnator server without the route: the sync stops for good, without an error', async () => {
        const server = fakeServer(404);
        const phone = fakeStorage([]);
        await expect(
            syncAuroraHomeHiddenOnce(deps(server, phone))
        ).rejects.toBeInstanceOf(AuroraHomeHiddenRouteMissing);

        const page = fakeWindow();
        const before = server.mine().length;
        startAuroraHomeHiddenSync(page.win, deps(server, phone));
        await flush();
        expect(server.mine()).toHaveLength(before + 1);
        expect(page.clearInterval).toHaveBeenCalledWith(7);

        page.tick();
        page.homeChanged();
        page.doc.dispatchEvent(new Event('visibilitychange'));
        await flush();
        expect(server.mine()).toHaveLength(before + 1);
    });

    it('the server away: the next tick tries again', async () => {
        const server = fakeServer();
        server.failWith = new TypeError('Failed to fetch');
        const phone = fakeStorage([]);
        const page = fakeWindow();
        startAuroraHomeHiddenSync(page.win, deps(server, phone));
        await flush();
        expect(server.mine()).toHaveLength(1);
        expect(page.clearInterval).not.toHaveBeenCalled();

        server.failWith = null;
        server.set('srv-1/live:3', T1);
        page.tick();
        await flush();
        expect(phone.list()).toEqual([
            auroraHomeHiddenMark('srv-1', 'live:3', T1),
        ]);
    });

    it('the Home’s « Retirer » sends at once; a pass that wrote tells the Home once, and its own word starts nothing', async () => {
        const server = fakeServer();
        const phone = fakeStorage([]);
        const page = fakeWindow();
        const heard = page.heard();
        startAuroraHomeHiddenSync(page.win, deps(server, phone));
        await flush();
        expect(page.every()).toBe(AURORA_HOME_HIDDEN_SYNC_MS);
        expect(heard.n).toBe(0);

        phone.hide('movie:12', T1 + 1);
        page.homeChanged();
        await flush();
        expect(server.titles()).toEqual(['srv-1/movie:12']);
        expect(heard.n).toBe(1);

        server.set('srv-1/series:8', T1 + 2);
        const calls = server.mine().length;
        page.tick();
        await flush();
        expect(phone.list()).toContain(
            auroraHomeHiddenMark('srv-1', 'series:8', T1 + 2)
        );
        expect(heard.n).toBe(2);
        expect(server.mine()).toHaveLength(calls + 1);
    });

    it('a « Retirer » made during a pass goes in the pass right after', async () => {
        const server = fakeServer();
        const phone = fakeStorage([]);
        const page = fakeWindow();
        startAuroraHomeHiddenSync(page.win, deps(server, phone));
        await flush();

        phone.hide('movie:1', T1);
        page.homeChanged();
        phone.hide('movie:2', T1 + 1);
        page.homeChanged();
        await flush();

        expect(server.applies().map(({ sources }) => sources)).toEqual([
            { 'srv-1': { 'movie:1': T1 } },
            { 'srv-1': { 'movie:2': T1 + 1 } },
        ]);
    });

    it('nothing while the page is hidden; a pass as soon as it shows', async () => {
        const server = fakeServer();
        const phone = fakeStorage([]);
        const page = fakeWindow('hidden');
        startAuroraHomeHiddenSync(page.win, deps(server, phone));
        page.tick();
        page.homeChanged();
        await flush();
        expect(server.request).not.toHaveBeenCalled();

        page.doc.visibilityState = 'visible';
        page.doc.dispatchEvent(new Event('visibilitychange'));
        await flush();
        expect(server.mine()[0]).toEqual({
            operation: 'home-hidden-read',
            cursor: '0',
        });
    });

    it('stopped, it asks no more', async () => {
        const server = fakeServer();
        const phone = fakeStorage([]);
        const page = fakeWindow();
        const stop = startAuroraHomeHiddenSync(page.win, deps(server, phone));
        await flush();
        const calls = server.mine().length;
        expect(calls).toBeGreaterThan(0);
        stop();
        expect(page.clearInterval).toHaveBeenCalledWith(7);
        page.tick();
        page.homeChanged();
        page.doc.dispatchEvent(new Event('visibilitychange'));
        await flush();
        expect(server.mine()).toHaveLength(calls);
    });

    it('a kept agreement that does not read starts over from the server', () => {
        const good = {
            revision: 3,
            known: ['srv-1'],
            marks: { 'srv-1': { 'movie:1': T1 } },
        };
        expect(readAuroraHomeHiddenMemory(JSON.stringify(good))).toEqual(good);
        for (const bad of [
            null,
            '',
            '{',
            '[]',
            JSON.stringify({ ...good, revision: -1 }),
            JSON.stringify({ ...good, known: [1] }),
            JSON.stringify({ ...good, marks: null }),
            JSON.stringify({ ...good, marks: { 'srv-1': { 'film:1': T1 } } }),
            JSON.stringify({ ...good, marks: { 'srv-1': { 'movie:1': 'x' } } }),
        ])
            expect(readAuroraHomeHiddenMemory(bad)).toBeNull();
    });
});

describe('idea 122 — the phone’s lists of titles with the PC', () => {
    const LISTS = AURORA_TITLE_LISTS_STORAGE_KEY;
    const plus = (text: string | null | undefined, id: string, now: number) =>
        auroraTitleListsText(
            setAuroraListedTitle(
                parseAuroraTitleLists(text),
                'later',
                { account: 'srv-1', type: 'movie', id, name: id },
                true,
                now
            ) ?? []
        );
    const titles = (text: string | null | undefined) =>
        parseAuroraTitleLists(text)
            .map((list) => list.titles.map(({ id }) => id).join(' '))
            .join(' | ');

    /** The PC's server, as `requestSourceServer` reaches it. */
    function listsServer(status = 200) {
        const server = { status, text: '[]', revision: 0 };
        /** What happens on the phone while the server answers. */
        let meanwhile: (() => void) | undefined;
        const request = jest.fn(
            async (req: SourceServerRequest): Promise<SourceServerResponse> => {
                const work = meanwhile;
                meanwhile = undefined;
                work?.();
                if (server.status !== 200) return { status: server.status };
                if (req.titleLists) {
                    server.text = auroraTitleListsText(
                        mergeAuroraTitleLists(
                            parseAuroraTitleLists(server.text),
                            parseAuroraTitleLists(req.titleLists.lists)
                        )
                    );
                    server.revision++;
                }
                const lists =
                    Number(req.cursor) === server.revision ? null : server.text;
                return {
                    status: 200,
                    body: { revision: server.revision, lists },
                };
            }
        );
        return Object.assign(server, {
            request,
            during: (work: () => void) => (meanwhile = work),
            asked: () => request.mock.calls.map(([req]) => req.operation),
        });
    }

    const start = (
        server: ReturnType<typeof listsServer>,
        instanceId: string | null = 'server-1'
    ) => {
        const phone = fakeStorage();
        const page = fakeWindow();
        const told = jest.fn();
        page.win.addEventListener(AURORA_TITLE_LISTS_EVENT, told);
        startAuroraTitleListsSync(page.win, {
            storage: phone.storage,
            request: server.request,
            instanceId: () => instanceId,
        });
        return { ...page, told, items: phone.items };
    };

    it('takes the PC’s and tells the page once; his gesture on the phone leaves at once', async () => {
        const server = listsServer();
        server.text = plus(null, '1', 100);
        server.revision = 1;
        const phone = start(server);
        await flush();
        expect(titles(phone.items.get(LISTS))).toBe('1');
        expect(phone.told).toHaveBeenCalledTimes(1);
        expect(server.asked()).toEqual(['title-lists-read']);

        phone.items.set(LISTS, plus(phone.items.get(LISTS), '2', 200));
        phone.win.dispatchEvent(new Event(AURORA_TITLE_LISTS_EVENT));
        await flush();
        expect(titles(server.text)).toBe('2 1');
        expect(server.asked().slice(1)).toEqual([
            'title-lists-read',
            'title-lists-apply',
        ]);

        // In step: one question at each tick, nothing sent nor told.
        phone.tick();
        await flush();
        expect(server.asked().slice(3)).toEqual(['title-lists-read']);
        expect(phone.told).toHaveBeenCalledTimes(2);
    });

    it('a title he adds while the PC’s lists are on their way stays, and one added while his own leave', async () => {
        const server = listsServer();
        server.text = plus(null, '1', 100);
        server.revision = 1;
        const phone = start(server, 'server-1');
        await flush();
        server.text = plus(server.text, '3', 300);
        server.revision++;
        const add = (id: string, now: number) =>
            phone.items.set(LISTS, plus(phone.items.get(LISTS), id, now));
        server.during(() => {
            add('2', 200);
            server.during(() => add('4', 400));
        });
        phone.tick();
        await flush();
        expect(titles(phone.items.get(LISTS))).toBe('4 3 2 1');
        phone.tick();
        await flush();
        expect(titles(server.text)).toBe('4 3 2 1');
    });

    it('asks nothing while joined to no server; one without the route is asked once, one away again at the next tick', async () => {
        const alone = listsServer();
        const phone = start(alone, null);
        await flush();
        expect(alone.asked()).toEqual([]);
        expect(phone.told).not.toHaveBeenCalled();

        for (const [status, asked] of [
            [404, 1],
            [503, 2],
        ]) {
            const server = listsServer(status);
            const page = start(server);
            await flush();
            page.tick();
            await flush();
            expect(server.asked()).toHaveLength(asked);
            expect(page.clearInterval).toHaveBeenCalledTimes(2 - asked);
        }
    });
});
