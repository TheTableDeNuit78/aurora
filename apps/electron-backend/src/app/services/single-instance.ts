/**
 * Single-instance guard.
 *
 * Every Electron instance that shares a `userData` directory also shares the
 * Chromium storage profile behind it. Only the first process gets the
 * IndexedDB LevelDB lock, so a second concurrent instance silently loses
 * renderer-side persistence: the settings store falls back to defaults on read
 * and its writes never reach disk (issues #102, #1156). Holding a single
 * instance lock is the fix — a second launch focuses the window that already
 * owns the profile instead of opening a broken twin.
 *
 * The lock is scoped to `userData`, so it must be requested *after*
 * `app.setPath('userData', ...)`; otherwise E2E runs with a dedicated data
 * directory would contend on the default profile's lock instead of their own.
 *
 * Kept free of imports beyond Node built-ins: `main.entry.ts` loads it before
 * the V8 compile cache is on.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Minimal Electron `App` surface used by the guard, kept narrow for tests. */
export interface SingleInstanceApp {
    quit(): void;
    on(
        event: 'second-instance',
        listener: (
            event: unknown,
            argv: string[],
            workingDirectory: string
        ) => void
    ): unknown;
    requestSingleInstanceLock(): boolean;
}

/** Minimal `BrowserWindow` surface used when re-focusing the existing window. */
export interface SingleInstanceWindow {
    focus(): void;
    isDestroyed(): boolean;
    isMinimized(): boolean;
    isVisible(): boolean;
    restore(): void;
    show(): void;
}

export const ALLOW_MULTIPLE_INSTANCES_ENV =
    'IPTVNATOR_ALLOW_MULTIPLE_INSTANCES';

const TRUTHY_VALUES = new Set(['1', 'true', 'yes', 'on']);

/**
 * Escape hatch for local debugging (e.g. attaching a second CDP-enabled
 * instance to the same database). Off by default so packaged users always get
 * the guard.
 */
export function allowsMultipleInstances(
    env: NodeJS.ProcessEnv = process.env
): boolean {
    return TRUTHY_VALUES.has(
        (env[ALLOW_MULTIPLE_INSTANCES_ENV] ?? '').trim().toLowerCase()
    );
}

/** Brings an existing main window back to the foreground. */
export function focusExistingWindow(
    window: SingleInstanceWindow | null | undefined
): void {
    if (!window || window.isDestroyed()) {
        return;
    }

    if (window.isMinimized()) {
        window.restore();
    }

    if (!window.isVisible()) {
        window.show();
    }

    window.focus();
}

/** True when there is no live window left to bring forward. */
function needsNewWindow(
    window: SingleInstanceWindow | null | undefined
): boolean {
    return !window || window.isDestroyed();
}

export interface SingleInstanceOptions {
    env?: NodeJS.ProcessEnv;
    /**
     * Receives the second launch's command line before its window is focused.
     * Electron discards that argv otherwise, and it is the only place a
     * "open this playlist in the running app" request can come from.
     * `workingDirectory` belongs to the *other* process, so a relative path
     * must be resolved against it rather than against `cwd()`.
     */
    onSecondInstance?: (argv: string[], workingDirectory: string) => void;
}

/** The slice of `Electron.App` a second launch needs before the app loads. */
export interface SecondLaunchApp {
    setPath(name: 'userData', path: string): void;
    requestSingleInstanceLock(): boolean;
    quit(): void;
}

/**
 * Chromium's own file in the `userData` of a running instance, on Windows: it
 * holds it open, and Windows deletes it with the instance lock, a crash
 * included (process_singleton_win.cc, FILE_FLAG_DELETE_ON_CLOSE). On a quit,
 * the process outlives them both (`waitForQuittingInstance`).
 */
export const RUNNING_INSTANCE_FILE = 'lockfile';

/**
 * Aurora's close button hides its window (`close-to-tray.service.ts`), so the
 * Desktop icon mostly starts a second process, there only to bring that window
 * back. It loaded the whole main process before asking for the lock; the
 * process entry now asks first, and loads nothing when Aurora answers
 * (5-ROUVRIR-AURORA-CACHEE-F3).
 *
 * Without a running instance nothing happens here: an ordinary launch pays one
 * look at a file. An instance that ends between that look and the request
 * leaves its lock to this launch, which goes on as an ordinary one:
 * `acquireSingleInstanceLock` then asks again, and Electron answers yes to the
 * process that already has it.
 *
 * @returns `true` when the running Aurora took this launch over.
 */
export function handOverToRunningInstance(
    app: SecondLaunchApp,
    userDataPath: string,
    env: NodeJS.ProcessEnv = process.env
): boolean {
    if (
        allowsMultipleInstances(env) ||
        !existsSync(join(userDataPath, RUNNING_INSTANCE_FILE))
    ) {
        return false;
    }

    // The lock belongs to this folder, and nothing has set it yet.
    app.setPath('userData', userDataPath);
    if (app.requestSingleInstanceLock()) {
        return false;
    }

    app.quit();
    return true;
}

/** What a quit leaves in `userData`: its process, and when. */
export const QUIT_NOTE_FILE = 'aurora-quitting.json';

/** How long, in ms, after its quit an Aurora may still hold its profile. */
const QUIT_LIMIT_MS = 10_000;
const QUIT_LOOK_MS = 20;

/** The last thing of a quit, for `waitForQuittingInstance`. */
export function noteQuit(userDataPath: string): void {
    try {
        writeFileSync(
            join(userDataPath, QUIT_NOTE_FILE),
            JSON.stringify({ pid: process.pid, at: Date.now() })
        );
    } catch {
        // Not written: a launch right after goes on at once.
    }
}

function isProcessAlive(pid: number): boolean {
    try {
        // This launch may have been given the number of the one that quit.
        return pid !== process.pid && process.kill(pid, 0);
    } catch {
        return false;
    }
}

function sleepSync(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * DEFAUT-LOCALSTORAGE-FERMETURE-F3: an Aurora that quits gives the instance
 * lock back before Chromium has closed `Local Storage`, up to 1.2 s before
 * (measured). In the next one, Chromium insists for a second on that folder,
 * then erases it and starts afresh: the titles he hid, his lists, his sorts
 * would be gone. This launch waits for the end of that process, before anything
 * opens the profile.
 *
 * It holds the thread: nothing may run in between, and there is no window yet.
 * An ordinary launch pays the read of a small file.
 */
export function waitForQuittingInstance(
    userDataPath: string,
    { isAlive = isProcessAlive, sleep = sleepSync } = {}
): void {
    let quitting: { pid: number; at: number };
    let since: number;
    try {
        quitting = JSON.parse(
            readFileSync(join(userDataPath, QUIT_NOTE_FILE), 'utf8')
        );
        since = Date.now() - quitting.at;
    } catch {
        return;
    }
    // The clock went back: when it quit is unknown.
    if (since < 0) return;
    // Past the limit, that number may be another process.
    const end = performance.now() + QUIT_LIMIT_MS - since;
    while (performance.now() < end && isAlive(quitting.pid)) {
        sleep(QUIT_LOOK_MS);
    }
}

/**
 * Acquires the single instance lock.
 *
 * @param createMainWindow re-creates the main window when the lock owner has
 * none left: without this a second launch would quit silently and leave the
 * user with no window at all.
 * @returns `true` when this process owns the profile and startup may continue,
 * `false` when another instance already owns it and this one is quitting.
 */
export function acquireSingleInstanceLock(
    app: SingleInstanceApp,
    getMainWindow: () => SingleInstanceWindow | null | undefined,
    createMainWindow: () => void,
    options: SingleInstanceOptions = {}
): boolean {
    if (allowsMultipleInstances(options.env ?? process.env)) {
        return true;
    }

    if (!app.requestSingleInstanceLock()) {
        app.quit();
        return false;
    }

    app.on('second-instance', (_event, argv, workingDirectory) => {
        options.onSecondInstance?.(argv ?? [], workingDirectory ?? '');

        const mainWindow = getMainWindow();

        if (needsNewWindow(mainWindow)) {
            createMainWindow();
            return;
        }

        focusExistingWindow(mainWindow);
    });

    return true;
}
