import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { waitForProfileReleased } from '../support/crash-electron-app';

it('waits on Windows until the lock file is gone, says so at its limit, and never waits elsewhere', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'crash-electron-app-'));
    const lock = join(dataDir, 'user-data', 'lockfile');
    try {
        // No lock: the profile is free.
        await waitForProfileReleased(dataDir, 0, 'win32');

        mkdirSync(join(dataDir, 'user-data'));
        writeFileSync(lock, '');
        await assert.rejects(
            waitForProfileReleased(dataDir, 60, 'win32'),
            /still holds its profile after 60 ms/
        );
        await waitForProfileReleased(dataDir, 0, 'linux');

        let released = false;
        const waiting = waitForProfileReleased(dataDir, 10000, 'win32').then(
            () => (released = true)
        );
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.equal(released, false);
        rmSync(lock);
        await waiting;
    } finally {
        rmSync(dataDir, { recursive: true, force: true });
    }
});
