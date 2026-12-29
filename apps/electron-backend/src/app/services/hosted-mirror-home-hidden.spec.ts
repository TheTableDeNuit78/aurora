import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    HOSTED_MIRROR_HEADER,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMark,
    auroraHomeHiddenSecond,
    auroraHomeHiddenTitle,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraHomeHiddenStore,
    parseAuroraTitleLists,
    setAuroraListedTitle,
    type AuroraHomeHiddenRequest,
    type AuroraHomeHiddenState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { askedPage } from './hosted-asked-page';
import {
    createHomeHiddenLane,
    HOME_HIDDEN_WRITE_TRIES,
    mirrorHomeHidden,
    watchHomeHidden,
    type HomeHiddenMirrorMemory,
} from './hosted-mirror-home-hidden';
import { hostedTitleLists } from './hosted-mirror-title-lists';

const KEY = AURORA_HOME_HIDDEN_STORAGE_KEY;
const T1 = 1_776_765_600; // 2026-04-21T10:00:00Z, in seconds
/** A mark of before: a row of this device only (C137 b). */
const OLD = JSON.stringify([
    'm3u',
    'm3u-1',
    'live',
    'u1',
    '2026-04-21T08:00:00.000Z',
]);

/** The PC page: its `localStorage`, its window, scripts as Electron runs them. */
function fakePage(list: string[] = []) {
    const items = new Map<string, string>([[KEY, JSON.stringify(list)]]);
    const events: string[] = [];
    const localStorage = {
        getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
        setItem: (key: string, value: string) => void items.set(key, value),
    };
    const window = {
        Event: class {
            constructor(readonly type: string) {}
        },
        dispatchEvent: (event: { type: string }) => events.push(event.type),
    };
    let before: ((code: string) => void) | undefined;
    const page = {
        executeJavaScript: jest.fn(async (code: string) => {
            before?.(code);
            return runInNewContext(code, { localStorage, window });
        }),
    };
    return {
        page,
        events,
        items,
        list: () => parseAuroraHomeHiddenStore(items.get(KEY)),
        set: (next: string[]) => items.set(KEY, JSON.stringify(next)),
        /** The Home page writing while a script is on its way. */
        beforeScript: (work: (code: string) => void) => (before = work),
    };
}

/** The server's contract, in memory: per title, the newest second wins. */
function fakeServer(known = ['srv-1'], status = 200) {
    let revision = 0;
    const entries = new Map<string, [number, number]>();
    const requests: { url: string; init: RequestInit }[] = [];
    const answer = (since: number): AuroraHomeHiddenState => {
        const sources: AuroraHomeHiddenState['sources'] = {};
        for (const [key, entry] of entries) {
            if (entry[1] <= since) continue;
            const [source, title] = key.split('/');
            (sources[source] ??= {})[title] = entry;
        }
        return { revision, full: false, known, sources };
    };
    const set = (key: string, second: number) => {
        if ((entries.get(key)?.[0] ?? 0) >= second) return;
        entries.set(key, [second, ++revision]);
    };
    /** An answer that would lower a title: the device must not follow. */
    const force = (key: string, second: number) =>
        entries.set(key, [second, ++revision]);
    const fetch = (async (url: string, init: RequestInit) => {
        requests.push({ url, init });
        if (status !== 200) return new Response('{}', { status });
        const since = Number(new URL(url).searchParams.get('since') ?? 0);
        let state: AuroraHomeHiddenState;
        if (init.method === 'POST') {
            const body = JSON.parse(
                String(init.body)
            ) as AuroraHomeHiddenRequest;
            for (const [source, titles] of Object.entries(body.sources))
                for (const [title, second] of Object.entries(titles))
                    set(`${source}/${title}`, second);
            state = answer(body.since);
        } else state = answer(since);
        return new Response(JSON.stringify(state), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, requests, set, force };
}

const deps = (
    server: ReturnType<typeof fakeServer>,
    page: ReturnType<typeof fakePage>['page'] | null,
    store: { memory?: HomeHiddenMirrorMemory } = {}
) => ({
    apiUrl: 'http://127.0.0.1:4334/api',
    code: 'secret-code',
    instanceId: 'server-1',
    accounts: async () => [{ pcId: 'pc-1', remoteId: 'srv-1' }],
    page: () => page,
    memory: () => store.memory,
    keep: (memory: HomeHiddenMirrorMemory) => (store.memory = memory),
    fetch: server.fetch,
});

const posts = (server: ReturnType<typeof fakeServer>) =>
    server.requests
        .filter(({ init }) => init.method === 'POST')
        .map(
            ({ init }) =>
                JSON.parse(String(init.body)) as AuroraHomeHiddenRequest
        );

describe('C277 b1 — the PC’s « Retirer de ton accueil » with its server', () => {
    it('the same view, from the PC and from the phone, is the same mark once through accounts()', async () => {
        // The PC's row: its own account id, a number, SQLite's UTC second.
        const pcTitle = auroraHomeHiddenTitle('movie', 7091)!;
        const pcSecond = auroraHomeHiddenSecond('2026-04-21 10:00:00')!;
        // The phone's row: the server's account id, a string, milliseconds.
        const phoneTitle = auroraHomeHiddenTitle('movie', '7091')!;
        const phoneSecond = auroraHomeHiddenSecond('2026-04-21T10:00:00.789Z')!;
        expect([pcTitle, pcSecond]).toEqual([phoneTitle, phoneSecond]);

        const server = fakeServer();
        const pc = fakePage([auroraHomeHiddenMark('pc-1', pcTitle, pcSecond)]);
        await mirrorHomeHidden(deps(server, pc.page));

        expect(posts(server)).toEqual([
            { since: 0, sources: { 'srv-1': { [phoneTitle]: phoneSecond } } },
        ]);
        const post = server.requests.find(
            ({ init }) => init.method === 'POST'
        )!;
        expect(post.url).toBe(
            'http://127.0.0.1:4334/api/v1/aurora/home-hidden'
        );
        expect(post.init.headers).toMatchObject({
            Authorization: 'Bearer secret-code',
            'x-iptvnator-instance-id': 'server-1',
            [HOSTED_MIRROR_HEADER]: '1',
        });
    });

    it('a mark of the phone lands in the page’s list under the PC’s account, beside the marks of before, and its Home is told', async () => {
        const server = fakeServer();
        server.set('srv-1/movie:7091', T1);
        const pc = fakePage([OLD]);
        const store: { memory?: HomeHiddenMirrorMemory } = {};

        expect(await mirrorHomeHidden(deps(server, pc.page, store))).toEqual({
            sent: 0,
            written: 1,
        });

        expect(pc.list()).toEqual([
            OLD,
            auroraHomeHiddenMark('pc-1', 'movie:7091', T1),
        ]);
        expect(pc.events).toEqual([AURORA_HOME_HIDDEN_EVENT]);
        expect(store.memory).toMatchObject({
            instanceId: 'server-1',
            revision: 1,
            marks: { 'srv-1': { 'movie:7091': T1 } },
        });

        // In step: the next pass only reads, writes nothing, tells nothing.
        expect(await mirrorHomeHidden(deps(server, pc.page, store))).toEqual({
            sent: 0,
            written: 0,
        });
        expect(pc.events).toHaveLength(1);
        expect(posts(server)).toEqual([]);
    });

    it('a mark of the PC goes to the server once, and an older one coming back does not lower it', async () => {
        const server = fakeServer();
        const pc = fakePage([
            auroraHomeHiddenMark('pc-1', 'series:40', T1 + 9),
        ]);
        const store: { memory?: HomeHiddenMirrorMemory } = {};
        await mirrorHomeHidden(deps(server, pc.page, store));
        server.force('srv-1/series:40', T1);
        expect(await mirrorHomeHidden(deps(server, pc.page, store))).toEqual({
            sent: 0,
            written: 0,
        });

        expect(posts(server)).toEqual([
            { since: 0, sources: { 'srv-1': { 'series:40': T1 + 9 } } },
        ]);
        expect(pc.list()).toEqual([
            auroraHomeHiddenMark('pc-1', 'series:40', T1 + 9),
        ]);
        expect(pc.events).toEqual([]);
    });

    it('what the Home page wrote while the pass was away stays', async () => {
        const server = fakeServer();
        server.set('srv-1/movie:1', T1);
        const pc = fakePage([OLD]);
        const mine = auroraHomeHiddenMark('pc-1', 'live:7', T1 + 3);
        let once = false;
        pc.beforeScript((code) => {
            if (once || !code.includes('setItem')) return;
            once = true;
            pc.set([OLD, mine]);
        });

        await mirrorHomeHidden(deps(server, pc.page));

        expect(pc.list()).toEqual([
            OLD,
            mine,
            auroraHomeHiddenMark('pc-1', 'movie:1', T1),
        ]);
        expect(pc.events).toEqual([AURORA_HOME_HIDDEN_EVENT]);
    });

    it('a failed pass keeps no memory: the server refuses, or the page keeps writing', async () => {
        const store: { memory?: HomeHiddenMirrorMemory } = {};
        const pc = fakePage([auroraHomeHiddenMark('pc-1', 'movie:5', T1)]);
        await expect(
            mirrorHomeHidden(deps(fakeServer(['srv-1'], 500), pc.page, store))
        ).rejects.toThrow('home hidden: 500');
        expect(store.memory).toBeUndefined();

        const server = fakeServer();
        server.set('srv-1/movie:1', T1);
        const busy = fakePage([]);
        let n = 0;
        busy.beforeScript((code) => {
            if (code.includes('setItem'))
                busy.set([auroraHomeHiddenMark('pc-1', 'movie:9', T1 + ++n)]);
        });
        await expect(
            mirrorHomeHidden(deps(server, busy.page, store))
        ).rejects.toThrow('home hidden: the page kept writing');
        expect(n).toBe(HOME_HIDDEN_WRITE_TRIES);
        expect(store.memory).toBeUndefined();
    });

    it('does nothing without a page or a shared account', async () => {
        const server = fakeServer();
        expect(await mirrorHomeHidden(deps(server, null))).toBeNull();
        const pc = fakePage([]);
        expect(
            await mirrorHomeHidden({
                ...deps(server, pc.page),
                accounts: async () => [],
            })
        ).toBeNull();
        expect(server.requests).toEqual([]);
        expect(pc.page.executeJavaScript).not.toHaveBeenCalled();
    });

    it('starts over with another server', async () => {
        const server = fakeServer();
        const pc = fakePage([]);
        const store: { memory?: HomeHiddenMirrorMemory } = {
            memory: {
                instanceId: 'old-server',
                revision: 40,
                known: ['srv-1'],
                marks: { 'srv-1': {} },
            },
        };
        await mirrorHomeHidden(deps(server, pc.page, store));
        expect(new URL(server.requests[0].url).searchParams.get('since')).toBe(
            '0'
        );
        expect(store.memory?.instanceId).toBe('server-1');
    });

    it('watches the page’s list: the first reading sets it, a change calls once, stopped reads no more', async () => {
        const pc = fakePage([]);
        let tick: () => void = () => undefined;
        const changed = jest.fn();
        const flush = () => new Promise((resolve) => setImmediate(resolve));
        const stop = watchHomeHidden({
            page: () => pc.page,
            changed,
            setInterval: ((run: () => void) => {
                tick = run;
                return 0;
            }) as unknown as typeof setInterval,
            clearInterval: (() => undefined) as typeof clearInterval,
        });
        await flush();
        expect(changed).not.toHaveBeenCalled();
        tick();
        await flush();
        expect(changed).not.toHaveBeenCalled();

        pc.set([auroraHomeHiddenMark('pc-1', 'movie:2', T1)]);
        tick();
        await flush();
        expect(changed).toHaveBeenCalledTimes(1);
        tick();
        await flush();
        expect(changed).toHaveBeenCalledTimes(1);

        const reads = pc.page.executeJavaScript.mock.calls.length;
        stop();
        pc.set([]);
        tick();
        await flush();
        expect(pc.page.executeJavaScript.mock.calls.length).toBe(reads);
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('3R-TEL-ACCUEIL-LENT: the lane runs one pass at a time; calls during a pass make exactly one more, which each of them waits for', async () => {
        const gates: (() => void)[] = [];
        const pass = jest.fn(
            () => new Promise<void>((resolve) => gates.push(resolve))
        );
        const lane = createHomeHiddenLane(pass, jest.fn());
        const flush = () => new Promise((resolve) => setImmediate(resolve));
        const first = lane.run();
        await flush();
        expect(pass).toHaveBeenCalledTimes(1);

        let secondDone = false;
        const second = lane.run().then(() => (secondDone = true));
        void lane.run();
        await flush();
        // Still the first pass: the two calls asked for one more, together.
        expect(pass).toHaveBeenCalledTimes(1);
        gates[0]();
        await flush();
        expect(pass).toHaveBeenCalledTimes(2);
        expect(secondDone).toBe(false);
        gates[1]();
        await Promise.all([first, second]);
        expect(secondDone).toBe(true);
        expect(pass).toHaveBeenCalledTimes(2);

        // Idle again: a new call runs a pass of its own.
        void lane.run();
        await flush();
        expect(pass).toHaveBeenCalledTimes(3);
        gates[2]();
    });

    it('3R-TEL-ACCUEIL-LENT: a failed pass — even one that throws before giving its promise — is logged, and the lane runs again', async () => {
        const log = jest.fn();
        let calls = 0;
        const lane = createHomeHiddenLane(() => {
            calls++;
            if (calls === 1) throw new Error('page gone');
            if (calls === 2) return Promise.reject(new Error('server away'));
            return Promise.resolve();
        }, log);
        await lane.run();
        await lane.run();
        await lane.run();
        expect(calls).toBe(3);
        expect(
            log.mock.calls.map(([error]) => (error as Error).message)
        ).toEqual(['page gone', 'server away']);
    });

    it('a page that falls refuses what it was asked, where Electron never answers: the watcher goes on with the page that came back', async () => {
        const pc = fakePage([]);
        const asked = pc.page.executeJavaScript;
        let crashed = false;
        const contents = Object.assign(new EventEmitter(), pc.page, {
            send: jest.fn(),
            isCrashed: () => crashed,
        });
        const page = askedPage(contents);
        const neverAnswers = () =>
            asked.mockReturnValueOnce(new Promise(() => undefined));

        // It answers, or its script fails: as before, and nothing stays behind.
        await expect(page.executeJavaScript('1 + 1')).resolves.toBe(2);
        await expect(page.executeJavaScript('nowhere')).rejects.toThrow(
            'nowhere is not defined'
        );
        expect(contents.eventNames()).toEqual([]);
        for (const end of ['render-process-gone', 'destroyed']) {
            neverAnswers();
            const answer = page.executeJavaScript('1 + 1');
            contents.emit(end);
            await expect(answer).rejects.toThrow('the page is gone');
            expect(contents.eventNames()).toEqual([]);
        }
        // Already fallen: not even asked.
        crashed = true;
        const before = asked.mock.calls.length;
        await expect(page.executeJavaScript('1 + 1')).rejects.toThrow(
            'the page is gone'
        );
        expect(asked.mock.calls.length).toBe(before);
        crashed = false;

        let tick: () => void = () => undefined;
        const changed = jest.fn();
        const flush = () => new Promise((resolve) => setImmediate(resolve));
        const stop = watchHomeHidden({
            page: () => page,
            changed,
            setInterval: ((run: () => void) => {
                tick = run;
                return 0;
            }) as unknown as typeof setInterval,
            clearInterval: (() => undefined) as typeof clearInterval,
        });
        await flush();
        neverAnswers();
        tick();
        await flush();
        contents.emit('render-process-gone');
        await flush();
        pc.set([auroraHomeHiddenMark('pc-1', 'movie:2', T1)]);
        tick();
        await flush();
        expect(changed).toHaveBeenCalledTimes(1);
        stop();
    });
});

describe('idea 122 — the PC’s lists of titles with its server', () => {
    const LISTS = AURORA_TITLE_LISTS_STORAGE_KEY;
    /** Lists with one more title in « À voir plus tard ». */
    const plus = (
        text: string | null | undefined,
        account: string,
        id: string,
        now: number
    ) =>
        auroraTitleListsText(
            setAuroraListedTitle(
                parseAuroraTitleLists(text),
                'later',
                { account, type: 'movie', id, name: id },
                true,
                now
            ) ?? []
        );
    /** `account/id` of each title of a text, the latest first. */
    const titles = (text: string | null | undefined) =>
        parseAuroraTitleLists(text).flatMap((list) =>
            list.titles.map(({ account, id }) => `${account}/${id}`)
        );
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    /** The server's contract, in memory: one text, merged. */
    function listsServer() {
        const server = { text: '[]', revision: 0, status: 200 };
        const requests: { url: string; init: RequestInit }[] = [];
        const fetch = (async (url: string, init: RequestInit) => {
            requests.push({ url, init });
            if (server.status !== 200)
                return new Response('{}', { status: server.status });
            if (init.method === 'POST') {
                const { lists } = JSON.parse(String(init.body));
                server.text = auroraTitleListsText(
                    mergeAuroraTitleLists(
                        parseAuroraTitleLists(server.text),
                        parseAuroraTitleLists(lists)
                    )
                );
                server.revision++;
            } else if (url.endsWith(`since=${server.revision}`))
                return Response.json({
                    revision: server.revision,
                    lists: null,
                });
            return Response.json({
                revision: server.revision,
                lists: server.text,
            });
        }) as unknown as typeof globalThis.fetch;
        const sent = () =>
            requests.filter(({ init }) => init.method === 'POST').length;
        return Object.assign(server, { fetch, requests, sent });
    }

    const lane = (
        server: ReturnType<typeof listsServer>,
        page: ReturnType<typeof fakePage>['page'] | null,
        accounts = [{ pcId: 'pc-1', remoteId: 'srv-1' }],
        code: string | undefined = 'secret-code'
    ) =>
        hostedTitleLists({
            session: () =>
                code
                    ? {
                          apiUrl: 'http://127.0.0.1:4334/api',
                          code,
                          instanceId: 'server-1',
                      }
                    : undefined,
            page: () => page,
            accounts: async () => accounts,
            fetch: server.fetch,
        });

    it('leaves under the server’s account ids and comes back under the PC’s; the page is told once, and in step nothing moves', async () => {
        const server = listsServer();
        const pc = fakePage();
        pc.items.set(LISTS, plus(null, 'pc-1', '1', 100));
        const lists = lane(server, pc.page);
        await lists.run();
        expect(titles(server.text)).toEqual(['srv-1/1']);
        expect(pc.events).toEqual([]);
        expect(server.requests.map(({ url }) => url)).toEqual([
            'http://127.0.0.1:4334/api/v1/aurora/title-lists?since=0',
            'http://127.0.0.1:4334/api/v1/aurora/title-lists',
        ]);
        expect(server.requests[1].init.headers).toMatchObject({
            Authorization: 'Bearer secret-code',
            'x-iptvnator-instance-id': 'server-1',
            [HOSTED_MIRROR_HEADER]: '1',
        });

        server.text = plus(server.text, 'srv-1', '2', 200);
        server.revision++;
        await lists.run();
        expect(titles(pc.items.get(LISTS))).toEqual(['pc-1/2', 'pc-1/1']);
        expect(pc.events).toEqual([AURORA_TITLE_LISTS_EVENT]);

        await lists.run();
        expect(pc.events).toHaveLength(1);
        expect(server.sent()).toBe(1);
    });

    it('keeps here a title whose account the server does not hold, and sends it once it does; takes the server’s of an account shared since', async () => {
        const server = listsServer();
        const pc = fakePage();
        pc.items.set(
            LISTS,
            plus(plus(null, 'pc-1', '1', 100), 'pc-2', '9', 200)
        );
        server.text = plus(null, 'srv-3', '5', 300);
        server.revision = 1;
        const accounts = [{ pcId: 'pc-1', remoteId: 'srv-1' }];
        const lists = lane(server, pc.page, accounts);
        await lists.run();
        expect(titles(server.text)).toEqual(['srv-3/5', 'srv-1/1']);
        expect(titles(pc.items.get(LISTS))).toEqual(['pc-2/9', 'pc-1/1']);
        // The server's title he cannot have here: sent once, told nothing.
        await lists.run();
        expect(server.sent()).toBe(1);
        expect(pc.events).toEqual([]);

        accounts.push({ pcId: 'pc-2', remoteId: 'srv-2' });
        await lists.run();
        expect(titles(server.text)).toEqual(['srv-3/5', 'srv-2/9', 'srv-1/1']);
        expect(titles(pc.items.get(LISTS))).toEqual(['pc-2/9', 'pc-1/1']);

        // Nothing moved on either side since: its title was there all along.
        accounts.push({ pcId: 'pc-3', remoteId: 'srv-3' });
        await lists.run();
        expect(titles(pc.items.get(LISTS))).toEqual([
            'pc-3/5',
            'pc-2/9',
            'pc-1/1',
        ]);
    });

    it('a gesture he makes while the server’s lists are on their way stays, and leaves with the next pass', async () => {
        const server = listsServer();
        server.text = plus(null, 'srv-1', '1', 100);
        server.revision = 1;
        const pc = fakePage();
        let made = false;
        pc.beforeScript((code) => {
            if (made || !code.includes('setItem')) return;
            made = true;
            pc.items.set(LISTS, plus(null, 'pc-1', '2', 200));
        });
        const lists = lane(server, pc.page);
        await lists.run();
        expect(titles(pc.items.get(LISTS))).toEqual(['pc-1/2', 'pc-1/1']);
        await lists.run();
        expect(titles(server.text)).toEqual(['srv-1/2', 'srv-1/1']);
    });

    it('asks nothing without a page, a server or a shared account; a refusal is logged, and the next pass starts over', async () => {
        const server = listsServer();
        const pc = fakePage();
        pc.items.set(LISTS, plus(null, 'pc-1', '1', 100));
        await lane(server, null).run();
        await lane(server, pc.page, []).run();
        await lane(server, pc.page, undefined, '').run();
        expect(server.requests).toEqual([]);

        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* silent */
        });
        try {
            const lists = lane(server, pc.page);
            server.status = 503;
            await lists.run();
            await flush();
            expect(warn.mock.calls).toEqual([
                ['[hosted-mirror] title lists: 503'],
            ]);
            server.status = 200;
            await lists.run();
            expect(titles(server.text)).toEqual(['srv-1/1']);
        } finally {
            warn.mockRestore();
        }
    });
});
