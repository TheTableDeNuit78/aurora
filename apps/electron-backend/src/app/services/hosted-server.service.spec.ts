import { EventEmitter } from 'node:events';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { app, ipcMain, utilityProcess, type BrowserWindow } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    auroraHomeHiddenMark,
    parseAuroraHomeHiddenStore,
    HOSTED_MIRROR_APPLIED,
    HOSTED_MIRROR_HEADER,
    HOSTED_MIRROR_INCOMING,
    HOSTED_SERVER_ACCESS_CODE,
    HOSTED_SERVER_CONTROL,
    HOSTED_SERVER_PORT,
    type HostedServerWorkerMessage,
} from '@iptvnator/shared/interfaces';
import { audioRelay } from '../events/audio-relay.events';
import { databaseWorkerClient } from './database-worker-client';
import { pcAccountsChanged } from './hosted-mirror-signal';
import {
    connectHostedTv,
    hostedLanAddressFor,
    hostedTvStatusChanged,
    registerHostedServerEvents,
    restoreHostedServer,
    stopHostedServerForRestart,
    stopHostedServerOnQuit,
} from './hosted-server.service';
import { getHostedServerAccessCode } from './hosted-server-session';
import {
    HOSTED_MIRROR_LINKS,
    HOSTED_SERVER_ENABLED,
    HOSTED_SERVER_LAN_ADDRESS,
    store,
} from './store.service';

jest.mock('electron', () => ({
    app: { isPackaged: true, getAppPath: jest.fn() },
    ipcMain: { handle: jest.fn() },
    utilityProcess: { fork: jest.fn() },
}));
jest.mock('node:os', () => ({
    ...jest.requireActual('node:os'),
    networkInterfaces: jest.fn(),
}));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: jest.fn(),
}));
jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('./store.service', () => ({
    HOSTED_MIRROR_ACTIVITY: 'HOSTED_MIRROR_ACTIVITY',
    HOSTED_MIRROR_DEVICE: 'HOSTED_MIRROR_DEVICE',
    HOSTED_MIRROR_LINKS: 'HOSTED_MIRROR_LINKS',
    HOSTED_MIRROR_MUTED: 'HOSTED_MIRROR_MUTED',
    HOSTED_MIRROR_HOME_HIDDEN: 'HOSTED_MIRROR_HOME_HIDDEN',
    HOSTED_SERVER_ENABLED: 'HOSTED_SERVER_ENABLED',
    HOSTED_SERVER_LAN_ADDRESS: 'HOSTED_SERVER_LAN_ADDRESS',
    store: { get: jest.fn(), set: jest.fn() },
}));

const lanAddress = '192.168.40.5';
const localUrl = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
const lanUrl = `http://${lanAddress}:${HOSTED_SERVER_PORT}`;
const ready = { ready: true, instanceId: 'synthetic-instance' } as const;

describe('desktop hosted server lifecycle', () => {
    let directory: string;
    const mainFrame = {};
    const webContents = { mainFrame, send: jest.fn() };
    const event = { sender: webContents, senderFrame: mainFrame };
    const settings = new Map<string, unknown>();

    const invoke = (
        channel: string,
        command?: unknown,
        sender: unknown = event
    ) => {
        const registration = jest
            .mocked(ipcMain.handle)
            .mock.calls.find(([name]) => name === channel);
        if (!registration)
            throw new Error('Hosted server IPC was not registered');
        return registration[1](
            sender as Parameters<(typeof registration)[1]>[0],
            command
        );
    };
    const control = (command: unknown) =>
        invoke(HOSTED_SERVER_CONTROL, command);

    function addAssets(entry: string, assets: string) {
        mkdirSync(dirname(entry), { recursive: true });
        mkdirSync(assets, { recursive: true });
        writeFileSync(entry, '');
        writeFileSync(
            join(assets, 'index.html'),
            '<title>Synthetic PWA</title>'
        );
    }

    function nextWorker(message?: HostedServerWorkerMessage) {
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(() =>
                queueMicrotask(() => worker.emit('exit', 0))
            ),
            kill: jest.fn(() => {
                queueMicrotask(() => worker.emit('exit', 1));
                return true;
            }),
        });
        jest.mocked(utilityProcess.fork).mockImplementationOnce(() => {
            queueMicrotask(() =>
                message
                    ? worker.emit('message', message)
                    : worker.emit('exit', 1)
            );
            return worker as unknown as ReturnType<typeof utilityProcess.fork>;
        });
        return worker;
    }

    beforeEach(() => {
        jest.resetAllMocks();
        settings.clear();
        directory = mkdtempSync(join(tmpdir(), 'iptvnator-hosted-unit-'));
        jest.mocked(getIptvnatorDataRoot).mockReturnValue(directory);
        jest.mocked(app.getAppPath).mockReturnValue(directory);
        jest.replaceProperty(app, 'isPackaged', true);
        jest.mocked(networkInterfaces).mockReturnValue({
            fixture: [
                {
                    address: lanAddress,
                    family: 'IPv4',
                    internal: false,
                    cidr: `${lanAddress}/24`,
                    netmask: '255.255.255.0',
                    mac: '00:00:00:00:00:00',
                },
                {
                    address: '203.0.113.5',
                    family: 'IPv4',
                    internal: false,
                    cidr: '203.0.113.5/24',
                    netmask: '255.255.255.0',
                    mac: '00:00:00:00:00:00',
                },
            ],
        });
        (store.get as jest.Mock).mockImplementation((key, fallback) =>
            settings.has(key) ? settings.get(key) : fallback
        );
        (store.set as jest.Mock).mockImplementation((key, value) =>
            settings.set(key, value)
        );
        jest.mocked(databaseWorkerClient.request).mockResolvedValue([]);
        registerHostedServerEvents(
            () =>
                ({
                    webContents,
                    isDestroyed: () => false,
                }) as unknown as BrowserWindow
        );
    });

    afterEach(async () => {
        await stopHostedServerForRestart();
        jest.restoreAllMocks();
        rmSync(directory, { recursive: true, force: true });
    });

    it('inherits the parent environment and overrides hosted server settings', async () => {
        jest.replaceProperty(process, 'env', {
            SystemRoot: 'C:\\SyntheticWindows',
            PATH: 'C:\\SyntheticWindows\\System32',
            TEMP: directory,
            IPTVNATOR_STORAGE: 'local',
            IPTVNATOR_DATA_DIR: 'parent-data',
            IPTVNATOR_E2E_DATA_DIR: directory,
            IPTVNATOR_SOURCE_PROFILE: 'a'.repeat(64),
            IPTVNATOR_ACCESS_TOKEN: 'parent-token',
            IPTVNATOR_HOSTED_ASSETS: 'parent-assets',
            IPTVNATOR_HOSTED_LAN: '192.168.40.99',
            PORT: '9999',
        });
        const parentEnvironment = { ...process.env };
        const entry = join(directory, 'hosted-backend/main.cjs');
        const assets = join(directory, 'hosted-pwa');
        addAssets(entry, assets);
        nextWorker(ready);

        expect(await control({ start: true })).toMatchObject({
            state: 'running',
        });
        expect(utilityProcess.fork).toHaveBeenCalledWith(
            entry,
            [],
            expect.objectContaining({
                env: {
                    ...parentEnvironment,
                    IPTVNATOR_STORAGE: 'server',
                    IPTVNATOR_DATA_DIR: join(directory, 'hosted-server'),
                    IPTVNATOR_E2E_DATA_DIR: '',
                    IPTVNATOR_SOURCE_PROFILE: '',
                    IPTVNATOR_ACCESS_TOKEN: invoke(HOSTED_SERVER_ACCESS_CODE),
                    IPTVNATOR_HOSTED_ASSETS: assets,
                    IPTVNATOR_HOSTED_LAN: '',
                    PORT: String(HOSTED_SERVER_PORT),
                },
            })
        );
        expect(process.env).toEqual(parentEnvironment);
    });

    it('starts only once for concurrent requests and restores the same local access code', async () => {
        const entry = join(directory, 'hosted-backend/main.cjs');
        const assets = join(directory, 'hosted-pwa');
        addAssets(entry, assets);
        const worker = nextWorker(ready);

        const [status, repeated] = await Promise.all([
            control({ start: true }),
            control({ start: true }),
        ]);
        expect(status).toMatchObject({
            state: 'running',
            localUrl,
            autoStart: true,
        });
        expect(repeated).toEqual(status);
        expect(status.lanUrl).toBeUndefined();
        expect(utilityProcess.fork).toHaveBeenCalledTimes(1);
        const code = invoke(HOSTED_SERVER_ACCESS_CODE);
        // 3R-TEL-CODE6: 6 digits, typed by hand on the phone.
        expect(code).toMatch(/^\d{6}$/);
        expect(utilityProcess.fork).toHaveBeenCalledWith(
            entry,
            [],
            expect.objectContaining({
                env: expect.objectContaining({
                    IPTVNATOR_HOSTED_ASSETS: assets,
                    IPTVNATOR_ACCESS_TOKEN: code,
                    IPTVNATOR_HOSTED_LAN: '',
                }),
            })
        );
        expect(
            getHostedServerAccessCode({
                apiUrl: localUrl + '/api',
                instanceId: ready.instanceId,
            })
        ).toBe(code);
        expect(
            getHostedServerAccessCode({
                apiUrl: localUrl + '/api',
                instanceId: 'different-instance',
            })
        ).toBe('');
        expect(
            getHostedServerAccessCode({
                apiUrl: 'https://fixture.test/api',
                instanceId: ready.instanceId,
            })
        ).toBe('');

        expect(await stopHostedServerForRestart()).toMatchObject({
            state: 'stopped',
            autoStart: true,
        });
        expect(worker.postMessage).toHaveBeenCalledWith('stop');
        expect(getHostedServerAccessCode()).toBe('');
        nextWorker(ready);
        expect(await restoreHostedServer()).toMatchObject({ state: 'running' });
        expect(invoke(HOSTED_SERVER_ACCESS_CODE)).toBe(code);
        expect(await control('stop')).toMatchObject({
            state: 'stopped',
            autoStart: false,
        });
        expect(() => invoke(HOSTED_SERVER_ACCESS_CODE)).toThrow(
            'Server is unavailable'
        );
    });

    it('exposes the chosen private address only while it remains assigned', async () => {
        const entry = join(directory, 'web-backend/main.cjs');
        const assets = join(directory, 'hosted-pwa/browser');
        addAssets(entry, assets);
        jest.replaceProperty(app, 'isPackaged', false);
        jest.mocked(app.getAppPath).mockReturnValue(
            join(directory, 'electron-backend')
        );
        mkdirSync(app.getAppPath());
        expect(control('status')).toMatchObject({
            availableAddresses: [lanAddress],
        });
        expect(() =>
            control({ start: true, lanAddress: '203.0.113.5' })
        ).toThrow('Invalid hosted server address');
        expect(() => control({ start: true, lanAddress: 42 })).toThrow(
            'Invalid hosted server address'
        );
        const worker = nextWorker(ready);
        expect(await control({ start: true, lanAddress })).toMatchObject({
            lanUrl,
            lanAddress,
        });
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe(lanAddress);
        jest.mocked(networkInterfaces).mockReturnValue({});
        expect(control('status').lanUrl).toBeUndefined();
        const exited = new Promise<void>((resolve) =>
            worker.once('exit', resolve)
        );
        stopHostedServerOnQuit();
        await exited;
        expect(getHostedServerAccessCode()).toBe('');
    });

    it("C329 a: answers the server's sound relay requests, and closes the phone's relays when it exits", async () => {
        const closeOwner = jest
            .spyOn(audioRelay, 'closeOwner')
            .mockImplementation(() => undefined);
        try {
            addAssets(
                join(directory, 'hosted-backend/main.cjs'),
                join(directory, 'hosted-pwa')
            );
            const worker = nextWorker(ready);
            await control({ start: true, lanAddress });
            const exited = new Promise<void>((resolve) =>
                worker.once('exit', resolve)
            );

            worker.emit('message', {
                audioRelayRequest: { id: 9, kind: 'close', token: 'gone' },
            });
            await exited;

            expect(worker.postMessage).toHaveBeenCalledWith({
                audioRelayAnswer: { id: 9, kind: 'close' },
            });
            expect(closeOwner).toHaveBeenCalledWith(-1);
        } finally {
            closeOwner.mockRestore();
        }
    });

    // C233 a: the box gave the PC another address — the phone's QR keeps
    // working once rescanned, without choosing the address again.
    it('takes the closest private address in place of a gone one, and keeps it', async () => {
        addAssets(
            join(directory, 'hosted-backend/main.cjs'),
            join(directory, 'hosted-pwa')
        );
        settings.set(HOSTED_SERVER_ENABLED, true);
        settings.set(HOSTED_SERVER_LAN_ADDRESS, '192.168.40.17');
        nextWorker(ready);

        expect(await restoreHostedServer()).toMatchObject({
            state: 'running',
            lanAddress,
            lanUrl,
        });
        expect(utilityProcess.fork).toHaveBeenCalledWith(
            expect.any(String),
            [],
            expect.objectContaining({
                env: expect.objectContaining({
                    IPTVNATOR_HOSTED_LAN: lanAddress,
                }),
            })
        );
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe(lanAddress);
    });

    it('chooses the gone address’s network first, never a public one', () => {
        expect(
            hostedLanAddressFor('192.168.1.20', [
                '10.0.0.4',
                '192.168.1.31',
                '192.168.40.5',
            ])
        ).toBe('192.168.1.31');
        expect(hostedLanAddressFor('192.168.1.20', ['10.0.0.4'])).toBe(
            '10.0.0.4'
        );
        expect(hostedLanAddressFor('192.168.1.20', ['192.168.1.20'])).toBe(
            '192.168.1.20'
        );
        // Never shared, or nothing on the network: local only.
        expect(hostedLanAddressFor('', ['192.168.1.31'])).toBe('');
        expect(hostedLanAddressFor('192.168.1.20', [])).toBe('');
    });

    it.each([
        ['port conflict', { error: 'port' }, 'port'],
        ['worker exit before readiness', undefined, 'startup'],
    ] as const)(
        'reports a %s and lets the user disable automatic hosting',
        async (_label, message, error) => {
            addAssets(
                join(directory, 'hosted-backend/main.cjs'),
                join(directory, 'hosted-pwa')
            );
            settings.set(HOSTED_SERVER_ENABLED, true);
            nextWorker(message);
            expect(await restoreHostedServer()).toMatchObject({
                state: 'error',
                error,
                autoStart: true,
            });
            expect(await control('stop')).toMatchObject({
                state: 'stopped',
                autoStart: false,
            });
            expect(getHostedServerAccessCode()).toBe('');
        }
    );

    it('does not start without packaged assets or with an invalid saved access code', async () => {
        expect(await control({ start: true })).toEqual({
            state: 'unavailable',
        });
        addAssets(
            join(directory, 'hosted-backend/main.cjs'),
            join(directory, 'hosted-pwa')
        );
        const hostedDir = join(directory, 'hosted-server');
        mkdirSync(hostedDir);
        writeFileSync(join(hostedDir, 'access-code'), 'invalid');
        expect(await control({ start: true })).toMatchObject({
            state: 'error',
            error: 'startup',
            autoStart: false,
        });
        expect(utilityProcess.fork).not.toHaveBeenCalled();
    });

    // 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:58-15:00): the 20-sign code of
    // before gives way to 6 fixed digits, and the server starts with them.
    it('replaces an access code of before by 6 digits and keeps them across restarts', async () => {
        addAssets(
            join(directory, 'hosted-backend/main.cjs'),
            join(directory, 'hosted-pwa')
        );
        const hostedDir = join(directory, 'hosted-server');
        mkdirSync(hostedDir);
        const oldCode = 'a1b2c3d4e5f6a7b8c9d0';
        writeFileSync(join(hostedDir, 'access-code'), oldCode);
        nextWorker(ready);
        expect(await control({ start: true })).toMatchObject({
            state: 'running',
        });
        const code = invoke(HOSTED_SERVER_ACCESS_CODE);
        expect(code).toMatch(/^\d{6}$/);
        expect(readFileSync(join(hostedDir, 'access-code'), 'utf8')).toBe(code);
        expect(utilityProcess.fork).toHaveBeenCalledWith(
            expect.any(String),
            [],
            expect.objectContaining({
                env: expect.objectContaining({ IPTVNATOR_ACCESS_TOKEN: code }),
            })
        );
        expect(await stopHostedServerForRestart()).toMatchObject({
            state: 'stopped',
        });
        nextWorker(ready);
        expect(await restoreHostedServer()).toMatchObject({ state: 'running' });
        expect(invoke(HOSTED_SERVER_ACCESS_CODE)).toBe(code);
        await control('stop');
    });

    it('rejects foreign windows, child frames and unsupported commands', () => {
        expect(() =>
            invoke(
                HOSTED_SERVER_CONTROL,
                { start: true },
                { ...event, sender: { mainFrame } }
            )
        ).toThrow('Invalid hosted server request');
        expect(() =>
            invoke(HOSTED_SERVER_ACCESS_CODE, undefined, {
                ...event,
                senderFrame: {},
            })
        ).toThrow('Invalid hosted server request');
        expect(() => control('restart')).toThrow(
            'Invalid hosted server command'
        );
        expect(utilityProcess.fork).not.toHaveBeenCalled();
    });

    describe('the accounts mirror (T3, C245 b)', () => {
        const wait = (ms: number) =>
            new Promise((resolve) => setTimeout(resolve, ms));
        const phoneAccount = {
            id: 'phone-1',
            kind: 'm3u-url' as const,
            title: 'Ajouté sur le téléphone',
            url: 'http://provider.example.test/list.m3u',
        };

        async function startServer() {
            addAssets(
                join(directory, 'hosted-backend/main.cjs'),
                join(directory, 'hosted-pwa')
            );
            const worker = nextWorker(ready);
            expect(await control({ start: true })).toMatchObject({
                state: 'running',
            });
            return worker;
        }

        it('runs when the server is ready, when the PC writes an account and when a device wrote on the server — never while stopped', async () => {
            const fetch = jest
                .spyOn(globalThis, 'fetch')
                .mockImplementation(async () => Response.json({ entries: [] }));
            pcAccountsChanged();
            await wait(600);
            expect(fetch).not.toHaveBeenCalled();

            const worker = await startServer();
            await wait(600);
            expect(fetch).toHaveBeenCalledTimes(1);
            const [url, init] = fetch.mock.calls[0];
            expect(url).toBe(`${localUrl}/api/v1/sources`);
            expect(init?.headers).toMatchObject({
                Authorization: `Bearer ${invoke(HOSTED_SERVER_ACCESS_CODE)}`,
                [HOSTED_MIRROR_HEADER]: '1',
            });
            expect(databaseWorkerClient.request).toHaveBeenCalledWith(
                'DB_GET_APP_PLAYLISTS',
                {}
            );

            pcAccountsChanged();
            pcAccountsChanged();
            await wait(600);
            expect(fetch).toHaveBeenCalledTimes(2);

            worker.emit('message', { changed: '/v1/sources/phone-1' });
            await wait(600);
            expect(fetch).toHaveBeenCalledTimes(3);
            expect(settings.get(HOSTED_MIRROR_LINKS)).toEqual({});

            await stopHostedServerForRestart();
            pcAccountsChanged();
            worker.emit('message', { changed: '/v1/sources/phone-1' });
            await wait(600);
            expect(fetch).toHaveBeenCalledTimes(3);
        });

        it('C249 b: the phone asked for the TV — the PC takes it at once through its own TV service, answers, and tells the phone what the TV does; never the mirror, never while stopped', async () => {
            const start = jest.fn(async () => ({ ok: true as const }));
            const tv = {
                discover: jest.fn(async () => []),
                start,
                control: jest.fn(async () => undefined),
                status: null,
            };
            connectHostedTv(tv);
            const request = {
                id: 'tel-1',
                kind: 'start',
                start: {
                    deviceId: 'tv-1',
                    queue: [
                        {
                            url: 'http://provider.example.test/1.mkv',
                            title: 'Allen',
                        },
                    ],
                },
            };
            const fetch = jest
                .spyOn(globalThis, 'fetch')
                .mockImplementation(async (url, init) =>
                    String(url).endsWith('/aurora/tv/requests') && !init?.method
                        ? Response.json({ requests: [request] })
                        : Response.json({ entries: [] })
                );
            const worker = await startServer();
            await wait(600);
            const calls = () =>
                fetch.mock.calls.map(([url, init]) => [
                    String(url),
                    init?.method ?? 'GET',
                ]);
            // Nothing on the TV: no state sent at start.
            expect(calls().some(([url]) => url.includes('/aurora/tv/'))).toBe(
                false
            );
            const before = fetch.mock.calls.length;

            worker.emit('message', { changed: '/v1/aurora/tv/requests' });
            await wait(100);
            const asked = calls().slice(before);
            // Only the TV: the request read, then its answer — not the mirror.
            expect(asked).toEqual([
                [`${localUrl}/api/v1/aurora/tv/requests`, 'GET'],
                [`${localUrl}/api/v1/aurora/tv/requests/tel-1`, 'PUT'],
            ]);
            expect(start).toHaveBeenCalledWith(request.start);
            const answer = fetch.mock.calls[before + 1][1];
            expect(answer?.headers).toMatchObject({
                [HOSTED_MIRROR_HEADER]: '1',
            });
            expect(JSON.parse(String(answer?.body))).toEqual({
                result: { kind: 'start', result: { ok: true } },
            });

            // What the TV does goes to the phone's bar.
            hostedTvStatusChanged({
                state: 'playing',
                deviceName: 'Salon',
                title: 'Allen',
            } as never);
            await wait(50);
            const [statusUrl, statusInit] = fetch.mock.calls.at(-1)!;
            expect(String(statusUrl)).toBe(
                `${localUrl}/api/v1/aurora/tv/status`
            );
            expect(statusInit?.method).toBe('PUT');
            expect(JSON.parse(String(statusInit?.body)).status).toMatchObject({
                title: 'Allen',
            });

            // Stopped: a late « changed » or state reaches nothing.
            await stopHostedServerForRestart();
            const after = fetch.mock.calls.length;
            worker.emit('message', { changed: '/v1/aurora/tv/requests' });
            hostedTvStatusChanged(null);
            await wait(100);
            expect(fetch.mock.calls.length).toBe(after);
            expect(start).toHaveBeenCalledTimes(1);
        });

        it("3R-TEL-ACCUEIL-LENT: the phone's « Retirer » reaches the PC's Home at once, even while a whole mirror pass is in flight — never behind it, never while stopped", async () => {
            // The PC page: its list of « Retirer », scripts as Electron runs them.
            const KEY = AURORA_HOME_HIDDEN_STORAGE_KEY;
            const items = new Map<string, string>([[KEY, '[]']]);
            const told: string[] = [];
            const executeJavaScript = jest.fn(async (code: string) =>
                runInNewContext(code, {
                    localStorage: {
                        getItem: (key: string) => items.get(key) ?? null,
                        setItem: (key: string, value: string) =>
                            void items.set(key, value),
                    },
                    window: {
                        Event: class {
                            constructor(readonly type: string) {}
                        },
                        dispatchEvent: (sent: { type: string }) =>
                            told.push(sent.type),
                    },
                })
            );
            Object.assign(webContents, { executeJavaScript });
            // The PC's Xtream account « s », held by its server as srv-1.
            settings.set(HOSTED_MIRROR_LINKS, {
                'pc-1': { remoteId: 'srv-1', digest: 'd' },
            });
            jest.mocked(databaseWorkerClient.request).mockImplementation(
                (async (channel: string) =>
                    channel === 'DB_GET_APP_PLAYLISTS'
                        ? [
                              {
                                  _id: 'pc-1',
                                  title: 's',
                                  serverUrl: 'http://provider.example.test',
                                  username: 'u',
                                  password: 'p',
                              },
                          ]
                        : []) as never
            );
            const T1 = 1_776_765_600;
            let release: () => void = () => undefined;
            const held = new Promise<void>((resolve) => (release = resolve));
            const fetch = jest
                .spyOn(globalThis, 'fetch')
                .mockImplementation(async (url) => {
                    if (String(url).includes('/aurora/home-hidden'))
                        // The phone took « movie:7091 » off its Home.
                        return Response.json({
                            revision: 1,
                            full: false,
                            known: ['srv-1'],
                            sources: { 'srv-1': { 'movie:7091': [T1, 1] } },
                        });
                    // A whole mirror pass in flight: its accounts never answer.
                    await held;
                    return Response.json({ entries: [] });
                });
            const paths = () =>
                fetch.mock.calls.map(([url]) => new URL(String(url)).pathname);
            const settle = async () => {
                let seen = -1;
                while (seen !== fetch.mock.calls.length) {
                    seen = fetch.mock.calls.length;
                    await wait(100);
                }
            };
            try {
                const worker = await startServer();
                await wait(600);
                expect(paths()).toEqual(['/api/v1/sources']);

                worker.emit('message', { changed: '/v1/aurora/home-hidden' });
                await wait(100);
                // In the PC page within 100 ms, its Home told…
                expect(
                    parseAuroraHomeHiddenStore(items.get(KEY) ?? null)
                ).toEqual([auroraHomeHiddenMark('pc-1', 'movie:7091', T1)]);
                expect(told).toEqual([AURORA_HOME_HIDDEN_EVENT]);
                // …by « Retirer » alone: the whole pass is still on its accounts.
                expect(paths()[0]).toBe('/api/v1/sources');
                expect(paths().slice(1).length).toBeGreaterThan(0);
                expect(
                    paths()
                        .slice(1)
                        .every((path) => path === '/api/v1/aurora/home-hidden')
                ).toBe(true);

                release();
                await settle();
                await stopHostedServerForRestart();
                const after = fetch.mock.calls.length;
                worker.emit('message', { changed: '/v1/aurora/home-hidden' });
                await wait(100);
                expect(fetch.mock.calls.length).toBe(after);
            } finally {
                release();
                delete (webContents as { executeJavaScript?: unknown })
                    .executeJavaScript;
            }
        });

        it("hands the phone's new account to the PC page, and keeps its link once the page wrote it", async () => {
            jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
                String(url).endsWith('/sources')
                    ? Response.json({
                          entries: [
                              {
                                  source: phoneAccount,
                                  revision: '"r1"',
                              },
                          ],
                      })
                    : Response.json(phoneAccount)
            );
            await startServer();
            await wait(600);
            expect(webContents.send).toHaveBeenCalledWith(
                HOSTED_MIRROR_INCOMING,
                { requestId: expect.any(String), sources: [phoneAccount] }
            );
            const { requestId } = jest.mocked(webContents.send).mock
                .calls[0][1] as { requestId: string };
            const applied = jest
                .mocked(ipcMain.handle)
                .mock.calls.find(
                    ([name]) => name === HOSTED_MIRROR_APPLIED
                )![1];
            // Only the app's own window may answer.
            expect(() =>
                applied(
                    { ...event, sender: { mainFrame } } as never,
                    requestId,
                    ['phone-1']
                )
            ).toThrow('Invalid hosted server request');
            applied(event as never, requestId, ['phone-1']);
            await wait(50);
            expect(settings.get(HOSTED_MIRROR_LINKS)).toEqual({
                'phone-1': {
                    remoteId: 'phone-1',
                    digest: expect.stringMatching(/^[a-f0-9]{64}$/),
                },
            });
        });
    });
});
