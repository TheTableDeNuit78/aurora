import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { ipcMain, utilityProcess, type BrowserWindow } from 'electron';
import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    HOSTED_SERVER_PC_FILM,
    HOSTED_SERVER_PC_STOPS,
} from '@iptvnator/shared/interfaces';
import { AURORA_TAKE_PC_FILM_GLOBAL } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { registerHostedServerEvents } from './hosted-server.service';
import { pcLive } from './pc-live';

jest.mock('electron', () => ({
    app: { isPackaged: true, getAppPath: jest.fn() },
    ipcMain: { handle: jest.fn() },
    utilityProcess: { fork: jest.fn() },
}));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: jest.fn(),
}));
jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('./local-film/hosted-pc-films', () => ({ hostedPcFilms: {} }));
jest.mock('./pc-library/pc-library.instance', () => ({ pcLibrary: {} }));
jest.mock('./store.service', () => ({
    HOSTED_MIRROR_LINKS: 'links',
    store: {
        // Its server knows that account by another id.
        get: (key: string, fallback: unknown) =>
            key === 'links'
                ? { 'on-this-pc': { remoteId: 'on-its-server' } }
                : fallback,
        set: jest.fn(),
    },
}));

/**
 * The page's own words, by the desktop's handlers (`hosted-server.service.ts`),
 * its server never started: the rest of that service has its own file.
 */
it('says the same for his backup, the server off, and sets in the page what his phone says there (the mobile app, 5.1)', async () => {
    const at = (path: string) => `http://provider.test/${path}`;
    const CHANNEL = at('live/u/p/9.ts');
    const stopped = [{ url: at('movie/u/p/1.mkv'), at: 5 }];
    const losses = [{ url: at('movie/u/p/2.mkv'), at: 6 }];
    const seen = [{ username: 'u', at: 7 }];
    const page: Record<string, unknown> = { dispatchEvent: jest.fn() };
    const mainFrame = {};
    const webContents = Object.assign(new EventEmitter(), {
        mainFrame,
        isCrashed: () => false,
        executeJavaScript: async (code: string) =>
            runInNewContext(code, { window: page, CustomEvent: class {} }),
    });
    registerHostedServerEvents(
        () =>
            ({
                webContents,
                isDestroyed: () => false,
            }) as unknown as BrowserWindow
    );
    const invoke = (channel: string, ...said: unknown[]) => {
        const [, handler] =
            jest
                .mocked(ipcMain.handle)
                .mock.calls.find(([name]) => name === channel) ?? [];
        const event = { sender: webContents, senderFrame: mainFrame };
        return handler?.(event as never, ...said);
    };
    // As the page has it: its script runs in a world of its own.
    const inPage = (name: string) =>
        JSON.parse(JSON.stringify(page[name] ?? null));
    const heard = async (devices: Parameters<typeof pcLive.port.heard>[0]) => {
        pcLive.port.heard(devices);
        await new Promise((resolve) => setImmediate(resolve));
    };
    const told = jest.fn();
    const stopTelling = pcLive.port.onSaid(told);

    invoke(HOSTED_SERVER_PC_STOPS, stopped, [CHANNEL], losses, [CHANNEL], seen);
    expect(told).toHaveBeenCalledTimes(1);
    invoke(HOSTED_SERVER_PC_FILM, { title: 'Le film' });
    expect(told).toHaveBeenCalledTimes(2);
    expect(pcLive.port.said()).toEqual({
        pc: true,
        playing: [CHANNEL],
        without: [],
        stopped,
        losses,
        seen,
        film: { title: 'Le film' },
    });

    const phone = {
        device: 'tel',
        pc: false,
        playing: [at('movie/u/p/3.mkv'), at('movie/u/p/4.mkv')],
        without: [at('movie/u/p/4.mkv')],
        stopped: [{ url: at('movie/u/p/5.mkv'), at: 8 }],
        losses: [],
        seen: [{ username: 'v', at: 9 }],
        film: { title: 'Au téléphone' },
        playsUntil: 10,
    };
    // Another of his PCs: what it let go counts, what it reads does not: the
    // page would say « ton téléphone ».
    const otherPc = {
        ...phone,
        device: 'pc-2',
        pc: true,
        playing: [at('movie/u/p/6.mkv')],
        without: [],
        stopped: [{ url: at('movie/u/p/7.mkv'), at: 11 }],
        seen: [],
    };
    await heard([phone, otherPc]);
    expect(inPage(AURORA_ELSEWHERE_PLAYING_GLOBAL)).toEqual(phone.playing);
    expect(inPage(AURORA_ELSEWHERE_LOST_GLOBAL)).toEqual(phone.without);
    expect(inPage(AURORA_ELSEWHERE_STOPPED_GLOBAL)).toEqual([
        ...phone.stopped,
        ...otherPc.stopped,
    ]);
    expect(inPage(AURORA_ELSEWHERE_SEEN_GLOBAL)).toEqual(phone.seen);
    await heard([]);
    expect(inPage(AURORA_ELSEWHERE_PLAYING_GLOBAL)).toEqual([]);
    expect(inPage(AURORA_ELSEWHERE_STOPPED_GLOBAL)).toEqual([]);

    // « Continuer ici » on his phone: this PC's page lets its film go, its
    // account by this PC's own id; then it plays none any more.
    const taken = {
        playlistId: 'on-this-pc',
        position: {
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 641,
        },
        at: 12,
        url: '/workspace/xtream/on-this-pc/vod/1/42',
        state: null,
    };
    page[AURORA_TAKE_PC_FILM_GLOBAL] = async () => taken;
    expect(await pcLive.port.take()).toEqual(taken);
    delete page[AURORA_TAKE_PC_FILM_GLOBAL];
    expect(await pcLive.port.take()).toBeNull();
    expect(pcLive.port.said().film).toBeNull();
    expect(told).toHaveBeenCalledTimes(3);

    // The backup stopped: nobody is told any more.
    stopTelling();
    invoke(HOSTED_SERVER_PC_FILM, null);
    expect(told).toHaveBeenCalledTimes(3);
    expect(utilityProcess.fork).not.toHaveBeenCalled();
});
