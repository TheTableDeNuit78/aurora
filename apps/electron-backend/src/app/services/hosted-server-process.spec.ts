import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, ipcMain, utilityProcess, type BrowserWindow } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import { HOSTED_SERVER_CONTROL } from '@iptvnator/shared/interfaces';
import { PREPARED_SERVER_MS } from './hosted-server-process';
import {
    registerHostedServerEvents,
    stopHostedServerOnQuit,
} from './hosted-server.service';
import { store } from './store.service';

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
    databaseWorkerClient: { request: jest.fn().mockResolvedValue([]) },
}));
jest.mock('./local-film/hosted-pc-films', () => ({ hostedPcFilms: {} }));
jest.mock('./pc-library/pc-library.instance', () => ({ pcLibrary: {} }));
jest.mock('./store.service', () => {
    const kept = new Map<string, unknown>();
    return {
        HOSTED_SERVER_ENABLED: 'HOSTED_SERVER_ENABLED',
        HOSTED_SERVER_LAN_ADDRESS: 'HOSTED_SERVER_LAN_ADDRESS',
        HOSTED_SERVER_PREVIOUS_LAN_ADDRESS:
            'HOSTED_SERVER_PREVIOUS_LAN_ADDRESS',
        store: {
            get: (key: string, fallback: unknown) =>
                kept.has(key) ? kept.get(key) : fallback,
            set: jest.fn((key: string, value: unknown) => {
                kept.set(key, value);
            }),
        },
    };
});

const lanAddress = '192.168.40.5';
const ready = { ready: true, instanceId: 'synthetic-instance' } as const;

/**
 * 5-REGLAGES-DEMARRER-SERVEUR-314MS-F8, through the page's own commands
 * (`hosted-server.service.spec.ts`, the server's whole life, is at its limit
 * of lines).
 */
describe('the hosted server prepared before the click', () => {
    const mainFrame = {};
    const webContents = { mainFrame, send: jest.fn() };
    let directory: string;

    const control = (command: unknown) => {
        const handler = jest
            .mocked(ipcMain.handle)
            .mock.calls.find(([name]) => name === HOSTED_SERVER_CONTROL)![1];
        return handler(
            {
                sender: webContents,
                senderFrame: mainFrame,
            } as unknown as Parameters<typeof handler>[0],
            command
        );
    };

    /** The next server: ready at once, or, prepared, told where to listen. */
    function nextServer() {
        const posted: unknown[] = [];
        const worker = Object.assign(new EventEmitter(), {
            posted,
            postMessage: (message: unknown) => {
                posted.push(message);
                queueMicrotask(() =>
                    message === 'stop'
                        ? worker.emit('exit', 0)
                        : worker.emit('message', ready)
                );
            },
            kill: jest.fn(),
        });
        jest.mocked(utilityProcess.fork).mockImplementationOnce(
            (_entry, _args, options) => {
                if (!options?.env?.['IPTVNATOR_HOSTED_PREPARE'])
                    queueMicrotask(() => worker.emit('message', ready));
                return worker as unknown as ReturnType<
                    typeof utilityProcess.fork
                >;
            }
        );
        return worker;
    }
    const forks = () =>
        jest
            .mocked(utilityProcess.fork)
            .mock.calls.map(([, , options]) => [
                options?.env?.['IPTVNATOR_HOSTED_PREPARE'],
                options?.env?.['IPTVNATOR_HOSTED_LAN'],
            ]);

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
        jest.mocked(utilityProcess.fork).mockReset();
        directory = mkdtempSync(join(tmpdir(), 'iptvnator-hosted-prepared-'));
        jest.mocked(getIptvnatorDataRoot).mockReturnValue(directory);
        jest.mocked(app.getAppPath).mockReturnValue(directory);
        for (const [folder, file] of [
            ['hosted-backend', 'main.cjs'],
            ['hosted-pwa', 'index.html'],
        ]) {
            mkdirSync(join(directory, folder));
            writeFileSync(join(directory, folder, file), '');
        }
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
            ],
        });
        registerHostedServerEvents(
            () =>
                ({
                    webContents,
                    isDestroyed: () => false,
                }) as unknown as BrowserWindow
        );
    });

    afterEach(async () => {
        stopHostedServerOnQuit();
        await control('stop');
        jest.useRealTimers();
        rmSync(directory, { recursive: true, force: true });
    });

    it('is the one the click starts: told where to listen, never loaded a second time', async () => {
        const server = nextServer();
        // The pointer, then the press.
        control('prepare');
        expect(control('prepare')).toMatchObject({ state: 'stopped' });
        expect(server.posted).toEqual([]);
        expect(await control({ start: true, lanAddress })).toMatchObject({
            state: 'running',
        });
        expect(server.posted[0]).toEqual({ listen: lanAddress });
        // Running, it is not prepared again, nor ended as one nobody asked.
        control('prepare');
        expect(forks()).toEqual([['1', '']]);
        await control('stop');
        jest.advanceTimersByTime(PREPARED_SERVER_MS);
        expect(server.kill).not.toHaveBeenCalled();

        // Started again on the same address: « on » alone is written (each
        // write waits for the disk), and the network is read three times
        // only: the page's address, the one to take, what the page is told.
        jest.mocked(store.set).mockClear();
        jest.mocked(networkInterfaces).mockClear();
        nextServer();
        await control({ start: true, lanAddress });
        expect(
            jest
                .mocked(store.set)
                .mock.calls.filter(([key]) =>
                    String(key).startsWith('HOSTED_SERVER_')
                )
        ).toEqual([['HOSTED_SERVER_ENABLED', true]]);
        expect(networkInterfaces).toHaveBeenCalledTimes(3);
    });

    it('goes when no click comes, or with the app; the next click then starts a new one', async () => {
        const unused = nextServer();
        control('prepare');
        jest.advanceTimersByTime(PREPARED_SERVER_MS - 1);
        // Reached again: its time starts over.
        control('prepare');
        jest.advanceTimersByTime(PREPARED_SERVER_MS - 1);
        expect(unused.kill).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(unused.kill).toHaveBeenCalledTimes(1);

        const quitting = nextServer();
        control('prepare');
        stopHostedServerOnQuit();
        expect(quitting.kill).toHaveBeenCalledTimes(1);

        nextServer();
        expect(await control({ start: true })).toMatchObject({
            state: 'running',
        });
        expect(forks()).toEqual([
            ['1', ''],
            ['1', ''],
            [undefined, ''],
        ]);
    });
});
