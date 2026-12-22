import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
    closeElectronApp,
    electronMainPath,
    expect,
    launchElectronApp,
    openSources,
    test,
    workspaceRoot,
    type LaunchedElectronApp,
} from './electron-test-fixtures';

/**
 * 4-24 c (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui »): a base a worker
 * found damaged is mended at the next start. The profile — his source, a
 * catalogue with one damaged page, the mark a worker leaves — is made by the
 * library's own scenario, in Electron as plain node (the runner has no
 * better-sqlite3 build of its own). At the start the base is checked off the
 * main process, rebuilt beside itself, the damaged one kept byte for byte in
 * its dated folder, his source read back, and the box said once.
 */

interface RecordedBox {
    type?: string;
    message?: string;
    detail?: string;
}

interface DamagedGlobals {
    __damagedBoxes?: RecordedBox[];
}

/** testing/database-check-scenarios.ts, `e2e-profile`, names it the same. */
const KEPT_SOURCE = 'Source gardée';

const sha256 = (file: string) =>
    createHash('sha256').update(readFileSync(file)).digest('hex');

/** The library's scenario writes the damaged profile into `dataDir`. */
function writeDamagedProfile(dataDir: string): void {
    const electronPath = createRequire(join(workspaceRoot, 'package.json'))(
        'electron'
    ) as string;
    execFileSync(
        electronPath,
        [
            '--import',
            'tsx',
            join(
                workspaceRoot,
                'libs/shared/database/src/lib/testing/database-check-scenarios.ts'
            ),
            'e2e-profile',
        ],
        {
            cwd: workspaceRoot,
            encoding: 'utf8',
            timeout: 60_000,
            env: {
                ...process.env,
                ELECTRON_RUN_AS_NODE: '1',
                IPTVNATOR_E2E_DATA_DIR: dataDir,
                TSX_TSCONFIG_PATH: join(workspaceRoot, 'tsconfig.base.json'),
            },
        }
    );
}

/** Records every native box, answered at once (nobody clicks on the hidden desktop). */
function writeRecordingEntry(dataDir: string): string {
    const entry = join(dataDir, 'damaged-startup.cjs');
    writeFileSync(
        entry,
        `const { dialog } = require('electron');
globalThis.__damagedBoxes = [];
dialog.showMessageBox = async (...args) => {
    const options = args.length > 1 ? args[1] : args[0];
    globalThis.__damagedBoxes.push({
        type: options.type,
        message: options.message,
        detail: options.detail,
    });
    return { response: 0, checkboxChecked: false };
};
require(${JSON.stringify(electronMainPath)});`
    );
    return entry;
}

async function recordedBoxes(app: LaunchedElectronApp): Promise<RecordedBox[]> {
    return app.electronApp.evaluate(
        () => (globalThis as DamagedGlobals).__damagedBoxes ?? []
    );
}

/** Every read waits for the main open, so the check came before it. */
async function savedSources(app: LaunchedElectronApp): Promise<string[]> {
    return app.mainWindow.evaluate(async () =>
        (await window.electron.dbGetAppPlaylists()).map(
            (playlist) => playlist.title
        )
    );
}

function damagedFolders(databases: string): string[] {
    return readdirSync(databases).filter((name) =>
        name.startsWith('base-abimee-')
    );
}

test('a base marked damaged is rebuilt at the start, the damaged one kept', async ({
    dataDir,
}) => {
    // The profile, then two launches of the app, each up to a read of the base.
    test.setTimeout(180_000);
    const databases = join(dataDir, 'databases');
    const base = join(databases, 'iptvnator.db');
    writeDamagedProfile(dataDir);
    expect(existsSync(`${base}.a-verifier`)).toBe(true);
    const damagedHash = sha256(base);
    const entryPoint = writeRecordingEntry(dataDir);

    let app: LaunchedElectronApp | undefined;
    try {
        app = await launchElectronApp(dataDir, { entryPoint });
        await openSources(app.mainWindow);
        // His source came back from the rebuilt base.
        expect(await savedSources(app)).toEqual([KEPT_SOURCE]);

        // The damaged base is kept as it was, byte for byte, in its folder…
        const folders = damagedFolders(databases);
        expect(folders).toHaveLength(1);
        expect(folders[0]).toMatch(
            /^base-abimee-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/
        );
        expect(sha256(join(databases, folders[0], 'iptvnator.db'))).toBe(
            damagedHash
        );
        // …the rebuilt one took its name, nothing half done is left, and
        // the mark is gone.
        expect(sha256(base)).not.toBe(damagedHash);
        expect(existsSync(`${base}.reconstruction`)).toBe(false);
        expect(existsSync(`${base}.a-verifier`)).toBe(false);

        // Said once, with the folder; a page of the catalogue is no loss
        // of his (it comes back with the next update).
        const boxes = await recordedBoxes(app);
        expect(boxes).toHaveLength(1);
        expect(boxes[0].type).toBe('warning');
        expect(boxes[0].detail).toContain(folders[0]);
        expect(boxes[0].detail).not.toMatch(/\{\{|\}\}/);

        // The rebuilt base is whole: the next start checks nothing, says
        // nothing, and his source is still there.
        await closeElectronApp(app);
        app = undefined;
        app = await launchElectronApp(dataDir, { entryPoint });
        await openSources(app.mainWindow);
        expect(await savedSources(app)).toEqual([KEPT_SOURCE]);
        expect(damagedFolders(databases)).toEqual(folders);
        expect(await recordedBoxes(app)).toEqual([]);
    } finally {
        if (app) await closeElectronApp(app);
    }
});
