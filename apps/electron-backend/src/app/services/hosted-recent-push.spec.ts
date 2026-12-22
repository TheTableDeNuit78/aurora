import { createHash } from 'node:crypto';
import {
    AURORA_RECENT_LIMIT,
    HOSTED_MIRROR_HEADER,
    parseAuroraRecent,
} from '@iptvnator/shared/interfaces';
import {
    signalCatalogChanged,
    signalCatalogImported,
} from './catalog-imported-signal';
import { databaseWorkerClient } from './database-worker-client';
import { sharedXtreamAccounts } from './hosted-mirror-accounts';
import {
    RECENT_RECHECK_MS,
    createRecentPush,
    hostedRecentPush,
    type RecentKind,
    type RecentPush,
} from './hosted-recent-push';

jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('./hosted-mirror-accounts', () => ({
    sharedXtreamAccounts: jest.fn(),
}));

const SESSION = {
    apiUrl: 'http://127.0.0.1:4334/api',
    code: 'code-1',
    instanceId: 'server-1',
};
const URL = 'http://127.0.0.1:4334/api/v1/aurora/recent';

const row = (playlist: string, id: number, type: 'movie' | 'series') => ({
    id,
    playlist_id: playlist,
    playlist_name: `Compte ${playlist}`,
    xtream_id: id,
    title: `FR - Titre ${id}`,
    type,
    added_at: String(1_765_000_000 - id),
    backdrop_url: null,
});

interface Sent {
    readonly url: string;
    readonly method: string;
    readonly redirect: unknown;
    readonly headers: Record<string, string>;
    readonly body: unknown;
}

const pushes: RecentPush[] = [];
afterEach(() => {
    for (const push of pushes.splice(0)) push.stop();
    jest.restoreAllMocks();
    // The mocked modules keep their calls: the next test counted them, in
    // whatever order they run.
    jest.clearAllMocks();
    jest.useRealTimers();
});

/** A fake base (French and all) and a fake server that answers `status`. */
function setup() {
    const base = {
        french: {
            vod: [row('pc-1', 1, 'movie')],
            series: [row('pc-1', 2, 'series')],
        } as Record<RecentKind, unknown>,
        all: {
            vod: [row('pc-1', 1, 'movie'), row('pc-1', 3, 'movie')],
            series: [row('pc-1', 2, 'series')],
        } as Record<RecentKind, unknown>,
    };
    const reads: string[] = [];
    const sent: Sent[] = [];
    /** `before`: run by the server as a put comes (a stop, a throw). */
    const server: { status: number; before?: () => void } = { status: 204 };
    let clock = 1_000_000;
    const accounts = jest.fn(async () => [
        { pcId: 'pc-1', remoteId: 'remote 1' },
    ]);
    const log = jest.fn();
    const session = jest.fn(
        (): typeof SESSION | undefined | { apiUrl: string; code: string } =>
            SESSION
    );
    const push = createRecentPush({
        session,
        accounts,
        read: async (kind, french, limit) => {
            reads.push(`${kind} ${french ? 'fr' : 'all'} ${limit}`);
            return base[french ? 'french' : 'all'][kind];
        },
        log,
        fetch: (async (url: string, init: RequestInit) => {
            server.before?.();
            sent.push({
                url,
                method: String(init.method),
                redirect: init.redirect,
                headers: init.headers as Record<string, string>,
                body: JSON.parse(String(init.body)),
            });
            return new Response(null, { status: server.status });
        }) as unknown as typeof fetch,
        now: () => clock,
        waitMs: 5,
    });
    pushes.push(push);
    return {
        base,
        reads,
        sent,
        server,
        accounts,
        log,
        session,
        push,
        tick: (ms: number) => {
            clock += ms;
        },
    };
}

describe('createRecentPush (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it("puts the PC Home's newest, French and all, under the server's account ids", async () => {
        const { sent, reads, push } = setup();
        await push.run();
        expect(reads).toEqual([
            `vod fr ${AURORA_RECENT_LIMIT * 2}`,
            `series fr ${AURORA_RECENT_LIMIT * 2}`,
            `vod all ${AURORA_RECENT_LIMIT * 2}`,
            `series all ${AURORA_RECENT_LIMIT * 2}`,
        ]);
        expect(sent).toHaveLength(1);
        const [put] = sent;
        expect(put.url).toBe(URL);
        expect(put.method).toBe('PUT');
        // A redirect is never followed: the code goes to the PC's server only.
        expect(put.redirect).toBe('error');
        expect(put.headers).toMatchObject({
            Authorization: 'Bearer code-1',
            'x-iptvnator-instance-id': 'server-1',
            [HOSTED_MIRROR_HEADER]: '1',
            'Content-Type': 'application/json',
        });
        const recent = parseAuroraRecent(put.body);
        const remote = (
            playlist: string,
            id: number,
            type: 'movie' | 'series'
        ) => ({
            ...row(playlist, id, type),
            playlist_id: 'remote 1',
        });
        expect(recent).toEqual({
            version: expect.any(String),
            french: {
                movies: [remote('pc-1', 1, 'movie')],
                series: [remote('pc-1', 2, 'series')],
            },
            all: {
                movies: [
                    remote('pc-1', 1, 'movie'),
                    remote('pc-1', 3, 'movie'),
                ],
                series: [remote('pc-1', 2, 'series')],
            },
        });
        // The version first, the sha1 of the lists.
        const body = put.body as Record<string, unknown>;
        expect(Object.keys(body)).toEqual(['version', 'french', 'all']);
        expect(body['version']).toBe(
            createHash('sha1')
                .update(
                    JSON.stringify({ french: body['french'], all: body['all'] })
                )
                .digest('hex')
        );
    });

    it('drops the titles of an account the server does not hold, and keeps 24 a list', async () => {
        const { base, sent, push } = setup();
        // 48 read, 16 of another account: 32 left, cut at 24.
        const many = Array.from({ length: AURORA_RECENT_LIMIT * 2 }, (_, i) =>
            row(i % 3 === 0 ? 'pc-other' : 'pc-1', i + 1, 'movie')
        );
        base.all.vod = many;
        await push.run();
        // Cut by the PC itself, not only by the reader.
        const raw = (sent[0].body as { all: { movies: unknown[] } }).all.movies;
        expect(raw).toHaveLength(AURORA_RECENT_LIMIT);
        const all = parseAuroraRecent(sent[0].body)?.all.movies ?? [];
        expect(all).toHaveLength(AURORA_RECENT_LIMIT);
        expect(all.every((title) => title.playlist_id === 'remote 1')).toBe(
            true
        );
        expect(all.map((title) => title.xtream_id)).toEqual(
            many
                .filter((title) => title.playlist_id === 'pc-1')
                .slice(0, AURORA_RECENT_LIMIT)
                .map((title) => title.xtream_id)
        );
    });

    it('reads again only when a catalog changed or the recheck is due, and puts only a new version', async () => {
        const { base, sent, reads, push, tick } = setup();
        await push.run();
        tick(RECENT_RECHECK_MS - 1);
        await push.run();
        expect(reads).toHaveLength(4);
        // A catalog changed, the lists did not: read, never put again.
        push.changed();
        await push.run();
        expect(reads).toHaveLength(8);
        expect(sent).toHaveLength(1);
        // The recheck is due and a title came in: put again.
        tick(RECENT_RECHECK_MS);
        base.all.vod = [row('pc-1', 4, 'movie')];
        await push.run();
        expect(reads).toHaveLength(12);
        expect(sent).toHaveLength(2);
        expect(
            parseAuroraRecent(sent[1].body)?.all.movies.map((t) => t.xtream_id)
        ).toEqual([4]);
    });

    it('does nothing without its server, and puts everything again to another one', async () => {
        const { sent, reads, push, session } = setup();
        session.mockReturnValue(undefined);
        await push.run();
        session.mockReturnValue({ apiUrl: SESSION.apiUrl, code: 'code-1' });
        await push.run();
        expect(reads).toEqual([]);
        session.mockReturnValue(SESSION);
        await push.run();
        session.mockReturnValue({ ...SESSION, instanceId: 'server-2' });
        await push.run();
        expect(
            sent.map((put) => put.headers['x-iptvnator-instance-id'])
        ).toEqual(['server-1', 'server-2']);
    });

    it('logs a failure and tries again: at once, then 1 min, 2 min later', async () => {
        const { sent, server, log, push, tick } = setup();
        server.status = 500;
        await push.run();
        expect(log).toHaveBeenCalledWith(
            '[hosted-recent] the server answered 500'
        );
        await push.run();
        expect(sent).toHaveLength(2);
        await push.run();
        expect(sent).toHaveLength(2);
        tick(60_000);
        await push.run();
        expect(sent).toHaveLength(3);
        tick(60_000);
        await push.run();
        expect(sent).toHaveLength(3);
        server.status = 204;
        tick(60_000);
        await push.run();
        expect(sent).toHaveLength(4);
        // Put: back to the recheck.
        tick(60_000);
        await push.run();
        expect(sent).toHaveLength(4);
    });

    it('logs a base that gives no rows, and its accounts failing, never a throw', async () => {
        const { base, accounts, log, sent, push } = setup();
        base.french.vod = undefined;
        await expect(push.run()).resolves.toBeUndefined();
        expect(log).toHaveBeenCalledWith(
            '[hosted-recent] the database gave no rows'
        );
        base.french.vod = [];
        accounts.mockRejectedValueOnce(new Error('no accounts'));
        await push.run();
        expect(log).toHaveBeenCalledWith('[hosted-recent] no accounts');
        expect(sent).toHaveLength(0);
    });

    it('makes one pass of a burst of schedules, none after a stop', async () => {
        jest.useFakeTimers();
        const { reads, push } = setup();
        push.schedule();
        push.schedule();
        push.changed();
        await jest.advanceTimersByTimeAsync(5);
        await push.idle();
        expect(reads).toHaveLength(4);
        push.changed();
        push.stop();
        await jest.advanceTimersByTimeAsync(50);
        expect(reads).toHaveLength(4);
    });

    it('drops what a pass read once its server stopped meanwhile, and makes no other', async () => {
        const { sent, reads, push } = setup();
        const running = push.run();
        push.stop();
        await running;
        await push.idle();
        expect(sent).toHaveLength(0);
        expect(reads).toHaveLength(4);
    });

    it('after a stop during a pass, a run asked meanwhile makes a pass of its own', async () => {
        const { sent, reads, push } = setup();
        const first = push.run();
        push.stop();
        void push.run();
        await first;
        await push.idle();
        expect(reads).toHaveLength(8);
        expect(sent).toHaveLength(1);
    });

    it('logs nothing of a pass its server stopped', async () => {
        const { server, log, push } = setup();
        server.before = () => {
            push.stop();
            throw new Error('socket closed');
        };
        await push.run();
        expect(log).not.toHaveBeenCalled();
    });

    it('drops a row that is no title, never the rest', async () => {
        const { base, sent, log, push } = setup();
        base.all.vod = [null, row('pc-1', 3, 'movie')];
        await push.run();
        expect(log).not.toHaveBeenCalled();
        const raw = (
            sent[0].body as { all: { movies: { xtream_id: number }[] } }
        ).all.movies;
        expect(raw.map((title) => title.xtream_id)).toEqual([3]);
    });

    it('after a failure, reads again at the next pass, even within the recheck', async () => {
        const { base, reads, sent, server, push } = setup();
        await push.run();
        push.changed();
        base.all.vod = [row('pc-1', 4, 'movie')];
        server.status = 500;
        await push.run();
        expect(reads).toHaveLength(8);
        server.status = 204;
        await push.run();
        expect(reads).toHaveLength(12);
        expect(sent).toHaveLength(3);
    });

    it('runs one pass at a time, once more when asked during a pass', async () => {
        const { accounts, reads, push } = setup();
        const first = push.run();
        push.changed();
        const second = push.run();
        // The second waits for the first: one read of the accounts so far.
        expect(accounts).toHaveBeenCalledTimes(1);
        // It resolves once its own pass is done.
        await second;
        expect(reads).toHaveLength(8);
        await first;
    });

    it('idle waits for the pass that runs', async () => {
        const { accounts, reads, push } = setup();
        let release!: () => void;
        accounts.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    release = () =>
                        resolve([{ pcId: 'pc-1', remoteId: 'remote 1' }]);
                })
        );
        void push.run();
        let done = false;
        const idle = push.idle().then(() => {
            done = true;
        });
        await new Promise((resolve) => setImmediate(resolve));
        expect(done).toBe(false);
        release();
        await idle;
        expect(reads).toHaveLength(4);
    });
});

describe('hostedRecentPush', () => {
    it('reads the worker with the rule asked, and reads again on a catalog signal', async () => {
        jest.useFakeTimers();
        const request = databaseWorkerClient.request as jest.Mock;
        request.mockResolvedValue([]);
        (sharedXtreamAccounts as jest.Mock).mockResolvedValue([]);
        const fetchSpy = jest
            .spyOn(globalThis, 'fetch')
            .mockResolvedValue(new Response(null, { status: 204 }));
        const push = hostedRecentPush(() => SESSION);
        pushes.push(push);
        await push.run();
        expect(request.mock.calls).toEqual([
            [
                'DB_GET_GLOBAL_RECENTLY_ADDED',
                { kind: 'vod', limit: 48, frenchRule: true },
            ],
            [
                'DB_GET_GLOBAL_RECENTLY_ADDED',
                { kind: 'series', limit: 48, frenchRule: true },
            ],
            [
                'DB_GET_GLOBAL_RECENTLY_ADDED',
                { kind: 'vod', limit: 48, frenchRule: false },
            ],
            [
                'DB_GET_GLOBAL_RECENTLY_ADDED',
                { kind: 'series', limit: 48, frenchRule: false },
            ],
        ]);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        request.mockClear();
        signalCatalogImported();
        await jest.advanceTimersByTimeAsync(2_000);
        await push.idle();
        expect(request).toHaveBeenCalledTimes(4);
        request.mockClear();
        signalCatalogChanged();
        await jest.advanceTimersByTimeAsync(2_000);
        await push.idle();
        expect(request).toHaveBeenCalledTimes(4);
    });

    it('logs a failure to the console', async () => {
        (databaseWorkerClient.request as jest.Mock).mockResolvedValue(
            undefined
        );
        (sharedXtreamAccounts as jest.Mock).mockResolvedValue([]);
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        let session: typeof SESSION | null = SESSION;
        const push = hostedRecentPush(() => session);
        pushes.push(push);
        await push.run();
        expect(warn).toHaveBeenCalledWith(
            '[hosted-recent] the database gave no rows'
        );
        // It hears the catalog's signals for good: without its server, it
        // reads nothing when another test sends them.
        session = null;
    });
});
