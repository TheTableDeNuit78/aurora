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
    const child = app.electronApp.process();
    const exited = new Promise<void>((resolve) =>
        child.once('exit', () => resolve())
    );
    terminateElectronProcess(child, 'SIGKILL');
    await exited;
    await waitForProfileReleased(dataDir);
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
