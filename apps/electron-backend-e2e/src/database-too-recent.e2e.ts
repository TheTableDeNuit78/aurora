import { _electron as electron } from '@playwright/test';
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { captureElectronProcess } from './electron-process-lifecycle';
import {
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronApp,
    electronMainPath,
    expect,
    launchElectronApp,
    openSources,
    test,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import { newerGenerationBase } from './newer-database-fixture';

/**
 * 4-24 b (idea 32: « une base écrite par une version plus récente n'est
 * jamais ouverte en silence »): a base of a newer generation makes the app ask
 * before anything is written to it. Quit (the default) leaves it byte for
 * byte and quits; « start from a fresh base » sets it aside whole and the app
 * runs on a fresh one.
 */

interface RecordedBox {
    type?: string;
    message?: string;
    detail?: string;
    buttons?: string[];
}

/**
 * Records every native box the main process shows in a file (Quit ends the
 * process: nothing is left to ask it), and answers at once — the question
 * with `answer`, any other box with its first button.
 */
function writeAnsweringEntry(dataDir: string, answer: 0 | 1): string {
    const entry = join(dataDir, 'too-recent-startup.cjs');
    const boxes = join(dataDir, 'boxes.jsonl');
    writeFileSync(
        entry,
        `const { appendFileSync } = require('node:fs');
const { dialog } = require('electron');
dialog.showMessageBox = async (...args) => {
    const options = args.length > 1 ? args[1] : args[0];
    appendFileSync(${JSON.stringify(boxes)}, JSON.stringify({
        type: options.type,
        message: options.message,
        detail: options.detail,
        buttons: options.buttons,
    }) + '\\n');
    const question = (options.buttons || []).length > 1;
    return { response: question ? ${answer} : 0, checkboxChecked: false };
};
require(${JSON.stringify(electronMainPath)});`
    );
    return entry;
}

function recordedBoxes(dataDir: string): RecordedBox[] {
    const boxes = join(dataDir, 'boxes.jsonl');
    if (!existsSync(boxes)) return [];
    return readFileSync(boxes, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RecordedBox);
}

function baseFiles(databases: string): string[] {
    return readdirSync(databases)
        .filter((name) => name.startsWith('iptvnator.db'))
        .sort();
}

function setAsideFolders(databases: string): string[] {
    return readdirSync(databases).filter((name) => name.startsWith('base-'));
}

async function savedSourceCount(app: LaunchedElectronApp): Promise<number> {
    return app.mainWindow.evaluate(
        async () => (await window.electron.dbGetAppPlaylists()).length
    );
}

test('a base of a newer Aurora: Quit leaves it byte for byte, and Aurora quits', async ({
    dataDir,
}) => {
    test.setTimeout(90_000);
    const databases = join(dataDir, 'databases');
    const base = join(databases, 'iptvnator.db');
    mkdirSync(databases, { recursive: true });
    const newer = newerGenerationBase();
    writeFileSync(base, newer);

    // Launched by hand: the shared launcher waits for a ready window, and
    // this app may quit before.
    const app = await electron.launch({
        args: buildElectronLaunchArgs([], [], writeAnsweringEntry(dataDir, 0)),
        env: buildElectronLaunchEnvironment(dataDir),
    });
    const child = captureElectronProcess(app);
    try {
        await expect
            .poll(() => child.exitCode !== null || child.signalCode !== null, {
                timeout: 60_000,
            })
            .toBe(true);
    } finally {
        if (child.exitCode === null && child.signalCode === null) {
            await app.close().catch(() => undefined);
        }
    }

    const boxes = recordedBoxes(dataDir);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].type).toBe('warning');
    expect(boxes[0].buttons).toHaveLength(2);
    // Not a byte written: no journal, nothing set aside, no fresh base.
    expect(readFileSync(base).equals(newer)).toBe(true);
    expect(baseFiles(databases)).toEqual(['iptvnator.db']);
    expect(setAsideFolders(databases)).toEqual([]);
});

test('a base of a newer Aurora: a fresh base on request, the newer one kept whole', async ({
    dataDir,
}) => {
    test.setTimeout(90_000);
    const databases = join(dataDir, 'databases');
    const base = join(databases, 'iptvnator.db');
    mkdirSync(databases, { recursive: true });
    const newer = newerGenerationBase();
    writeFileSync(base, newer);

    let app: LaunchedElectronApp | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            entryPoint: writeAnsweringEntry(dataDir, 1),
        });
        await openSources(app.mainWindow);
        expect(await savedSourceCount(app)).toBe(0);

        const folders = setAsideFolders(databases);
        expect(folders).toHaveLength(1);
        expect(folders[0]).toMatch(
            /^base-plus-recente-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/
        );
        expect(
            readFileSync(join(databases, folders[0], 'iptvnator.db')).equals(
                newer
            )
        ).toBe(true);
        expect(readFileSync(base).equals(newer)).toBe(false);

        // The question, then where the newer base is kept.
        const boxes = recordedBoxes(dataDir);
        expect(boxes).toHaveLength(2);
        expect(boxes[0].buttons).toHaveLength(2);
        expect(boxes[1].type).toBe('warning');
        expect(boxes[1].detail).toContain(folders[0]);
    } finally {
        if (app) await closeElectronApp(app);
    }
});
