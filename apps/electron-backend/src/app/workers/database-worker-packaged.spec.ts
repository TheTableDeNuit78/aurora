import Database from 'better-sqlite3';
import { buildSync } from 'esbuild';
import { once } from 'node:events';
import {
    closeSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readdirSync,
    rmSync,
    writeFileSync,
    writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
    __databaseConnectionTestHooks,
    CHECK_MARK_SUFFIX,
} from '@iptvnator/shared/database';
import type {
    DbCheckOperation,
    DbWorkerOperation,
    DbWorkerResponseMessage,
} from './database-worker.types';

describe('database worker in a packaged resource layout', () => {
    it.each([false, true])(
        'loads sources with SQLite available only in app.asar.unpacked (minify=%s)',
        async (minify) => {
            const directory = mkdtempSync(
                join(tmpdir(), 'iptvnator-packaged-db-')
            );
            let worker: Worker | undefined;
            try {
                const { bundle, nativeModules } = packagedWorker(
                    directory,
                    minify
                );

                const dataRoot = join(directory, 'data');
                seedPlaylist(join(dataRoot, 'databases'), 'original');
                worker = new Worker(bundle, {
                    execArgv: [],
                    env: {
                        ...process.env,
                        NODE_PATH: '',
                        IPTVNATOR_E2E_DATA_DIR: dataRoot,
                        IPTVNATOR_PERF_CAPTURE: '0',
                    },
                    workerData: { nativeModuleSearchPaths: [nativeModules] },
                });
                expect(await nextMessage(worker)).toEqual({ type: 'ready' });
                // 4-24 c: the checks of the base load in the packaged bundle
                // (SQLite only in app.asar.unpacked) and answer before the
                // worker opens its own connection.
                expect(
                    await request(worker, 'DB_CHECK_MARKED_DATABASE')
                ).toMatchObject({
                    success: true,
                    result: { state: 'unmarked' },
                });
                expect(await request(worker, 'DB_QUICK_CHECK')).toMatchObject({
                    success: true,
                    result: [],
                });
                const metas = await request(
                    worker,
                    'DB_GET_APP_PLAYLIST_METAS'
                );
                expect(metas).toMatchObject({
                    success: true,
                    result: [{ _id: 'original' }],
                });
            } finally {
                await worker?.terminate();
                rmSync(directory, { recursive: true, force: true });
            }
        },
        30_000
    );

    // 4-24 c: the first request of a start, on a base a worker marked. The
    // check runs with no connection of the worker on the base — Windows
    // refuses to move a file SQLite holds open: an open first would leave the
    // damaged base where it is, never rebuilt.
    it('rebuilds a marked damaged base before the worker opens it', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'iptvnator-packaged-db-'));
        let worker: Worker | undefined;
        try {
            const { bundle, nativeModules } = packagedWorker(directory, false);
            const dataRoot = join(directory, 'data');
            const databases = join(dataRoot, 'databases');
            const base = damagedMarkedBase(databases);
            const env: NodeJS.ProcessEnv = {
                ...process.env,
                NODE_PATH: '',
                IPTVNATOR_E2E_DATA_DIR: dataRoot,
                IPTVNATOR_PERF_CAPTURE: '0',
            };
            worker = new Worker(bundle, {
                execArgv: [],
                env,
                workerData: { nativeModuleSearchPaths: [nativeModules] },
            });
            expect(await nextMessage(worker)).toEqual({ type: 'ready' });
            expect(
                await request(worker, 'DB_CHECK_MARKED_DATABASE')
            ).toMatchObject({
                success: true,
                result: {
                    state: 'rebuilt',
                    rebuild: { ownPartial: ['kept'], cataloguePartial: [] },
                },
            });
            expect(
                readdirSync(databases).filter((name) =>
                    name.startsWith('base-abimee-')
                )
            ).toHaveLength(1);
            expect(existsSync(base + CHECK_MARK_SUFFIX)).toBe(false);
            const rebuilt = new Database(base, { readonly: true });
            try {
                expect(
                    rebuilt.pragma('integrity_check', { simple: true })
                ).toBe('ok');
                const rows = rebuilt
                    .prepare('SELECT count(*) FROM kept')
                    .pluck()
                    .get() as number;
                // The damaged page's rows only: the rest of the table is back.
                expect(rows).toBeGreaterThan(KEPT_ROWS / 2);
                expect(rows).toBeLessThan(KEPT_ROWS);
            } finally {
                rebuilt.close();
            }
        } finally {
            await worker?.terminate();
            rmSync(directory, { recursive: true, force: true });
        }
    }, 30_000);
});

/** The worker bundled as the app ships it: SQLite only in app.asar.unpacked. */
function packagedWorker(
    directory: string,
    minify: boolean
): { bundle: string; nativeModules: string } {
    const nativeModules = join(directory, 'app.asar.unpacked', 'node_modules');
    cpSync(
        dirname(require.resolve('better-sqlite3/package.json')),
        join(nativeModules, 'better-sqlite3'),
        { recursive: true }
    );
    const bundle = join(
        directory,
        'dist',
        'apps',
        'electron-backend',
        'workers',
        'database.worker.js'
    );
    buildSync({
        entryPoints: [
            resolve('apps/electron-backend/src/app/workers/database.worker.ts'),
        ],
        outfile: bundle,
        bundle: true,
        platform: 'node',
        target: 'node18',
        format: 'cjs',
        external: ['better-sqlite3'],
        tsconfig: resolve('tsconfig.base.json'),
        minify,
    });
    return { bundle, nativeModules };
}

const KEPT_ROWS = 2000;

/**
 * A base of his own rows (`kept`, not the catalogue), the leaf in the middle
 * of the table overwritten with 0xFF, and the mark a worker leaves.
 */
function damagedMarkedBase(directory: string): string {
    mkdirSync(directory, { recursive: true });
    const filename = join(directory, 'iptvnator.db');
    const sqlite = new Database(filename);
    const { leaf, pageSize } = (() => {
        try {
            sqlite.exec(
                'CREATE TABLE kept (id INTEGER PRIMARY KEY, label TEXT NOT NULL)'
            );
            const add = sqlite.prepare(
                'INSERT INTO kept (id, label) VALUES (?, ?)'
            );
            sqlite.transaction(() => {
                for (let id = 1; id <= KEPT_ROWS; id++) {
                    add.run(id, `ligne-${id}`);
                }
            })();
            const leaves = sqlite
                .prepare(
                    "SELECT pageno FROM dbstat WHERE name = 'kept' AND pagetype = 'leaf' ORDER BY path"
                )
                .pluck()
                .all() as number[];
            return {
                leaf: leaves[Math.floor(leaves.length / 2)],
                pageSize: sqlite.pragma('page_size', {
                    simple: true,
                }) as number,
            };
        } finally {
            sqlite.close();
        }
    })();
    const fd = openSync(filename, 'r+');
    try {
        writeSync(
            fd,
            Buffer.alloc(pageSize, 0xff),
            0,
            pageSize,
            (leaf - 1) * pageSize
        );
    } finally {
        closeSync(fd);
    }
    writeFileSync(
        filename + CHECK_MARK_SUFFIX,
        JSON.stringify({
            since: '2026-12-16T02:18:00.000Z',
            source: 'database-worker',
        })
    );
    return filename;
}

function seedPlaylist(directory: string, id: string): string {
    mkdirSync(directory, { recursive: true });
    const filename = join(directory, 'iptvnator.db');
    const sqlite = new Database(filename);
    try {
        const statement =
            __databaseConnectionTestHooks.createTableStatements.find((sql) =>
                sql.startsWith('CREATE TABLE IF NOT EXISTS playlists')
            );
        if (!statement) throw new Error('Missing playlists schema');
        sqlite.exec(statement);
        sqlite
            .prepare(
                'INSERT INTO playlists (id, name, type, favorites) VALUES (?, ?, ?, ?)'
            )
            .run(id, 'Saved source', 'm3u-url', '["saved-favorite"]');
    } finally {
        sqlite.close();
    }
    return filename;
}

async function nextMessage(worker: Worker): Promise<unknown> {
    const [message] = await once(worker, 'message', {
        signal: AbortSignal.timeout(15_000),
    });
    return message;
}

async function request(
    worker: Worker,
    operation: DbWorkerOperation | DbCheckOperation
): Promise<DbWorkerResponseMessage> {
    const response = nextMessage(worker);
    worker.postMessage({
        type: 'request',
        requestId: operation,
        operation,
        payload: {},
    });
    return (await response) as DbWorkerResponseMessage;
}
