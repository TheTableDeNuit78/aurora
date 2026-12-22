import { existsSync, mkdirSync, readdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamImportToFinish,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import { startDownload } from './downloads.e2e-support';
import {
    fetchXtreamSeriesFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';
import { openDownloads } from './workspace-bar.helpers';

/**
 * C262 (Hugo, 1 Dec 2026, 03:36-03:41: « Retélécharger » and « Supprimer du
 * disque » on a series sheet): while episodes of the selected season are on
 * the disk, the series' « ⬇ Télécharger ▾ » has a 2nd group, « Retélécharger
 * la saison (N) » and « Supprimer la saison du disque (N) ». The removal asks
 * ONCE for the whole season (the film's dialog, its title « Saison N · X
 * épisodes »), then says it in ONE message; the re-download puts each old
 * file in the recycle bin and queues the same rows again.
 *
 * NEVER Hugo's real recycle bin: `shell.trashItem` is replaced in the main
 * process by a fake bin — a folder of the test — before any row is clicked,
 * as `aurora-sheet-disk-actions.e2e.ts` does for a film; it refuses any path
 * outside the test's download folder.
 *
 * The `downloadqueue` account of the fake Xtream: one series (30 000), one
 * season — « Season 1 » —, episodes 80 000 to 80 003
 * (`series-download-queue.e2e.ts`). Two of them are downloaded from servers
 * of the test, each its own `.mp4`, so that their files are really on the
 * disk.
 */

const credentials = {
    password: 'downloadqueue',
    username: 'downloadqueue',
};
const SERIES_ID = 30_000;
const SEASON = 1;
const EPISODE_IDS = [80_000, 80_001] as const;
const SHEET_URL = /\/workspace\/xtreams\/[^/]+\/series\/[^/]+\/[^/]+$/;
const BIN_KEY = '__auroraE2eSeasonFakeBin';
const DIALOG_KEY = '__auroraE2eSeasonDialogs';

type FakeBin = { taken: string[] };
type EpisodeFile = { id: number; xtreamId: number; filePath: string };
type MediaServer = Awaited<ReturnType<typeof createMutableTextServer>>;
type SeriesFixture = Awaited<ReturnType<typeof fetchXtreamSeriesFixture>>;

function readFirstSeriesTitle(fixture: SeriesFixture): string {
    const firstSeries = fixture.items[0];
    const title = firstSeries ? getXtreamTitle(firstSeries) : '';
    if (!title || Number(firstSeries?.series_id) !== SERIES_ID) {
        throw new Error('Season disk fixture is invalid.');
    }
    return title;
}

async function getPlaylistId(page: Page): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    expect(playlists).toHaveLength(1);
    return playlists[0]?._id ?? '';
}

/** The download rows of the season's seeded episodes, whatever their state. */
async function episodeRows(
    page: Page,
    playlistId: string
): Promise<(EpisodeFile & { status: string })[]> {
    const list = await page.evaluate(
        async (id) => (await window.electron?.downloadsGetList?.(id)) ?? [],
        playlistId
    );
    const ids: readonly number[] = EPISODE_IDS;
    return list
        .filter(
            (item) =>
                item.contentType === 'episode' && ids.includes(item.xtreamId)
        )
        .map((item) => ({
            id: item.id,
            xtreamId: item.xtreamId,
            status: item.status,
            filePath: String(item.filePath ?? ''),
        }))
        .sort((a, b) => a.xtreamId - b.xtreamId);
}

/**
 * Every seeded episode has ONE row, finished, its file on the disk; sorted
 * by episode.
 */
async function finished(
    page: Page,
    playlistId: string
): Promise<EpisodeFile[]> {
    let found: EpisodeFile[] = [];
    await expect
        .poll(
            async () => {
                const rows = await episodeRows(page, playlistId);
                found = rows.map(({ id, xtreamId, filePath }) => ({
                    id,
                    xtreamId,
                    filePath,
                }));
                return (
                    rows.length === EPISODE_IDS.length &&
                    rows.every(
                        (row, index) =>
                            row.xtreamId === EPISODE_IDS[index] &&
                            row.status === 'completed' &&
                            !!row.filePath &&
                            existsSync(row.filePath)
                    )
                );
            },
            { timeout: 45_000 }
        )
        .toBe(true);
    return found;
}

async function installFakeBin(
    app: LaunchedElectronApp,
    folder: string,
    bin: string
): Promise<void> {
    await app.electronApp.evaluate(
        ({ shell }, { folder, bin, key }) => {
            const fs = process.getBuiltinModule('fs');
            const path = process.getBuiltinModule('path');
            fs.mkdirSync(bin, { recursive: true });
            const state = { taken: [] as string[] };
            (globalThis as Record<string, unknown>)[key] = state;
            shell.trashItem = async (target: string) => {
                const inside = path
                    .resolve(target)
                    .startsWith(path.resolve(folder) + path.sep);
                if (!inside) {
                    throw new Error(`fake bin: outside the test: ${target}`);
                }
                fs.renameSync(
                    target,
                    path.join(
                        bin,
                        `${state.taken.length}-${path.basename(target)}`
                    )
                );
                state.taken.push(target);
            };
        },
        { folder, bin, key: BIN_KEY }
    );
    // The app's own `shell` is this one: the fake answers in its place.
    expect(
        await app.electronApp.evaluate(({ shell }) =>
            String(shell.trashItem).includes('fake bin')
        )
    ).toBe(true);
}

async function binTaken(app: LaunchedElectronApp): Promise<string[]> {
    const bin = await app.electronApp.evaluate(
        (_electron, key) =>
            (globalThis as Record<string, unknown>)[key] as FakeBin,
        BIN_KEY
    );
    return [...bin.taken].sort();
}

/**
 * Counts, in the page, every dialog box put in the DOM from now on: one per
 * opening, whatever closes it.
 */
async function watchDialogs(page: Page): Promise<void> {
    await page.evaluate((key) => {
        const store = window as unknown as Record<string, unknown>;
        const known = store[key] as { opened: number } | undefined;
        if (known) {
            known.opened = 0;
            return;
        }
        const state = { opened: 0 };
        store[key] = state;
        // Each dialog element counted once: the CDK adds its overlay wrapper,
        // then the dialog inside it, and by the time the observer runs the
        // wrapper already holds the dialog — two records, one dialog (seen at
        // 11:35 on 1 Dec 2026: « 2 » for one opening). Two real dialogs are
        // two elements, so they still count 2.
        const seen = new WeakSet<Element>();
        new MutationObserver((records) => {
            for (const record of records) {
                record.addedNodes.forEach((node) => {
                    if (!(node instanceof Element)) {
                        return;
                    }
                    const found = node.matches('mat-dialog-container')
                        ? [node]
                        : Array.from(
                              node.querySelectorAll('mat-dialog-container')
                          );
                    for (const dialog of found) {
                        if (!seen.has(dialog)) {
                            seen.add(dialog);
                            state.opened += 1;
                        }
                    }
                });
            }
        }).observe(document.body, { childList: true, subtree: true });
    }, DIALOG_KEY);
}

function dialogsOpened(page: Page): Promise<number> {
    return page.evaluate(
        (key) =>
            (
                (window as unknown as Record<string, unknown>)[key] as
                    { opened: number } | undefined
            )?.opened ?? -1,
        DIALOG_KEY
    );
}

/**
 * Opens the app on the `downloadqueue` account, a download folder of the
 * test and its fake bin, then the series' sheet.
 */
async function prepare(
    dataDir: string,
    name: string,
    seriesFixture: SeriesFixture
): Promise<{
    app: LaunchedElectronApp;
    page: Page;
    folder: string;
    bin: string;
}> {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const folder = join(dataDir, `e2e-${name}`);
    const bin = join(dataDir, `e2e-${name}-fake-bin`);
    mkdirSync(folder, { recursive: true });
    await installFakeBin(app, folder, bin);
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, { ...credentials, name: 'Season On Disk' });
    await waitForXtreamImportToFinish(page);
    await openDownloads(page);
    await app.electronApp.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = async () =>
            ({
                canceled: false,
                filePaths: [chosen],
            }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
    }, folder);
    await page.getByRole('button', { name: 'Change Folder' }).click();
    await expect(page.getByTestId('downloads-folder')).toContainText(
        `e2e-${name}`
    );

    await openWorkspaceSection(page, 'Series');
    await clickCategoryByNameExact(page, seriesFixture.categoryName);
    await clickGridListCardByTitle(page, readFirstSeriesTitle(seriesFixture));
    await page.waitForURL(SHEET_URL);
    await expect(
        page.getByTestId(`episode-download-${EPISODE_IDS[0]}`)
    ).toBeEnabled({ timeout: 20_000 });
    await page.mouse.move(1, 1);
    return { app, page, folder, bin };
}

/** One small `.mp4` server per episode: distinct names on the disk. */
async function mediaServers(letter: string): Promise<MediaServer[]> {
    return Promise.all(
        EPISODE_IDS.map((xtreamId) =>
            createMutableTextServer(letter.repeat(3000), {
                contentType: 'video/mp4',
                resourcePath: `/media/season-${letter}-${xtreamId}.mp4`,
            })
        )
    );
}

async function downloadSeason(
    page: Page,
    playlistId: string,
    folder: string,
    servers: readonly MediaServer[],
    seriesTitle: string
): Promise<void> {
    for (const [index, xtreamId] of EPISODE_IDS.entries()) {
        const server = servers[index];
        if (!server) throw new Error(`No media server for ${xtreamId}.`);
        await startDownload(page, {
            downloadFolder: folder,
            url: server.resourceUrl,
            playlistId,
            xtreamId,
            contentType: 'episode',
            seriesXtreamId: SERIES_ID,
            seasonNumber: SEASON,
            episodeNumber: index + 1,
            title: `${seriesTitle} S0${SEASON}E0${index + 1}`,
        });
    }
}

const trigger = (page: Page) =>
    page.locator('[data-testid="series-download-menu"]');
const panel = (page: Page) => page.locator('[data-test-id="vod-more-menu"]');
const menuRow = (page: Page, testId: string) =>
    panel(page).locator(`[data-test-id="${testId}"]`);
const snack = (page: Page) => page.locator('mat-snack-bar-container');
const dialogBox = (page: Page) => page.locator('mat-dialog-container');

async function openMenu(page: Page): Promise<void> {
    await trigger(page).click();
    await expect(panel(page)).toBeVisible();
}

async function closeSnack(page: Page): Promise<void> {
    await page.evaluate(() =>
        document
            .querySelectorAll('mat-snack-bar-container')
            .forEach((node) => node.remove())
    );
}

const slashes = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');

test.describe('Series sheet « ⬇ Télécharger ▾ »: the season on the disk (C262)', () => {
    test('@downloads @xtream @electron « Supprimer la saison du disque » asks once for the whole season, then every file goes to the recycle bin and the group leaves the menu; « Retélécharger la saison » bins each old file and queues each episode again, once', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const seriesFixture = await fetchXtreamSeriesFixture(
            request,
            credentials
        );
        const seriesTitle = readFirstSeriesTitle(seriesFixture);
        const servers = await mediaServers('S');
        const { app, page, folder, bin } = await prepare(
            dataDir,
            'season-rm',
            seriesFixture
        );
        try {
            const playlistId = await getPlaylistId(page);

            await test.step('« Supprimer la saison du disque » asks once for the whole season, then every file goes to the recycle bin and the group leaves the menu', async () => {
                // Nothing on the disk yet: the season's download row, no disk
                // group.
                await openMenu(page);
                await expect(menuRow(page, 'download-season')).toBeVisible();
                await expect(
                    menuRow(page, 'season-remove-from-disk')
                ).toHaveCount(0);
                await expect(menuRow(page, 'season-redownload')).toHaveCount(0);
                await page.keyboard.press('Escape');

                await downloadSeason(
                    page,
                    playlistId,
                    folder,
                    servers,
                    seriesTitle
                );
                const files = await finished(page, playlistId);
                for (const file of files) {
                    expect(file.filePath.startsWith(folder)).toBe(true);
                }
                const paths = files.map((file) => file.filePath).sort();
                expect(new Set(paths).size).toBe(EPISODE_IDS.length);

                // The 2nd group, its count the season's files on the disk, the
                // removal in the danger colour.
                await openMenu(page);
                const remove = menuRow(page, 'season-remove-from-disk');
                const again = menuRow(page, 'season-redownload');
                await expect(again).toHaveText(
                    new RegExp(
                        `Download the season again \\(${EPISODE_IDS.length}\\)`
                    )
                );
                await expect(remove).toHaveText(
                    new RegExp(
                        `Delete the season from disk \\(${EPISODE_IDS.length}\\)`
                    )
                );
                const colour = await remove.evaluate((element) => {
                    const probe = document.createElement('span');
                    probe.style.color = 'var(--app-danger-text)';
                    element.appendChild(probe);
                    const danger = getComputedStyle(probe).color;
                    probe.remove();
                    return { row: getComputedStyle(element).color, danger };
                });
                expect(colour.row).toBe(colour.danger);

                // ONE dialog for the whole season, its title the season and its
                // count, its path a folder that holds every file. Cancel touches
                // nothing.
                await watchDialogs(page);
                await remove.click();
                const box = dialogBox(page);
                await expect(box).toContainText(
                    `Delete “Season ${SEASON} · ${EPISODE_IDS.length} episodes” from the disk?`
                );
                const shownPath = box.getByTestId('disk-removal-path');
                await expect(shownPath).toContainText('e2e-season-rm');
                const shown = slashes(
                    (await shownPath.textContent())?.trim() ?? ''
                );
                for (const path of paths) {
                    expect(slashes(path).startsWith(`${shown}/`)).toBe(true);
                }
                await expect(
                    box.getByTestId('disk-removal-cancel')
                ).toBeFocused();
                await box.getByTestId('disk-removal-cancel').click();
                await expect(box).toHaveCount(0);
                expect(await dialogsOpened(page)).toBe(1);
                for (const path of paths) {
                    expect(existsSync(path)).toBe(true);
                }
                expect(await binTaken(app)).toEqual([]);
                expect(await episodeRows(page, playlistId)).toHaveLength(
                    EPISODE_IDS.length
                );

                // The bin: every file of the season, after ONE answer and in ONE
                // message.
                await watchDialogs(page);
                await openMenu(page);
                await menuRow(page, 'season-remove-from-disk').click();
                await expect(box).toHaveCount(1);
                await box.getByTestId('disk-removal-trash').click();
                await expect(snack(page)).toContainText(
                    `${EPISODE_IDS.length} episode(s) in the recycle bin`
                );
                await expect(box).toHaveCount(0);
                expect(await dialogsOpened(page)).toBe(1);
                for (const path of paths) {
                    expect(existsSync(path)).toBe(false);
                }
                expect(await binTaken(app)).toEqual(paths);
                expect(readdirSync(bin)).toHaveLength(EPISODE_IDS.length);
                await expect
                    .poll(
                        async () => (await episodeRows(page, playlistId)).length
                    )
                    .toBe(0);
                await closeSnack(page);

                // Nothing of the season left on the disk: the group is gone, the
                // season's download row stays.
                await openMenu(page);
                await expect(menuRow(page, 'download-season')).toBeVisible();
                await expect(
                    menuRow(page, 'season-remove-from-disk')
                ).toHaveCount(0);
                await expect(menuRow(page, 'season-redownload')).toHaveCount(0);
                await page.keyboard.press('Escape');
                expect(await dialogsOpened(page)).toBe(1);
            });

            await test.step('« Retélécharger la saison » puts every old file in the recycle bin and queues each episode again, once', async () => {
                await closeSnack(page);
                const binned = await binTaken(app);
                await downloadSeason(
                    page,
                    playlistId,
                    folder,
                    servers,
                    seriesTitle
                );
                const before = await finished(page, playlistId);
                const oldPaths = before.map((file) => file.filePath);
                const inBin = [...binned, ...oldPaths].sort();

                await openMenu(page);
                const again = menuRow(page, 'season-redownload');
                await expect(again).toHaveText(
                    new RegExp(
                        `Download the season again \\(${EPISODE_IDS.length}\\)`
                    )
                );
                await again.hover();
                await expect(page.locator('.mat-mdc-tooltip')).toContainText(
                    'Moves the season files to the recycle bin, then downloads its episodes again',
                    { timeout: 5_000 }
                );

                // No dialog: straight to the queue, in ONE message.
                await watchDialogs(page);
                await again.click();
                await expect(snack(page)).toContainText(
                    `${EPISODE_IDS.length} episode(s) queued again, their old file in the recycle bin`
                );
                await expect(dialogBox(page)).toHaveCount(0);
                expect(await dialogsOpened(page)).toBe(0);
                await expect.poll(() => binTaken(app)).toEqual(inBin);

                // The same rows come back finished, each file on the disk again;
                // no row more.
                const after = await finished(page, playlistId);
                expect(after.map((file) => file.id)).toEqual(
                    before.map((file) => file.id)
                );
                // A late second queueing would add a row or trash a file again:
                // the queue is read again after a while.
                await new Promise((resolve) => setTimeout(resolve, 1_500));
                const settledRows = await episodeRows(page, playlistId);
                expect(settledRows.map((row) => row.xtreamId)).toEqual([
                    ...EPISODE_IDS,
                ]);
                expect(settledRows.map((row) => row.status)).toEqual(
                    EPISODE_IDS.map(() => 'completed')
                );
                await expect.poll(() => binTaken(app)).toEqual(inBin);
                expect(readdirSync(bin)).toHaveLength(inBin.length);
                await closeSnack(page);

                // On the disk again: the group is back, with its count.
                await openMenu(page);
                await expect(
                    menuRow(page, 'season-remove-from-disk')
                ).toHaveText(
                    new RegExp(
                        `Delete the season from disk \\(${EPISODE_IDS.length}\\)`
                    )
                );
                await page.keyboard.press('Escape');
            });
        } finally {
            await closeElectronApp(app);
            await Promise.all(servers.map((server) => server.close()));
        }
    });
});
