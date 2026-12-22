import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
    DbWorkerIncomingMessage,
    DbWorkerMessage,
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
});
