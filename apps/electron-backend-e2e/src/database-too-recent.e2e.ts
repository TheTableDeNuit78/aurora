import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { openPathInApp } from './aurora-grid-gap-watch';
import { captureElectronProcess } from './electron-process-lifecycle';
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronApp,
    electronMainPath,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import { newerGenerationBase } from './newer-database-fixture';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

/**
 * 4-24 b (idea 32: « une base écrite par une version plus récente n'est
 * jamais ouverte en silence »): a base of a newer generation makes the app ask
 * before anything is written to it. Quit (the default) leaves it byte for
 * byte and quits; « start from a fresh base » sets it aside whole and the app
 * runs on a fresh one; « take back your data of … » (4-24 d) puts his back,
 * and his sources' catalogue loads whole around it
 * (3R-REPRENDRE-DONNEES-CATALOGUE-F5).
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

/**
 * The base as an Aurora before the generations left it: the next start
 * copies his data first. In Electron as plain node: the runner has no
 * better-sqlite3 build of its own.
 */
function lowerGeneration(base: string): void {
    execFileSync(
        createRequire(join(workspaceRoot, 'package.json'))(
            'electron'
        ) as string,
        [
            '-e',
            `const db = new (require('better-sqlite3'))(process.env.AURORA_BASE);
db.pragma('user_version = 0');
db.close();`,
        ],
        {
            cwd: workspaceRoot,
            timeout: 60_000,
            env: {
                ...process.env,
                AURORA_BASE: base,
                ELECTRON_RUN_AS_NODE: '1',
            },
        }
    );
}

/** What the account holds, read through the app. */
async function heldFilms(page: Page, playlistId: string) {
    return page.evaluate(async (id) => {
        const [films, categories, favorites, recent] = await Promise.all([
            window.electron.dbGetContent(id, 'movie'),
            window.electron.dbGetCategories(id, 'movies'),
            window.electron.dbGetFavorites(id),
            window.electron.dbGetRecentItems(id),
        ]);
        return {
            films: films.length,
            // « Ordre du serveur »: what the category column shows.
            categories: categories.map((category) => category.name),
            favorites: favorites.map((item) => item.title),
            recent: recent.map((item) => item.title),
        };
    }, playlistId);
}

test('a base of a newer Aurora: a fresh base on request, the newer one kept whole; then his data of the copy back, and Films loads its whole catalogue', async ({
    dataDir,
    request,
}) => {
    // Three launches: the fresh base, the account and its import, then the
    // copy, then « take back ».
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const databases = join(dataDir, 'databases');
    const base = join(databases, 'iptvnator.db');

    // First the fresh base (once its own test, « a fresh base on request, the
    // newer one kept whole »): it holds no account, as a new profile's.
    mkdirSync(databases, { recursive: true });
    const newer = newerGenerationBase();
    writeFileSync(base, newer);

    let app = await launchElectronApp(dataDir, {
        entryPoint: writeAnsweringEntry(dataDir, 1),
    });
    let keptFolder = '';
    let playlistId = '';
    let before: Awaited<ReturnType<typeof heldFilms>>;
    try {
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
        keptFolder = folders[0];

        // The question, then where the newer base is kept.
        const boxes = recordedBoxes(dataDir);
        expect(boxes).toHaveLength(2);
        expect(boxes[0].buttons).toHaveLength(2);
        expect(boxes[1].type).toBe('warning');
        expect(boxes[1].detail).toContain(folders[0]);

        await addXtreamPortal(app.mainWindow);
        await waitForXtreamWorkspaceReady(app.mainWindow);
        playlistId = xtreamPlaylistIdFromUrl(app.mainWindow.url()) as string;
        expect(playlistId).toBeTruthy();
        // Two films of the last category: kept as they are, its place would
        // be the first.
        await app.mainWindow.evaluate(async (id) => {
            const films = await window.electron.dbGetContent(id, 'movie');
            const [watched, liked] = [...films].sort(
                (a, b) => Number(b.category_id) - Number(a.category_id)
            );
            await window.electron.dbAddRecentItem(watched.id, id);
            await window.electron.dbAddFavorite(liked.id, id);
        }, playlistId);
        before = await heldFilms(app.mainWindow, playlistId);
        expect(before.films).toBeGreaterThan(2);
        expect(before.categories.length).toBeGreaterThan(1);
        expect(before.favorites).toHaveLength(1);
        expect(before.recent).toHaveLength(1);
    } finally {
        await closeElectronApp(app);
    }

    // His data copied before an update, then a newer Aurora's base.
    lowerGeneration(base);
    app = await launchElectronApp(dataDir);
    try {
        await openSources(app.mainWindow);
    } finally {
        await closeElectronApp(app);
    }
    expect(
        readdirSync(databases).filter((name) =>
            /^avant-mise-a-jour-[\d_-]+\.db$/.test(name)
        )
    ).toHaveLength(1);
    for (const suffix of ['-wal', '-shm'])
        rmSync(base + suffix, { force: true });
    writeFileSync(base, newerGenerationBase());
    // Only this launch's boxes, and its own folder, from here.
    rmSync(join(dataDir, 'boxes.jsonl'));

    app = await launchElectronApp(dataDir, {
        entryPoint: writeAnsweringEntry(dataDir, 1),
    });
    try {
        const page = app.mainWindow;
        await openPathInApp(page, `/workspace/xtreams/${playlistId}/vod`);
        await waitForXtreamWorkspaceReady(page);
        // Its whole catalogue, in the provider's order, his two films in it.
        await expect
            .poll(() => heldFilms(page, playlistId), { timeout: 60_000 })
            .toEqual(before);
        // More than the film his history names (the defect: that one alone).
        await expect(
            page
                .locator('app-category-content-view app-grid-list mat-card')
                .nth(2)
        ).toBeVisible({ timeout: 30_000 });

        const aside = setAsideFolders(databases).filter(
            (name) => name !== keptFolder
        );
        expect(aside).toHaveLength(1);
        const [folder] = aside;
        const boxes = recordedBoxes(dataDir);
        expect(boxes).toHaveLength(2);
        expect(boxes[0].buttons).toHaveLength(3);
        // Not « a fresh base »: his data is back, said as good news.
        expect(boxes[1].type).toBe('info');
        expect(boxes[1].detail).toContain(folder);
    } finally {
        await closeElectronApp(app);
    }
});
