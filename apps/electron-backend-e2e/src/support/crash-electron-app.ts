import type { ChildProcess } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { terminateElectronProcess } from '../electron-process-termination';
import type { LaunchedElectronApp } from '../electron-test-fixtures';

/**
 * Kills the app the way a crash would, and returns once its profile can be
 * opened again.
 */
export async function crashElectronApp(
    app: LaunchedElectronApp,
    dataDir: string
): Promise<void> {
    await killAndWaitForExit(app.electronApp.process());
    await waitForProfileReleased(dataDir);
}

/**
 * The exit judges the kill, not `taskkill`: it also reports a failure when one
 * of Electron's own processes ends by itself between its listing and its kill.
 */
export async function killAndWaitForExit(
    child: ChildProcess,
    limitMs = 10000,
    kill: (
        child: ChildProcess,
        signal: 'SIGKILL'
    ) => void = terminateElectronProcess
): Promise<void> {
    let killFailure: unknown;
    let timer: NodeJS.Timeout | undefined;
    const exited = new Promise<boolean>((resolve) => {
        child.once('exit', () => resolve(true));
        timer = setTimeout(() => resolve(false), limitMs);
    });
    try {
        kill(child, 'SIGKILL');
    } catch (error) {
        killFailure = error;
    }
    const gone = await exited;
    clearTimeout(timer);
    if (!gone)
        throw new Error(`The app still runs ${limitMs} ms after its kill`, {
            cause: killFailure,
        });
}

/**
 * On Windows the process Playwright hands over is the `cmd.exe` around
 * Electron: its exit does not say that Electron is gone. Chromium's `lockfile`
 * does, since Windows deletes it with its last handle. An app launched before
 * that finds the profile taken and quits while Playwright is still connecting.
 * Elsewhere the process is Electron itself, and Chromium replaces a dead
 * owner's lock.
 */
export async function waitForProfileReleased(
    dataDir: string,
    limitMs = 10000,
    platform: NodeJS.Platform = process.platform
): Promise<void> {
    if (platform !== 'win32') return;
    const lock = join(dataDir, 'user-data', 'lockfile');
    const end = Date.now() + limitMs;
    while (isStillThere(lock)) {
        if (Date.now() >= end)
            throw new Error(
                `The killed app still holds its profile after ${limitMs} ms (${lock})`
            );
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

/** A file being deleted answers EPERM or EBUSY: only ENOENT means gone. */
function isStillThere(path: string): boolean {
    try {
        lstatSync(path);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
}
