import { EventEmitter, once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HostedServerWorkerMessage } from '@iptvnator/shared/interfaces';
import type { ServerDatabase } from './app/storage/server-database';

jest.mock('./app/hosted-listener', () => {
    const actual = jest.requireActual<typeof import('./app/hosted-listener')>(
        './app/hosted-listener'
    );
    return { listenHosted: jest.fn(actual.listenHosted) };
});
jest.mock('./app/storage/server-storage', () => ({
    ...jest.requireActual('./app/storage/server-storage'),
    openServerStorage: jest.fn(),
}));

// Each test loads the whole worker (`./main`: express, SQLite, migrations) in
// isolated modules. The first one took 762 ms alone, but over jest's default
// 5 s in 2 runs of the full web-backend suite in 19, cold or under load (8 Dec
// 2026, `notes/fenetre-1-7dec/web-backend-instable/`): loading, not a hang —
// a real hang still fails, at 30 s.
jest.setTimeout(30_000);

describe('hosted web backend worker', () => {
    const processWithParent = process as NodeJS.Process & {
        parentPort?: EventEmitter;
    };
    const originalParent = processWithParent.parentPort;
    let directory: string;
    let database: ServerDatabase | undefined;
    let parent: EventEmitter & {
        postMessage: (message: HostedServerWorkerMessage) => void;
    };
    let exited: Promise<number | undefined>;
    const servers: Server[] = [];

    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), 'iptvnator-web-worker-'));
        const assets = join(directory, 'pwa');
        await mkdir(assets);
        database = undefined;
        await writeFile(
            join(assets, 'index.html'),
            '<title>Synthetic hosted app</title>'
        );
        jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_STORAGE: 'server',
            IPTVNATOR_DATA_DIR: join(directory, 'data'),
            IPTVNATOR_ACCESS_TOKEN: 'synthetic-access-code',
            IPTVNATOR_HOSTED_ASSETS: assets,
            IPTVNATOR_HOSTED_LAN: '127.0.0.1',
            PORT: '0',
        });
        parent = Object.assign(new EventEmitter(), {
            postMessage: (message: HostedServerWorkerMessage) => {
                parent.emit('reply', message);
            },
        });
        processWithParent.parentPort = parent;
        exited = new Promise((resolve) => {
            jest.spyOn(process, 'exit').mockImplementation((code) => {
                resolve(typeof code === 'number' ? code : undefined);
                return undefined as never;
            });
        });
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(async () => {
        await Promise.all(
            servers.splice(0).map(
                (server) =>
                    new Promise<void>((resolve) => {
                        if (server.listening) server.close(() => resolve());
                        else resolve();
                    })
            )
        );
        if (originalParent) processWithParent.parentPort = originalParent;
        else delete processWithParent.parentPort;
        jest.restoreAllMocks();
        if (database?.sqlite.open) database.close();
        await rm(directory, { recursive: true, force: true });
    });

    async function startWorker(failSecond?: 'port' | 'startup') {
        const response = once(parent, 'reply');
        await jest.isolateModulesAsync(async () => {
            const { listenHosted } = await import('./app/hosted-listener');
            const { openServerStorage } =
                await import('./app/storage/server-storage');
            const actual = jest.requireActual<
                typeof import('./app/hosted-listener')
            >('./app/hosted-listener');
            jest.mocked(listenHosted).mockImplementation(async (...args) => {
                if (failSecond && servers.length === 1) {
                    throw Object.assign(new Error('synthetic listen failure'), {
                        code:
                            failSecond === 'port'
                                ? 'EADDRINUSE'
                                : 'EADDRNOTAVAIL',
                    });
                }
                const server = await actual.listenHosted(...args);
                servers.push(server);
                return server;
            });
            const realStorage = jest.requireActual<
                typeof import('./app/storage/server-storage')
            >('./app/storage/server-storage');
            jest.mocked(openServerStorage).mockImplementation(async () => {
                const storage = await realStorage.openServerStorage();
                database = storage.database;
                return storage;
            });
            await import('./main');
        });
        return (await response)[0] as HostedServerWorkerMessage;
    }

    it.each([
        ['at once', false],
        ['prepared, once told where to listen', true],
    ])(
        'announces readiness after both listeners serve the app and closes them before exiting: %s',
        async (_when, prepared) => {
            if (prepared) {
                process.env['IPTVNATOR_HOSTED_PREPARE'] = '1';
                process.env['IPTVNATOR_HOSTED_LAN'] = '';
            }
            const starting = startWorker();
            if (prepared) {
                // Its database open and its app built: it waits
                // (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8).
                while (!database)
                    await new Promise((resolve) => setTimeout(resolve, 5));
                await new Promise((resolve) => setTimeout(resolve, 100));
                expect(servers).toHaveLength(0);
                parent.emit('message', { data: { listen: '127.0.0.1' } });
            }
            const reply = await starting;
            expect(reply).toEqual({
                ready: true,
                instanceId: expect.any(String),
            });
            expect(servers).toHaveLength(2);
            for (const server of servers) {
                const { port } = server.address() as AddressInfo;
                const origin = `http://127.0.0.1:${port}`;
                const page = await fetch(origin + '/workspace/dashboard');
                expect(await page.text()).toContain('Synthetic hosted app');
                const api = await fetch(origin + '/api/v1/instance');
                expect(api.status).toBe(200);
                expect(await api.json()).toMatchObject({
                    instanceId: database?.instanceId,
                });
            }
            // Idea 174: a phone keeps a request open while its film plays;
            // the stop answers it at once, never held back nor cut by it.
            const { port } = servers[0].address() as AddressInfo;
            const kept = once(servers[0], 'request');
            const listening = fetch(
                `http://127.0.0.1:${port}/api/v1/aurora/playing/take?device=tel`,
                {
                    headers: {
                        Authorization: 'Bearer synthetic-access-code',
                        'x-iptvnator-instance-id': `${database?.instanceId}`,
                    },
                }
            );
            await kept;
            parent.emit('message', { data: 'stop' });
            expect(await (await listening).json()).toEqual({ take: false });
            expect(await exited).toBe(0);
            expect(servers.every((server) => !server.listening)).toBe(true);
            expect(database?.sqlite.open).toBe(false);
        }
    );

    it.each(['port', 'startup'] as const)(
        'closes the first listener and storage when the second reports a %s failure',
        async (failure) => {
            expect(await startWorker(failure)).toEqual({ error: failure });
            expect(await exited).toBe(1);
            expect(servers).toHaveLength(1);
            expect(servers[0].listening).toBe(false);
            expect(database?.sqlite.open).toBe(false);
        }
    );

    it('tells the PC of a device write the server kept, never of its own mirror nor of a refused one (T3, C245 b)', async () => {
        await startWorker();
        const told: HostedServerWorkerMessage[] = [];
        parent.on('reply', (message) => told.push(message));
        const { port } = servers[0].address() as AddressInfo;
        const sources = `http://127.0.0.1:${port}/api/v1/sources/`;
        const put = (id: string, headers: Record<string, string>) =>
            fetch(sources + id, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'If-None-Match': '*',
                    ...headers,
                },
                body: JSON.stringify({
                    id,
                    kind: 'm3u-url',
                    title: id,
                    url: `http://provider.example.test/${id}.m3u`,
                }),
            });
        const auth = { Authorization: 'Bearer synthetic-access-code' };
        // Refused (no code): nothing to tell.
        expect((await put('refused', {})).status).toBe(401);
        // The PC mirror's own write: the PC knows it already.
        expect(
            (await put('from-pc', { ...auth, 'x-aurora-mirror': '1' })).status
        ).toBe(201);
        // A read: nothing changed.
        expect((await fetch(sources, { headers: auth })).status).toBe(200);
        // The phone's write: the PC is told, with its path.
        const toldPhone = once(parent, 'reply');
        expect((await put('from-phone', auth)).status).toBe(201);
        expect((await toldPhone)[0]).toEqual({
            changed: '/v1/sources/from-phone',
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(told).toEqual([{ changed: '/v1/sources/from-phone' }]);
        parent.emit('message', { data: 'stop' });
        expect(await exited).toBe(0);
    });

    it("asks the PC's probe for its phone and gives the phone the PC's answer (C510 B)", async () => {
        await startWorker();
        const told: HostedServerWorkerMessage[] = [];
        parent.on('reply', (message) => told.push(message));
        const { port } = servers[0].address() as AddressInfo;
        const film = 'http://provider.example.test/movie/u/p/7.mkv';
        const asked = once(parent, 'reply');
        const answer = fetch(
            `http://127.0.0.1:${port}/api/v1/aurora/stream-probe`,
            {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer synthetic-access-code',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    url: film,
                    method: 'GET',
                    detectEmptyBody: true,
                }),
            }
        );
        const request = (await asked)[0] as {
            audioRelayRequest: { id: number };
        };
        expect(request).toEqual({
            audioRelayRequest: {
                id: expect.any(Number),
                kind: 'probe',
                probe: {
                    url: film,
                    method: 'GET',
                    userAgent: null,
                    referer: null,
                    origin: null,
                    detectEmptyBody: true,
                },
            },
        });
        parent.emit('message', {
            data: {
                audioRelayAnswer: {
                    id: request.audioRelayRequest.id,
                    kind: 'probe',
                    response: { status: 0, unreachable: true },
                },
            },
        });
        const response = await answer;
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ status: 0, unreachable: true });
        // A probe writes nothing: the PC mirror is told nothing.
        expect(told).toEqual([request]);
        parent.emit('message', { data: 'stop' });
        expect(await exited).toBe(0);
    });

    it("lends the PC's TMDB key to its phone, and tells it whom the PC saw on an account, from the PC's message only (3R-TEL-ACTEUR-TMDB-F5)", async () => {
        await startWorker();
        const { port } = servers[0].address() as AddressInfo;
        const auth = { Authorization: 'Bearer synthetic-access-code' };
        const status = async (headers: Record<string, string> = auth) => {
            const response = await fetch(
                `http://127.0.0.1:${port}/api/tmdb/status`,
                { headers }
            );
            return { status: response.status, body: await response.json() };
        };
        // Without the phone's code: refused, like the storage routes.
        expect((await status({})).status).toBe(401);
        expect((await status()).body).toEqual({ available: false });
        parent.emit('message', { data: { tmdbKey: 'CLE' } });
        const lent = await status();
        expect(lent.body).toEqual({ available: true });
        expect(JSON.stringify(lent.body)).not.toContain('CLE');
        // The PC took it back (key removed, or TMDB turned off there).
        parent.emit('message', { data: { tmdbKey: null } });
        expect((await status()).body).toEqual({ available: false });
        // DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026).
        const pcSeen = [{ username: 'u', at: Date.now() - 60_000 }];
        parent.emit('message', { data: { pcStops: [], pcSeen } });
        const plays = await fetch(
            `http://127.0.0.1:${port}/api/v1/aurora/playing`,
            {
                headers: {
                    ...auth,
                    'x-iptvnator-instance-id': `${database?.instanceId}`,
                },
            }
        );
        expect(await plays.json()).toMatchObject({
            othersSeen: [{ username: 'u' }],
        });
        parent.emit('message', { data: 'stop' });
        expect(await exited).toBe(0);
    });
});
