import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
    AURORA_CATALOG_COUNT_HEADER,
    HOSTED_MIRROR_HEADER,
    parseAuroraCatalog,
    type AuroraCatalog,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import {
    signalCatalogChanged,
    signalCatalogImported,
} from './catalog-imported-signal';
import { databaseWorkerClient } from './database-worker-client';
import { playlists, sharedXtreamAccounts } from './hosted-mirror-accounts';
import {
    CATALOG_RECHECK_MS,
    createCatalogPush,
    hostedCatalogPush,
    type CatalogAccount,
    type CatalogPush,
    type CatalogPushSession,
} from './hosted-catalog-push';

jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('./hosted-mirror-accounts', () => ({
    playlists: jest.fn(),
    sharedXtreamAccounts: jest.fn(),
}));

const SESSION = {
    apiUrl: 'http://127.0.0.1:4334/api',
    code: 'code-1',
    instanceId: 'server-1',
};
const ACCOUNT: CatalogAccount = {
    pcId: 'pc-1',
    remoteId: 'remote 1',
    types: ['movie', 'live', 'series'],
};
const MOVIE_URL =
    'http://127.0.0.1:4334/api/v1/aurora/catalog/remote%201/movie';

/** More rows than one slice: the pieces must join into one JSON. */
const movieRows = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        category_id: 7,
        title: `Film ${index + 1} « été »`,
        xtream_id: 5000 + index,
        type: 'movie',
        poster_url: null,
    }));

interface Sent {
    readonly url: string;
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body?: Buffer;
}

const pushes: CatalogPush[] = [];
afterEach(() => {
    for (const push of pushes.splice(0)) push.stop();
    jest.restoreAllMocks();
});

/** A fake base and a fake server that keeps what the PC puts, by URL. */
function setup() {
    const base = {
        statuses: {
            movie: 'completed',
            live: 'idle',
            series: 'importing',
        } as Record<AuroraCatalogType, string>,
        categories: {
            movie: [{ id: 7, category_name: 'Films', type: 'movies' }],
            live: [],
            series: [],
        } as Record<AuroraCatalogType, unknown[]>,
        rows: { movie: movieRows(4_500), live: [], series: [] } as Record<
            AuroraCatalogType,
            unknown[]
        >,
    };
    const held = new Map<string, string>();
    const sent: Sent[] = [];
    const fake = {
        session: SESSION as CatalogPushSession | undefined,
        accounts: [ACCOUNT] as readonly CatalogAccount[],
        time: 1_000_000,
        fails: 0,
        putStatus: 204,
    };
    const fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
        if (fake.fails > 0) {
            fake.fails--;
            throw new TypeError('fetch failed');
        }
        const headers = init.headers as Record<string, string>;
        const method = init.method ?? 'GET';
        const body = init.body
            ? Buffer.from(init.body as Uint8Array)
            : undefined;
        sent.push({ url, method, headers, body });
        if (method === 'HEAD') {
            const version = held.get(url);
            if (!version) return new Response(null, { status: 404 });
            return new Response(null, {
                status: headers['If-None-Match'] === `"${version}"` ? 304 : 200,
            });
        }
        if (fake.putStatus !== 204)
            return new Response('{"error":"unknown_account"}', {
                status: fake.putStatus,
            });
        const catalog = parseAuroraCatalog(
            JSON.parse(gunzipSync(body ?? Buffer.alloc(0)).toString('utf8'))
        );
        if (catalog) held.set(url, catalog.version);
        return new Response(null, { status: 204 });
    });
    const db = {
        importStatus: jest.fn(
            async (_pcId: string, type: AuroraCatalogType) =>
                base.statuses[type]
        ),
        categories: jest.fn(
            async (_pcId: string, type: AuroraCatalogType) =>
                base.categories[type]
        ),
        content: jest.fn(
            async (_pcId: string, type: AuroraCatalogType) => base.rows[type]
        ),
    };
    const accounts = jest.fn(async () => fake.accounts);
    const log = jest.fn();
    // A long wait by default: no timer pass in the middle of a test.
    const make = (waitMs = 60_000) => {
        const push = createCatalogPush({
            session: () => fake.session,
            accounts,
            db,
            log,
            fetch: fetch as unknown as typeof globalThis.fetch,
            now: () => fake.time,
            waitMs,
        });
        pushes.push(push);
        return push;
    };
    const puts = () => sent.filter((one) => one.method === 'PUT');
    const catalogOf = (one: Sent): AuroraCatalog | null =>
        parseAuroraCatalog(
            JSON.parse(gunzipSync(one.body ?? Buffer.alloc(0)).toString('utf8'))
        );
    return {
        base,
        held,
        sent,
        fake,
        fetch,
        db,
        accounts,
        log,
        make,
        puts,
        catalogOf,
    };
}

const turns = async (count = 5) => {
    for (let index = 0; index < count; index++)
        await new Promise((resolve) => setImmediate(resolve));
};

describe('hosted catalog push (3R-TEL-CATALOGUE)', () => {
    it('puts once, for the completed movies only, the gzip of the catalog the base gives', async () => {
        const t = setup();
        await t.make().run();

        expect(t.sent.map((one) => [one.method, one.url])).toEqual([
            ['HEAD', MOVIE_URL],
            ['PUT', MOVIE_URL],
        ]);
        const [put] = t.puts();
        expect(put.headers).toMatchObject({
            Authorization: 'Bearer code-1',
            'x-iptvnator-instance-id': 'server-1',
            [HOSTED_MIRROR_HEADER]: '1',
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
        });
        // The version opens the JSON: the server reads it there.
        expect(
            gunzipSync(put.body ?? Buffer.alloc(0)).toString('utf8')
        ).toMatch(/^\{"version":"[0-9a-f]{40}","type":"movie",/);
        expect(t.catalogOf(put)).toEqual({
            version: expect.stringMatching(/^[0-9a-f]{40}$/),
            type: 'movie',
            categories: t.base.categories.movie,
            items: t.base.rows.movie,
        });
        // The series import is not done, the live one neither: not read.
        expect(t.db.content.mock.calls).toEqual([['pc-1', 'movie']]);
        expect(t.log).not.toHaveBeenCalled();
    });

    it('puts nothing again while nothing changed, and reads the base again only after 6 h', async () => {
        const t = setup();
        const push = t.make();
        await push.run();
        await push.run();
        expect(t.puts()).toHaveLength(1);
        expect(t.sent).toHaveLength(2);
        expect(t.db.content).toHaveBeenCalledTimes(1);

        // A signal with nothing changed: the base read, nothing sent.
        push.changed();
        await push.run();
        expect(t.db.content).toHaveBeenCalledTimes(2);
        expect(t.sent).toHaveLength(2);

        // 6 h later: read again, the server asked, nothing put.
        t.fake.time += CATALOG_RECHECK_MS;
        await push.run();
        expect(t.db.content).toHaveBeenCalledTimes(3);
        expect(t.sent.map((one) => one.method)).toEqual([
            'HEAD',
            'PUT',
            'HEAD',
        ]);
        expect(t.puts()).toHaveLength(1);

        // The app restarted: the server holds this version, nothing put.
        await t.make().run();
        expect(t.sent.map((one) => one.method)).toEqual([
            'HEAD',
            'PUT',
            'HEAD',
            'HEAD',
        ]);
    });

    it('puts a changed catalog again, under a new version', async () => {
        const t = setup();
        const push = t.make();
        await push.run();
        const first = t.catalogOf(t.puts()[0]);

        t.base.rows.movie = [
            ...t.base.rows.movie.slice(0, 2_000),
            { id: 9999, category_id: 7, title: 'Neuf', xtream_id: 1 },
        ];
        push.changed();
        await push.run();
        expect(t.puts()).toHaveLength(2);
        const second = t.catalogOf(t.puts()[1]);
        expect(second?.version).not.toBe(first?.version);
        expect(second?.items).toEqual(t.base.rows.movie);

        // One value of one row is enough.
        t.base.rows.movie = t.base.rows.movie.map((row, index) =>
            index === 0 ? { ...(row as object), title: 'Renommé' } : row
        );
        push.changed();
        await push.run();
        expect(t.puts()).toHaveLength(3);
        expect(t.catalogOf(t.puts()[2])?.version).not.toBe(second?.version);
    });

    it('throws nothing with no server or a fetch that rejects, and the next pass tries again', async () => {
        const t = setup();
        const push = t.make();

        t.fake.session = undefined;
        await expect(push.run()).resolves.toBeUndefined();
        t.fake.session = { ...SESSION, instanceId: undefined };
        await expect(push.run()).resolves.toBeUndefined();
        expect(t.sent).toHaveLength(0);
        expect(t.db.content).not.toHaveBeenCalled();

        t.fake.session = SESSION;
        t.fake.fails = 1;
        await expect(push.run()).resolves.toBeUndefined();
        expect(t.puts()).toHaveLength(0);
        expect(t.log).toHaveBeenCalledWith(
            expect.stringContaining(
                '[hosted-catalog] movie of pc-1: fetch failed'
            )
        );
        await push.run();
        expect(t.puts()).toHaveLength(1);

        // Failing again and again: 1 min, then 2, between two tries.
        t.base.rows.movie = movieRows(3);
        push.changed();
        t.fake.fails = 2;
        await push.run();
        await push.run();
        expect(t.fetch).toHaveBeenCalledTimes(5);
        await push.run();
        expect(t.fetch).toHaveBeenCalledTimes(5);
        t.fake.time += 60_000;
        await push.run();
        expect(t.puts()).toHaveLength(2);
        expect(t.catalogOf(t.puts()[1])?.items).toEqual(movieRows(3));

        // The accounts unreadable: logged, nothing thrown.
        t.accounts.mockRejectedValueOnce(new Error('worker gone'));
        push.changed();
        await expect(push.run()).resolves.toBeUndefined();
        expect(t.log).toHaveBeenCalledWith('[hosted-catalog] worker gone');
    });

    it('logs an account the server refuses, and forgets it once the PC drops it', async () => {
        const t = setup();
        const push = t.make();
        t.fake.putStatus = 404;
        await push.run();
        expect(t.log).toHaveBeenCalledWith(
            expect.stringContaining('the server answered 404 to PUT')
        );
        t.fake.accounts = [];
        const before = t.sent.length;
        t.fake.time += 24 * 60 * 60 * 1000;
        await push.run();
        expect(t.sent).toHaveLength(before);
        expect(t.db.importStatus).toHaveBeenCalledTimes(3);
    });

    it('runs one pass at a time: asked during a pass, it runs once after it', async () => {
        const t = setup();
        const push = t.make();
        let release: () => void = () => undefined;
        let active = 0;
        let most = 0;
        t.db.content.mockImplementationOnce(async (_pcId, type) => {
            active++;
            most = Math.max(most, active);
            await new Promise<void>((resolve) => {
                release = () => resolve();
            });
            active--;
            return t.base.rows[type];
        });

        const first = push.run();
        await turns();
        expect(t.db.content).toHaveBeenCalledTimes(1);
        const second = push.run();
        const third = push.run();
        expect(second).toBe(first);
        expect(third).toBe(first);
        await turns();
        expect(t.accounts).toHaveBeenCalledTimes(1);

        release();
        await Promise.all([first, second, third]);
        expect(most).toBe(1);
        // The two calls made one pass more, which found nothing to do.
        expect(t.accounts).toHaveBeenCalledTimes(2);
        expect(t.puts()).toHaveLength(1);
    });

    it('makes one pass of a burst of schedules, and stop drops a pass in flight', async () => {
        const t = setup();
        const push = t.make(5);
        push.schedule();
        push.schedule();
        push.changed();
        await new Promise((resolve) => setTimeout(resolve, 40));
        await push.idle();
        expect(t.accounts).toHaveBeenCalledTimes(1);
        expect(t.puts()).toHaveLength(1);

        let release: () => void = () => undefined;
        t.base.rows.movie = movieRows(2);
        t.db.content.mockImplementationOnce(async (_pcId, type) => {
            await new Promise<void>((resolve) => {
                release = () => resolve();
            });
            return t.base.rows[type];
        });
        push.changed();
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(t.db.content).toHaveBeenCalledTimes(2);
        push.stop();
        release();
        await push.idle();
        expect(t.sent).toHaveLength(2);

        // Started again: nothing remembered, the new catalog put.
        await push.run();
        expect(t.puts()).toHaveLength(2);
        expect(t.catalogOf(t.puts()[1])?.items).toEqual(movieRows(2));
    });

    // 3R-TEL-CATEGORIES-GERER-F5: a category hidden from the phone puts its
    // catalog at once, and only it; the phone waits for that put alone.
    it('refresh reads and puts the one catalog asked, now, and leaves the others', async () => {
        const t = setup();
        t.base.statuses.series = 'completed';
        t.base.rows.series = [{ id: 90, category_id: 3, title: 'Série' }];
        const push = t.make();
        await push.run();
        expect(t.puts()).toHaveLength(2);
        const reads = t.db.content.mock.calls.length;

        // The movies changed in the base (a category hidden): put again.
        t.base.categories.movie = [
            { id: 7, category_name: 'Films', type: 'movies', hidden: true },
        ];
        await push.refresh('pc-1', 'movie');
        expect(t.db.content.mock.calls.slice(reads)).toEqual([
            ['pc-1', 'movie'],
        ]);
        expect(t.puts()).toHaveLength(3);
        expect(t.puts()[2].url).toBe(MOVIE_URL);
        expect(t.catalogOf(t.puts()[2])?.categories).toEqual(
            t.base.categories.movie
        );

        // Asked again with nothing changed: read, nothing put.
        await push.refresh('pc-1', 'movie');
        expect(t.db.content).toHaveBeenCalledTimes(reads + 2);
        expect(t.puts()).toHaveLength(3);
        // A plain pass after it reads nothing: each is as the server holds.
        await push.run();
        expect(t.db.content).toHaveBeenCalledTimes(reads + 2);
    });

    it('refresh during a pass that already read it: the pass after reads it again', async () => {
        const t = setup();
        const push = t.make();
        await push.run();
        let release = () => undefined as void;
        t.db.content.mockImplementationOnce(async (_pcId, type) => {
            // Read before the change: the old rows.
            const rows = t.base.rows[type];
            await new Promise<void>((resolve) => {
                release = () => resolve();
            });
            return rows;
        });
        // A pass reads the movies (the old base)…
        push.changed();
        const first = push.run();
        await turns();
        expect(t.db.content).toHaveBeenCalledTimes(2);
        // …the phone's change is written meanwhile, its refresh asked.
        t.base.rows.movie = movieRows(3);
        const asked = push.refresh('pc-1', 'movie');
        release();
        await Promise.all([first, asked]);
        // The refresh resolves only once the new catalog is put.
        expect(t.catalogOf(t.puts()[t.puts().length - 1])?.items).toEqual(
            movieRows(3)
        );
    });

    it('refresh tries a failed catalog at once, without its wait', async () => {
        const t = setup();
        const push = t.make();
        t.fake.fails = 2;
        await push.run();
        await push.run();
        expect(t.puts()).toHaveLength(0);
        // Two failures: the next plain pass waits a minute…
        await push.run();
        expect(t.puts()).toHaveLength(0);
        // …the phone's refresh does not.
        await push.refresh('pc-1', 'movie');
        expect(t.puts()).toHaveLength(1);
    });

    it('refresh with no server, or after a stop, puts nothing and never throws', async () => {
        const t = setup();
        t.fake.session = undefined;
        const push = t.make();
        await expect(push.refresh('pc-1', 'movie')).resolves.toBeUndefined();
        expect(t.sent).toHaveLength(0);
        t.fake.session = SESSION;
        push.stop();
        // Asked before a stop: forgotten with the rest.
        await push.run();
        expect(t.puts()).toHaveLength(1);
    });

    it('reads the base on the worker channels the screens use, and a catalog imported reads it again', async () => {
        jest.mocked(sharedXtreamAccounts).mockResolvedValue([
            { pcId: 'pc-1', remoteId: 'remote-1' },
        ]);
        jest.mocked(playlists).mockResolvedValue([
            { _id: 'pc-1', xtreamContentTypes: ['movie', 'series'] },
        ] as unknown as Awaited<ReturnType<typeof playlists>>);
        const request = jest.mocked(databaseWorkerClient.request);
        request.mockImplementation(async (operation, payload) => {
            if (operation === 'DB_GET_APP_STATE') return 'completed';
            if (operation === 'DB_GET_CATEGORIES') return [{ id: 1, payload }];
            if (operation === 'DB_GET_CONTENT') return [{ id: 2, payload }];
            return null;
        });
        const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(
            async (_url, init) =>
                new Response(null, {
                    status: init?.method === 'HEAD' ? 404 : 204,
                })
        );
        const push = hostedCatalogPush(() => SESSION);
        pushes.push(push);
        await push.run();

        expect(
            request.mock.calls.map(([operation, payload]) => [
                operation,
                payload,
            ])
        ).toEqual([
            ['DB_GET_APP_STATE', { key: 'xtream-import-status:pc-1:movie' }],
            // 3R-DIRECT-FR-TOUJOURS-F5: every row, marked, whatever the
            // PC's « French only » — the phone lists them under its own.
            [
                'DB_GET_CATEGORIES',
                { playlistId: 'pc-1', type: 'movies', languageMarks: true },
            ],
            [
                'DB_GET_CONTENT',
                { playlistId: 'pc-1', type: 'movie', languageMarks: true },
            ],
            ['DB_GET_APP_STATE', { key: 'xtream-import-status:pc-1:series' }],
            [
                'DB_GET_CATEGORIES',
                { playlistId: 'pc-1', type: 'series', languageMarks: true },
            ],
            [
                'DB_GET_CONTENT',
                { playlistId: 'pc-1', type: 'series', languageMarks: true },
            ],
        ]);
        expect(
            fetch.mock.calls.map(([url, init]) => [String(url), init?.method])
        ).toEqual([
            [`${SESSION.apiUrl}/v1/aurora/catalog/remote-1/movie`, 'HEAD'],
            [`${SESSION.apiUrl}/v1/aurora/catalog/remote-1/movie`, 'PUT'],
            [`${SESSION.apiUrl}/v1/aurora/catalog/remote-1/series`, 'HEAD'],
            [`${SESSION.apiUrl}/v1/aurora/catalog/remote-1/series`, 'PUT'],
        ]);

        request.mockClear();
        await push.run();
        expect(
            request.mock.calls.filter(
                ([operation]) => operation === 'DB_GET_CONTENT'
            )
        ).toHaveLength(0);
        signalCatalogImported();
        await push.run();
        expect(
            request.mock.calls.filter(
                ([operation]) => operation === 'DB_GET_CONTENT'
            )
        ).toHaveLength(2);

        // Any other change of a catalog (the live channels, a title gone)
        // reads it again too.
        request.mockClear();
        await push.run();
        signalCatalogChanged();
        await push.run();
        expect(
            request.mock.calls.filter(
                ([operation]) => operation === 'DB_GET_CONTENT'
            )
        ).toHaveLength(2);
    });
});

describe('the count the phone shows in Comptes (T-TEL-COMPTES-CATALOGUE)', () => {
    it('opens the JSON on the count of its rows, right after the type, the version computed as before', async () => {
        const t = setup();
        t.base.rows.movie = movieRows(3);
        await t.make().run();

        const [put] = t.puts();
        const opening = gunzipSync(put.body ?? Buffer.alloc(0)).toString(
            'utf8'
        );
        expect(opening).toMatch(
            /^\{"version":"[^"]+","type":"movie","count":3,"categories":/
        );
        // The version: the type, the categories, then the rows — no count.
        const head = JSON.stringify(t.base.categories.movie);
        const rows = JSON.stringify(t.base.rows.movie).slice(1, -1);
        const version = createHash('sha1')
            .update(`movie\n${head}\n`)
            .update(rows)
            .digest('hex');
        expect(t.catalogOf(put)?.version).toBe(version);
        // The HEAD says the count: a catalog held without it is put again.
        const [asked] = t.sent.filter((one) => one.method === 'HEAD');
        expect(asked.headers).toMatchObject({
            'If-None-Match': `"${version}"`,
            [AURORA_CATALOG_COUNT_HEADER]: '3',
        });
    });

    it('counts every row of a catalog of several slices', async () => {
        const t = setup();
        await t.make().run();

        const [put] = t.puts();
        expect(
            gunzipSync(put.body ?? Buffer.alloc(0)).toString('utf8')
        ).toMatch(/^\{"version":"[0-9a-f]{40}","type":"movie","count":4500,/);
        expect(t.catalogOf(put)?.items).toHaveLength(4_500);
    });
});
