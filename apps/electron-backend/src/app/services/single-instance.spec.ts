import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ALLOW_MULTIPLE_INSTANCES_ENV,
    QUIT_NOTE_FILE,
    RUNNING_INSTANCE_FILE,
    acquireSingleInstanceLock,
    allowsMultipleInstances,
    focusExistingWindow,
    handOverToRunningInstance,
    noteQuit,
    type SingleInstanceApp,
    type SingleInstanceWindow,
    waitForQuittingInstance,
} from './single-instance';

/**
 * Electron's real `second-instance` listener signature. The guard has to keep
 * working when Electron hands over an empty command line, so the argv and
 * working directory are modelled as optional here.
 */
type SecondInstanceHandler = (
    event: unknown,
    argv: string[] | undefined,
    workingDirectory: string | undefined
) => void;

function createApp(hasLock: boolean): jest.Mocked<SingleInstanceApp> {
    return {
        quit: jest.fn(),
        on: jest.fn(),
        requestSingleInstanceLock: jest.fn().mockReturnValue(hasLock),
    };
}

function createWindow(
    overrides: Partial<SingleInstanceWindow> = {}
): jest.Mocked<SingleInstanceWindow> {
    return {
        focus: jest.fn(),
        isDestroyed: jest.fn().mockReturnValue(false),
        isMinimized: jest.fn().mockReturnValue(false),
        isVisible: jest.fn().mockReturnValue(true),
        restore: jest.fn(),
        show: jest.fn(),
        ...overrides,
    } as jest.Mocked<SingleInstanceWindow>;
}

describe('allowsMultipleInstances', () => {
    it.each(['1', 'true', 'YES', ' on '])('treats %p as an opt-in', (value) => {
        expect(
            allowsMultipleInstances({
                [ALLOW_MULTIPLE_INSTANCES_ENV]: value,
            })
        ).toBe(true);
    });

    it.each([undefined, '', '0', 'false', 'nope'])(
        'treats %p as opted out',
        (value) => {
            expect(
                allowsMultipleInstances(
                    value === undefined
                        ? {}
                        : { [ALLOW_MULTIPLE_INSTANCES_ENV]: value }
                )
            ).toBe(false);
        }
    );
});

describe('acquireSingleInstanceLock', () => {
    it('continues startup and registers the focus handler when the lock is free', () => {
        const app = createApp(true);

        expect(
            acquireSingleInstanceLock(app, () => null, jest.fn(), { env: {} })
        ).toBe(true);
        expect(app.quit).not.toHaveBeenCalled();
        expect(app.on).toHaveBeenCalledWith(
            'second-instance',
            expect.any(Function)
        );
    });

    it('quits and stops startup when another instance owns the profile', () => {
        const app = createApp(false);

        expect(
            acquireSingleInstanceLock(app, () => null, jest.fn(), { env: {} })
        ).toBe(false);
        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(app.on).not.toHaveBeenCalled();
    });

    it('focuses the existing window when a second instance is launched', () => {
        const app = createApp(true);
        const window = createWindow({
            isMinimized: jest.fn().mockReturnValue(true),
            isVisible: jest.fn().mockReturnValue(false),
        });

        const createMainWindow = jest.fn();
        acquireSingleInstanceLock(app, () => window, createMainWindow, {
            env: {},
        });
        const [, handler] = app.on.mock.calls[0];
        (handler as () => void)();

        expect(window.restore).toHaveBeenCalledTimes(1);
        expect(window.show).toHaveBeenCalledTimes(1);
        expect(window.focus).toHaveBeenCalledTimes(1);
        expect(createMainWindow).not.toHaveBeenCalled();
    });

    // A second launch must rebuild a window that is gone instead of quitting
    // into nothing.
    it.each([
        ['no window exists', null],
        ['the window was destroyed', 'destroyed'],
    ])('re-creates the main window when %s', (_label, windowState) => {
        const app = createApp(true);
        const window =
            windowState === 'destroyed'
                ? createWindow({
                      isDestroyed: jest.fn().mockReturnValue(true),
                  })
                : null;
        const createMainWindow = jest.fn();

        acquireSingleInstanceLock(app, () => window, createMainWindow, {
            env: {},
        });
        const [, handler] = app.on.mock.calls[0];
        (handler as () => void)();

        expect(createMainWindow).toHaveBeenCalledTimes(1);
        if (window) {
            expect(window.focus).not.toHaveBeenCalled();
        }
    });

    it('skips the lock entirely when multiple instances are allowed', () => {
        const app = createApp(false);

        expect(
            acquireSingleInstanceLock(app, () => null, jest.fn(), {
                env: { [ALLOW_MULTIPLE_INSTANCES_ENV]: '1' },
            })
        ).toBe(true);
        expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
        expect(app.quit).not.toHaveBeenCalled();
    });

    it('forwards a second launch command line before focusing the window', () => {
        const app = createApp(true);
        const window = createWindow();
        const onSecondInstance = jest.fn();

        acquireSingleInstanceLock(app, () => window, jest.fn(), {
            env: {},
            onSecondInstance,
        });
        const [, handler] = app.on.mock.calls[0];
        (handler as SecondInstanceHandler)(
            {},
            ['/opt/iptvnator/iptvnator', '/home/user/list.m3u'],
            '/home/user'
        );

        expect(onSecondInstance).toHaveBeenCalledWith(
            ['/opt/iptvnator/iptvnator', '/home/user/list.m3u'],
            '/home/user'
        );
        expect(onSecondInstance.mock.invocationCallOrder[0]).toBeLessThan(
            window.focus.mock.invocationCallOrder[0]
        );
    });

    it('forwards a second launch that carries no arguments', () => {
        const app = createApp(true);
        const window = createWindow();
        const onSecondInstance = jest.fn();

        acquireSingleInstanceLock(app, () => window, jest.fn(), {
            env: {},
            onSecondInstance,
        });
        const [, handler] = app.on.mock.calls[0];
        (handler as SecondInstanceHandler)({}, undefined, undefined);

        expect(onSecondInstance).toHaveBeenCalledWith([], '');
        expect(window.focus).toHaveBeenCalledTimes(1);
    });

    it('still forwards when the lock owner has to rebuild its window', () => {
        const app = createApp(true);
        const createMainWindow = jest.fn();
        const onSecondInstance = jest.fn();

        acquireSingleInstanceLock(app, () => null, createMainWindow, {
            env: {},
            onSecondInstance,
        });
        const [, handler] = app.on.mock.calls[0];
        (handler as SecondInstanceHandler)(
            {},
            ['/opt/iptvnator/iptvnator', '/home/user/list.m3u8'],
            '/home/user'
        );

        expect(onSecondInstance).toHaveBeenCalledWith(
            ['/opt/iptvnator/iptvnator', '/home/user/list.m3u8'],
            '/home/user'
        );
        expect(createMainWindow).toHaveBeenCalledTimes(1);
    });
});

describe('handOverToRunningInstance', () => {
    let profile: string;

    beforeEach(() => {
        profile = mkdtempSync(join(tmpdir(), 'aurora-running-'));
    });

    afterEach(() => {
        rmSync(profile, { recursive: true, force: true });
    });

    const launch = (
        hasLock: boolean,
        { running = true, env = {} as NodeJS.ProcessEnv } = {}
    ) => {
        if (running) writeFileSync(join(profile, RUNNING_INSTANCE_FILE), '');
        const app = {
            setPath: jest.fn(),
            requestSingleInstanceLock: jest.fn(() => hasLock),
            quit: jest.fn(),
        };
        return { app, taken: handOverToRunningInstance(app, profile, env) };
    };

    it('gives the launch to the Aurora that runs in this profile', () => {
        const { app, taken } = launch(false);

        expect(taken).toBe(true);
        expect(app.setPath).toHaveBeenCalledWith('userData', profile);
        // The lock is the folder's: asked before, it would be another one.
        expect(app.setPath.mock.invocationCallOrder[0]).toBeLessThan(
            app.requestSingleInstanceLock.mock.invocationCallOrder[0]
        );
        expect(app.quit).toHaveBeenCalledTimes(1);
    });

    it('goes on when that Aurora has just ended', () => {
        const { app, taken } = launch(true);

        expect(taken).toBe(false);
        expect(app.quit).not.toHaveBeenCalled();
    });

    it.each([
        ['no Aurora runs', { running: false }],
        [
            'several are allowed',
            { env: { [ALLOW_MULTIPLE_INSTANCES_ENV]: '1' } },
        ],
    ])('leaves an ordinary launch as it is when %s', (_label, options) => {
        const { app, taken } = launch(false, options);

        expect(taken).toBe(false);
        expect(app.setPath).not.toHaveBeenCalled();
        expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
        expect(app.quit).not.toHaveBeenCalled();
    });
});

// DEFAUT-LOCALSTORAGE-FERMETURE-F3. On real processes, and Chromium's own
// folder held: aurora-position-at-quit.e2e.ts.
describe('waitForQuittingInstance', () => {
    let profile: string;

    beforeEach(() => {
        jest.useFakeTimers();
        profile = mkdtempSync(join(tmpdir(), 'aurora-quitting-'));
    });

    afterEach(() => {
        jest.useRealTimers();
        rmSync(profile, { recursive: true, force: true });
    });

    /** Windows sleeps a little longer than asked. */
    const sleep = (ms: number) => void jest.advanceTimersByTime(ms + 5);

    /** A launch, the Aurora that quit living on for `aliveFor` ms. */
    const launch = (aliveFor: number) => {
        const from = Date.now();
        const isAlive = jest.fn(() => Date.now() - from < aliveFor);
        waitForQuittingInstance(profile, { isAlive, sleep });
        return { waited: Date.now() - from, isAlive };
    };

    it('waits for the end of the Aurora that quits', () => {
        noteQuit(profile);

        const { waited, isAlive } = launch(500);

        expect(waited).toBe(500);
        expect(isAlive).toHaveBeenCalledWith(process.pid);
    });

    it('goes on ten seconds after a quit that never ends', () => {
        noteQuit(profile);
        jest.advanceTimersByTime(4_000);

        expect(launch(Infinity).waited).toBe(6_000);
    });

    it('never waits for itself, given the number of the one that quit', () => {
        noteQuit(profile);
        const from = Date.now();

        waitForQuittingInstance(profile, { sleep });

        expect(Date.now()).toBe(from);
    });

    it.each([
        ['nothing has quit', () => undefined],
        [
            'it quit ten seconds ago',
            () => {
                noteQuit(profile);
                jest.advanceTimersByTime(10_000);
            },
        ],
        [
            'the clock went back since',
            () => {
                noteQuit(profile);
                jest.setSystemTime(Date.now() - 60_000);
            },
        ],
        [
            'the note is cut',
            () => writeFileSync(join(profile, QUIT_NOTE_FILE), '{"pid":'),
        ],
        [
            'the note holds nothing',
            () => writeFileSync(join(profile, QUIT_NOTE_FILE), 'null'),
        ],
    ])('lets a launch go on at once when %s', (_label, before) => {
        before();

        const { waited, isAlive } = launch(Infinity);

        expect(waited).toBe(0);
        expect(isAlive).not.toHaveBeenCalled();
    });
});

describe('focusExistingWindow', () => {
    it('does nothing without a window', () => {
        expect(() => focusExistingWindow(null)).not.toThrow();
    });

    it('does not touch a destroyed window', () => {
        const window = createWindow({
            isDestroyed: jest.fn().mockReturnValue(true),
        });

        focusExistingWindow(window);

        expect(window.focus).not.toHaveBeenCalled();
        expect(window.restore).not.toHaveBeenCalled();
    });

    it('only focuses an already visible window', () => {
        const window = createWindow();

        focusExistingWindow(window);

        expect(window.restore).not.toHaveBeenCalled();
        expect(window.show).not.toHaveBeenCalled();
        expect(window.focus).toHaveBeenCalledTimes(1);
    });
});
