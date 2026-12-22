import { existsSync, mkdirSync, readdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import { goBackFromDetail } from './dashboard-e2e-flows';
import { startDownload } from './downloads.e2e-support';
import { openDownloads } from './workspace-bar.helpers';

/**
 * S2-15 (C118 F4 and F5, Hugo, 24 Nov 2026: « F4 oui », « F5 oui », « au
 * choix corbeille ou définitif ; rien n'est effacé si Windows refuse la
 * corbeille »; C183 a): a film sheet's « ⋯ » offers « Retélécharger » and
 * « Supprimer du disque » while its finished file is on the disk.
 *
 * NEVER Hugo's real recycle bin: `shell.trashItem` is replaced in the main
 * process by a fake bin — a folder of the test — before any row is clicked,
 * as other suites replace `shell.openPath`; it refuses any path outside the
 * test's download folder.
 */

const FILM = 'Black Harbor';
const BIN_KEY = '__auroraE2eFakeBin';

type FakeBin = { refuse: boolean; taken: string[] };

async function getPlaylistId(page: Page): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    expect(playlists).toHaveLength(1);
    return playlists[0]?._id ?? '';
}

async function filmXtreamId(page: Page, playlistId: string): Promise<number> {
    const film = await page.evaluate(
        async ({ sourceId, title }) =>
            (
                (await window.electron?.dbGetContent?.(sourceId, 'movie')) ?? []
            ).find((item) => item.title === title) ?? null,
        { sourceId: playlistId, title: FILM }
    );
    expect(film?.xtream_id ?? 0).toBeGreaterThan(0);
    return film?.xtream_id ?? 0;
}

/** The film's download row, once finished with its file. */
async function finished(
    page: Page,
    playlistId: string,
    xtreamId: number
): Promise<{ id: number; filePath: string }> {
    let found = { id: 0, filePath: '' };
    await expect
        .poll(
            async () => {
                const list = await page.evaluate(
                    async (id) =>
                        (await window.electron?.downloadsGetList?.(id)) ?? [],
                    playlistId
                );
                const row = list.find(
                    (item) =>
                        item.xtreamId === xtreamId &&
                        item.status === 'completed' &&
                        !!item.filePath
                );
                found = row
                    ? { id: row.id, filePath: row.filePath as string }
                    : { id: 0, filePath: '' };
                return found.id > 0 && existsSync(found.filePath);
            },
            { timeout: 30_000 }
        )
        .toBe(true);
    return found;
}

async function rowsOfFilm(
    page: Page,
    playlistId: string,
    xtreamId: number
): Promise<number> {
    const list = await page.evaluate(
        async (id) => (await window.electron?.downloadsGetList?.(id)) ?? [],
        playlistId
    );
    return list.filter((item) => item.xtreamId === xtreamId).length;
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
            const state = { refuse: false, taken: [] as string[] };
            (globalThis as Record<string, unknown>)[key] = state;
            shell.trashItem = async (target: string) => {
                const inside = path
                    .resolve(target)
                    .startsWith(path.resolve(folder) + path.sep);
                if (!inside) {
                    throw new Error(`fake bin: outside the test: ${target}`);
                }
                if (state.refuse) throw new Error('fake bin: refused');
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

function fakeBin(app: LaunchedElectronApp): Promise<FakeBin> {
    return app.electronApp.evaluate(
        (_electron, key) =>
            (globalThis as Record<string, unknown>)[key] as FakeBin,
        BIN_KEY
    );
}

async function refuseBin(
    app: LaunchedElectronApp,
    refuse: boolean
): Promise<void> {
    await app.electronApp.evaluate(
        (_electron, { key, refuse }) => {
            ((globalThis as Record<string, unknown>)[key] as FakeBin).refuse =
                refuse;
        },
        { key: BIN_KEY, refuse }
    );
}

/** Opens the app on a download folder of the test, and its fake bin. */
async function prepare(
    dataDir: string,
    name: string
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
    await addXtreamPortal(page, {
        username: 'marketing',
        password: 'marketing',
    });
    await waitForXtreamWorkspaceReady(page);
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
    return { app, page, folder, bin };
}

async function openFilmSheet(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: FILM })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(FILM, {
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
}

const trigger = (page: Page) => page.locator('[data-testid="vod-more-menu"]');
const panel = (page: Page) => page.locator('[data-test-id="vod-more-menu"]');
const menuRow = (page: Page, testId: string) =>
    panel(page).locator(`[data-test-id="${testId}"]`);
const snack = (page: Page) => page.locator('mat-snack-bar-container');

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

/** The box and the list fade in: a capture waits for their end. */
async function settled(page: Page): Promise<void> {
    await page.evaluate(() =>
        Promise.all(
            document
                .getAnimations()
                .filter(
                    (animation) =>
                        animation.effect?.getComputedTiming().endTime !==
                        Infinity
                )
                .map((animation) => animation.finished.catch(() => null))
        )
    );
}

test.describe('Film sheet « ⋯ »: the file on the disk (S2-15)', () => {
    test('@downloads @electron « Supprimer du disque » asks, then the recycle bin or for good, a refused bin erasing nothing; « Retélécharger » puts the old file in the recycle bin and downloads the film again', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const media = await createMutableTextServer('H'.repeat(3000), {
            contentType: 'video/mp4',
            resourcePath: '/media/black-harbor.mp4',
        });
        const { app, page, folder, bin } = await prepare(dataDir, 'sheet-rm');
        try {
            const playlistId = await getPlaylistId(page);
            const xtreamId = await filmXtreamId(page, playlistId);
            const download = () =>
                startDownload(page, {
                    downloadFolder: folder,
                    url: media.resourceUrl,
                    playlistId,
                    xtreamId,
                    contentType: 'vod',
                    title: FILM,
                });

            await test.step('« Supprimer du disque » asks, then the recycle bin or for good; a refused bin erases nothing', async () => {
                // Not downloaded yet: neither row.
                await openFilmSheet(page);
                await openMenu(page);
                await expect(
                    menuRow(page, 'vod-menu-remove-from-disk')
                ).toHaveCount(0);
                await expect(menuRow(page, 'vod-menu-redownload')).toHaveCount(
                    0
                );
                await page.keyboard.press('Escape');

                await download();
                const first = await finished(page, playlistId, xtreamId);
                expect(first.filePath.startsWith(folder)).toBe(true);

                // Both rows, last, the old « Supprimer du disque » red; its
                // tooltip is the file's path.
                await openMenu(page);
                const remove = menuRow(page, 'vod-menu-remove-from-disk');
                const again = menuRow(page, 'vod-menu-redownload');
                await expect(again).toHaveText(/Download again/);
                await expect(remove).toHaveText(/Delete from disk/);
                const colour = await remove.evaluate((element) => {
                    const probe = document.createElement('span');
                    probe.style.color = 'var(--app-danger-text)';
                    element.appendChild(probe);
                    const danger = getComputedStyle(probe).color;
                    probe.remove();
                    return { row: getComputedStyle(element).color, danger };
                });
                expect(colour.row).toBe(colour.danger);
                // S2-16, I4: the old `#ff5d67` itself (fiche-film.md:459).
                expect(colour.row).toBe('rgb(255, 93, 103)');
                expect(
                    await again.evaluate((e) => getComputedStyle(e).color)
                ).not.toBe(colour.danger);
                await remove.hover();
                await expect(page.locator('.mat-mdc-tooltip')).toContainText(
                    first.filePath,
                    { timeout: 5_000 }
                );
                await settled(page);
                await page.screenshot({
                    path: test.info().outputPath('fiche-menu-disque.png'),
                });

                // The dialog names the film and its file; Cancel touches nothing.
                await remove.click();
                const box = page.locator('mat-dialog-container');
                await expect(box).toContainText(
                    `Delete “${FILM}” from the disk?`
                );
                await expect(box.getByTestId('disk-removal-path')).toHaveText(
                    first.filePath
                );
                await expect(
                    box.getByTestId('disk-removal-cancel')
                ).toBeFocused();
                await settled(page);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('fiche-supprimer-du-disque.png'),
                });
                await box.getByTestId('disk-removal-cancel').click();
                await expect(box).toHaveCount(0);
                expect(existsSync(first.filePath)).toBe(true);
                expect((await fakeBin(app)).taken).toEqual([]);

                // Windows refuses the bin: nothing is erased, the row stays.
                await refuseBin(app, true);
                await openMenu(page);
                await menuRow(page, 'vod-menu-remove-from-disk').click();
                await box.getByTestId('disk-removal-trash').click();
                await expect(snack(page)).toContainText(
                    `“${FILM}” stayed on the disk: Windows refused the recycle bin; nothing was erased`
                );
                expect(existsSync(first.filePath)).toBe(true);
                expect(await rowsOfFilm(page, playlistId, xtreamId)).toBe(1);
                await closeSnack(page);

                // The bin takes it: the file is in the (fake) bin, the row gone,
                // and the rows leave the « ⋯ ».
                await refuseBin(app, false);
                await openMenu(page);
                await menuRow(page, 'vod-menu-remove-from-disk').click();
                await box.getByTestId('disk-removal-trash').click();
                await expect(snack(page)).toContainText(
                    `“${FILM}” is in the recycle bin`
                );
                expect(existsSync(first.filePath)).toBe(false);
                expect((await fakeBin(app)).taken).toEqual([first.filePath]);
                expect(readdirSync(bin)).toHaveLength(1);
                await expect
                    .poll(() => rowsOfFilm(page, playlistId, xtreamId))
                    .toBe(0);
                await closeSnack(page);
                await openMenu(page);
                await expect(
                    menuRow(page, 'vod-menu-remove-from-disk')
                ).toHaveCount(0);
                await page.keyboard.press('Escape');

                // For good: erased, never through the bin.
                await download();
                const second = await finished(page, playlistId, xtreamId);
                await openMenu(page);
                await menuRow(page, 'vod-menu-remove-from-disk').click();
                await box.getByTestId('disk-removal-permanent').click();
                await expect(snack(page)).toContainText(
                    `“${FILM}” was erased from the disk`
                );
                expect(existsSync(second.filePath)).toBe(false);
                expect((await fakeBin(app)).taken).toEqual([first.filePath]);
                expect(readdirSync(bin)).toHaveLength(1);
                await expect
                    .poll(() => rowsOfFilm(page, playlistId, xtreamId))
                    .toBe(0);
            });

            await test.step('« Retélécharger » puts the old file in the recycle bin and downloads the film again', async () => {
                await closeSnack(page);
                await goBackFromDetail(page);
                await download();
                const before = await finished(page, playlistId, xtreamId);
                const binned = (await fakeBin(app)).taken;
                // The sheet opened while its file is already on the disk.
                await openFilmSheet(page);
                await openMenu(page);
                const again = menuRow(page, 'vod-menu-redownload');
                await again.hover();
                await expect(page.locator('.mat-mdc-tooltip')).toContainText(
                    'Moves the current file to the recycle bin, then downloads the movie again',
                    { timeout: 5_000 }
                );

                // No dialog: straight to the queue.
                await again.click();
                await expect(snack(page)).toContainText(
                    `“${FILM}” is queued again; the old file is in the recycle bin`
                );
                await expect(page.locator('mat-dialog-container')).toHaveCount(
                    0
                );
                await expect
                    .poll(async () => (await fakeBin(app)).taken)
                    .toEqual([...binned, before.filePath]);

                // The same row comes back finished, its file on the disk again.
                const after = await finished(page, playlistId, xtreamId);
                expect(after.id).toBe(before.id);
                expect(await rowsOfFilm(page, playlistId, xtreamId)).toBe(1);
                await closeSnack(page);
                await openMenu(page);
                await expect(
                    menuRow(page, 'vod-menu-remove-from-disk')
                ).toHaveCount(1);
            });
        } finally {
            await closeElectronApp(app);
            await media.close();
        }
    });
});
