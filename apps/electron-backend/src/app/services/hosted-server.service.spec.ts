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
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    HOSTED_MIRROR_APPLIED,
    HOSTED_MIRROR_HEADER,
    HOSTED_MIRROR_INCOMING,
    HOSTED_SERVER_ACCESS_CODE,
    HOSTED_SERVER_PC_FILM,
    HOSTED_SERVER_PC_STOPS,
    HOSTED_SERVER_TAKE_PHONE_FILM,
    HOSTED_SERVER_TMDB_KEY,
    HOSTED_SERVER_CONTROL,
    HOSTED_SERVER_PORT,
    type HostedServerWorkerMessage,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMark,
    auroraTitleListsText,
    parseAuroraHomeHiddenStore,
    setAuroraListedTitle,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { audioRelay } from '../events/audio-relay.events';
import { databaseWorkerClient } from './database-worker-client';
import { hostedLanAddressFor } from './hosted-lan-address-change';
import { pcAccountsChanged, pcTitleListsChanged } from './hosted-mirror-signal';
import {
    connectHostedTv,
    hostedTvStatusChanged,
    registerHostedServerEvents,
    restoreHostedServer,
    stopHostedServerOnQuit,
} from './hosted-server.service';
import { getHostedServerAccessCode } from './hosted-server-session';
import {
    noteDownloadCut,
    noteDownloadStop,
    streamsReading,
} from './streams-let-go';
import {
    HOSTED_MIRROR_LINKS,
    HOSTED_SERVER_ENABLED,
    HOSTED_SERVER_LAN_ADDRESS,
    HOSTED_SERVER_PREVIOUS_LAN_ADDRESS,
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
jest.mock('./local-film/hosted-pc-films', () => ({
    hostedPcFilms: { list: async () => [17] },
}));
jest.mock('./pc-library/pc-library.instance', () => ({
    pcLibrary: { contents: async () => ({ folders: ['D:/Films'] }) },
}));
jest.mock('./store.service', () => ({
    HOSTED_MIRROR_ACTIVITY: 'HOSTED_MIRROR_ACTIVITY',
    HOSTED_MIRROR_DEVICE: 'HOSTED_MIRROR_DEVICE',
    HOSTED_MIRROR_LINKS: 'HOSTED_MIRROR_LINKS',
    HOSTED_MIRROR_HOME_HIDDEN: 'HOSTED_MIRROR_HOME_HIDDEN',
    HOSTED_SERVER_ENABLED: 'HOSTED_SERVER_ENABLED',
    HOSTED_SERVER_LAN_ADDRESS: 'HOSTED_SERVER_LAN_ADDRESS',
    HOSTED_SERVER_PREVIOUS_LAN_ADDRESS: 'HOSTED_SERVER_PREVIOUS_LAN_ADDRESS',
    store: { get: jest.fn(), set: jest.fn() },
}));

const lanAddress = '192.168.40.5';
const localUrl = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
const lanUrl = `http://${lanAddress}:${HOSTED_SERVER_PORT}`;
const ready = { ready: true, instanceId: 'synthetic-instance' } as const;

describe('desktop hosted server lifecycle', () => {
    let directory: string;
    const mainFrame = {};
    const webContents = Object.assign(new EventEmitter(), {
        mainFrame,
        send: jest.fn(),
        isCrashed: () => false,
    });
    const event = { sender: webContents, senderFrame: mainFrame };
    const settings = new Map<string, unknown>();

    const invoke = (
        channel: string,
        command?: unknown,
        sender: unknown = event,
        ...more: unknown[]
    ) => {
        const registration = jest
            .mocked(ipcMain.handle)
            .mock.calls.find(([name]) => name === channel);
        if (!registration)
            throw new Error('Hosted server IPC was not registered');
        return registration[1](
            sender as Parameters<(typeof registration)[1]>[0],
            command,
            ...more
        );
    };
    const previousKept = () => settings.get(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS);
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

    function addPackagedAssets() {
        addAssets(
            join(directory, 'hosted-backend/main.cjs'),
            join(directory, 'hosted-pwa')
        );
    }

    /** The next server, ready: every message it gets. */
    function listeningServer(): unknown[] {
        addPackagedAssets();
        const posted: unknown[] = [];
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn((message: unknown) => {
                posted.push(message);
                if (message === 'stop')
                    queueMicrotask(() => worker.emit('exit', 0));
            }),
            kill: jest.fn(),
        });
        jest.mocked(utilityProcess.fork).mockImplementationOnce(() => {
            queueMicrotask(() => worker.emit('message', ready));
            return worker as unknown as ReturnType<typeof utilityProcess.fork>;
        });
        return posted;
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

    function prepareRestore(
        saved: string,
        message: HostedServerWorkerMessage = ready
    ) {
        addPackagedAssets();
        settings.set(HOSTED_SERVER_ENABLED, true);
        settings.set(HOSTED_SERVER_LAN_ADDRESS, saved);
        nextWorker(message);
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
        await control('stop');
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
        expect(getHostedServerAccessCode()).toBe(code);

        expect(await control('stop')).toMatchObject({
            state: 'stopped',
            autoStart: false,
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
        // The build's server and PWA, next to the app (`hosted-server-paths.ts`).
        expect(utilityProcess.fork).toHaveBeenCalledWith(
            entry,
            [],
            expect.objectContaining({
                env: expect.objectContaining({
                    IPTVNATOR_HOSTED_ASSETS: assets,
                }),
            })
        );
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe(lanAddress);
        jest.mocked(networkInterfaces).mockReturnValue({});
        expect(control('status')).toMatchObject({
            state: 'running',
            lanAddress,
        });
        expect(control('status').lanUrl).toBeUndefined();
        const exited = new Promise<void>((resolve) =>
            worker.once('exit', resolve)
        );
        stopHostedServerOnQuit();
        await exited;
        expect(getHostedServerAccessCode()).toBe('');
    });

    // Idea 137: what is downloaded on the PC is asked for the same way, and
    // « Mes fichiers », whose folders stay on the PC.
    it("C329 a: answers the server's sound relay requests, and closes the phone's relays when it exits", async () => {
        const closeOwner = jest
            .spyOn(audioRelay, 'closeOwner')
            .mockImplementation(() => undefined);
        try {
            addPackagedAssets();
            const worker = nextWorker(ready);
            await control({ start: true, lanAddress });
            const exited = new Promise<void>((resolve) =>
                worker.once('exit', resolve)
            );

            worker.postMessage
                .mockImplementationOnce(() => undefined)
                .mockImplementationOnce(() => undefined);
            for (const audioRelayRequest of [
                { id: 9, kind: 'close', token: 'gone' },
                { id: 10, kind: 'films' },
                { id: 11, kind: 'library' },
            ])
                worker.emit('message', { audioRelayRequest });
            await exited;

            const contents = { files: [], folders: [], reading: false };
            expect(worker.postMessage.mock.calls).toEqual([
                [{ audioRelayAnswer: { id: 9, kind: 'close' } }],
                [{ audioRelayAnswer: { id: 10, kind: 'films', films: [17] } }],
                [{ audioRelayAnswer: { id: 11, kind: 'library', contents } }],
            ]);
            expect(closeOwner).toHaveBeenCalledWith(-1);
        } finally {
            closeOwner.mockRestore();
        }
    });

    // C233 a: the box gave the PC another address — the phone's QR keeps
    // working once rescanned, without choosing the address again.
    it('takes the closest private address in place of a gone one, and keeps it', async () => {
        addPackagedAssets();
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

    // 3R-TEL-ADRESSE-CHANGE (3 Dec 2026: 192.168.1.94 at 15:08, 192.168.1.28
    // at 16:45): the phone still opens the old address — the PC keeps it
    // until « C’est fait » (or until the box gives it back), to tell Hugo to
    // rescan the QR, with the MAC to reserve the address in the box.
    it('keeps the address the phone knows when the box gave the PC another one', async () => {
        prepareRestore('192.168.40.17');

        expect(await restoreHostedServer()).toMatchObject({
            state: 'running',
            lanUrl,
            previousLanAddress: '192.168.40.17',
        });
        expect(previousKept()).toBe('192.168.40.17');
        expect(control('status')).toMatchObject({
            previousLanAddress: '192.168.40.17',
        });
    });

    it('tells nothing when the saved address is still there', async () => {
        prepareRestore(lanAddress);

        expect(
            (await restoreHostedServer()).previousLanAddress
        ).toBeUndefined();
        expect(previousKept() ?? '').toBe('');
    });

    it('keeps the oldest address across restarts until « C’est fait »', async () => {
        settings.set(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '192.168.40.17');
        prepareRestore(lanAddress);

        expect(await restoreHostedServer()).toMatchObject({
            state: 'running',
            previousLanAddress: '192.168.40.17',
        });
        expect(previousKept()).toBe('192.168.40.17');
    });

    it('keeps the phone’s address when the box changes it twice', async () => {
        settings.set(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '192.168.40.9');
        prepareRestore('192.168.40.17');

        const started = await restoreHostedServer();
        expect(started).toMatchObject({ state: 'running', lanUrl });
        expect(started.previousLanAddress).toBe('192.168.40.9');
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe(lanAddress);
    });

    it('forgets it without a click when the box gives the phone’s address back', async () => {
        settings.set(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, lanAddress);
        prepareRestore('192.168.40.17');

        expect(
            (await restoreHostedServer()).previousLanAddress
        ).toBeUndefined();
        expect(previousKept()).toBe('');
    });

    it('tells the phone’s address when the card starts the server on another one', async () => {
        prepareRestore('192.168.40.17');

        expect(await control({ start: true, lanAddress })).toMatchObject({
            state: 'running',
            lanUrl,
            previousLanAddress: '192.168.40.17',
        });
        expect(previousKept()).toBe('192.168.40.17');
    });

    it('tells nothing when the card starts the server on the saved address', async () => {
        prepareRestore(lanAddress);

        const started = await control({ start: true, lanAddress });
        expect(started).toMatchObject({ state: 'running', lanUrl });
        expect(started.previousLanAddress).toBeUndefined();
        expect(previousKept()).toBe('');
    });

    it('tells the phone’s address when sharing comes back after being cut', async () => {
        prepareRestore('192.168.40.17');
        const cut = await control({ start: true });
        expect(cut).toMatchObject({ state: 'running' });
        expect(cut.lanUrl).toBeUndefined();
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe('');
        expect(previousKept()).toBe('192.168.40.17');
        expect(await control('stop')).toMatchObject({ state: 'stopped' });
        nextWorker(ready);

        const back = await control({ start: true, lanAddress });
        expect(utilityProcess.fork).toHaveBeenCalledTimes(2);
        expect(back).toMatchObject({ state: 'running', lanUrl });
        expect(back.previousLanAddress).toBe('192.168.40.17');
    });

    it('tells nothing when sharing comes back on the address the phone knows', async () => {
        prepareRestore(lanAddress);
        expect(await control({ start: true })).toMatchObject({
            state: 'running',
        });
        expect(previousKept()).toBe(lanAddress);
        expect(await control('stop')).toMatchObject({ state: 'stopped' });
        nextWorker(ready);

        const back = await control({ start: true, lanAddress });
        expect(utilityProcess.fork).toHaveBeenCalledTimes(2);
        expect(back).toMatchObject({ state: 'running', lanUrl });
        expect(back.previousLanAddress).toBeUndefined();
        expect(previousKept()).toBe('');
    });

    it('keeps the phone’s address when Aurora restarts with sharing cut', async () => {
        settings.set(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '192.168.40.17');
        prepareRestore('');

        const restarted = await restoreHostedServer();
        expect(restarted).toMatchObject({ state: 'running' });
        expect(restarted.lanUrl).toBeUndefined();
        expect(restarted.previousLanAddress).toBe('192.168.40.17');
        expect(previousKept()).toBe('192.168.40.17');
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe('');
    });

    it('keeps the oldest address when sharing is cut while the phone’s is kept', async () => {
        settings.set(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '192.168.40.9');
        prepareRestore('192.168.40.17');
        expect(await control({ start: true })).toMatchObject({
            state: 'running',
        });
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe('');
        expect(previousKept()).toBe('192.168.40.9');
        expect(await control('stop')).toMatchObject({ state: 'stopped' });
        nextWorker(ready);

        const back = await control({ start: true, lanAddress });
        expect(back).toMatchObject({ state: 'running', lanUrl });
        expect(back.previousLanAddress).toBe('192.168.40.9');
    });

    it('forgets the address the phone knew on « C’est fait », from the app’s window only', async () => {
        prepareRestore('192.168.40.17');
        await restoreHostedServer();
        expect(() =>
            invoke(HOSTED_SERVER_CONTROL, 'forget-previous-address', {
                sender: webContents,
                senderFrame: {},
            })
        ).toThrow('Invalid hosted server request');
        expect(previousKept()).toBe('192.168.40.17');

        const after = await control('forget-previous-address');
        expect(after).toMatchObject({ state: 'running', lanUrl });
        expect(after.previousLanAddress).toBeUndefined();
        expect(previousKept()).toBe('');
        expect(control('status')).toMatchObject({ state: 'running', lanUrl });
        expect(control('status').previousLanAddress).toBeUndefined();
        // Twice: still nothing, still running; and none after a restart.
        const twice = await control('forget-previous-address');
        expect(twice).toMatchObject({ state: 'running', lanUrl });
        expect(twice.previousLanAddress).toBeUndefined();
        expect(previousKept()).toBe('');
        await control('stop');
        nextWorker(ready);
        const again = await restoreHostedServer();
        expect(again).toMatchObject({ state: 'running', lanUrl });
        expect(again.previousLanAddress).toBeUndefined();
        expect(previousKept()).toBe('');
    });

    it('writes nothing of the phone’s address when the server fails to start', async () => {
        prepareRestore('192.168.40.17', { error: 'port' });

        expect(await restoreHostedServer()).toMatchObject({
            state: 'error',
            error: 'port',
        });
        expect(settings.has(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS)).toBe(false);
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe('192.168.40.17');
    });

    it('writes nothing of the phone’s address when the app quits during the start', async () => {
        addPackagedAssets();
        settings.set(HOSTED_SERVER_ENABLED, true);
        settings.set(HOSTED_SERVER_LAN_ADDRESS, '192.168.40.17');
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(),
            kill: jest.fn(() => {
                queueMicrotask(() => worker.emit('exit', 1));
                return true;
            }),
        });
        jest.mocked(utilityProcess.fork).mockImplementationOnce(
            () => worker as unknown as ReturnType<typeof utilityProcess.fork>
        );
        const pending = restoreHostedServer();
        await new Promise((resolve) => setImmediate(resolve));
        expect(utilityProcess.fork).toHaveBeenCalledTimes(1);
        stopHostedServerOnQuit();
        expect(worker.kill).toHaveBeenCalledTimes(1);

        expect((await pending).state).not.toBe('running');
        expect(worker.kill).toHaveBeenCalledTimes(1);
        expect(settings.has(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS)).toBe(false);
        expect(settings.get(HOSTED_SERVER_LAN_ADDRESS)).toBe('192.168.40.17');
    });

    it('gives the MAC of the shared address, to reserve it in the box', async () => {
        const zeroMac = networkInterfaces();
        const realMac: ReturnType<typeof networkInterfaces> = {
            fixture: [
                {
                    address: lanAddress,
                    family: 'IPv4',
                    internal: false,
                    cidr: `${lanAddress}/24`,
                    netmask: '255.255.255.0',
                    mac: 'aa:bb:cc:dd:ee:ff',
                },
            ],
        };
        jest.mocked(networkInterfaces).mockReturnValue(realMac);
        prepareRestore(lanAddress);

        expect(await restoreHostedServer()).toMatchObject({
            state: 'running',
            lanMac: 'aa:bb:cc:dd:ee:ff',
        });
        // One look at the network per status: the addresses and the MAC agree.
        jest.mocked(networkInterfaces).mockClear();
        expect(control('status')).toMatchObject({ state: 'running', lanUrl });
        expect(networkInterfaces).toHaveBeenCalledTimes(1);
        // The default fake: its MAC is all zeros.
        jest.mocked(networkInterfaces).mockReturnValue(zeroMac);
        expect(control('status')).toMatchObject({ state: 'running', lanUrl });
        expect(control('status').lanMac).toBeUndefined();
        // Stopped, the real MAC still there: no address shared, no MAC.
        jest.mocked(networkInterfaces).mockReturnValue(realMac);
        expect(await control('stop')).toMatchObject({ state: 'stopped' });
        expect(control('status')).toMatchObject({
            state: 'stopped',
            lanAddress,
        });
        expect(control('status').lanUrl).toBeUndefined();
        expect(control('status').lanMac).toBeUndefined();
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
            addPackagedAssets();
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
        addPackagedAssets();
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

    // hosted-server-status.ts: either built file missing is enough.
    it('is unavailable with its entry but no page, or its page but no entry', () => {
        const entry = join(directory, 'hosted-backend/main.cjs');
        const assets = join(directory, 'hosted-pwa');
        mkdirSync(dirname(entry), { recursive: true });
        mkdirSync(assets, { recursive: true });
        writeFileSync(entry, '');
        expect(control('status')).toEqual({ state: 'unavailable' });
        rmSync(entry);
        writeFileSync(join(assets, 'index.html'), '');
        expect(control('status')).toEqual({ state: 'unavailable' });
    });

    it('tells no address, shared or previous, before any is saved', () => {
        addPackagedAssets();
        expect(control('status')).toEqual({
            state: 'stopped',
            autoStart: false,
            availableAddresses: [lanAddress],
            lanAddress: undefined,
            lanUrl: undefined,
            previousLanAddress: undefined,
            lanMac: undefined,
        });
    });

    // 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:58-15:00): the 20-sign code of
    // before gives way to 6 fixed digits, and the server starts with them.
    it('replaces an access code of before by 6 digits and keeps them across restarts', async () => {
        addPackagedAssets();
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
        expect(await control('stop')).toMatchObject({
            state: 'stopped',
        });
        nextWorker(ready);
        expect(await restoreHostedServer()).toMatchObject({ state: 'running' });
        expect(invoke(HOSTED_SERVER_ACCESS_CODE)).toBe(code);
        await control('stop');
    });

    it('keeps the PC TMDB key in memory only, for its server once ready (3R-TEL-ACTEUR-TMDB-F5)', async () => {
        const key = /CLE-(DU-PC|NEUVE)/;
        // A fake store that fails if the key ever reaches it.
        (store.set as jest.Mock).mockImplementation((name, value) => {
            if (key.test(JSON.stringify(value ?? null)))
                throw new Error(`The TMDB key reached store (${name})`);
            settings.set(name, value);
        });
        const posted = listeningServer();
        try {
            // Another window or a child frame: refused, nothing kept.
            for (const sender of [
                { sender: {}, senderFrame: mainFrame },
                { sender: webContents, senderFrame: {} },
            ])
                expect(() =>
                    invoke(HOSTED_SERVER_TMDB_KEY, 'CLE-DU-PC', sender)
                ).toThrow('Invalid hosted server request');
            invoke(HOSTED_SERVER_TMDB_KEY, 'CLE-DU-PC');
            expect(posted).toEqual([]);
            await control({ start: true });
            expect(await control('status')).toMatchObject({ state: 'running' });
            // Not in the server's environment: only by message, once ready.
            expect(
                key.test(
                    JSON.stringify(jest.mocked(utilityProcess.fork).mock.calls)
                )
            ).toBe(false);
            expect(posted).toEqual([{ tmdbKey: 'CLE-DU-PC' }]);
            // The PC changes it, then takes it back; the same one is not resent.
            invoke(HOSTED_SERVER_TMDB_KEY, 'CLE-NEUVE');
            invoke(HOSTED_SERVER_TMDB_KEY, 'CLE-NEUVE');
            invoke(HOSTED_SERVER_TMDB_KEY, 'not a key');
            expect(posted).toEqual([
                { tmdbKey: 'CLE-DU-PC' },
                { tmdbKey: 'CLE-NEUVE' },
                { tmdbKey: null },
            ]);
            expect(settings.get(HOSTED_SERVER_ENABLED)).toBe(true);
            expect(key.test(JSON.stringify([...settings.values()]))).toBe(
                false
            );
        } finally {
            invoke(HOSTED_SERVER_TMDB_KEY, null);
        }
    });

    it('keeps the PC page’s stops in memory, for its server once ready, then at each change (C407 D)', async () => {
        const FILM = 'http://provider.test/movie/u/p/2.mp4';
        const posted = listeningServer();
        try {
            // Another window or a child frame: refused, nothing kept.
            for (const sender of [
                { sender: {}, senderFrame: mainFrame },
                { sender: webContents, senderFrame: {} },
            ])
                expect(() =>
                    invoke(
                        HOSTED_SERVER_PC_STOPS,
                        [{ url: FILM, at: 9 }],
                        sender
                    )
                ).toThrow('Invalid hosted server request');
            // Before its server: kept, nothing sent.
            invoke(HOSTED_SERVER_PC_STOPS, [{ url: FILM, at: 1 }]);
            expect(posted).toEqual([]);
            await control({ start: true });
            expect(await control('status')).toMatchObject({ state: 'running' });
            expect(posted).toEqual([{ pcStops: [{ url: FILM, at: 1 }] }]);
            // Each change, the whole list; what is not a stop left out.
            invoke(HOSTED_SERVER_PC_STOPS, [
                { url: FILM, at: 1 },
                { url: 'file:///C:/secret.txt', at: 2 },
                { url: FILM, at: 3 },
            ]);
            invoke(HOSTED_SERVER_PC_STOPS, []);
            expect(posted).toEqual([
                { pcStops: [{ url: FILM, at: 1 }] },
                {
                    pcStops: [
                        { url: FILM, at: 1 },
                        { url: FILM, at: 3 },
                    ],
                },
                { pcStops: [] },
            ]);
            // 4-IDEE-13 (2/2): what the page reads, its second argument, with
            // them — each address once, what is not one left out; reading
            // nothing, the message as it was. A download waits for it.
            const account = { username: 'u', password: 'p' };
            invoke(HOSTED_SERVER_PC_STOPS, [], event, [
                FILM,
                FILM,
                'file:///C:/x',
            ]);
            expect(streamsReading(account)).toBe(1);
            // A download runs too: its players, apart (idea 146).
            const pulled = FILM.replace('2.', '3.');
            const both = [FILM, pulled];
            invoke(HOSTED_SERVER_PC_STOPS, [], event, both, [], [FILM]);
            expect(streamsReading(account)).toBe(1);
            expect(streamsReading({ ...account, password: 'x' })).toBe(0);
            invoke(HOSTED_SERVER_PC_STOPS, []);
            expect(streamsReading(account)).toBe(0);
            expect(posted.slice(-3)).toEqual([
                { pcStops: [], pcPlaying: [FILM] },
                { pcStops: [], pcPlaying: both },
                { pcStops: [] },
            ]);
            // 3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1: the places lost, its third
            // argument, for the phone.
            const stops = [1, 3].map((at) => ({ url: FILM, at }));
            const lost = { url: FILM, at: 2 };
            invoke(HOSTED_SERVER_PC_STOPS, stops, event, undefined, [lost, 42]);
            expect(posted.pop()).toEqual({ pcStops: stops, pcLost: [lost] });
            // Who it saw on an account this evening, its fifth, for the phone.
            const pcSeen = [{ username: 'u', at: 5 }];
            const saw = [...pcSeen, 42];
            invoke(HOSTED_SERVER_PC_STOPS, stops, event, [], [lost], null, saw);
            expect(posted.pop()).toMatchObject({ pcStops: stops, pcSeen });
            invoke(HOSTED_SERVER_PC_STOPS, []);
            // Its answer: the downloads the provider cut, waiting or ended, for
            // the page's own starts; not one that stopped by itself.
            const now = Date.now();
            const cut = 'http://provider.test/movie/cut/p/3.mp4';
            const ended = 'http://provider.test/movie/cut/p/4.mp4';
            noteDownloadCut(cut, now - 7 * 60_000);
            noteDownloadCut(cut, now);
            noteDownloadStop(ended, true, now);
            const done = 'http://provider.test/movie/cut/p/5.mp4';
            noteDownloadStop(done, false, now);
            const film = { url: FILM, at: now + 1 };
            expect(invoke(HOSTED_SERVER_PC_STOPS, [film])).toEqual([
                { url: cut, at: now },
                { url: ended, at: now },
            ]);
            // That one goes to the phone with the page's stops, his place too
            // (DEFAUT-COMPTE-PLEIN-APRES-TELECHARGEMENT); six minutes, no more.
            expect(posted.pop()).toEqual({
                pcStops: [{ url: done, at: now }, film],
            });
            noteDownloadStop(ended, true, now + 6 * 60_000);
            invoke(HOSTED_SERVER_PC_STOPS, []);
            expect(posted.pop()).toEqual({ pcStops: [] });
            // Idea 174: the film it plays, from its main page alone; null
            // once closed.
            expect(() =>
                invoke(
                    HOSTED_SERVER_PC_FILM,
                    { title: 'Le film' },
                    { sender: webContents, senderFrame: {} }
                )
            ).toThrow('Invalid hosted server request');
            invoke(HOSTED_SERVER_PC_FILM, { title: 'Le film' });
            invoke(HOSTED_SERVER_PC_FILM, null);
            expect(posted.slice(-2)).toEqual([
                { pcFilm: { title: 'Le film' } },
                { pcFilm: null },
            ]);
            // Never in the store, never in the server's environment.
            expect(JSON.stringify([...settings.values()])).not.toContain(FILM);
            expect(
                JSON.stringify(jest.mocked(utilityProcess.fork).mock.calls)
            ).not.toContain(FILM);
            // The server gone: nothing more goes to it.
            await control('stop');
            const sent = posted.length;
            invoke(HOSTED_SERVER_PC_STOPS, [{ url: FILM, at: 4 }]);
            expect(posted).toHaveLength(sent);
        } finally {
            invoke(HOSTED_SERVER_PC_STOPS, []);
        }
    });

    it('rejects foreign windows, child frames and unsupported commands', () => {
        expect(() =>
            invoke(
                HOSTED_SERVER_CONTROL,
                { start: true },
                { ...event, sender: { mainFrame } }
            )
        ).toThrow('Invalid hosted server request');
        for (const asked of [
            HOSTED_SERVER_ACCESS_CODE,
            // Idea 174: a phone's film, closed there.
            HOSTED_SERVER_TAKE_PHONE_FILM,
        ])
            expect(() =>
                invoke(asked, undefined, { ...event, senderFrame: {} })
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
            addPackagedAssets();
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

            await control('stop');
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
            await control('stop');
            const after = fetch.mock.calls.length;
            worker.emit('message', { changed: '/v1/aurora/tv/requests' });
            hostedTvStatusChanged(null);
            await wait(100);
            expect(fetch.mock.calls.length).toBe(after);
            expect(start).toHaveBeenCalledTimes(1);
        });

        it("3R-TEL-ACCUEIL-LENT: the phone's « Retirer » (and, idea 122, a title it puts in a list) reaches the PC at once, even while a whole mirror pass is in flight — never behind it, never while stopped", async () => {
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
            const listed = (account: string) =>
                auroraTitleListsText(
                    setAuroraListedTitle(
                        [],
                        'later',
                        { account, type: 'movie', id: '7', name: 'Dune' },
                        true,
                        T1
                    ) ?? []
                );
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
                    if (String(url).includes('/aurora/title-lists'))
                        return Response.json({
                            revision: 1,
                            lists: String(url).endsWith('since=1')
                                ? null
                                : listed('srv-1'),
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
                expect(paths().slice(1).length).toBeGreaterThan(0);
                expect(
                    paths()
                        .slice(1)
                        .every((path) => path === '/api/v1/aurora/home-hidden')
                ).toBe(true);

                const lists = () =>
                    paths().filter((path) => path.endsWith('/title-lists'));
                worker.emit('message', { changed: '/v1/aurora/title-lists' });
                await wait(100);
                expect(items.get(AURORA_TITLE_LISTS_STORAGE_KEY)).toBe(
                    listed('pc-1')
                );
                expect(told.slice(1)).toEqual([AURORA_TITLE_LISTS_EVENT]);
                expect(lists()).toHaveLength(1);
                // The PC's own gesture, as soon as its window says it.
                pcTitleListsChanged();
                await wait(100);
                expect(lists()).toHaveLength(2);

                // The page falls before it answers the whole pass…
                executeJavaScript.mockReturnValueOnce(new Promise(() => null));
                release();
                await settle();
                webContents.emit('render-process-gone');
                await settle();
                // …which goes to its end all the same: it takes the lists too.
                expect(lists().length).toBeGreaterThan(2);
                await control('stop');
                const after = fetch.mock.calls.length;
                worker.emit('message', { changed: '/v1/aurora/home-hidden' });
                worker.emit('message', { changed: '/v1/aurora/title-lists' });
                pcTitleListsChanged();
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
