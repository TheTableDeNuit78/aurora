import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { xtreamContentFromColumns } from '@iptvnator/shared/interfaces';
import type {
    DbWorkerIncomingMessage,
    DbWorkerMessage,
    DbWorkerRequestMessage,
} from './database-worker.types';
import { createParentPortHarness } from './worker-performance-cancellation.test-helpers';

/**
 * "Show French content only" in the database worker (Hugo, 17 Nov 2026 at
 * 03:51: « Français seul, coché d'office »): the real worker connection
 * registers the two SQLite functions of the rule, and the worker follows the
 * value the main process gives it — `workerData` at start, then the
 * `french-content-only` control message.
 */
const ENV_NAMES = [
    'IPTVNATOR_PERF_CAPTURE',
    'IPTVNATOR_PERF_COUNT_SQL',
    'IPTVNATOR_E2E_DATA_DIR',
] as const;

describe('database worker French-only content', () => {
    const originalEnv = ENV_NAMES.map((name) => [name, process.env[name]]);
    let originalExitListeners: Array<(code: number) => void>;
    let dataDirectory: string | null = null;

    beforeEach(() => {
        originalExitListeners = process.listeners('exit');
    });

    afterEach(() => {
        for (const listener of process.listeners('exit')) {
            if (!originalExitListeners.includes(listener))
                process.removeListener('exit', listener);
        }
        for (const [name, value] of originalEnv) {
            if (value === undefined) delete process.env[name as string];
            else process.env[name as string] = value;
        }
        if (dataDirectory) {
            rmSync(dataDirectory, { force: true, recursive: true });
            dataDirectory = null;
        }
        jest.restoreAllMocks();
        // resetModules() empties the module cache, not the doMock factories:
        // without these, a test after startWorker() imports its fake
        // connection (getWorkerSqlite missing) once jest shuffles the order.
        for (const mocked of [
            'worker_threads',
            './database.worker-connection',
            '../database/operations/phone-catalog.operations',
            '../database/operations/content.operations',
            '../database/operations/tmdb-card-titles.operations',
            '../database/operations/placeholder-playlists',
            '../database/operations/french-audio-candidates.operations',
            '../database/operations/sound-tracks.operations',
            '../services/firebase-backup/backup-heard-apart',
            '../database/operations/xtream-catalog-answers',
        ]) {
            jest.dontMock(mocked);
        }
        jest.resetModules();
    });

    it('opens its connection with the two functions of the language rule', async () => {
        dataDirectory = mkdtempSync(join(tmpdir(), 'aurora-french-only-'));
        delete process.env['IPTVNATOR_PERF_CAPTURE'];
        delete process.env['IPTVNATOR_PERF_COUNT_SQL'];
        process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        jest.doMock('worker_threads', () => ({
            ...jest.requireActual('worker_threads'),
            parentPort: null,
            workerData: {},
        }));
        const connection = await import('./database.worker-connection');
        await connection.getWorkerDatabase();

        try {
            expect(
                connection
                    .getWorkerSqlite()
                    .prepare(
                        `SELECT aurora_foreign_title('EN - Synthetic title') AS en,
                                aurora_foreign_title('FR - Synthetic title') AS fr,
                                aurora_foreign_category('DE | Synthetic') AS de,
                                aurora_foreign_category('Synthetic') AS plain`
                    )
                    .get()
            ).toEqual({ en: 1, fr: 0, de: 1, plain: 0 });
        } finally {
            connection.closeWorkerDatabase();
        }
    });

    // 5-ACTUALISER-CATALOGUE-A-PART-F3: another worker writes the catalog
    // while a star is saved. SQLite refuses at once a transaction that read,
    // then writes; it waits for one that begins by taking its turn.
    it('takes its turn to write as a transaction begins, before it reads', async () => {
        dataDirectory = mkdtempSync(join(tmpdir(), 'aurora-write-turn-'));
        delete process.env['IPTVNATOR_PERF_CAPTURE'];
        delete process.env['IPTVNATOR_PERF_COUNT_SQL'];
        process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        jest.doMock('worker_threads', () => ({
            ...jest.requireActual('worker_threads'),
            parentPort: null,
            workerData: {},
        }));
        const connection = await import('./database.worker-connection');
        const app = await connection.getWorkerDatabase();
        const sqlite = connection.getWorkerSqlite();
        const other = new connection.Database(sqlite.name);
        try {
            sqlite.prepare('CREATE TABLE stars (n INTEGER)').run();
            other.pragma('busy_timeout = 0');
            const otherWrites = () => {
                try {
                    other.prepare('INSERT INTO stars VALUES (2)').run();
                    return 'written';
                } catch (error) {
                    return (error as { code?: string }).code;
                }
            };
            const readThenWrite = () => {
                sqlite.prepare('SELECT count(*) FROM stars').get();
                const meanwhile = otherWrites();
                sqlite.prepare('INSERT INTO stars VALUES (1)').run();
                return meanwhile;
            };
            expect(app.transaction(readThenWrite)).toBe('SQLITE_BUSY');
            expect(otherWrites()).toBe('written');
            expect(sqlite.transaction(readThenWrite)()).toBe('SQLITE_BUSY');
            expect(otherWrites()).toBe('written');
        } finally {
            other.close();
            connection.closeWorkerDatabase();
        }
    });

    async function startWorker(workerData: unknown) {
        const port = createParentPortHarness<
            DbWorkerIncomingMessage,
            DbWorkerMessage
        >();
        jest.doMock('worker_threads', () => ({
            ...jest.requireActual('worker_threads'),
            parentPort: port.parentPort,
            workerData,
        }));
        jest.doMock('./database.worker-connection', () => ({
            closeWorkerDatabase: jest.fn(),
            flushWorkerSqlStatementCount: jest.fn(),
            getWorkerDatabase: jest.fn().mockResolvedValue({}),
            getWorkerSqlite: () => 'the worker connection',
        }));
        await import('./database.worker');
        const filter = await import('../database/content-language-filter');
        const handle = port.getMessageHandler();
        // What the worker posts when it starts is not this spec's subject.
        port.postMessage.mockClear();
        return { filter, handle, port };
    }

    it('filters from its first read when the main process seeds it on', async () => {
        const { filter, handle, port } = await startWorker({
            frenchContentOnly: true,
        });
        expect(filter.isFrenchContentOnlyFilterActive()).toBe(true);

        await handle({ type: 'french-content-only', active: false });
        expect(filter.isFrenchContentOnlyFilterActive()).toBe(false);
        await handle({ type: 'french-content-only', active: true });
        expect(filter.isFrenchContentOnlyFilterActive()).toBe(true);
        // A control message, never answered.
        expect(port.postMessage).not.toHaveBeenCalled();
    });

    it('stays off without the seed, until the main process turns it on', async () => {
        const { filter, handle } = await startWorker({});
        expect(filter.isFrenchContentOnlyFilterActive()).toBe(false);

        await handle({ type: 'french-content-only', active: true });
        expect(filter.isFrenchContentOnlyFilterActive()).toBe(true);
    });

    // 3R-ECOUTE-TOUT: a new PC's Firebase read-back wrote titles heard on the
    // main process's connection; the worker's filter reads its rows again.
    it('reads the titles heard again when the main process says a read-back wrote some', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { filter, handle, port } = await startWorker({
            frenchContentOnly: true,
        });
        let rows: { key: string; value: string }[] = [];
        filter.registerContentLanguageFunctions({
            function: () => undefined,
            prepare: () => ({
                all: (like: string) =>
                    like.startsWith('aurora:heard-french:') ? rows : [],
            }),
        } as never);
        expect(filter.heardFrenchXtreamIds('account-r', 'movie')).toEqual([]);
        rows = [
            {
                key: 'aurora:heard-french:account-r',
                value: JSON.stringify({
                    'movie:61': {
                        f: true,
                        v: 'french',
                        n: 'NL - Synthetic Six',
                        t: 1,
                    },
                }),
            },
        ];

        await handle({
            type: 'request',
            requestId: 'reload-1',
            operation: 'DB_RELOAD_HEARD_FRENCH',
            payload: {},
        });
        expect(filter.heardFrenchXtreamIds('account-r', 'movie')).toEqual([61]);
        expect(port.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'response',
                requestId: 'reload-1',
                success: true,
                result: true,
            })
        );
    });

    // 5-BASE-TRAVAUX-DE-FOND-A-PART: a worker of its own goes once it
    // answered. The French names its searches would need are read for nothing,
    // and the deletion of an « Imported Playlist » source would be cut short.
    it('prepares no search and deletes no source for a question asked of a worker of its own', async () => {
        const names = jest.fn();
        const scanOnce = jest.fn();
        jest.doMock(
            '../database/operations/tmdb-card-titles.operations',
            () => ({
                ...jest.requireActual(
                    '../database/operations/tmdb-card-titles.operations'
                ),
                readFrenchNamesOnce: names,
            })
        );
        jest.doMock('../database/operations/placeholder-playlists', () => ({
            createPlaceholderPlaylistCleanup: () => ({ scanOnce }),
        }));
        jest.doMock(
            '../database/operations/french-audio-candidates.operations',
            () => ({
                ...jest.requireActual(
                    '../database/operations/french-audio-candidates.operations'
                ),
                getFrenchAudioCandidates: async () => ['listened next'],
            })
        );
        jest.doMock('../database/operations/sound-tracks.operations', () => ({
            ...jest.requireActual(
                '../database/operations/sound-tracks.operations'
            ),
            soundTracksToRead: () => ['read next'],
        }));
        jest.doMock('../database/operations/phone-catalog.operations', () => ({
            ...jest.requireActual(
                '../database/operations/phone-catalog.operations'
            ),
            getPhoneCatalogText: async () => ({ count: 0, parts: [] }),
        }));
        const readBack = jest.fn().mockResolvedValue({ marked: 0 });
        jest.doMock('../services/firebase-backup/backup-heard-apart', () => ({
            readBackHeard: readBack,
        }));
        const sync = jest.fn().mockResolvedValue({ added: 1, updated: 0 });
        jest.doMock('../database/operations/xtream-catalog-answers', () => ({
            ...jest.requireActual(
                '../database/operations/xtream-catalog-answers'
            ),
            syncXtreamCatalogAnswers: sync,
        }));
        const { handle, port } = await startWorker({ frenchContentOnly: true });
        const ask = async (
            operation: DbWorkerRequestMessage['operation'],
            payload: object
        ) => {
            await handle({
                type: 'request',
                requestId: operation,
                operation,
                payload,
            });
            return port.postMessage.mock.calls.at(-1)?.[0];
        };

        expect(await ask('DB_FRENCH_AUDIO_CANDIDATES', {})).toMatchObject({
            success: true,
            result: ['listened next'],
        });
        expect(
            await ask('DB_SOUND_TRACKS_TO_READ', { limit: 30, except: [] })
        ).toMatchObject({ success: true, result: ['read next'] });
        expect(
            await ask('DB_PHONE_CATALOG', { playlistId: 'pc-1', type: 'live' })
        ).toMatchObject({ success: true, result: { count: 0 } });
        const titles = { json: new Uint8Array([123, 125]) };
        expect(await ask('DB_READ_BACK_HEARD', titles)).toMatchObject({
            success: true,
            result: { marked: 0 },
        });
        expect(readBack.mock.calls).toEqual([
            ['the worker connection', titles],
        ]);
        // « Actualiser », by short commits: the clicks write meanwhile.
        const list = { playlistId: 'pc-1', type: 'movie' };
        expect(await ask('DB_SYNC_XTREAM_CATALOG_APART', list)).toMatchObject({
            success: true,
            result: { added: 1 },
        });
        expect(sync.mock.calls[0].slice(5)).toEqual([
            expect.objectContaining({ rowsPerTransaction: 1000 }),
            { acceptShrunk: false, apart: true },
        ]);
        expect(names).not.toHaveBeenCalled();
        expect(scanOnce).not.toHaveBeenCalled();

        // The app's worker, at its first request, as before.
        await ask('DB_RELOAD_HEARD_FRENCH', {});
        expect(names).toHaveBeenCalledTimes(1);
        expect(scanOnce).toHaveBeenCalledTimes(1);
    });

    // 5-ACTUALISER-CATALOGUE-A-PART-F3: a list read ahead while another worker
    // writes the catalog is never shown as the saved one.
    it('gives no catalog revision between the two marks of an update written apart', async () => {
        const can = jest.fn().mockResolvedValue(true);
        const sync = jest.fn().mockResolvedValue({ added: 0, updated: 0 });
        jest.doMock('../database/operations/xtream-catalog-answers', () => ({
            ...jest.requireActual(
                '../database/operations/xtream-catalog-answers'
            ),
            canSyncCatalogApart: can,
            syncXtreamCatalogAnswers: sync,
        }));
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { handle, port } = await startWorker({});
        const ask = async (
            operation: DbWorkerRequestMessage['operation'],
            payload: object = {}
        ) => {
            await handle({
                type: 'request',
                requestId: operation,
                operation,
                payload,
            });
            return (
                port.postMessage.mock.calls.at(-1)?.[0] as { result?: unknown }
            ).result;
        };
        const mark = { playlistId: 'pc-1', type: 'movie', mark: 'one' };
        const before = await ask('DB_GET_CATALOG_REVISION');
        expect(before).toEqual(expect.any(Number));

        // A first import: refused, this worker does it, in one go as before.
        can.mockResolvedValueOnce(false);
        expect(await ask('DB_BEGIN_CATALOG_SYNC_APART', mark)).toBe(false);
        expect(await ask('DB_GET_CATALOG_REVISION')).toBe(before);
        await ask('DB_SYNC_XTREAM_CATALOG', { ...mark, acceptShrunk: true });
        const [control, options] = sync.mock.calls[0].slice(5);
        expect(control.rowsPerTransaction).toBeUndefined();
        expect(options).toEqual({ acceptShrunk: true, apart: false });
        const imported = await ask('DB_GET_CATALOG_REVISION');

        expect(await ask('DB_BEGIN_CATALOG_SYNC_APART', mark)).toBe(true);
        expect(await ask('DB_GET_CATALOG_REVISION')).toBeNull();
        expect(await ask('DB_END_CATALOG_SYNC_APART', mark)).toBe(true);
        const after = await ask('DB_GET_CATALOG_REVISION');
        expect(after).toEqual(expect.any(Number));
        expect(after).not.toBe(imported);
    });

    // 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the PC's push asks the newest for the
    // phone with the rule forced (`frenchRule`), whatever the PC's box; the
    // PC's own Home asks without it, as before.
    it('reads the newest for the phone under the rule it is given, else as the PC', async () => {
        const phone = jest.fn().mockResolvedValue([{ title: 'phone' }]);
        const pc = jest.fn().mockResolvedValue([{ title: 'pc' }]);
        jest.doMock('../database/operations/phone-catalog.operations', () => ({
            ...jest.requireActual(
                '../database/operations/phone-catalog.operations'
            ),
            getPhoneRecentlyAdded: phone,
        }));
        jest.doMock('../database/operations/content.operations', () => ({
            ...jest.requireActual('../database/operations/content.operations'),
            getGlobalRecentlyAdded: pc,
        }));
        const { handle, port } = await startWorker({ frenchContentOnly: true });
        const ask = async (requestId: string, payload: object) => {
            await handle({
                type: 'request',
                requestId,
                operation: 'DB_GET_GLOBAL_RECENTLY_ADDED',
                payload,
            });
            return port.postMessage.mock.calls
                .map(([message]) => message as { requestId?: string })
                .find((message) => message.requestId === requestId);
        };

        expect(
            await ask('unticked', { kind: 'vod', limit: 48, frenchRule: false })
        ).toMatchObject({ success: true, result: [{ title: 'phone' }] });
        expect(phone).toHaveBeenLastCalledWith({}, 'vod', 48, false);
        await ask('ticked', { kind: 'series', limit: 48, frenchRule: true });
        expect(phone).toHaveBeenLastCalledWith({}, 'series', 48, true);
        expect(pc).not.toHaveBeenCalled();

        expect(
            await ask('pc', { kind: 'vod', limit: 24, playlistType: 'xtream' })
        ).toMatchObject({ success: true, result: [{ title: 'pc' }] });
        expect(pc).toHaveBeenLastCalledWith({}, 'vod', 24, 'xtream');
        // Both kinds at once is the PC's own read, never the phone's.
        await ask('all', { kind: 'all', limit: 24, frenchRule: true });
        expect(pc).toHaveBeenLastCalledWith({}, 'all', 24, undefined);
        expect(phone).toHaveBeenCalledTimes(2);
    });

    // 5-TRAJET-DES-LISTES-F3: the text carries every field the base reads for
    // a list; one added there and forgotten in the text fails here.
    it('answers a whole list as one text when the page asks so, else as its rows', async () => {
        const { selectContentFields } =
            await import('../database/operations/content-fields');
        const names = Object.keys(selectContentFields());
        const rows = [1, 2].map((row) =>
            Object.fromEntries(
                names.map((name, place) => [
                    name,
                    [row, `${name} é ${row}`, null][place % 3],
                ])
            )
        );
        jest.doMock('../database/operations/content.operations', () => ({
            ...jest.requireActual('../database/operations/content.operations'),
            getContent: async () => rows,
        }));
        const { handle, port } = await startWorker({});
        const ask = async (payload: object) => {
            await handle({
                type: 'request',
                requestId: 'list-1',
                operation: 'DB_GET_CONTENT',
                payload: { playlistId: 'pc-1', type: 'movie', ...payload },
            });
            const answer = port.postMessage.mock.calls.at(-1)?.[0];
            return (answer as { result?: unknown }).result;
        };

        const text = await ask({ form: 'columns' });
        expect(text).toEqual(expect.any(String));
        const read = xtreamContentFromColumns<object>(String(text));
        expect(read).toEqual(rows);
        expect(Object.keys(read[0])).toEqual(names);
        expect(await ask({})).toEqual(rows);
    });

    // 5-CATALOGUE-TELEPHONE-BLOQUE-MOTEUR-F5: any other answer is copied, as
    // before; this one, 43 MB of films, is handed over.
    it('answers the phone its catalog as text, its memory handed over', async () => {
        const parts = [new Uint8Array(3), new Uint8Array(5)];
        const read = jest
            .fn()
            .mockResolvedValue({ version: 'v', count: 1, parts });
        jest.doMock('../database/operations/phone-catalog.operations', () => ({
            ...jest.requireActual(
                '../database/operations/phone-catalog.operations'
            ),
            getPhoneCatalogText: read,
        }));
        const { handle, port } = await startWorker({});
        const ask = async (operation: DbWorkerRequestMessage['operation']) => {
            port.postMessage.mockClear();
            await handle({
                type: 'request',
                requestId: 'phone-1',
                operation,
                payload: { playlistId: 'pc-1', type: 'movie' },
            });
            return port.postMessage.mock.calls as unknown[][];
        };

        expect(await ask('DB_PHONE_CATALOG')).toEqual([
            [
                expect.objectContaining({
                    success: true,
                    result: { version: 'v', count: 1, parts },
                }),
                parts.map((part) => part.buffer),
            ],
        ]);
        expect(read).toHaveBeenCalledWith({}, 'pc-1', 'movie');
        expect(await ask('DB_RELOAD_HEARD_FRENCH')).toEqual([
            [expect.objectContaining({ success: true, result: true })],
        ]);
    });

    // 5-FILMS-F3: a list read ahead is shown only under the number it was
    // read with; the rule turned on or off, or any write, gives another.
    it('numbers the saved catalogs, anew after the rule or a write', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const { handle, port } = await startWorker({});
        let asked = 0;
        const ask = async (operation: string, payload: object = {}) => {
            const requestId = `number-${++asked}`;
            await handle({
                type: 'request',
                requestId,
                operation,
                payload,
            } as DbWorkerIncomingMessage);
            return port.postMessage.mock.calls
                .map(([message]) => message as { requestId?: string })
                .find((message) => message.requestId === requestId) as {
                result?: unknown;
            };
        };
        const number = async () =>
            (await ask('DB_GET_CATALOG_REVISION')).result;

        const first = await number();
        expect(first).toEqual(expect.any(Number));
        expect(await number()).toBe(first);

        await handle({ type: 'french-content-only', active: true });
        const ruled = await number();
        expect(ruled).not.toBe(first);

        // Refused by this empty base: a failed write may have kept a part.
        await ask('DB_SET_APP_STATE', { key: 'synthetic', value: '1' });
        expect(await number()).not.toBe(ruled);
    });
});
