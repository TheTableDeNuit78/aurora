import { HEARD_FRENCH_CHANGED_EVENT } from '@iptvnator/shared/interfaces';

const mockHandlers = new Map<string, () => unknown>();
const mockSend = jest.fn();
/** The database worker of its own the choice is asked to, and its end. */
const mockOwn = { request: jest.fn(), shutdown: jest.fn() };
let mockDownloads = false;
let mockGame = false;
const mockGameFollowers: ((gameRuns: boolean) => void)[] = [];
let mockFfmpeg: string | null = 'C:/synthetic/ffmpeg.exe';
jest.mock('electron', () => ({
    ipcMain: {
        handle: (channel: string, run: () => unknown) =>
            mockHandlers.set(channel, run),
    },
}));
jest.mock('../app', () => ({
    __esModule: true,
    default: {
        mainWindow: {
            isDestroyed: () => false,
            webContents: {
                send: (...said: unknown[]) => mockSend(...said),
            },
        },
    },
}));
jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
    DatabaseWorkerClient: class {
        request = (...asked: unknown[]) => mockOwn.request(...asked);
        shutdown = () => mockOwn.shutdown();
    },
}));
jest.mock('./french-audio-listening.instance', () => ({
    readSheet: jest.fn(),
}));
jest.mock('./sound-tracks-file', () => ({
    remoteSoundTracksFile: jest.fn((...file: unknown[]) => file),
    readSoundTracks: jest.fn(),
}));
jest.mock('./game/game-mode', () => ({
    followGames: (follower: (gameRuns: boolean) => void) =>
        mockGameFollowers.push(follower),
    gameSeen: () => mockGame,
}));
jest.mock('./audio-relay/audio-relay-binary', () => ({
    resolveBundledFfmpeg: () => mockFfmpeg,
}));
jest.mock('../events/database/download-runtime', () => ({
    hasDownloadsUnderWay: () => mockDownloads,
}));

const ACCOUNT = {
    playlistId: 'pl-1',
    serverUrl: 'http://synthetic.example:8080',
    username: 'synthetic-user',
    password: 'synthetic-pass',
    userAgent: ' Synthetic/1.0 ',
    titles: [{ type: 'movie', xtreamId: 12 }],
};

describe('the reading of the sound tracks, in the app', () => {
    async function start(frenchOnly: boolean) {
        jest.resetModules();
        mockHandlers.clear();
        mockGameFollowers.length = 0;
        mockSend.mockReset();
        const { databaseWorkerClient } =
            await import('./database-worker-client');
        const request = databaseWorkerClient.request as jest.Mock;
        request.mockReset().mockResolvedValue(true);
        mockOwn.request.mockReset().mockResolvedValue([ACCOUNT]);
        mockOwn.shutdown.mockReset().mockResolvedValue(undefined);
        const { readSheet } = await import('./french-audio-listening.instance');
        (readSheet as jest.Mock)
            .mockReset()
            .mockImplementation(async (url: string) =>
                url.includes('action=')
                    ? { movie_data: { container_extension: 'mkv' } }
                    : { user_info: { active_cons: 0 } }
            );
        const file = await import('./sound-tracks-file');
        const read = file.readSoundTracks as jest.Mock;
        read.mockReset().mockResolvedValue([{ language: 'eng' }]);
        (
            await import('./french-content-only-setting')
        ).setFrenchContentOnlySetting(frenchOnly);
        const instance = await import('./sound-tracks-reading.instance');
        instance.registerSoundTracksReading();
        const pass = () => mockHandlers.get('SOUND_TRACKS_READ')?.();
        return { instance, request, file, read, pass };
    }

    beforeEach(() => {
        mockDownloads = false;
        mockGame = false;
        mockFfmpeg = 'C:/synthetic/ffmpeg.exe';
    });

    it('reads what the base says is left, with the account’s player name, and tells the page', async () => {
        const { request, file, pass } = await start(true);
        const url =
            'http://synthetic.example:8080/movie/synthetic-user/synthetic-pass/12.mkv';
        expect(await pass()).toBe(url);
        // 5-BASE-TRAVAUX-DE-FOND-A-PART: every verdict is weighed in a worker
        // of its own, gone after; the one the clicks wait for writes only.
        expect(mockOwn.request.mock.calls).toEqual([
            ['DB_SOUND_TRACKS_TO_READ', { limit: 30, except: [] }],
        ]);
        expect(mockOwn.shutdown).toHaveBeenCalledTimes(1);
        expect(request.mock.calls).toEqual([
            [
                'DB_NOTE_SOUND_TRACKS',
                {
                    heard: {
                        playlistId: 'pl-1',
                        type: 'movie',
                        xtreamId: 12,
                        tracks: [{ language: 'eng' }],
                        complete: true,
                    },
                },
            ],
        ]);
        expect(file.remoteSoundTracksFile).toHaveBeenCalledWith(
            url,
            'Synthetic/1.0',
            'C:/synthetic/ffmpeg.exe'
        );
        expect(mockSend.mock.calls).toEqual([[HEARD_FRENCH_CHANGED_EVENT]]);
    });

    it('asks nothing with the option off, a download under way, a game, or no ffmpeg', async () => {
        const off = await start(false);
        expect(await off.pass()).toBeNull();
        expect(off.request).not.toHaveBeenCalled();
        expect(mockOwn.request).not.toHaveBeenCalled();

        mockDownloads = true;
        const busy = await start(true);
        expect(await busy.pass()).toBeNull();
        expect(busy.request).not.toHaveBeenCalled();

        mockDownloads = false;
        mockGame = true;
        const plays = await start(true);
        expect(await plays.pass()).toBeNull();
        expect(plays.request).not.toHaveBeenCalled();

        mockGame = false;
        mockFfmpeg = null;
        const none = await start(true);
        expect(await none.pass()).toBeNull();
        expect(none.request).not.toHaveBeenCalled();
    });

    it.each(['the page', 'the quit', 'a game'])('is cut by %s', async (who) => {
        const { instance, read, pass } = await start(true);
        let cut = false;
        let cutByAnEnd = false;
        read.mockImplementation(
            (_file: unknown, signal: AbortSignal) =>
                new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => {
                        cut = true;
                        reject(new Error('aborted'));
                    });
                    if (who === 'the page')
                        mockHandlers.get('SOUND_TRACKS_STOP')?.();
                    else if (who === 'a game') {
                        mockGameFollowers[0](false);
                        cutByAnEnd = cut;
                        mockGameFollowers[0](true);
                    } else instance.stopSoundTracksReading();
                })
        );
        await pass();
        expect(cut).toBe(true);
        expect(cutByAnEnd).toBe(false);
        expect(mockSend).not.toHaveBeenCalled();
    });
});
