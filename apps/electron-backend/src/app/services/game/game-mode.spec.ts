import { GAME_WHEN_OVER } from '@iptvnator/shared/interfaces';
import {
    followGames,
    gameSeen,
    isGameRunning,
    LOOK_EVERY_MS,
    registerGameMode,
    setWaitDuringGames,
    stopGameMode,
    whenGameOver,
} from './game-mode';
import { GAME_LEFT_MS, GAMES_READ_AGAIN_MS, GameWatch } from './game-watch';
import { openWindowsScreen, type FrontApp } from './windows-screen';

const mockHandlers = new Map<string, () => unknown>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: (channel: string, run: () => unknown) =>
            mockHandlers.set(channel, run),
    },
}));
// The real one asks Windows itself: nothing to ask on another system.
jest.mock('./windows-screen', () => ({ openWindowsScreen: jest.fn() }));

const AURORA = 'C:\\Program Files\\Aurora\\Aurora.exe';
const BROWSER = 'C:\\Program Files\\Browser\\browser.exe';
/** Among the games Windows knows. */
const GAME = 'D:\\Jeux\\Un jeu\\Jeu.exe';
const STEAM = 'E:\\SteamLibrary\\steamapps\\common';
const STORE_GAME = `${STEAM}\\Un autre\\Autre.exe`;
const UNKNOWN = 'D:\\Vieux\\vieux.exe';

/** What `SHQueryUserNotificationState` says. */
const FULL = 2;
const ITS_OWN = 3;
const WINDOWED = 5;

// Idea 148, « Pendant un jeu, Aurora se fait oublier ».
describe('what is a game', () => {
    function watching() {
        const known = [GAME];
        const pc = {
            front: null as FrontApp | null,
            now: 0,
            running: new Set<number>(),
        };
        const games = jest.fn(
            () => new Set(known.map((path) => path.toLowerCase()))
        );
        const watch = new GameWatch({
            isRunning: (pid) => pc.running.has(pid),
            now: () => pc.now,
            ownPath: AURORA,
            screen: { front: () => pc.front, games },
        });
        const see = (path: string | null, screen: number, pid = 7) => {
            pc.front = { path, pid, screen };
            pc.running.add(pid);
            return watch.look();
        };
        return { games, known, pc, see, watch };
    }

    it.each([
        ['one Windows knows, in a window', GAME, WINDOWED, true],
        ['one from a store, filling the screen', STORE_GAME, FULL, true],
        ['whatever has the screen for itself', UNKNOWN, ITS_OWN, true],
        ['the same, its program kept secret', null, ITS_OWN, true],
        ['never a store’s launcher, in a window', STORE_GAME, WINDOWED, false],
        ['never a film in a browser', BROWSER, FULL, false],
        ['never a secret program that fills it', null, FULL, false],
        ['never Aurora', AURORA.toUpperCase(), ITS_OWN, false],
        [
            'never an animated desktop',
            `${STEAM}\\wallpaper_engine\\wallpaper64.exe`,
            FULL,
            false,
        ],
    ])('%s', (_said, path, screen, expected) => {
        expect(watching().see(path, screen)).toBe(expected);
    });

    it('lasts while its program runs, whatever he looks at', () => {
        const { pc, see, watch } = watching();
        see(GAME, FULL, 7);
        expect(see(BROWSER, WINDOWED, 8)).toBe(true);
        // The locked screen.
        pc.front = null;
        expect(watch.look()).toBe(true);

        pc.running.delete(7);
        expect(watch.look()).toBe(false);
    });

    it('left for five minutes, is over until he comes back to it', () => {
        const { pc, see } = watching();
        see(UNKNOWN, ITS_OWN, 7);
        // Still in front of him, now in a window: not left.
        pc.now = 3 * GAME_LEFT_MS;
        expect(see(UNKNOWN, WINDOWED, 7)).toBe(true);

        pc.now += GAME_LEFT_MS - 1;
        expect(see(BROWSER, WINDOWED, 8)).toBe(true);
        pc.now += 1;
        expect(see(BROWSER, WINDOWED, 8)).toBe(false);
        expect(see(UNKNOWN, ITS_OWN, 7)).toBe(true);
    });

    it('finds a game played for the first time, asking its list once a minute at most', () => {
        const { games, known, pc, see } = watching();
        see(UNKNOWN, WINDOWED);
        known.push(UNKNOWN);
        pc.now = GAMES_READ_AGAIN_MS - 1;
        expect(see(UNKNOWN, WINDOWED)).toBe(false);
        expect(games).toHaveBeenCalledTimes(1);

        pc.now += 1;
        expect(see(UNKNOWN, WINDOWED)).toBe(true);
        expect(games).toHaveBeenCalledTimes(2);
    });
});

describe('Aurora while he plays', () => {
    const open = jest.mocked(openWindowsScreen);
    const front = jest.fn<FrontApp | null, []>();
    const PLAYS: FrontApp = { path: GAME, pid: 7, screen: FULL };
    /** What a signal 0 to the game answers; `null` while it runs. */
    let killed: string | null;
    let spies: jest.SpyInstance[];

    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const quitGame = () => {
        killed = 'ESRCH';
        front.mockReturnValue(null);
    };
    const listen = () => {
        const told: boolean[] = [];
        followGames((runs) => told.push(runs));
        return told;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        mockHandlers.clear();
        killed = null;
        front.mockReset().mockReturnValue(null);
        open.mockReset().mockResolvedValue({
            front,
            games: () => new Set([GAME.toLowerCase()]),
        });
        spies = [
            jest.spyOn(console, 'log').mockImplementation(() => undefined),
            jest.spyOn(console, 'warn').mockImplementation(() => undefined),
            jest.spyOn(process, 'kill').mockImplementation(() => {
                if (killed === null) return true;
                throw Object.assign(new Error(killed), { code: killed });
            }),
        ];
        setWaitDuringGames(true);
    });

    afterEach(() => {
        stopGameMode();
        spies.forEach((spy) => spy.mockRestore());
        jest.useRealTimers();
    });

    it('asks Windows nothing before the first question, then looks every five seconds', async () => {
        registerGameMode('win32', {});
        await pass(60_000);
        setWaitDuringGames(false);
        await expect(isGameRunning()).resolves.toBe(false);
        expect(open).not.toHaveBeenCalled();

        setWaitDuringGames(true);
        await expect(isGameRunning()).resolves.toBe(false);
        await isGameRunning();
        expect(open).toHaveBeenCalledTimes(1);
        front.mockClear();
        await pass(2 * LOOK_EVERY_MS);
        expect(front).toHaveBeenCalledTimes(2);
    });

    it.each<[string, NodeJS.Platform, NodeJS.ProcessEnv]>([
        ['on another system', 'linux', {}],
        ['in an e2e run', 'win32', { IPTVNATOR_E2E_DATA_DIR: 'C:/e2e' }],
    ])('never waits %s', async (_where, platform, env) => {
        front.mockReturnValue(PLAYS);
        registerGameMode(platform, env);
        await expect(isGameRunning()).resolves.toBe(false);
        await expect(whenGameOver()).resolves.toBe(false);
        expect(open).not.toHaveBeenCalled();
    });

    it('never waits when Windows does not answer', async () => {
        registerGameMode('win32', {});
        open.mockRejectedValue(new Error('koffi is missing'));
        await expect(isGameRunning()).resolves.toBe(false);
        await expect(whenGameOver()).resolves.toBe(false);
        // Asked for once: it would not answer the next time either.
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('goes on when a look fails during a game', async () => {
        registerGameMode('win32', {});
        front.mockReturnValue(PLAYS);
        await expect(isGameRunning()).resolves.toBe(true);
        const told = listen();
        front.mockImplementation(() => {
            throw new Error('refused');
        });
        await pass(LOOK_EVERY_MS);
        expect(told).toEqual([false]);
        await expect(isGameRunning()).resolves.toBe(false);
    });

    it('tells each look of the game, then its end once, and answers the page then', async () => {
        registerGameMode('win32', {});
        const told = listen();
        await expect(whenGameOver()).resolves.toBe(false);
        expect(told).toEqual([]);

        front.mockReturnValue(PLAYS);
        const answered = jest.fn();
        void Promise.resolve(mockHandlers.get(GAME_WHEN_OVER)?.()).then(
            answered
        );
        await pass(0);
        expect(gameSeen()).toBe(true);
        await pass(LOOK_EVERY_MS);
        expect(told).toEqual([true, true]);
        expect(answered).not.toHaveBeenCalled();

        quitGame();
        await pass(LOOK_EVERY_MS);
        expect(gameSeen()).toBe(false);
        expect(told).toEqual([true, true, false]);
        expect(answered).toHaveBeenCalledWith(true);
        await pass(LOOK_EVERY_MS);
        expect(told).toHaveLength(3);
    });

    it('a game run as administrator still runs behind another window', async () => {
        registerGameMode('win32', {});
        front.mockReturnValue(PLAYS);
        await isGameRunning();
        front.mockReturnValue({ path: BROWSER, pid: 8, screen: WINDOWED });
        killed = 'EPERM';
        await expect(isGameRunning()).resolves.toBe(true);
        killed = 'ESRCH';
        await expect(isGameRunning()).resolves.toBe(false);
    });

    it('turned off during a game, lets everything go at once; on again, looks again', async () => {
        registerGameMode('win32', {});
        front.mockReturnValue(PLAYS);
        const answered = jest.fn();
        void whenGameOver().then(answered);
        await pass(0);
        const told = listen();

        setWaitDuringGames(false);
        await pass(0);
        expect(told).toEqual([false]);
        expect(answered).toHaveBeenCalledWith(true);
        await pass(LOOK_EVERY_MS);
        await expect(isGameRunning()).resolves.toBe(false);
        expect(told).toHaveLength(1);

        setWaitDuringGames(true);
        await pass(LOOK_EVERY_MS);
        expect(told).toEqual([false, true]);
    });

    it('stopped as Aurora closes, tells nobody: nothing starts then', async () => {
        registerGameMode('win32', {});
        front.mockReturnValue(PLAYS);
        const answered = jest.fn();
        void whenGameOver().then(answered);
        await pass(0);
        const told = listen();
        front.mockClear();

        stopGameMode();
        await pass(2 * LOOK_EVERY_MS);
        expect(told).toEqual([]);
        expect(answered).not.toHaveBeenCalled();
        expect(front).not.toHaveBeenCalled();
        await expect(isGameRunning()).resolves.toBe(false);
    });
});
