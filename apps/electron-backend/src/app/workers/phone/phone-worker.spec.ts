import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import {
    closeDatabase,
    getDatabasePath,
    initDatabase,
    SCHEMA_GENERATION,
} from '@iptvnator/shared/database';
import { buildPhoneWorker } from '../../../../build-phone-worker';
import type {
    DbOperationEvent,
    DbWorkerIncomingMessage,
    DbWorkerMessage,
    DbWorkerOperation,
} from '../database-worker.types';
import { createParentPortHarness } from '../worker-performance-cancellation.test-helpers';

/**
 * 4.12: the worker of the phone's page, as build-phone-worker.js makes it, and
 * the PC's own are asked the same things: same answers, same tables. The
 * phone's runs with the names of a browser's worker only — anything left of
 * Node falls here — on a stand-in of the app's server (PhoneBase.java).
 */
describe("the phone's database worker", () => {
    let directory: string;
    let bundle: string;
    let phone: ReturnType<typeof phoneServer>;
    const dataDirectory = process.env['IPTVNATOR_E2E_DATA_DIR'];

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'aurora-phone-worker-'));
        const outfile = join(directory, 'phone-base.worker.js');
        await buildPhoneWorker(outfile);
        bundle = readFileSync(outfile, 'utf8');
        process.env['IPTVNATOR_E2E_DATA_DIR'] = join(directory, 'pc');
        // On the PC the main process makes the tables, before its worker.
        await initDatabase();
        closeDatabase();
        phone = phoneServer(join(directory, 'phone.db'));
    }, 60_000);

    afterAll(() => {
        phone?.base.close();
        if (dataDirectory === undefined)
            delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        else process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        rmSync(directory, { recursive: true, force: true });
    });

    // A refused question is written to the console, on both sides; a step of
    // the tables that fails warns there, and the app runs on without it.
    let warned: jest.SpyInstance;
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        warned = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => {
        expect(warned).not.toHaveBeenCalled();
        jest.restoreAllMocks();
    });

    it('answers as the PC does, and holds nothing open once stopped', async () => {
        const pc = await pcWorker();
        const page = phonePage(bundle, phone);
        try {
            for (const [operation, payload] of ASKED) {
                const onThePc = comparable(await pc.ask(operation, payload));
                const onThePhone = comparable(
                    await page.ask(operation, payload)
                );
                // Left open, it would hold back the app's own writes.
                const open = phone.base.inTransaction;
                expect({ operation, open, ...onThePhone }).toEqual({
                    operation,
                    open: false,
                    ...onThePc,
                });
            }
        } finally {
            pc.close();
        }

        // Stopped between two batches: nothing left open, and the next goes on.
        const stopped = await page.ask(
            'DB_SAVE_CONTENT',
            {
                playlistId: 'b',
                type: 'movie',
                streams: films(4000, 10_000),
                operationId: 'long',
            },
            'long'
        );
        expect(stopped).toMatchObject({
            success: false,
            error: { name: 'AbortError' },
        });
        expect(phone.base.inTransaction).toBe(false);
        await page.ask('DB_SET_APP_STATE', { key: 'after', value: 'written' });
        expect(
            await page.ask('DB_GET_APP_STATE', { key: 'after' })
        ).toMatchObject({ success: true, result: 'written' });
        const { result } = await page.ask('DB_COUNT_CONTENT_BY_TYPE', {
            playlistId: 'b',
        });
        expect((result as { movie: number }).movie).toBeLessThan(4000);

        const made = new Database(getDatabasePath(), { readonly: true });
        try {
            expect(tables(phone.base)).toEqual(tables(made));
            expect(receipts(phone.base)).toEqual(receipts(made));
            expect(receipts(made)).toHaveLength(1);
        } finally {
            made.close();
        }
    }, 60_000);

    it('makes its tables once, and leaves a newer base alone', async () => {
        await phonePage(bundle, phone).ask('DB_GET_APP_PLAYLIST_METAS');
        expect(phone.base.pragma('user_version', { simple: true })).toBe(
            SCHEMA_GENERATION
        );
        phone.asked.length = 0;
        await phonePage(bundle, phone).ask('DB_GET_APP_PLAYLIST_METAS');
        expect(phone.asked[0]).toBe('PRAGMA user_version');
        expect(phone.asked.join('\n')).not.toMatch(/^\s*(CREATE|ALTER|DROP)/im);

        phone.base.pragma(`user_version = ${SCHEMA_GENERATION + 1}`);
        phone.asked.length = 0;
        try {
            expect(
                await phonePage(bundle, phone).ask('DB_GET_APP_PLAYLIST_METAS')
            ).toMatchObject({
                success: false,
                error: { name: 'DatabaseTooRecentError' },
            });
            expect(new Set(phone.asked)).toEqual(
                new Set(['PRAGMA user_version'])
            );
        } finally {
            phone.base.pragma(`user_version = ${SCHEMA_GENERATION}`);
        }
    }, 30_000);
});

const films = (count: number, from = 1) =>
    Array.from({ length: count }, (_, at) => ({
        name: `FR - Synthetic ${from + at} ${at % 3 ? 'é' : 'Été'} (${1990 + (at % 30)})`,
        stream_id: from + at,
        category_id: String(1 + (at % 2)),
        stream_icon: `http://provider.example/${from + at}.jpg`,
        rating: String(at % 10),
        added: String(1_700_000_000 + at),
        container_extension: 'mkv',
    }));

const account = (id: string) => ({
    id,
    name: `Synthetic ${id}`,
    serverUrl: `http://${id}.example`,
    username: 'synthetic',
    password: 'synthetic',
    type: 'xtream',
});

const CATEGORIES = [
    { category_name: 'Films', category_id: '1' },
    { category_name: 'Été', category_id: '2' },
];

const ASKED: [operation: DbWorkerOperation, payload?: object][] = [
    ['DB_GET_APP_PLAYLIST_METAS'],
    ['DB_CREATE_PLAYLIST', account('a')],
    ['DB_CREATE_PLAYLIST', account('b')],
    ['DB_GET_PLAYLIST', { playlistId: 'a' }],
    [
        'DB_SAVE_CATEGORIES',
        { playlistId: 'a', type: 'movies', categories: CATEGORIES },
    ],
    [
        'DB_SAVE_CATEGORIES',
        { playlistId: 'b', type: 'movies', categories: CATEGORIES },
    ],
    ['DB_GET_CATEGORIES', { playlistId: 'a', type: 'movies' }],
    [
        'DB_SAVE_CONTENT',
        { playlistId: 'a', type: 'movie', streams: films(300) },
    ],
    ['DB_GET_CONTENT', { playlistId: 'a', type: 'movie' }],
    ['DB_GET_CONTENT', { playlistId: 'a', type: 'movie', form: 'columns' }],
    // The folded index of the titles: « ete » finds « Été ».
    [
        'DB_SEARCH_CONTENT',
        { playlistId: 'a', searchTerm: 'ete', types: ['movie'] },
    ],
    ['DB_GET_GLOBAL_RECENTLY_ADDED', { kind: 'vod', limit: 20 }],
    ['DB_ADD_FAVORITE', { contentId: 3, playlistId: 'a' }],
    ['DB_GET_FAVORITES', { playlistId: 'a' }],
    // Refused by the base, in the same words.
    ['DB_ADD_FAVORITE', { contentId: 999_999, playlistId: 'a' }],
    ['DB_ADD_RECENT_ITEM', { contentId: 9, playlistId: 'a' }],
    ['DB_GET_RECENT_ITEMS', { playlistId: 'a' }],
    [
        'DB_SAVE_PLAYBACK_POSITION',
        {
            playlistId: 'a',
            data: {
                contentXtreamId: 12,
                contentType: 'vod',
                positionSeconds: 61.5,
                durationSeconds: 5400,
            },
        },
    ],
    // Refused by SQLite after a first row was written: neither is kept.
    [
        'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
        {
            playlistId: 'a',
            items: [70, null].map((contentXtreamId) => ({
                contentXtreamId,
                contentType: 'vod',
                positionSeconds: 30,
            })),
        },
    ],
    ['DB_GET_ALL_PLAYBACK_POSITIONS', { playlistId: 'a' }],
    // Its receipt is named by a hash (`receipts`).
    [
        'DB_RESTORE_XTREAM_FAVORITES',
        {
            playlistId: 'a',
            favorites: [
                {
                    xtreamId: 20,
                    contentType: 'movie',
                    addedAt: '2026-12-01T10:00:00.000Z',
                },
            ],
        },
    ],
    ['DB_GET_FAVORITES', { playlistId: 'a' }],
    ['DB_SET_APP_STATE', { key: 'synthetic', value: 'été ✓' }],
    ['DB_GET_APP_STATE', { key: 'synthetic' }],
];

interface Answer {
    readonly success: boolean;
    readonly result?: unknown;
    readonly error?: { readonly name?: string; readonly message?: string };
}

/** Each side writes its own « now »: only that one was written is compared. */
function comparable({ success, result, error }: Answer) {
    const today = new Date().toISOString().slice(0, 10);
    const same = JSON.stringify(
        { result, error: error?.message },
        (_, value) =>
            typeof value === 'string' && value.startsWith(today) ? 'now' : value
    );
    return { success, ...JSON.parse(same) };
}

function tables(base: Database.Database): unknown[] {
    return base
        .prepare(
            "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
        )
        .all();
}

function receipts(base: Database.Database): unknown[] {
    return base
        .prepare("SELECT key FROM app_state WHERE key LIKE '%-restore:%'")
        .all();
}

/** One side's questions and answers; `stop` ends that operation as soon as it starts. */
function talk(post: (message: DbWorkerIncomingMessage) => void) {
    const waiting = new Map<string, (answer: Answer) => void>();
    let toStop: string | undefined;
    const heard = (message: DbWorkerMessage): void => {
        if (message.type === 'response')
            waiting.get(message.requestId)?.(message as Answer);
        if (message.type !== 'event') return;
        const { operationId, status } = message.event as DbOperationEvent;
        if (toStop && operationId === toStop && status === 'started')
            post({ type: 'cancel', operationId: toStop });
    };
    const ask = (
        operation: DbWorkerOperation,
        payload: object = {},
        stop?: string
    ): Promise<Answer> => {
        toStop = stop;
        const requestId = `request-${waiting.size}`;
        return new Promise((resolve) => {
            waiting.set(requestId, resolve);
            post({ type: 'request', requestId, operation, payload });
        });
    };
    return { ask, heard };
}

/** The PC's worker as it is, in this process. */
async function pcWorker() {
    const port = createParentPortHarness<
        DbWorkerIncomingMessage,
        DbWorkerMessage
    >();
    jest.doMock('worker_threads', () => ({
        ...jest.requireActual('worker_threads'),
        parentPort: port.parentPort,
        workerData: {},
    }));
    const side = talk((message) => void port.getMessageHandler()(message));
    port.postMessage.mockImplementation((message) => side.heard(message));
    await import('../database.worker');
    const { closeWorkerDatabase } =
        await import('../database.worker-connection');
    return { ask: side.ask, close: closeWorkerDatabase };
}

/** PhoneBase.java's part: one statement asked, one answer, all in JSON. */
function phoneServer(file: string) {
    const base = new Database(file);
    base.pragma('foreign_keys = ON');
    const asked: string[] = [];
    let last: string | undefined;
    const run = (sql: string, values: unknown[]) => {
        const statement = base.prepare(sql);
        if (!statement.reader) {
            const { changes, lastInsertRowid } = statement.run(...values);
            return { c: [], r: [], n: changes, i: Number(lastInsertRowid) };
        }
        const c = statement.columns().map(({ name }) => name);
        return { c, r: statement.raw().all(...values), n: 0, i: 0 };
    };
    const answer = (body: string): [status: number, text: string] => {
        const { w, t, s, p } = JSON.parse(body) as {
            w: string;
            t: boolean;
            s: string;
            p: unknown[];
        };
        asked.push(s);
        // Only the worker that opened a transaction goes on with it; anyone
        // who starts anew undoes what was left open.
        if (t && !(base.inTransaction && w === last)) return [409, '{}'];
        if (!t && base.inTransaction) base.exec('ROLLBACK');
        last = w;
        // JSON has one kind of number: a whole one is bound as an integer.
        const values = p.map((value) =>
            Number.isSafeInteger(value) ? BigInt(value as number) : value
        );
        try {
            return [200, JSON.stringify(run(s, values))];
        } catch (error) {
            const { message } = error as Error;
            return [400, JSON.stringify({ message })];
        }
    };
    return { base, asked, answer };
}

/**
 * A browser serves a worker's messages in the order they come, whoever sent
 * them; Node empties a MessageChannel in one go: a « cancel » would wait.
 */
class OneQueueChannel {
    readonly port1: { onmessage?: () => void } = {};
    readonly port2 = {
        postMessage: () => void setImmediate(() => this.port1.onmessage?.()),
    };
}

function phonePage(bundle: string, server: ReturnType<typeof phoneServer>) {
    let toWorker: (event: { data: unknown }) => void = () => undefined;
    const side = talk(
        (message) =>
            void setImmediate(() =>
                toWorker({ data: structuredClone(message) })
            )
    );
    class WaitedRequest {
        status = 0;
        responseText = '';
        open(method: string, url: string, later: boolean): void {
            expect([method, url, later]).toEqual(['POST', '/api/base', false]);
        }
        send(body: string): void {
            [this.status, this.responseText] = server.answer(body);
        }
    }
    const scope: Record<string, unknown> = {
        XMLHttpRequest: WaitedRequest,
        MessageChannel: OneQueueChannel,
        MessagePort,
        TextEncoder,
        TextDecoder,
        crypto: globalThis.crypto,
        performance: globalThis.performance,
        console,
        setTimeout,
        clearTimeout,
        structuredClone,
        addEventListener: (_kind: string, heard: typeof toWorker) => {
            toWorker = heard;
        },
        postMessage: (message: DbWorkerMessage) =>
            side.heard(structuredClone(message)),
    };
    scope['self'] = scope;
    runInContext(bundle, createContext(scope));
    return { ask: side.ask };
}
