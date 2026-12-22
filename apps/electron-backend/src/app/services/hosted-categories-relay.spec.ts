import {
    HEARD_FRENCH_CHANGED_EVENT,
    HOSTED_MIRROR_HEADER,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_CATEGORY_REQUESTS_PATH,
    type AuroraCategoryRequest,
} from '@iptvnator/shared/interfaces/aurora-categories';
import {
    parseXtreamCategoryLanguageExceptions,
    serializeXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import { databaseWorkerClient } from './database-worker-client';
import {
    createCategoryRelay,
    workerCategoryRelay,
    workerCategoryRelayDb,
    writeCategoryRequest,
    type CategoryRelay,
    type CategoryRelayDb,
    type CategoryRelayDeps,
} from './hosted-categories-relay';

jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));

/**
 * 3R-TEL-CATEGORIES-GERER-F5 (Hugo, 8 Dec 2026: « je ne peux pas coche ce que
 * je veux dans les categories comme sur le pc » ; 19:17, « B »): the PC
 * writes what its phone hid or showed as its own dialog does, then its
 * screens and the phone's catalog read it again, then the phone hears.
 */

const SESSION = {
    apiUrl: 'http://127.0.0.1:4334/api',
    code: 'code-1',
    instanceId: 'server-1',
};
const REQUESTS_URL = `${SESSION.apiUrl}${AURORA_CATEGORY_REQUESTS_PATH}`;
let KEY: ReturnType<typeof xtreamCategoryLanguageExceptionsKey>;
beforeEach(() => {
    KEY = xtreamCategoryLanguageExceptionsKey('pc-1');
});

/** Three live categories: provider ids 101-103, the PC's 11-13. */
const ROWS = [
    { id: 11, xtream_id: 101 },
    { id: 12, xtream_id: 102 },
    { id: 13, xtream_id: 103 },
];

const ask = (
    over: Partial<AuroraCategoryRequest> = {}
): AuroraCategoryRequest => ({
    id: 'r1',
    account: 'remote-1',
    type: 'live',
    hide: [],
    show: [],
    ...over,
});

type Failing = 'hidden' | 'shown' | 'state' | 'read' | 'throw';

/** A fake base: every write in `events`, the app state in `state`. */
function fakeDb(events: string[], fail: { step?: Failing } = {}) {
    const state = new Map<string, string>();
    const db: CategoryRelayDb = {
        categories: async (pcId, type) => {
            events.push(`categories ${pcId} ${type}`);
            return ROWS;
        },
        visibility: async (ids, hidden) => {
            const step = hidden ? 'hidden' : 'shown';
            events.push(`${step} ${ids.join(',')}`);
            if (fail.step === 'throw') throw new Error('worker gone');
            return fail.step !== step;
        },
        readState: async (key) => {
            if (fail.step === 'read') throw new Error('unreadable');
            return state.get(key) ?? null;
        },
        writeState: async (key, value) => {
            events.push(`state ${value}`);
            if (fail.step === 'state') return false;
            state.set(key, value);
            return true;
        },
    };
    return { db, state };
}

const ACCOUNTS = async () => [{ pcId: 'pc-1', remoteId: 'remote-1' }];

describe('writeCategoryRequest', () => {
    it('writes the list shown by hand first, then hides, then shows, in the PC’s ids', async () => {
        const events: string[] = [];
        const { db, state } = fakeDb(events);
        // Another type's list stays; this type's is replaced.
        state.set(
            KEY,
            serializeXtreamCategoryLanguageExceptions([
                { categoryType: 'movies', xtreamId: 900 },
                { categoryType: 'live', xtreamId: 101 },
            ])
        );
        const log = jest.fn();

        const write = await writeCategoryRequest(
            { accounts: ACCOUNTS, db, log },
            ask({ hide: [101, 999], show: [102, 103], shownByHand: [103, 998] })
        );

        expect(write).toEqual({ pcId: 'pc-1', touched: true, ok: true });
        expect(events).toEqual([
            'categories pc-1 live',
            expect.stringMatching(/^state /),
            // 999 and 998 are gone from the provider: left out.
            'hidden 11',
            'shown 12,13',
        ]);
        expect(parseXtreamCategoryLanguageExceptions(state.get(KEY))).toEqual([
            { categoryType: 'movies', xtreamId: 900 },
            { categoryType: 'live', xtreamId: 103 },
        ]);
        expect(log).not.toHaveBeenCalled();
    });

    it('leaves the list shown by hand alone when the phone sends none', async () => {
        const events: string[] = [];
        const { db, state } = fakeDb(events);
        state.set(KEY, 'kept');

        const write = await writeCategoryRequest(
            { accounts: ACCOUNTS, db, log: jest.fn() },
            ask({ type: 'movies', hide: [102] })
        );

        expect(write).toEqual({ pcId: 'pc-1', touched: true, ok: true });
        expect(events).toEqual(['categories pc-1 movies', 'hidden 12']);
        expect(state.get(KEY)).toBe('kept');
    });

    it('an empty list shown by hand is written: none of this type stays shown', async () => {
        const events: string[] = [];
        const { db, state } = fakeDb(events);
        state.set(
            KEY,
            serializeXtreamCategoryLanguageExceptions([
                { categoryType: 'live', xtreamId: 101 },
            ])
        );

        const write = await writeCategoryRequest(
            { accounts: ACCOUNTS, db, log: jest.fn() },
            ask({ shownByHand: [] })
        );

        expect(write).toEqual({ pcId: 'pc-1', touched: true, ok: true });
        expect(parseXtreamCategoryLanguageExceptions(state.get(KEY))).toEqual(
            []
        );
    });

    it('an account the PC does not share writes nothing', async () => {
        const events: string[] = [];
        const { db } = fakeDb(events);

        expect(
            await writeCategoryRequest(
                { accounts: ACCOUNTS, db, log: jest.fn() },
                ask({ account: 'someone-else', hide: [101] })
            )
        ).toBeNull();
        expect(events).toEqual([]);
    });

    it('only ids gone from the provider: nothing written, nothing to read again, done', async () => {
        const events: string[] = [];
        const { db } = fakeDb(events);

        expect(
            await writeCategoryRequest(
                { accounts: ACCOUNTS, db, log: jest.fn() },
                ask({ hide: [999], show: [998] })
            )
        ).toEqual({ pcId: 'pc-1', touched: false, ok: true });
        expect(events).toEqual(['categories pc-1 live']);
    });

    it.each<[Failing, string[], string[]]>([
        [
            'state',
            ['categories pc-1 live', 'state '],
            ['r1: shown by hand not written'],
        ],
        [
            'read',
            ['categories pc-1 live'],
            ['shown by hand: unreadable', 'r1: shown by hand not written'],
        ],
        [
            'hidden',
            ['categories pc-1 live', 'state ', 'hidden 11'],
            ['r1: hidden not written'],
        ],
        [
            'shown',
            ['categories pc-1 live', 'state ', 'hidden 11', 'shown 12'],
            ['r1: shown not written'],
        ],
        [
            'throw',
            ['categories pc-1 live', 'state ', 'hidden 11'],
            ['hidden: worker gone', 'r1: hidden not written'],
        ],
    ])(
        'a step that fails (%s) stops the next ones, said, and the request is not done',
        async (step, written, said) => {
            const events: string[] = [];
            const { db } = fakeDb(events, { step });
            const log = jest.fn();

            const write = await writeCategoryRequest(
                { accounts: ACCOUNTS, db, log },
                ask({ hide: [101], show: [102], shownByHand: [] })
            );

            expect(write).toEqual({ pcId: 'pc-1', touched: true, ok: false });
            expect(events).toEqual(written);
            // Which step, and why: the PC's log says what was not written.
            expect(log.mock.calls).toEqual(
                said.map((line) => [`[hosted-categories] ${line}`])
            );
        }
    );
});

interface Sent {
    readonly url: string;
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body?: unknown;
}

/** A fake server: the requests waiting, what the PC sent, in order. */
function fakeServer(events: string[]) {
    const sent: Sent[] = [];
    const server = {
        waiting: [] as unknown[],
        listStatus: 200,
        sent,
        fetch: jest.fn(
            async (url: string | URL | Request, init?: RequestInit) => {
                const method = init?.method ?? 'GET';
                const body =
                    typeof init?.body === 'string'
                        ? (JSON.parse(init.body) as unknown)
                        : undefined;
                sent.push({
                    url: String(url),
                    method,
                    headers: init?.headers as Record<string, string>,
                    body,
                });
                if (method === 'GET') {
                    events.push('take');
                    if (server.listStatus !== 200)
                        return new Response('{}', {
                            status: server.listStatus,
                        });
                    const requests = server.waiting.splice(0);
                    return new Response(JSON.stringify({ requests }), {
                        status: 200,
                    });
                }
                events.push(
                    `answer ${String(url).split('/').pop()} ${JSON.stringify(body)}`
                );
                return new Response(null, { status: 204 });
            }
        ),
    };
    return server;
}

/** Until the pass reaches the point the test holds. */
async function until(reached: () => boolean) {
    for (let turn = 0; turn < 200 && !reached(); turn++)
        await new Promise((resolve) => setImmediate(resolve));
    expect(reached()).toBe(true);
}

const relays: CategoryRelay[] = [];
afterEach(() => {
    for (const relay of relays.splice(0)) relay.stop();
    jest.clearAllMocks();
});

function setup(
    fail: { step?: Failing } = {},
    session: CategoryRelayDeps['session'] = () => SESSION
) {
    const events: string[] = [];
    const { db } = fakeDb(events, fail);
    const server = fakeServer(events);
    const deps: CategoryRelayDeps = {
        session,
        accounts: ACCOUNTS,
        db,
        tellScreens: jest.fn(() => {
            events.push('screens');
        }),
        putCatalog: jest.fn(async (pcId: string, type: string) => {
            events.push(`catalog ${pcId} ${type}`);
        }),
        log: jest.fn(),
        fetch: server.fetch as unknown as typeof fetch,
    };
    const relay = createCategoryRelay(deps);
    relays.push(relay);
    return { events, server, deps, relay };
}

describe('createCategoryRelay', () => {
    it('takes a request, writes it, the screens and the catalog read it again, then the phone hears done', async () => {
        const { events, server, relay } = setup();
        server.waiting.push(ask({ id: 'r-1', type: 'movies', hide: [101] }));

        await relay.refresh();

        expect(events).toEqual([
            'take',
            'categories pc-1 movies',
            'hidden 11',
            'screens',
            // The phone's catalog of films: « movies » is « movie » there.
            'catalog pc-1 movie',
            'answer r-1 {"ok":true}',
        ]);
        expect(server.sent.map((sent) => [sent.method, sent.url])).toEqual([
            ['GET', REQUESTS_URL],
            ['PUT', `${REQUESTS_URL}/r-1`],
        ]);
        for (const sent of server.sent)
            expect(sent.headers).toEqual(
                expect.objectContaining({
                    Authorization: 'Bearer code-1',
                    'x-iptvnator-instance-id': 'server-1',
                    [HOSTED_MIRROR_HEADER]: '1',
                    // Without it the server reads no answer (Express 5).
                    'Content-Type': 'application/json',
                })
            );
        // Never led elsewhere, never waiting forever.
        for (const [, init] of server.fetch.mock.calls)
            expect(init).toEqual(
                expect.objectContaining({
                    redirect: 'error',
                    signal: expect.any(AbortSignal),
                })
            );
    });

    it('several requests: in the order asked, each answered after its own catalog', async () => {
        const { events, server, relay } = setup();
        server.waiting.push(
            ask({ id: 'a', hide: [101] }),
            ask({ id: 'b', show: [101] })
        );

        await relay.refresh();

        expect(events).toEqual([
            'take',
            'categories pc-1 live',
            'hidden 11',
            'screens',
            'catalog pc-1 live',
            'answer a {"ok":true}',
            'categories pc-1 live',
            'shown 11',
            'screens',
            'catalog pc-1 live',
            'answer b {"ok":true}',
        ]);
    });

    it('an account the PC does not share: answered not done, nothing read again', async () => {
        const { events, server, relay } = setup();
        server.waiting.push(ask({ account: 'someone-else', hide: [101] }));

        await relay.refresh();

        expect(events).toEqual(['take', 'answer r1 {"ok":false}']);
    });

    it('a write that fails half-way: the screens and the catalog still read it again, the phone hears not done', async () => {
        const { events, server, relay, deps } = setup({ step: 'shown' });
        server.waiting.push(ask({ hide: [101], show: [102] }));

        await relay.refresh();

        expect(events).toEqual([
            'take',
            'categories pc-1 live',
            'hidden 11',
            'shown 12',
            'screens',
            'catalog pc-1 live',
            'answer r1 {"ok":false}',
        ]);
        expect(deps.log).toHaveBeenCalled();
    });

    it('nothing to write: done at once, nothing read again', async () => {
        const { events, server, relay } = setup();
        server.waiting.push(ask({ hide: [999] }));

        await relay.refresh();

        expect(events).toEqual([
            'take',
            'categories pc-1 live',
            'answer r1 {"ok":true}',
        ]);
    });

    it('a request the server should not have kept is left out, the others answered', async () => {
        const { events, server, relay } = setup();
        server.waiting.push(
            { id: 'bad', account: '', type: 'live', hide: [], show: [] },
            'not a request',
            ask({ id: 'good', hide: [101] })
        );

        await relay.refresh();

        expect(events.filter((event) => event.startsWith('answer'))).toEqual([
            'answer good {"ok":true}',
        ]);
    });

    it('screens that throw and a catalog that fails do not stop the answer', async () => {
        const { events, server, relay, deps } = setup();
        jest.mocked(deps.tellScreens).mockImplementation(() => {
            throw new Error('window gone');
        });
        jest.mocked(deps.putCatalog).mockRejectedValue(new Error('offline'));
        server.waiting.push(ask({ hide: [101] }));

        await expect(relay.refresh()).resolves.toBeUndefined();

        expect(events).toContain('answer r1 {"ok":true}');
        expect(jest.mocked(deps.log).mock.calls).toEqual([
            ['[hosted-categories] screens: window gone'],
            ['[hosted-categories] catalog: offline'],
        ]);
    });

    it('a list without its requests: nothing written nor answered, nothing said', async () => {
        for (const body of [null, {}, { requests: 'r1' }]) {
            const { events, server, relay, deps } = setup();
            server.fetch.mockImplementation(
                async () => new Response(JSON.stringify(body), { status: 200 })
            );

            await relay.refresh();

            expect(server.fetch).toHaveBeenCalledTimes(1);
            expect(events).toEqual([]);
            expect(deps.log).not.toHaveBeenCalled();
        }
    });

    it('a request that cannot be written at all (the accounts unreadable): said, the phone hears not done', async () => {
        const { events, server, relay, deps } = setup();
        jest.spyOn(deps, 'accounts').mockRejectedValue(new Error('store gone'));
        server.waiting.push(ask({ hide: [101] }));

        await relay.refresh();

        expect(events).toEqual(['take', 'answer r1 {"ok":false}']);
        expect(jest.mocked(deps.log).mock.calls).toEqual([
            ['[hosted-categories] r1: store gone'],
        ]);
    });

    it('stopped while writing: the PC’s screens still read its base again, nothing put nor answered', async () => {
        const { events, server, relay, deps } = setup();
        const visibility = deps.db.visibility;
        jest.spyOn(deps.db, 'visibility').mockImplementation(
            async (ids, hidden) => {
                relay.stop();
                return visibility(ids, hidden);
            }
        );
        server.waiting.push(
            ask({ id: 'a', hide: [101] }),
            ask({ id: 'b', show: [101] })
        );

        await relay.refresh();

        // The base did change: the PC's screens must not show the old list.
        expect(events).toEqual([
            'take',
            'categories pc-1 live',
            'hidden 11',
            'screens',
        ]);
        expect(deps.putCatalog).not.toHaveBeenCalled();
    });

    it('stopped while the phone hears one: the next is neither written nor answered', async () => {
        const { events, server, relay } = setup();
        const serve = server.fetch.getMockImplementation();
        if (!serve) throw new Error('The fake server has no fetch');
        server.fetch.mockImplementation(async (url, init) => {
            if (init?.method === 'PUT') relay.stop();
            return serve(url, init);
        });
        server.waiting.push(
            ask({ id: 'a', hide: [101] }),
            ask({ id: 'b', show: [101] })
        );

        await relay.refresh();

        expect(events.filter((event) => event.startsWith('answer'))).toEqual([
            'answer a {"ok":true}',
        ]);
        expect(events).not.toContain('shown 11');
    });

    it('asked again, then stopped: no other pass', async () => {
        const { events, server, relay, deps } = setup();
        let release!: () => void;
        jest.mocked(deps.putCatalog).mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        server.waiting.push(ask({ id: 'a', hide: [101] }));

        const pass = relay.refresh();
        await until(() => release !== undefined);
        server.waiting.push(ask({ id: 'b', show: [101] }));
        void relay.refresh();
        relay.stop();
        release();
        await pass;

        expect(events.filter((event) => event === 'take')).toHaveLength(1);
    });

    it('asked again during a pass: one more pass takes what came meanwhile', async () => {
        const { events, server, relay, deps } = setup();
        let release!: () => void;
        jest.mocked(deps.putCatalog).mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        server.waiting.push(ask({ id: 'a', hide: [101] }));

        const first = relay.refresh();
        await until(() => release !== undefined);
        // The phone asks again while the first is being put.
        server.waiting.push(ask({ id: 'b', show: [101] }));
        const second = relay.refresh();
        expect(second).toBe(first);
        release();
        await first;

        expect(events.filter((event) => event.startsWith('answer'))).toEqual([
            'answer a {"ok":true}',
            'answer b {"ok":true}',
        ]);
        expect(events.filter((event) => event === 'take')).toHaveLength(2);
    });

    it('stopped during a pass: nothing more written nor answered', async () => {
        const { events, server, relay, deps } = setup();
        let release!: () => void;
        jest.mocked(deps.putCatalog).mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        server.waiting.push(
            ask({ id: 'a', hide: [101] }),
            ask({ id: 'b', show: [101] })
        );

        const pass = relay.refresh();
        await until(() => release !== undefined);
        relay.stop();
        release();
        await pass;

        expect(events.some((event) => event.startsWith('answer'))).toBe(false);
        expect(events).not.toContain('shown 11');
    });

    it('no server, or one without its instance: nothing asked', async () => {
        for (const session of [
            () => undefined,
            () => null,
            () => ({ ...SESSION, instanceId: null }),
        ]) {
            const { server, relay, deps } = setup({}, session);
            await relay.refresh();
            expect(server.fetch).not.toHaveBeenCalled();
            // Not a failure: nothing said.
            expect(deps.log).not.toHaveBeenCalled();
        }
    });

    it('the server refuses the list: said, nothing thrown, the next ask works', async () => {
        const { events, server, relay, deps } = setup();
        server.listStatus = 503;

        await expect(relay.refresh()).resolves.toBeUndefined();
        expect(deps.log).toHaveBeenCalledWith(expect.stringContaining('503'));

        server.listStatus = 200;
        server.waiting.push(ask({ hide: [101] }));
        await relay.refresh();
        expect(events).toContain('answer r1 {"ok":true}');
    });

    it('an answer the server refuses is said', async () => {
        const { server, relay, deps } = setup();
        server.fetch.mockImplementation(async (_url, init) =>
            init?.method === 'PUT'
                ? new Response(null, { status: 404 })
                : new Response(JSON.stringify({ requests: [ask()] }), {
                      status: 200,
                  })
        );

        await relay.refresh();

        expect(deps.log).toHaveBeenCalledWith(
            expect.stringContaining('answer r1: 404')
        );
    });
});

describe('workerCategoryRelay', () => {
    it('the PC’s relay: its worker’s base, its page told on the channel of the other PC’s changes, its log', async () => {
        const request = jest.mocked(databaseWorkerClient.request);
        request
            .mockResolvedValueOnce(ROWS)
            .mockResolvedValueOnce({ success: true })
            .mockResolvedValueOnce(ROWS)
            .mockResolvedValueOnce({ success: true });
        const events: string[] = [];
        const server = fakeServer(events);
        const page = { send: jest.fn() };
        const putCatalog = jest.fn(async () => undefined);
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const relay = workerCategoryRelay({
            session: () => SESSION,
            accounts: ACCOUNTS,
            page: () => page,
            putCatalog,
            fetch: server.fetch as unknown as typeof fetch,
        });
        relays.push(relay);
        server.waiting.push(ask({ id: 'r-9', type: 'series', hide: [102] }));

        await relay.refresh();

        expect(request.mock.calls).toEqual([
            ['DB_GET_ALL_CATEGORIES', { playlistId: 'pc-1', type: 'series' }],
            [
                'DB_UPDATE_CATEGORY_VISIBILITY',
                { categoryIds: [12], hidden: true, explicit: true },
            ],
        ]);
        expect(page.send).toHaveBeenCalledTimes(1);
        expect(page.send).toHaveBeenCalledWith(HEARD_FRENCH_CHANGED_EVENT);
        expect(putCatalog).toHaveBeenCalledWith('pc-1', 'series');
        expect(events).toEqual(['take', 'answer r-9 {"ok":true}']);
        expect(warn).not.toHaveBeenCalled();

        // The page gone: nothing to tell, the phone still hears done; a
        // refused list is said in the console.
        server.waiting.push(ask({ id: 'r-10', hide: [101] }));
        const gone = workerCategoryRelay({
            session: () => SESSION,
            accounts: ACCOUNTS,
            page: () => null,
            putCatalog,
            fetch: server.fetch as unknown as typeof fetch,
        });
        relays.push(gone);
        await gone.refresh();
        expect(events.slice(2)).toEqual(['take', 'answer r-10 {"ok":true}']);
        expect(warn).not.toHaveBeenCalled();
        server.listStatus = 500;
        await gone.refresh();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('[hosted-categories]')
        );
        warn.mockRestore();
    });
});

describe('workerCategoryRelayDb', () => {
    const request = jest.mocked(databaseWorkerClient.request);

    it('reads and writes on the channels the PC’s dialog uses', async () => {
        request.mockResolvedValueOnce(ROWS);
        await expect(
            workerCategoryRelayDb.categories('pc-1', 'series')
        ).resolves.toBe(ROWS);
        expect(request).toHaveBeenLastCalledWith('DB_GET_ALL_CATEGORIES', {
            playlistId: 'pc-1',
            type: 'series',
        });

        request.mockResolvedValueOnce({ success: true });
        await expect(
            workerCategoryRelayDb.visibility([11, 12], true)
        ).resolves.toBe(true);
        // Explicit, as the dialog: the other PC hears it as a choice.
        expect(request).toHaveBeenLastCalledWith(
            'DB_UPDATE_CATEGORY_VISIBILITY',
            { categoryIds: [11, 12], hidden: true, explicit: true }
        );

        request.mockResolvedValueOnce('saved');
        await expect(workerCategoryRelayDb.readState(KEY)).resolves.toBe(
            'saved'
        );
        expect(request).toHaveBeenLastCalledWith('DB_GET_APP_STATE', {
            key: KEY,
        });

        request.mockResolvedValueOnce({ success: true });
        await expect(
            workerCategoryRelayDb.writeState(KEY, 'value')
        ).resolves.toBe(true);
        expect(request).toHaveBeenLastCalledWith('DB_SET_APP_STATE', {
            key: KEY,
            value: 'value',
        });
    });

    it.each([{ success: false }, {}, null, undefined, 'yes', true])(
        'a write the worker does not confirm (%p) is not written',
        async (answer) => {
            request.mockResolvedValue(answer);
            await expect(
                workerCategoryRelayDb.visibility([11], false)
            ).resolves.toBe(false);
            await expect(
                workerCategoryRelayDb.writeState(KEY, '')
            ).resolves.toBe(false);
        }
    );
});
