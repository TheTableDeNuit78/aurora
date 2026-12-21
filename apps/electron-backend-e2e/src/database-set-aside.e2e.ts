import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    electronMainPath,
    expect,
    launchElectronApp,
    openSources,
    test,
    type LaunchedElectronApp,
} from './electron-test-fixtures';

/**
 * 4-24 a (idea 32): a base SQLite cannot read no longer stops the app. Opened
 * on 4096 zero bytes, the main process got « file is not a database » and the
 * whole startup failed; now the base goes, as it was, into a dated folder
 * beside it, the app starts on a fresh one and says so once, with the folder.
 */

interface RecordedBox {
    type?: string;
    message?: string;
    detail?: string;
}

interface SetAsideGlobals {
    __setAsideBoxes?: RecordedBox[];
}

/** No SQLite header: SQLite answers « file is not a database ». */
const unreadableBase = Buffer.alloc(4096);
const sqliteHeader = 'SQLite format 3\0';

/**
 * Records every native box the main process shows, and answers it at once:
 * a box on the hidden desktop would wait for a click nobody gives.
 */
function writeRecordingEntry(dataDir: string): string {
    const entry = join(dataDir, 'set-aside-startup.cjs');
    writeFileSync(
        entry,
        `const { dialog } = require('electron');
globalThis.__setAsideBoxes = [];
dialog.showMessageBox = async (...args) => {
    const options = args.length > 1 ? args[1] : args[0];
    globalThis.__setAsideBoxes.push({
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
        () => (globalThis as SetAsideGlobals).__setAsideBoxes ?? []
    );
}

/** Every read waits for the main open, and the box is shown right after it. */
async function savedSourceCount(app: LaunchedElectronApp): Promise<number> {
    return app.mainWindow.evaluate(
        async () => (await window.electron.dbGetAppPlaylists()).length
    );
}

function setAsideFolders(databases: string): string[] {
    return readdirSync(databases).filter((name) =>
        name.startsWith('base-illisible-')
    );
}

test('an unreadable base is set aside and the app starts on a fresh one', async ({
    dataDir,
}) => {
    // Two launches of the app, each up to a read of the base.
    test.setTimeout(150_000);
    const databases = join(dataDir, 'databases');
    const base = join(databases, 'iptvnator.db');
    mkdirSync(databases, { recursive: true });
    writeFileSync(base, unreadableBase);
    const entryPoint = writeRecordingEntry(dataDir);

    let app: LaunchedElectronApp | undefined;
    try {
        app = await launchElectronApp(dataDir, { entryPoint });
        await openSources(app.mainWindow);
        expect(await savedSourceCount(app)).toBe(0);

        // The base is kept as it was, byte for byte, in its dated folder…
        const folders = setAsideFolders(databases);
        expect(folders).toHaveLength(1);
        expect(folders[0]).toMatch(
            /^base-illisible-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/
        );
        expect(
            readFileSync(join(databases, folders[0], 'iptvnator.db')).equals(
                unreadableBase
            )
        ).toBe(true);
        // …and a real SQLite base took its place.
        expect(readFileSync(base).subarray(0, 16).toString('latin1')).toBe(
            sqliteHeader
        );

        // Said once, with the folder where the base is kept.
        const boxes = await recordedBoxes(app);
        expect(boxes).toHaveLength(1);
        expect(boxes[0].type).toBe('warning');
        expect(boxes[0].detail).toContain(folders[0]);

        // The fresh base is whole: the next start sets nothing aside, says
        // nothing.
        await closeElectronApp(app);
        app = undefined;
        app = await launchElectronApp(dataDir, { entryPoint });
        await openSources(app.mainWindow);
        expect(await savedSourceCount(app)).toBe(0);
        expect(setAsideFolders(databases)).toEqual(folders);
        expect(await recordedBoxes(app)).toEqual([]);
    } finally {
        if (app) await closeElectronApp(app);
    }
});
