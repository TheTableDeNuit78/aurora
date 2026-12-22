import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerDatabase } from './app/storage/server-database';

jest.mock('./app/storage/server-storage', () => ({
    ...jest.requireActual('./app/storage/server-storage'),
    openServerStorage: jest.fn(),
}));

// Loading `./main` (express, SQLite, migrations) in isolated modules is slow
// under load: see main.hosted.spec.ts.
jest.setTimeout(30_000);

// 3R-WEB-BACKEND-PORT-PRIS-DIT-ECOUTE-F4: the standalone backend (no PC
// parent), as the e2e sync server starts it — `node main.ts` with PORT and
// IPTVNATOR_STORAGE=server.
describe('standalone web backend listener', () => {
    const signals = ['SIGTERM', 'SIGINT'] as const;
    let before: Record<(typeof signals)[number], NodeJS.SignalsListener[]>;
    let directory: string;
    let database: ServerDatabase | undefined;
    let exited: Promise<number | undefined>;
    let saidListening: Promise<'listening'>;
    let logs: string[];
    let errors: string[];
    const holders: Server[] = [];

    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), 'iptvnator-web-listen-'));
        database = undefined;
        logs = [];
        errors = [];
        before = {
            SIGTERM: process.listeners('SIGTERM'),
            SIGINT: process.listeners('SIGINT'),
        };
        exited = new Promise((resolve) => {
            jest.spyOn(process, 'exit').mockImplementation((code) => {
                resolve(typeof code === 'number' ? code : undefined);
                return undefined as never;
            });
        });
        saidListening = new Promise((resolve) => {
            jest.spyOn(console, 'log').mockImplementation((...parts) => {
                logs.push(parts.join(' '));
                if (logs[logs.length - 1].includes('listening'))
                    resolve('listening');
            });
        });
        jest.spyOn(console, 'error').mockImplementation((...parts) => {
            errors.push(parts.join(' '));
        });
    });

    afterEach(async () => {
        for (const signal of signals)
            for (const listener of process.listeners(signal))
                if (!before[signal].includes(listener))
                    process.off(signal, listener as () => void);
        await Promise.all(
            holders
                .splice(0)
                .map(
                    (holder) =>
                        new Promise<void>((resolve) =>
                            holder.close(() => resolve())
                        )
                )
        );
        jest.restoreAllMocks();
        if (database?.sqlite.open) database.close();
        await rm(directory, { recursive: true, force: true });
    });

    /** A port another process already holds, on every interface like `app.listen(port)`. */
    async function takenPort(): Promise<number> {
        const holder = createServer();
        holders.push(holder);
        holder.listen(0);
        await once(holder, 'listening');
        return (holder.address() as AddressInfo).port;
    }

    async function startBackend(port: number): Promise<void> {
        jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_STORAGE: 'server',
            IPTVNATOR_DATA_DIR: join(directory, 'data'),
            IPTVNATOR_ACCESS_TOKEN: '',
            IPTVNATOR_HOSTED_ASSETS: '',
            PORT: String(port),
        });
        await jest.isolateModulesAsync(async () => {
            const { openServerStorage } =
                await import('./app/storage/server-storage');
            const actual = jest.requireActual<
                typeof import('./app/storage/server-storage')
            >('./app/storage/server-storage');
            jest.mocked(openServerStorage).mockImplementation(async () => {
                const storage = await actual.openServerStorage();
                database = storage.database;
                return storage;
            });
            await import('./main');
        });
    }

    it('exits with code 1 naming the taken port, never saying it listens, and closes its storage', async () => {
        const port = await takenPort();
        await startBackend(port);
        // Before the fix it wrote « listening » and never exited: fail then.
        expect(await Promise.race([exited, saidListening])).toBe(1);
        expect(errors.join('\n')).toContain(
            `could not listen on port ${port}: EADDRINUSE`
        );
        expect(logs.some((line) => line.includes('listening'))).toBe(false);
        expect(database?.sqlite.open).toBe(false);
    });

    it('says it listens on a free port, then closes on SIGTERM', async () => {
        await startBackend(0);
        expect(await Promise.race([exited, saidListening])).toBe('listening');
        expect(errors).toEqual([]);
        const shutdown = process
            .listeners('SIGTERM')
            .find((listener) => !before.SIGTERM.includes(listener));
        expect(shutdown).toBeDefined();
        (shutdown as () => void)();
        expect(await exited).toBe(0);
        expect(database?.sqlite.open).toBe(false);
    });
});
