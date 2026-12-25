jest.setTimeout(20_000);

import { PassThrough } from 'node:stream';
import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { FILM_LET_GO_MS } from '../../services/local-film/film-watched';
import {
    canDownloadYield,
    requestDownloadPause,
    requestDownloadYield,
    type DownloadTask,
} from './download-task';
import { createTask } from './download.test-helpers';

// 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29:
// « Ordonner la file des téléchargements, ouais. Et quand je mets un premier,
// il se télécharge avant le deuxième. »; C553 A, A, A): the runtime starts the
// waiting downloads in the queue's order, and the running one steps aside for
// one put first only when its server can resume it.

// By the clock (some cases replace `Date.now`), not by turns of the event loop:
// 200 of them are a few milliseconds, too short on a busy machine (GitHub,
// 23 Dec 2026).
async function waitUntil(check: () => boolean): Promise<void> {
    const giveUpAt = performance.now() + 5_000;
    while (!check() && performance.now() < giveUpAt) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    expect(check()).toBe(true);
}

async function settle(): Promise<void> {
    for (let attempt = 0; attempt < 50; attempt++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}

const RESUMABLE = {
    'accept-ranges': 'bytes',
    'content-length': '100',
    etag: '"v1"',
};

// What a case started, to stop it when the case ends: a download left running
// keeps its inactivity watchdog armed (30 s, download-idle-timeout.ts), which
// then fires in the Jest worker long after the case ("Cannot log after tests
// are done" from download-finalize.ts, seen on 18 Dec 2026).
interface LoadedCase {
    enqueuedIds: Set<number>;
    runtime: typeof import('./download-runtime');
    /** Transfers still watched for inactivity: their watchdog is armed. */
    watchdogs: { armed: number };
}
let loadedCase: LoadedCase | undefined;

/**
 * Stops every download the case's runtime still holds, then says what is left
 * (nothing). Asked together: the waiting ones leave the queue at once, so the
 * running one's pause starts no other. One that was stepping aside queues
 * itself again: the next round takes it.
 */
async function stopEverythingLeft(): Promise<{
    armedWatchdogs: number;
    leftInRuntime: number[];
}> {
    const loaded = loadedCase;
    loadedCase = undefined;
    if (!loaded) return { armedWatchdogs: 0, leftInRuntime: [] };
    const { enqueuedIds, runtime, watchdogs } = loaded;
    const left = () =>
        [...enqueuedIds].filter((id) => runtime.hasRuntimeDownload(id));
    for (let round = 0; round < 5 && left().length > 0; round++) {
        await Promise.all(left().map((id) => runtime.pauseDownload(id)));
        // The last pause writes its row: let it land.
        await settle();
    }
    return { armedWatchdogs: watchdogs.armed, leftInRuntime: left() };
}

async function loadRuntime(options: {
    headers: Record<string, string>;
    queueOrder: () => Promise<number[]>;
    /** Of the account's one place; without a number, no answer. */
    taken?: () => number | null;
    /** The status that refuses a film's file. */
    refuses?: (url: string) => number | null;
    /** A download's row is written; `rows` finds which. */
    writes?: (row: Record<string, unknown>, rows: SQL) => void;
    /** How many rows a write found; without it, the database says nothing. */
    found?: (row: Record<string, unknown>) => number;
}) {
    jest.resetModules();
    const set = jest.fn<{ where: jest.Mock }, [Record<string, unknown>]>(
        (row) => ({
            where: jest.fn(async (rows: SQL) => {
                options.writes?.(row, rows);
                return options.found && { changes: options.found(row) };
            }),
        })
    );
    const db = { update: jest.fn(() => ({ set })) };
    const partialSizes = new Map<string, number>();
    const streams: PassThrough[] = [];
    const isAccountAsk = (url: string) => url.includes('/player_api.php');
    const requestWithValidatedRedirects = jest.fn(
        async (url: string, request: { signal?: AbortSignal }) => {
            if (isAccountAsk(url)) {
                const taken = options.taken?.() ?? null;
                if (taken === null) throw new Error('no answer');
                const user_info = {
                    active_cons: String(taken),
                    max_connections: '1',
                };
                return { data: { user_info }, headers: {}, status: 200 };
            }
            const status = options.refuses?.(url) ?? null;
            if (status !== null) {
                throw Object.assign(new Error('refused'), {
                    response: { status },
                });
            }
            const stream = new PassThrough();
            streams.push(stream);
            request.signal?.addEventListener('abort', () => {
                stream.destroy(new Error('aborted'));
            });
            return { data: stream, headers: options.headers, status: 200 };
        }
    );
    jest.doMock('../../database/connection', () => ({
        getDatabase: jest.fn().mockResolvedValue(db),
    }));
    jest.doMock('../../util/validated-axios', () => ({
        requestWithValidatedRedirects,
    }));
    // A wait goes by in steps: each one here is a turn of the event loop.
    jest.doMock('node:timers/promises', () => ({
        setTimeout: () => new Promise((resolve) => setImmediate(resolve)),
    }));
    jest.doMock('node:fs', () => ({
        ...jest.requireActual('node:fs'),
        createWriteStream: jest.fn(() => new PassThrough()),
        existsSync: jest.fn(() => false),
    }));
    // A disk that cannot tell its room, at once: the real answer comes from
    // the machine, later than the turns counted here when it is busy (GitHub,
    // 23 Dec 2026: a download still held after its case).
    jest.doMock('node:fs/promises', () => ({
        ...jest.requireActual('node:fs/promises'),
        statfs: jest.fn().mockRejectedValue(new Error('ENOSYS: statfs')),
    }));
    jest.doMock('./download-file-path', () => ({
        getPartialDownloadPath: (filePath: string) => `${filePath}.part`,
        getPartialDownloadSize: jest.fn(
            (path: string) => partialSizes.get(path) ?? 0
        ),
        removePartialDownloadFile: jest.fn(),
        reserveAvailablePartialDownloadFile: jest.fn(
            (directory: string, filename: string) => ({
                filename,
                partialPath: `${directory}/${filename}.part`,
                path: `${directory}/${filename}`,
            })
        ),
    }));
    const readQueueOrder = jest.fn(
        async (_db: unknown, ids: readonly number[]) =>
            (await options.queueOrder()).filter((id) => ids.includes(id))
    );
    jest.doMock('./download-queue-order', () => ({ readQueueOrder }));
    // The real watchdog, counted while a transfer has it armed.
    const watchdogs = { armed: 0 };
    jest.doMock('./download-idle-timeout', () => {
        const actual = jest.requireActual<
            typeof import('./download-idle-timeout')
        >('./download-idle-timeout');
        return {
            ...actual,
            watchDownloadInactivity: (
                ...watched: Parameters<typeof actual.watchDownloadInactivity>
            ) => {
                const stop = actual.watchDownloadInactivity(...watched);
                let counted = true;
                watchdogs.armed += 1;
                return () => {
                    if (counted) watchdogs.armed -= 1;
                    counted = false;
                    stop();
                };
            },
        };
    });

    const loadedRuntime = await import('./download-runtime');
    // Every download a case hands over is remembered, to be stopped after it.
    const enqueuedIds = new Set<number>();
    const runtime: typeof loadedRuntime = {
        ...loadedRuntime,
        enqueueDownload: (queued) => {
            enqueuedIds.add(queued.id);
            loadedRuntime.enqueueDownload(queued);
        },
    };
    loadedCase = { enqueuedIds, runtime, watchdogs };
    runtime.setMainWindow({
        isDestroyed: () => false,
        webContents: { send: jest.fn() },
    } as never);
    /** The files opened, never the questions to the account. */
    const urls = () =>
        requestWithValidatedRedirects.mock.calls
            .map(([url]) => url)
            .filter((url) => !isAccountAsk(url));
    const statuses = () =>
        set.mock.calls
            .map(([values]) => values['status'])
            .filter((status) => status !== undefined);
    const accountAsks = () =>
        requestWithValidatedRedirects.mock.calls.filter(([url]) =>
            isAccountAsk(url)
        ).length;
    /** A download that waits has asked again, and done what it was told. */
    const askedAgain = async () => {
        const before = accountAsks();
        await waitUntil(() => accountAsks() > before);
        await settle();
    };
    return {
        askedAgain,
        partialSizes,
        readQueueOrder,
        requestWithValidatedRedirects,
        runtime,
        statuses,
        streams,
        urls,
    };
}

const task = (id: number, name: string) => ({
    ...createTask(),
    fileName: `${name}.mp4`,
    id,
    url: `https://example.test/${name}.mp4`,
});

describe('download queue order at start (4-22)', () => {
    let consoleError: jest.SpyInstance;
    beforeEach(() => {
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });
    // Nothing a case started outlives it (see stopEverythingLeft).
    afterEach(async () => {
        const after = await stopEverythingLeft();
        consoleError.mockRestore();
        expect(after).toEqual({ armedWatchdogs: 0, leftInRuntime: [] });
    });

    it('starts the next one in the queue order, not in the order they arrived', async () => {
        let starts = 0;
        const { runtime, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [44, 43, 45],
            // The third one to start was taken off the list: its row is gone.
            found: ({ status }) =>
                status === 'downloading' && ++starts === 3 ? 0 : 1,
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        runtime.enqueueDownload(task(43, 'arrived-first'));
        runtime.enqueueDownload(task(44, 'put-before'));

        await expect(runtime.pauseDownload(42)).resolves.toBe(true);
        await waitUntil(() => urls().length === 2);

        expect(urls()).toEqual([
            'https://example.test/running.mp4',
            'https://example.test/put-before.mp4',
        ]);

        // Without its row it never runs, and the queue goes on after it.
        runtime.enqueueDownload(task(45, 'after-the-gone-one'));
        await runtime.pauseDownload(44);
        await waitUntil(() => urls().length === 3);
        expect(urls()[2]).toBe('https://example.test/after-the-gone-one.mp4');
        expect(runtime.hasRuntimeDownload(43)).toBe(false);
        await runtime.pauseDownload(45);
    });

    it('without a readable order, the first arrived starts, as before', async () => {
        const { runtime, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => {
                throw new Error('database closed');
            },
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        runtime.enqueueDownload(task(43, 'arrived-first'));
        runtime.enqueueDownload(task(44, 'arrived-second'));

        await runtime.pauseDownload(42);
        await waitUntil(() => urls().length === 2);

        expect(urls()[1]).toBe('https://example.test/arrived-first.mp4');
        await runtime.pauseDownload(43);
    });
});

describe('a running download steps aside for one put first (4-22)', () => {
    let consoleError: jest.SpyInstance;
    beforeEach(() => {
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });
    // Nothing a case started outlives it (see stopEverythingLeft).
    afterEach(async () => {
        const after = await stopEverythingLeft();
        consoleError.mockRestore();
        expect(after).toEqual({ armedWatchdogs: 0, leftInRuntime: [] });
    });

    it('steps aside, written waiting; the one put first starts; then it resumes with Range', async () => {
        const {
            partialSizes,
            requestWithValidatedRedirects,
            runtime,
            statuses,
            urls,
        } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [43, 42],
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        partialSizes.set('/downloads/running.mp4', 25);
        runtime.enqueueDownload(task(43, 'first'));

        expect(runtime.yieldActiveDownloadTo(43)).toEqual({
            activeId: 42,
            yielded: true,
        });
        await waitUntil(() => urls().length === 2);

        expect(urls()[1]).toBe('https://example.test/first.mp4');
        // Written waiting (not paused) when it stepped aside.
        expect(statuses()).toContain('queued');
        expect(statuses()).not.toContain('paused');

        // The one put first stops: the one that stepped aside comes back,
        // where it was.
        await runtime.pauseDownload(43);
        await waitUntil(() => urls().length === 3);
        expect(urls()[2]).toBe('https://example.test/running.mp4');
        expect(requestWithValidatedRedirects.mock.calls[2][1]).toEqual(
            expect.objectContaining({
                headers: expect.objectContaining({
                    'If-Range': '"v1"',
                    Range: 'bytes=25-',
                }),
            })
        );
        await runtime.pauseDownload(42);
    });

    it('never cuts a download whose server cannot resume: it finishes first', async () => {
        const { runtime, statuses, urls } = await loadRuntime({
            headers: { 'content-length': '100' },
            queueOrder: async () => [43, 42],
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        runtime.enqueueDownload(task(43, 'first'));

        expect(runtime.yieldActiveDownloadTo(43)).toEqual({
            activeId: 42,
            yielded: false,
        });
        await settle();

        expect(urls()).toHaveLength(1);
        expect(statuses()).not.toContain('queued');
        await runtime.pauseDownload(42);
        await waitUntil(() => urls().length === 2);
        expect(urls()[1]).toBe('https://example.test/first.mp4');
        await runtime.pauseDownload(43);
    });

    it('a pause asked while it steps aside wins: it stays paused', async () => {
        const { runtime, statuses, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [43, 42],
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        runtime.enqueueDownload(task(43, 'first'));

        expect(runtime.yieldActiveDownloadTo(43).yielded).toBe(true);
        await expect(runtime.pauseDownload(42)).resolves.toBe(true);
        await waitUntil(() => urls().length === 2);
        expect(urls()[1]).toBe('https://example.test/first.mp4');

        await runtime.pauseDownload(43);
        await settle();
        // Not queued again: it never comes back by itself.
        expect(urls()).toHaveLength(2);
        expect(statuses()).not.toContain('queued');
        expect(statuses().filter((status) => status === 'paused')).toHaveLength(
            2
        );
    });

    it('nothing to step aside when nothing else runs', async () => {
        const { runtime, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42],
        });
        expect(runtime.yieldActiveDownloadTo(43)).toEqual({
            activeId: null,
            yielded: false,
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        expect(runtime.yieldActiveDownloadTo(42)).toEqual({
            activeId: null,
            yielded: false,
        });
        await runtime.pauseDownload(42);
    });
});

// 3R-TELECHARGEMENT-COUPE-REPREND-LA-PLACE-F1: a download that started cut a
// parent's film at once: nothing asked the account first.
describe('a download waits while somebody has its account’s place', () => {
    let quiet: jest.SpyInstance[];
    beforeEach(() => {
        quiet = (['error', 'warn'] as const).map((level) =>
            jest.spyOn(console, level).mockImplementation(() => undefined)
        );
    });
    // Nothing a case started outlives it (see stopEverythingLeft).
    afterEach(async () => {
        const after = await stopEverythingLeft();
        quiet.forEach((spy) => spy.mockRestore());
        expect(after).toEqual({ armedWatchdogs: 0, leftInRuntime: [] });
    });

    const film = (id: number) => ({
        ...task(id, `film-${id}`),
        url: `http://panel.example/movie/u/p/${id}.mkv`,
    });

    /** After `loadRuntime`: Hugo closed film 9 that long ago. */
    const closedHisFilm = async (agoMs: number) => {
        const { noteStops } = await import('../../services/streams-let-go');
        noteStops('pc', [{ url: film(9).url, at: Date.now() - agoMs }]);
    };

    it('opens nothing at its start, nor the next one, then starts on its own', async () => {
        let taken = 1;
        const { runtime, statuses, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42, 43],
            taken: () => taken,
        });
        // A film Hugo closed a minute ago hides whoever came since: the
        // account never says more than its one place.
        await closedHisFilm(60_000);
        runtime.enqueueDownload(film(42));
        runtime.enqueueDownload(film(43));
        await waitUntil(() => statuses().includes('queued'));
        await settle();
        expect(urls()).toEqual([]);

        taken = 0;
        await waitUntil(() => urls().length === 1);
        expect(urls()).toEqual([film(42).url]);
    });

    it('starts when the account does not answer, as a film does', async () => {
        const { runtime, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42],
        });
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
    });

    // Idea 146, « Télécharger » in the player: just after an episode followed
    // another, the account counts one stream and one has just stopped.
    it('leaves its place to the episode Hugo watches, the one before it stopped a second ago', async () => {
        let taken = 1;
        const { askedAgain, runtime, statuses, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42],
            taken: () => taken,
        });
        const { noteReading } = await import('../../services/streams-let-go');
        await closedHisFilm(1_000);
        noteReading('pc', [film(8).url]);
        runtime.enqueueDownload(film(42));
        await waitUntil(() => statuses().includes('queued'));
        await askedAgain();
        expect(urls()).toEqual([]);

        // Nor when the provider has not counted it yet, on the phone too.
        taken = 0;
        noteReading('pc', []);
        noteReading('phone', [film(8).url]);
        await askedAgain();
        expect(urls()).toEqual([]);

        // Another account's film holds nothing here.
        noteReading('phone', ['http://panel.example/movie/a/b/8.mkv']);
        await waitUntil(() => urls().length === 1);
    });

    it('does not take the place of the one just stopped for somebody’s', async () => {
        let taken = 0;
        const { askedAgain, runtime, statuses, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42, 43, 44],
            taken: () => taken,
        });
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
        // The provider counts it for some 5 min after its end, beside a film
        // closed a minute ago: over the plan, its count is a true one.
        taken = 2;
        await closedHisFilm(60_000);
        runtime.enqueueDownload(film(43));
        await runtime.pauseDownload(42);

        await waitUntil(() => urls().length === 2);
        expect(urls()[1]).toBe(film(43).url);
        expect(statuses()).not.toContain('queued');

        // 3R-PARENT-ARRIVE-PENDANT-ATTENTE-F5: somebody comes beside these
        // three, which the provider then forgets: the place still counted is
        // theirs.
        taken = 4;
        runtime.enqueueDownload(film(44));
        await runtime.pauseDownload(43);
        await waitUntil(() => statuses().includes('queued'));
        taken = 1;
        await askedAgain();
        expect(urls()).toHaveLength(2);

        // It was a film of Hugo's, closed while the download waited.
        await closedHisFilm(-60_000);
        await waitUntil(() => urls().length === 3);
        expect(urls()[2]).toBe(film(44).url);
    });

    it('finished, leaves its place at its last byte: whoever comes while its file is moved keeps theirs', async () => {
        let clock = Date.now();
        const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
        try {
            let taken = 0;
            const { partialSizes, runtime, statuses, streams, urls } =
                await loadRuntime({
                    headers: RESUMABLE,
                    queueOrder: async () => [43],
                    taken: () => taken,
                    // Its end is written a minute after its last byte.
                    writes: ({ status }) => {
                        if (status === 'completed' || status === 'failed')
                            clock += 60_000;
                    },
                });
            runtime.enqueueDownload(film(42));
            await waitUntil(() => urls().length === 1);
            runtime.enqueueDownload(film(43));
            taken = 1;
            partialSizes.set('/downloads/film-42.mp4', 100);
            streams[0].end(Buffer.alloc(100, 1));
            await waitUntil(() => !runtime.hasRuntimeDownload(42));
            await waitUntil(() => statuses().includes('queued'));
            await settle();
            expect(urls()).toEqual([film(42).url]);
        } finally {
            now.mockRestore();
        }
    });

    it('cut, then stopped while it waits: the place is whoever cut it’s, the next one waits too', async () => {
        let taken = 0;
        const { partialSizes, runtime, statuses, streams, urls } =
            await loadRuntime({
                headers: RESUMABLE,
                queueOrder: async () => [43],
                taken: () => taken,
            });
        const queued = () =>
            statuses().filter((status) => status === 'queued').length;
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
        partialSizes.set('/downloads/film-42.mp4', 25);
        taken = 1;
        streams[0].destroy(
            Object.assign(new Error('cut'), { code: 'ECONNRESET' })
        );
        await waitUntil(() => queued() === 1);

        runtime.enqueueDownload(film(43));
        await runtime.pauseDownload(42);
        await waitUntil(() => queued() === 2);
        await settle();
        expect(urls()).toEqual([film(42).url]);
    });

    // The place of a download cut, counted as this app's own, hid whoever had
    // cut it: the next start cut them (the 5th window, 23 Dec 2026).
    const cut = () => Object.assign(new Error('cut'), { code: 'ECONNRESET' });

    it('cut, the account silent: the next one waits for an answer, then for the place', async () => {
        let taken: number | null = 0;
        const { askedAgain, partialSizes, runtime, streams, urls } =
            await loadRuntime({
                headers: RESUMABLE,
                queueOrder: async () => [43],
                taken: () => taken,
            });
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
        partialSizes.set('/downloads/film-42.mp4', 25);
        runtime.enqueueDownload(film(43));
        taken = null;
        streams[0].destroy(cut());
        await waitUntil(() => !runtime.hasRuntimeDownload(42));
        await settle();
        expect(urls()).toEqual([film(42).url]);

        taken = 1;
        await askedAgain();
        expect(urls()).toEqual([film(42).url]);

        taken = 0;
        await waitUntil(() => urls().length === 2);
        expect(urls()[1]).toBe(film(43).url);
    });

    it('cut, then stopped at once: neither its place nor an older one is taken for ours', async () => {
        let taken = 0;
        const { partialSizes, runtime, statuses, streams, urls } =
            await loadRuntime({
                headers: RESUMABLE,
                queueOrder: async () => [42, 43],
                taken: () => taken,
            });
        runtime.enqueueDownload(film(41));
        await waitUntil(() => urls().length === 1);
        taken = 1;
        runtime.enqueueDownload(film(42));
        await runtime.pauseDownload(41);
        await waitUntil(() => urls().length === 2);
        partialSizes.set('/downloads/film-42.mp4', 25);
        streams[1].destroy(cut());
        // Before the account is asked: nothing waits yet.
        await waitUntil(() =>
            quiet[1].mock.calls.some(([said]) =>
                String(said).includes('reconnecting')
            )
        );
        await runtime.pauseDownload(42);
        expect(statuses()).not.toContain('queued');

        runtime.enqueueDownload(film(43));
        await waitUntil(() => statuses().includes('queued'));
        await settle();
        expect(urls()).toHaveLength(2);
    });

    // The place lost, said again later than it was, forgot a film Hugo had
    // closed since (the 4th and 1st windows, 23 Dec 2026).
    it.each([
        ['while it waits', false],
        ['before the account is asked', true],
    ])(
        'cut by a film Hugo closes %s: that place is his, the next one takes it',
        async (_label, beforeAsked) => {
            let clock = Date.now();
            const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
            try {
                let taken = 0;
                const {
                    askedAgain,
                    partialSizes,
                    runtime,
                    statuses,
                    streams,
                    urls,
                } = await loadRuntime({
                    headers: RESUMABLE,
                    queueOrder: async () => [43],
                    taken: () => taken,
                });
                const { noteStops } =
                    await import('../../services/streams-let-go');
                const closeHisFilm = () => {
                    clock += 1_000;
                    noteStops('pc', [{ url: film(9).url, at: clock }]);
                };
                runtime.enqueueDownload(film(42));
                await waitUntil(() => urls().length === 1);
                partialSizes.set('/downloads/film-42.mp4', 25);
                taken = 1;
                streams[0].destroy(cut());
                await waitUntil(() =>
                    quiet[1].mock.calls.some(([said]) =>
                        String(said).includes('reconnecting')
                    )
                );
                if (beforeAsked) closeHisFilm();
                await waitUntil(() => statuses().includes('queued'));
                if (!beforeAsked) closeHisFilm();
                // Still counted.
                clock += 1_000;
                await askedAgain();
                expect(urls()).toHaveLength(1);

                runtime.enqueueDownload(film(43));
                await runtime.pauseDownload(42);
                await waitUntil(() => urls().length === 2);
                expect(urls()[1]).toBe(film(43).url);
            } finally {
                now.mockRestore();
            }
        }
    );

    it('refused, the account silent: the next one waits six minutes at most', async () => {
        const now = jest.spyOn(Date, 'now');
        try {
            const { runtime, urls } = await loadRuntime({
                headers: RESUMABLE,
                queueOrder: async () => [42, 43],
                refuses: (url) => (url === film(42).url ? 458 : null),
            });
            runtime.enqueueDownload(film(42));
            runtime.enqueueDownload(film(43));
            await waitUntil(() => !runtime.hasRuntimeDownload(42));
            await settle();
            expect(urls()).toEqual([film(42).url]);

            now.mockReturnValue(new Date().getTime() + 6 * 60_000);
            await waitUntil(() => urls().length === 2);
        } finally {
            now.mockRestore();
        }
    });

    it('missing at the provider, the account silent: the next one starts', async () => {
        const { runtime, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42, 43],
            refuses: (url) => (url === film(42).url ? 404 : null),
        });
        runtime.enqueueDownload(film(42));
        runtime.enqueueDownload(film(43));
        await waitUntil(() => urls().length === 2);
        expect(urls()[1]).toBe(film(43).url);
    });
});

// Idea 148, « Pendant un jeu, Aurora se fait oublier ».
describe('the downloads wait while he plays a game', () => {
    let quiet: jest.SpyInstance[];
    beforeEach(() => {
        quiet = (['error', 'warn'] as const).map((level) =>
            jest.spyOn(console, level).mockImplementation(() => undefined)
        );
    });
    // Nothing a case started outlives it (see stopEverythingLeft).
    afterEach(async () => {
        const after = await stopEverythingLeft();
        quiet.forEach((spy) => spy.mockRestore());
        expect(after).toEqual({ armedWatchdogs: 0, leftInRuntime: [] });
    });

    async function withGames(
        options: Partial<Parameters<typeof loadRuntime>[0]> = {}
    ) {
        /** The rows' word, written alone, and what finds them. */
        const words: { word: unknown; rows: unknown[] }[] = [];
        const dialect = new SQLiteSyncDialect();
        const loaded = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [],
            writes: (row, rows) => {
                if (Object.keys(row).sort().join() !== 'errorMessage,updatedAt')
                    return;
                words.push({
                    word: row['errorMessage'],
                    rows: dialect.sqlToQuery(rows).params,
                });
            },
            ...options,
        });
        const game = await import('./download-game');
        const { noteFilmWatched } =
            await import('../../services/local-film/film-watched');
        let runs = false;
        game.askGameBeforeStarting(async () => runs);
        /** As `game-mode.ts` tells it: at each look, then at the end. */
        const look = (now: boolean) => {
            runs = now;
            loaded.runtime.holdDownloads(now);
        };
        return { ...loaded, ...game, look, noteFilmWatched, words };
    }

    it('starts none, says why on each row, then goes on in the queue’s order', async () => {
        const { look, runtime, statuses, urls, WAITS_FOR_GAME, words } =
            await withGames({ queueOrder: async () => [44, 43] });
        look(true);
        runtime.enqueueDownload(task(43, 'arrived-first'));
        runtime.enqueueDownload(task(44, 'put-before'));
        await waitUntil(() => words.length > 0);
        await settle();
        expect(urls()).toEqual([]);
        // They stay queued; one paused meanwhile keeps its own word.
        expect(statuses()).toEqual([]);
        expect(words[0]).toEqual({
            word: WAITS_FOR_GAME,
            rows: [43, 44, 'queued'],
        });

        words.length = 0;
        look(false);
        await waitUntil(() => urls().length === 1);
        expect(urls()).toEqual(['https://example.test/put-before.mp4']);
        expect(words).toEqual([{ word: null, rows: [WAITS_FOR_GAME] }]);
    });

    it('the running one steps aside, says why, then resumes with Range', async () => {
        const {
            look,
            partialSizes,
            requestWithValidatedRedirects,
            runtime,
            statuses,
            urls,
            WAITS_FOR_GAME,
            words,
        } = await withGames();
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        partialSizes.set('/downloads/running.mp4', 25);

        look(true);
        await waitUntil(() => words.length > 0);
        await settle();
        expect(statuses()).toContain('queued');
        expect(statuses()).not.toContain('paused');
        expect(words[0]).toEqual({
            word: WAITS_FOR_GAME,
            rows: [42, 'queued'],
        });
        expect(urls()).toHaveLength(1);

        look(false);
        await waitUntil(() => urls().length === 2);
        expect(requestWithValidatedRedirects.mock.calls[1][1]).toEqual(
            expect.objectContaining({
                headers: expect.objectContaining({ Range: 'bytes=25-' }),
            })
        );
    });

    it('one whose server had not answered steps aside at the next look', async () => {
        const { look, requestWithValidatedRedirects, runtime, statuses, urls } =
            await withGames();
        let answer: () => void = () => undefined;
        requestWithValidatedRedirects.mockImplementationOnce(
            async (_url, { signal }) => {
                await new Promise<void>((resolve) => (answer = resolve));
                const stream = new PassThrough();
                signal?.addEventListener('abort', () => {
                    stream.destroy(new Error('aborted'));
                });
                return { data: stream, headers: RESUMABLE, status: 200 };
            }
        );
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        look(true);
        answer();
        await settle();
        expect(statuses()).not.toContain('queued');

        look(true);
        await waitUntil(() => statuses().includes('queued'));
    });

    it('one that would start over goes on to its end, and the next one waits', async () => {
        const { look, runtime, statuses, streams, urls } = await withGames({
            headers: { 'content-length': '100' },
        });
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        runtime.enqueueDownload(task(43, 'next'));
        look(true);
        await settle();
        expect(streams[0].destroyed).toBe(false);
        expect(statuses()).not.toContain('queued');

        await runtime.pauseDownload(42);
        await settle();
        expect(urls()).toHaveLength(1);
    });

    it('the one he puts first starts and goes on, for this game only', async () => {
        const { look, runtime, startDuringGame, statuses, urls } =
            await withGames();
        look(true);
        runtime.enqueueDownload(task(42, 'waits'));
        runtime.enqueueDownload(task(43, 'put-first'));
        await settle();
        expect(urls()).toEqual([]);

        await startDuringGame(43);
        expect(runtime.yieldActiveDownloadTo(43)).toEqual({
            activeId: null,
            yielded: false,
        });
        await waitUntil(() => urls().length === 1);
        expect(urls()).toEqual(['https://example.test/put-first.mp4']);
        look(true);
        await settle();
        expect(statuses()).not.toContain('queued');

        // Put first without a game: nothing to remember for the next one.
        look(false);
        await settle();
        await startDuringGame(43);
        look(true);
        await waitUntil(() => statuses().includes('queued'));
        await settle();
        expect(urls()).toHaveLength(1);
    });

    it('the film he watches meanwhile goes on; let go for thirty seconds, it steps aside; watched again, it comes back', async () => {
        const { look, noteFilmWatched, runtime, statuses, urls } =
            await withGames();
        runtime.enqueueDownload(task(42, 'running'));
        await waitUntil(() => urls().length === 1);
        const letGo = noteFilmWatched('/downloads/running.mp4');
        look(true);
        // A jump: its answer closes, another one opens.
        letGo();
        look(true);
        await settle();
        expect(statuses()).not.toContain('queued');

        const now = jest.spyOn(Date, 'now');
        try {
            now.mockReturnValue(Date.now() + FILM_LET_GO_MS);
            look(true);
            await waitUntil(() => statuses().includes('queued'));
            await settle();
            look(true);
            await settle();
            expect(urls()).toHaveLength(1);

            noteFilmWatched('/downloads/running.mp4');
            look(true);
            await waitUntil(() => urls().length === 2);
        } finally {
            now.mockRestore();
        }
    });

    it('a pause asked while it waits wins: it does not start at the end', async () => {
        const { look, runtime, statuses, urls, words } = await withGames();
        look(true);
        runtime.enqueueDownload(task(42, 'waits'));
        await waitUntil(() => words.length > 0);
        await expect(runtime.pauseDownload(42)).resolves.toBe(true);

        look(false);
        await settle();
        expect(urls()).toEqual([]);
        expect(statuses()).toEqual(['paused']);
    });
});

describe('canDownloadYield (4-22)', () => {
    const resumable = (): DownloadTask => ({
        ...createTask(),
        rangeResumable: true,
    });
    // An archive (catch-up): it starts over after a cut, so it never steps aside.
    const ARCHIVE: NonNullable<DownloadTask['catchup']> = {
        channelName: 'News',
        startTimestamp: 100,
        stopTimestamp: 200,
    };

    it('only a running download whose server resumes it', () => {
        expect(canDownloadYield(resumable())).toBe(true);
        expect(canDownloadYield(createTask())).toBe(false);
        expect(
            canDownloadYield({ ...resumable(), rangeResumable: false })
        ).toBe(false);
        // Nothing is open while it waits for the account's place.
        expect(canDownloadYield({ ...createTask(), waitsForPlace: true })).toBe(
            true
        );
    });

    it('never an archive, nor one already stopping or committing', () => {
        for (const stopping of [
            { catchup: ARCHIVE },
            { catchup: ARCHIVE, waitsForPlace: true },
            { catchupCommitStarted: true },
            { cancelRequested: true },
            { pauseRequested: true },
        ]) {
            expect(canDownloadYield({ ...resumable(), ...stopping })).toBe(
                false
            );
        }
    });

    it('a refused yield leaves the download running; a pause clears an accepted one', () => {
        const abort = jest.fn();
        const archive = {
            ...resumable(),
            abortController: { abort } as unknown as AbortController,
            catchup: ARCHIVE,
        };
        expect(requestDownloadYield(archive)).toBe(false);
        expect(archive.pauseRequested).toBeUndefined();
        expect(abort).not.toHaveBeenCalled();

        const running = {
            ...resumable(),
            abortController: { abort } as unknown as AbortController,
        };
        expect(requestDownloadYield(running)).toBe(true);
        expect(running.yieldRequested).toBe(true);
        expect(abort).toHaveBeenCalledTimes(1);
        requestDownloadPause(running);
        expect(running.yieldRequested).toBe(false);
        expect(running.pauseRequested).toBe(true);
    });
});
