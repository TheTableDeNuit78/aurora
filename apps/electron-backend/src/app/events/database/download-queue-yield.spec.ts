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
    /** What the account's plan allows; without it, no answer. */
    places?: () => number | null;
    /** The status that refuses a film's file. */
    refuses?: (url: string) => number | null;
    /** A download's row is written; `rows` finds which. */
    writes?: (row: Record<string, unknown>, rows: SQL) => void;
    /** A download leaves the account's place. */
    leaves?: (url: string) => void;
    /** How many rows a write found; without it, the database says nothing. */
    found?: (row: Record<string, unknown>) => number;
    /** The address a row has by now; without it, no row can be read. */
    addressOf?: (id: number) => string;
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
    const { addressOf } = options;
    const dialect = new SQLiteSyncDialect();
    const db = {
        ...(addressOf && {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn((rows: SQL) => ({
                        limit: jest.fn(async () => {
                            const [id] = dialect.sqlToQuery(rows).params;
                            return [{ url: addressOf(Number(id)) }];
                        }),
                    })),
                })),
            })),
        }),
        update: jest.fn(() => ({ set })),
    };
    const partialSizes = new Map<string, number>();
    const streams: PassThrough[] = [];
    const isAccountAsk = (url: string) => url.includes('/player_api.php');
    const requestWithValidatedRedirects = jest.fn(
        async (url: string, request: { signal?: AbortSignal }) => {
            if (isAccountAsk(url)) {
                const places = options.places?.() ?? null;
                if (places === null) throw new Error('no answer');
                // Somebody is always on it.
                const user_info = {
                    active_cons: '1',
                    max_connections: String(places),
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
    jest.doMock('../../services/streams-let-go', () => {
        const actual = jest.requireActual<
            typeof import('../../services/streams-let-go')
        >('../../services/streams-let-go');
        return {
            ...actual,
            noteDownloadStop: (
                ...stop: Parameters<typeof actual.noteDownloadStop>
            ) => {
                options.leaves?.(stop[0]);
                actual.noteDownloadStop(...stop);
            },
        };
    });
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
        accountAsks,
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

// DEFAUT-TELECHARGEMENT-ATTEND-LE-COMPTE (Hugo, 24 Dec 2026: « juste enleve ce
// bloquage le fait que le telechargement se lance pas si quelquun est dessus »):
// only his own film makes a download wait.
describe('a download and whoever is on its account', () => {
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

    const cut = () => Object.assign(new Error('cut'), { code: 'ECONNRESET' });
    /** After `loadRuntime`: what « Compte plein » hears of its places lost. */
    const placesLost = async () => {
        const { downloadsCut } = await import('../../services/streams-let-go');
        return downloadsCut().map(({ url }) => url);
    };

    it('starts at once though somebody is on it, and so does the next one', async () => {
        const { accountAsks, runtime, statuses, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42, 43],
            places: () => 1,
        });
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
        runtime.enqueueDownload(film(43));
        await runtime.pauseDownload(42);
        await waitUntil(() => urls().length === 2);

        expect(urls()).toEqual([film(42).url, film(43).url]);
        expect(accountAsks()).toBe(0);
        expect(statuses()).not.toContain('queued');
        // Nobody took anything: « Compte plein » is told of no place lost.
        expect(await placesLost()).toEqual([]);
    });

    // Idea 146, « Télécharger » in the player: it never cuts what plays.
    it('leaves its place to what Hugo watches, here or on his phone, and the next one waits behind it', async () => {
        let places: number | null = 1;
        const { askedAgain, runtime, statuses, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42, 43],
            places: () => places,
        });
        const { noteReading } = await import('../../services/streams-let-go');
        noteReading('pc', [film(8).url]);
        runtime.enqueueDownload(film(42));
        runtime.enqueueDownload(film(43));
        await waitUntil(() => statuses().includes('queued'));
        await askedAgain();
        expect(urls()).toEqual([]);

        noteReading('pc', []);
        noteReading('phone', [film(8).url]);
        places = null;
        await askedAgain();
        expect(urls()).toEqual([]);
        expect(await placesLost()).toEqual([]);

        // Another account's film holds nothing here.
        noteReading('phone', ['http://panel.example/movie/a/b/8.mkv']);
        await waitUntil(() => urls().length === 1);
        expect(urls()).toEqual([film(42).url]);
    });

    it('cut, says its place lost to « Compte plein », and takes it back', async () => {
        const { accountAsks, partialSizes, runtime, statuses, streams, urls } =
            await loadRuntime({
                headers: RESUMABLE,
                queueOrder: async () => [42],
                places: () => 1,
            });
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
        partialSizes.set('/downloads/film-42.mp4', 25);
        streams[0].destroy(cut());
        await waitUntil(() => urls().length === 2);

        expect(urls()).toEqual([film(42).url, film(42).url]);
        expect(accountAsks()).toBe(0);
        // Meanwhile its row holds no place either, for the page.
        expect(statuses().slice(-2)).toEqual(['queued', 'downloading']);
        expect(await placesLost()).toEqual([film(42).url]);
    });

    it.each([
        ['refused', 458, [film(42).url]],
        ['missing at the provider', 404, []],
    ])(
        '%s, the next one starts, and « Compte plein » hears of a place lost only if it was',
        async (_label, status, lost) => {
            const { runtime, urls } = await loadRuntime({
                headers: RESUMABLE,
                queueOrder: async () => [42, 43],
                refuses: (url) => (url === film(42).url ? status : null),
            });
            runtime.enqueueDownload(film(42));
            runtime.enqueueDownload(film(43));
            await waitUntil(() => urls().length === 2);
            expect(urls()[1]).toBe(film(43).url);
            expect(await placesLost()).toEqual(lost);
        }
    );

    it('finished, leaves its place at its last byte, not once its file is moved', async () => {
        const told: unknown[] = [];
        const { partialSizes, runtime, streams, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [],
            leaves: (url) => told.push(url),
            writes: ({ status }) => {
                if (status === 'completed' || status === 'failed')
                    told.push('its end');
            },
        });
        runtime.enqueueDownload(film(42));
        await waitUntil(() => urls().length === 1);
        partialSizes.set('/downloads/film-42.mp4', 100);
        streams[0].end(Buffer.alloc(100, 1));
        await waitUntil(() => !runtime.hasRuntimeDownload(42));
        expect(told).toEqual([film(42).url, 'its end']);
    });

    // DEFAUT-TELECHARGEMENT-EN-FILE-ANCIENNE-ADRESSE: a season may wait for
    // hours, each episode with the address it had at his click.
    it('he changes his account: the waiting ones ask the new one, and what stops keeps no validator of the former', async () => {
        let account = 'panel.example/movie/u/p';
        const at = (id: number) => `http://${account}/${id}.mkv`;
        const left: string[] = [];
        const stopped: unknown[] = [];
        let coming = 0;
        const { partialSizes, runtime, urls } = await loadRuntime({
            headers: RESUMABLE,
            queueOrder: async () => [42, 43, 44],
            addressOf: at,
            leaves: (url) => left.push(url),
            refuses: (url) => {
                if (!url.endsWith('/44.mkv')) return null;
                // Changed again while its server answers.
                account = 'last.example/movie/u/r';
                return 458;
            },
            writes: ({ resumeValidator, status }) => {
                if (status === 'paused' || status === 'failed')
                    stopped.push([status, resumeValidator]);
                else if (resumeValidator === RESUMABLE.etag) coming += 1;
            },
        });
        partialSizes.set('/downloads/film-44.mp4', 25);
        runtime.enqueueDownload(film(42));
        runtime.enqueueDownload(film(43));
        await waitUntil(() => coming === 1);

        account = 'new.example/movie/u/q';
        // Begun earlier, asked again since: its validator is the new address's.
        runtime.enqueueDownload({
            ...film(44),
            url: at(44),
            filePath: '/downloads/film-44.mp4',
            resumeValidator: RESUMABLE.etag,
            totalBytes: 100,
        });
        const asked = [film(42).url, at(43), at(44)];
        await runtime.pauseDownload(42);
        await waitUntil(() => coming === 2);
        await runtime.pauseDownload(43);
        await waitUntil(() => !runtime.hasRuntimeDownload(44));

        expect(urls()).toEqual(asked);
        expect(stopped).toEqual([
            ['paused', null],
            // The account did not change under this one.
            ['paused', RESUMABLE.etag],
            ['failed', null],
        ]);
        // Each place is left on the account that had it.
        expect(left).toEqual(asked);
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
