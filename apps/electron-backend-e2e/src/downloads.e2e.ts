import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    statSync,
    unlinkSync,
} from 'fs';
import { join } from 'path';
import type { ElectronApplication, Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForStalkerCatalog,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchStalkerCategoryFixture } from './portal-mock-fixtures';
import {
    createThrottledRangeServer,
    createTruncatedDownloadServer,
    getDownloadPlayPaths,
    getStalkerSeriesDownloadTarget,
    installDownloadPlayCapture,
    RANGE_SERVER_ETAG,
    startDownload,
} from './downloads.e2e-support';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';
import { openDownloads } from './workspace-bar.helpers';
import {
    chooseDownloadsTab,
    openDownloadsActive,
    openDownloadsDisk,
} from './downloads-disk.helpers';

async function openDownloadsPage(page: Page): Promise<void> {
    await openDownloads(page);
    await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
}

type TrayWatch = { trayBars?: string[] };

/**
 * The bar of each picture Windows is given for Aurora's icon near the clock,
 * from now on: the colour of its first pixel, or « plain » (#2950).
 */
async function watchTrayIcon(electronApp: ElectronApplication): Promise<void> {
    await electronApp.evaluate(({ Tray }) => {
        const bars: string[] = [];
        (globalThis as TrayWatch).trayBars = bars;
        const setImage = Tray.prototype.setImage;
        Tray.prototype.setImage = function (image) {
            setImage.call(this, image);
            if (typeof image === 'string') {
                bars.push('plain');
                return;
            }
            const { width, height } = image.getSize();
            const lastRow = (height - 1) * width * 4;
            const pixels = image.toBitmap();
            bars.push(pixels.toString('hex', lastRow, lastRow + 4));
        };
    });
}

function lastTrayBar(electronApp: ElectronApplication): Promise<string> {
    return electronApp.evaluate(
        () => (globalThis as TrayWatch).trayBars?.at(-1) ?? 'none'
    );
}

async function getPlaylistId(page: Page, title: string): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    const playlist = playlists.find((entry) => entry.title === title);
    expect(playlist, `playlist "${title}" should exist`).toBeDefined();
    return playlist?._id ?? '';
}

async function getSeriesTarget(
    page: Page,
    playlistId: string
): Promise<{ categoryId: number; xtreamId: number }> {
    const target = await page.evaluate(
        async (sourceId) =>
            (await window.electron?.dbGetContent?.(sourceId, 'series'))?.[0] ??
            null,
        playlistId
    );
    expect(target, 'playlist should have an imported series target').not.toBe(
        null
    );
    if (!target) {
        throw new Error('Series target was not imported');
    }
    expect(target.xtream_id).toBeGreaterThan(0);
    expect(target.category_id).toBeGreaterThan(0);
    return {
        categoryId: target.category_id,
        xtreamId: target.xtream_id,
    };
}

async function getVodTarget(
    page: Page,
    playlistId: string
): Promise<{ categoryId: number; xtreamId: number }> {
    const target = await page.evaluate(
        async (sourceId) =>
            (await window.electron?.dbGetContent?.(sourceId, 'movie'))?.[0] ??
            null,
        playlistId
    );
    expect(target, 'playlist should have an imported VOD target').not.toBe(
        null
    );
    if (!target) {
        throw new Error('VOD target was not imported');
    }
    expect(target.xtream_id).toBeGreaterThan(0);
    expect(target.category_id).toBeGreaterThan(0);
    return {
        categoryId: target.category_id,
        xtreamId: target.xtream_id,
    };
}

async function selectDownloadCoverSize(
    page: Page,
    size: 'small' | 'medium' | 'large'
): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'appearance');
    await page.getByTestId(`cover-size-${size}`).click();
    // Cover size is staged like every other setting now — it reaches the
    // store (and the document dataset) only once the save lands.
    await saveSettings(page);
    await expect
        .poll(() =>
            page.evaluate(
                () => document.documentElement.dataset['coverSize'] ?? null
            )
        )
        .toBe(size);
    await openDownloadsDisk(page);
}

async function measureLibraryCard(
    page: Page
): Promise<{ gap: number; width: number }> {
    // The cover size sizes the poster grid; Aurora's series come first, as
    // rows (mock-up Bibliotheque.html), and keep their small poster.
    return page
        .locator(
            '.download-library__grid > article[data-test-id^="download-library-"]'
        )
        .first()
        .evaluate((card) => {
            const grid = card.parentElement;
            if (!grid) {
                throw new Error('Download library card has no grid parent');
            }
            return {
                gap: Number.parseFloat(getComputedStyle(grid).columnGap),
                width: card.getBoundingClientRect().width,
            };
        });
}

/**
 * On a cold profile the renderer can query SQLite while the DB worker is
 * still creating tables ("database is locked" / "no such table" on slow CI
 * runners), which leaves the downloads page on its skeleton forever. Wait
 * until a playlist read succeeds before navigating.
 */
async function waitForDatabaseReady(page: Page): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(async () => {
                    const electron = window.electron;
                    if (!electron) {
                        return false;
                    }
                    try {
                        await (electron.dbGetAppPlaylistMetas?.() ??
                            electron.dbGetAppPlaylists?.());
                        return true;
                    } catch {
                        return false;
                    }
                }),
            { timeout: 30000 }
        )
        .toBe(true);
}

test.describe('Electron Downloads', () => {
    test('@downloads @electron completes a download end-to-end and manages it from the downloads page, then deletes retained failed partials when removing one item or clearing finished downloads', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const fileServer = await createMutableTextServer(
            'e2e download payload',
            {
                contentType: 'video/mp4',
                resourcePath: '/media/e2e-movie.mp4',
            }
        );
        const truncatedServer = await createTruncatedDownloadServer();
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                name: 'Download Portal',
                username: 'user1',
                password: 'pass1',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await openDownloadsPage(app.mainWindow);
            await expect(
                app.mainWindow.getByText('No downloads yet')
            ).toBeVisible();

            // Authorize a folder inside the isolated data dir by stubbing the
            // native folder dialog in the main process, then picking it via UI.
            const downloadsDir = join(dataDir, 'e2e-downloads');
            mkdirSync(downloadsDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [folder],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, downloadsDir);
            await app.mainWindow
                .getByRole('button', { name: 'Change Folder' })
                .click();
            await expect(
                app.mainWindow.getByTestId('downloads-folder')
            ).toContainText('e2e-downloads');

            // Enqueue a download through the same renderer bridge the app uses.
            const playlistId = await getPlaylistId(
                app.mainWindow,
                'Download Portal'
            );
            const startResult = await app.mainWindow.evaluate(
                async ({ url, folder, sourceId }) =>
                    window.electron?.downloadsStart?.({
                        playlistId: sourceId,
                        xtreamId: 4242,
                        contentType: 'vod',
                        title: 'E2E Movie',
                        url,
                        downloadFolder: folder,
                    }),
                {
                    url: fileServer.resourceUrl,
                    folder: downloadsDir,
                    sourceId: playlistId,
                }
            );
            expect(startResult?.error ?? null).toBeNull();
            expect(startResult?.id).toEqual(expect.any(Number));

            // C205 b, C214 a (Hugo, 29 Nov 2026 at 20:41): a finished file is
            // in « Sur le disque », never a row of « En cours ».
            const poster = app.mainWindow.getByTestId(
                `download-library-movie-${startResult?.id}`
            );
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(
                        async (id) =>
                            (
                                (await window.electron?.downloadsGetList?.(
                                    id
                                )) ?? []
                            ).map((item) => item.status),
                        playlistId
                    )
                )
                .toEqual(['completed']);
            await openDownloadsActive(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId(
                    `download-queue-item-${startResult?.id}`
                )
            ).toHaveCount(0);
            await expect(
                app.mainWindow.getByTestId('downloads-active-empty')
            ).toBeVisible();
            await openDownloadsDisk(app.mainWindow);
            await expect(poster).toBeVisible({ timeout: 20000 });

            // The file landed in the authorized folder.
            const finalPath = join(downloadsDir, 'E2E Movie.mp4');
            expect(readdirSync(downloadsDir)).toEqual(['E2E Movie.mp4']);
            expect(readFileSync(finalPath, 'utf8')).toBe(
                'e2e download payload'
            );

            // Its « ⋮ »: the source, then « Lire », the folder, the URL and
            // « Retirer du disque ».
            await poster
                .getByRole('button', { name: 'More actions: E2E Movie' })
                .click();
            const sourceHeader = app.mainWindow.locator(
                '.cdk-overlay-pane .download-source-menu-header'
            );
            await expect(sourceHeader).toContainText('Download Portal');
            for (const name of [
                'Play: E2E Movie',
                'Show in Folder: E2E Movie',
                'Copy download URL: E2E Movie',
                'Remove from disk: E2E Movie',
            ]) {
                await expect(
                    app.mainWindow.getByRole('menuitem', { name })
                ).toBeVisible();
            }
            await app.mainWindow.keyboard.press('Escape');

            // Removing the finalized file must turn the persisted completed
            // row into « File not found » when offline-detail playback
            // refreshes the authoritative list.
            await poster
                .getByRole('button', {
                    name: 'Open details: E2E Movie',
                    exact: true,
                })
                .click();
            await app.mainWindow.waitForURL((url) =>
                url.pathname.endsWith(`/workspace/downloads/${startResult?.id}`)
            );
            await expect(
                app.mainWindow.getByText('Available offline').first()
            ).toBeVisible();
            unlinkSync(finalPath);
            await app.mainWindow
                .getByRole('button', {
                    name: 'Play offline',
                    exact: true,
                })
                .click();
            await app.mainWindow.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            // Gone from the disk: its row is under « En cours », in History.
            await expect(poster).toHaveCount(0, { timeout: 20000 });
            await openDownloadsActive(app.mainWindow);
            const missingRow = app.mainWindow
                .getByTestId('downloads-history-section')
                .getByTestId(`download-queue-item-${startResult?.id}`);
            await expect(
                app.mainWindow.getByRole('heading', {
                    name: 'History',
                    exact: true,
                })
            ).toBeVisible();
            await expect(missingRow).toBeVisible({ timeout: 20000 });
            // The old Aurora: « File not found » before the buttons, and
            // « Completed » kept on the state line.
            const notFound = missingRow.getByTestId('download-file-not-found');
            await expect(notFound).toContainText('File not found');
            await expect(missingRow.getByRole('status')).toContainText(
                'Completed'
            );
            // The registry's drawing, held in the icon box (C99 A: no icon
            // font, so a ligature would print its text and overflow).
            const missingIcon = notFound.locator('mat-icon');
            await expect(missingIcon).toHaveAttribute(
                'data-mat-icon-name',
                'wifi_off'
            );
            await expect(missingIcon.locator(':scope > svg')).toHaveCount(1);
            await expect(missingIcon).toHaveText('');
            expect(
                await missingIcon.evaluate(
                    (icon) => icon.scrollWidth <= icon.clientWidth
                )
            ).toBe(true);
            await expect(
                missingRow.getByRole('button', { name: 'Play: E2E Movie' })
            ).toHaveCount(0);
            await expect(
                missingRow.getByRole('button', {
                    name: 'Show in Folder: E2E Movie',
                })
            ).toHaveCount(0);

            await missingRow
                .getByRole('button', {
                    name: 'Download E2E Movie again',
                })
                .click();
            // Back on the disk, it leaves « En cours ».
            await expect(missingRow).toHaveCount(0, { timeout: 20000 });
            expect(readFileSync(finalPath, 'utf8')).toBe(
                'e2e download payload'
            );

            // C214 a (Hugo, 29 Nov 2026 at 20:42): the « ⋮ »'s removal takes
            // the file off the disk, never the row alone.
            await openDownloadsDisk(app.mainWindow);
            await poster
                .getByRole('button', { name: 'More actions: E2E Movie' })
                .click();
            await app.mainWindow
                .getByRole('menuitem', { name: 'Remove from disk: E2E Movie' })
                .click();
            const confirm = app.mainWindow.locator('mat-dialog-container');
            await expect(
                confirm.getByTestId('disk-removal-file')
            ).toContainText('E2E Movie');
            await confirm
                .getByRole('button', { name: 'Delete from disk', exact: true })
                .click();
            await expect(poster).toHaveCount(0, { timeout: 20000 });
            await expect.poll(() => existsSync(finalPath)).toBe(false);
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(
                        async (id) =>
                            (
                                (await window.electron?.downloadsGetList?.(
                                    id
                                )) ?? []
                            ).length,
                        playlistId
                    )
                )
                .toBe(0);

            // Failed downloads keep their partials until they are removed
            // (once its own test, « deletes retained failed partials when
            // removing one item or clearing finished downloads »): the same
            // account, its list empty again, from « En cours » and a folder of
            // their own.
            await openDownloadsActive(app.mainWindow);
            const partialDir = join(dataDir, 'e2e-partial-cleanup');
            mkdirSync(partialDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [folder],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, partialDir);
            await app.mainWindow
                .getByRole('button', { name: 'Change Folder' })
                .click();
            await expect(
                app.mainWindow.getByTestId('downloads-folder')
            ).toContainText('e2e-partial-cleanup');

            const removeId = await startDownload(app.mainWindow, {
                playlistId,
                xtreamId: 9501,
                contentType: 'vod',
                title: 'Remove Retained Partial',
                url: truncatedServer.url,
                downloadFolder: partialDir,
            });
            const clearId = await startDownload(app.mainWindow, {
                playlistId,
                xtreamId: 9502,
                contentType: 'vod',
                title: 'Clear Retained Partial',
                url: truncatedServer.url,
                downloadFolder: partialDir,
            });

            for (const id of [removeId, clearId]) {
                await expect
                    .poll(
                        () =>
                            app.mainWindow.evaluate(
                                async (downloadId) =>
                                    (
                                        await window.electron?.downloadsGet?.(
                                            downloadId
                                        )
                                    )?.status ?? null,
                                id
                            ),
                        { timeout: 30000 }
                    )
                    .toBe('failed');
            }

            const failedRows = await app.mainWindow.evaluate(
                async (ids) =>
                    Promise.all(
                        ids.map((id) => window.electron?.downloadsGet?.(id))
                    ),
                [removeId, clearId]
            );
            const partialPaths = failedRows.map((row) => {
                expect(row?.filePath).toEqual(expect.any(String));
                expect(row?.bytesDownloaded).toBe(
                    truncatedServer.payload.length
                );
                expect(row?.totalBytes).toBe(truncatedServer.totalBytes);
                return `${row?.filePath}.part`;
            });
            for (const partialPath of partialPaths) {
                expect(existsSync(partialPath)).toBe(true);
                expect(statSync(partialPath).size).toBe(
                    truncatedServer.payload.length
                );
            }

            const removeItem = app.mainWindow.getByTestId(
                `download-queue-item-${removeId}`
            );
            await expect(removeItem).toBeVisible();
            // T15: a failed row keeps its bin on the row, like the old
            // Aurora's « Supprimer de la liste ».
            await removeItem
                .getByRole('button', {
                    name: 'Remove Remove Retained Partial from manager',
                })
                .click();
            await expect(
                app.mainWindow.getByRole('heading', {
                    name: 'Remove partial download?',
                })
            ).toBeVisible();
            await app.mainWindow
                .getByRole('button', {
                    name: 'Remove from manager',
                    exact: true,
                })
                .click();
            await expect(removeItem).toHaveCount(0);
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(
                        async (id) =>
                            (await window.electron?.downloadsGet?.(id)) ?? null,
                        removeId
                    )
                )
                .toBeNull();
            expect(existsSync(partialPaths[0])).toBe(false);
            expect(existsSync(partialPaths[1])).toBe(true);

            await app.mainWindow
                .getByTestId('downloads-clear-finished')
                .click();
            // C214 a: « Effacer les échoués » only takes what failed.
            await expect(
                app.mainWindow.getByRole('heading', {
                    name: 'Clear failed downloads?',
                })
            ).toBeVisible();
            await app.mainWindow
                .getByRole('dialog', {
                    name: 'Clear failed downloads?',
                })
                .getByRole('button', {
                    name: 'Clear failed',
                    exact: true,
                })
                .click();
            await expect(
                app.mainWindow.getByTestId(`download-queue-item-${clearId}`)
            ).toHaveCount(0);
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(
                        async (id) =>
                            (await window.electron?.downloadsGet?.(id)) ?? null,
                        clearId
                    )
                )
                .toBeNull();
            expect(existsSync(partialPaths[1])).toBe(false);
            await expect(
                app.mainWindow.getByText('No downloads yet')
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
            await fileServer.close();
            await truncatedServer.close();
        }
    });

    test('@downloads @electron keeps global and scoped libraries truthful while filters, search, grouping, and scrolling stay functional, then pauses a download, retains the partial, and resumes it with an HTTP Range request', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const fileServer = await createMutableTextServer('library payload', {
            contentType: 'video/mp4',
            resourcePath: '/media/library-item.mp4',
        });
        // Keep one real transfer alive while route scope changes prove that
        // the shell badge remains global.
        const activeServer = await createThrottledRangeServer(5000);
        const rangeServer = await createThrottledRangeServer();
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                name: 'Library Source A',
                username: 'multisrc1',
                password: 'multisrc1',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await addXtreamPortal(app.mainWindow, {
                name: 'Library Source B',
                username: 'multisrc2',
                password: 'multisrc2',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            const sourceA = await getPlaylistId(
                app.mainWindow,
                'Library Source A'
            );
            const sourceB = await getPlaylistId(
                app.mainWindow,
                'Library Source B'
            );
            const { xtreamId: seriesXtreamId } = await getSeriesTarget(
                app.mainWindow,
                sourceA
            );
            const { categoryId: vodCategoryId, xtreamId: vodXtreamId } =
                await getVodTarget(app.mainWindow, sourceA);
            await navigateWithinWorkspace(
                app.mainWindow,
                `/workspace/xtreams/${sourceB}/downloads`
            );

            const downloadsDir = join(dataDir, 'e2e-library-downloads');
            mkdirSync(downloadsDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [folder],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, downloadsDir);
            await app.mainWindow
                .getByRole('button', { name: 'Change Folder' })
                .click();
            await expect(
                app.mainWindow.getByTestId('downloads-folder')
            ).toContainText('e2e-library-downloads');

            const common = {
                downloadFolder: downloadsDir,
                url: fileServer.resourceUrl,
            };
            const alphaMovieId = await startDownload(app.mainWindow, {
                ...common,
                playlistId: sourceA,
                xtreamId: vodXtreamId,
                contentType: 'vod',
                title: 'Alpha Movie',
            });
            await startDownload(app.mainWindow, {
                ...common,
                playlistId: sourceA,
                xtreamId: 8201,
                contentType: 'episode',
                seriesXtreamId,
                seasonNumber: 1,
                episodeNumber: 1,
                title: 'Aurora - S01E01 - Arrival',
            });
            const secondSeriesEpisodeId = await startDownload(app.mainWindow, {
                ...common,
                playlistId: sourceA,
                xtreamId: 8202,
                contentType: 'episode',
                seriesXtreamId,
                seasonNumber: 1,
                episodeNumber: 2,
                title: 'Aurora - S01E02 - Signal',
            });
            for (let index = 0; index < 6; index += 1) {
                await startDownload(app.mainWindow, {
                    ...common,
                    playlistId: sourceA,
                    xtreamId: 8300 + index,
                    contentType: 'vod',
                    title: `Alpha Archive ${index + 1}`,
                });
            }
            const betaMovieId = await startDownload(app.mainWindow, {
                ...common,
                playlistId: sourceB,
                xtreamId: 9101,
                contentType: 'vod',
                title: 'Beta Movie',
            });
            for (let index = 0; index < 4; index += 1) {
                await startDownload(app.mainWindow, {
                    ...common,
                    playlistId: sourceB,
                    xtreamId: 9300 + index,
                    contentType: 'vod',
                    title: `Beta Archive ${index + 1}`,
                });
            }

            // C205 b, C214 a (Hugo, 29 Nov 2026 at 20:41): the finished files
            // are on « Sur le disque », as posters (the series grouped);
            // « En cours » lists only what runs or needs a look.
            const history = app.mainWindow
                .getByTestId('downloads-history-section')
                .locator('article[data-test-id^="download-queue-item-"]');
            const cards = app.mainWindow.locator(
                'article[data-test-id^="download-library-"]'
            );
            const betaCard = app.mainWindow.getByTestId(
                `download-library-movie-${betaMovieId}`
            );
            const alphaCard = app.mainWindow.getByTestId(
                `download-library-movie-${alphaMovieId}`
            );
            await chooseDownloadsTab(app.mainWindow, 'disk');
            await expect(cards).toHaveCount(5, { timeout: 30000 });
            await expect(betaCard).toBeVisible();
            await expect(alphaCard).toHaveCount(0);

            const activeMovieId = await startDownload(app.mainWindow, {
                downloadFolder: downloadsDir,
                playlistId: sourceA,
                xtreamId: 8401,
                contentType: 'vod',
                title: 'Alpha Active Movie',
                url: activeServer.url,
            });
            const activeItem = app.mainWindow.getByTestId(
                `download-queue-item-${activeMovieId}`
            );
            const globalBadge = app.mainWindow.getByTestId(
                'global-download-count'
            );
            await expect(globalBadge).toHaveText('1', { timeout: 20000 });
            await expect(activeItem).toHaveCount(0);

            await navigateWithinWorkspace(
                app.mainWindow,
                `/workspace/xtreams/${sourceA}/downloads`
            );
            await expect(globalBadge).toHaveText('1');
            // C225 a: an account's Downloads has no side column, as the bar's.
            await expect(
                app.mainWindow.locator('app-workspace-shell-context-sidebar')
            ).toHaveCount(0);
            // « En cours »: the running film alone, no finished file.
            await chooseDownloadsTab(app.mainWindow, 'active');
            await expect(activeItem).toBeVisible();
            await expect(
                activeItem.locator('.download-queue__status')
            ).toContainText('Downloading', { timeout: 20000 });
            await expect(history).toHaveCount(0);
            await expect(
                app.mainWindow.getByTestId('downloads-tab-active')
            ).toContainText('1');
            // « Sur le disque »: Alpha Movie, its series (one poster for its
            // two episodes), six archives.
            await chooseDownloadsTab(app.mainWindow, 'disk');
            await expect(cards).toHaveCount(8);
            await expect(
                app.mainWindow.getByTestId('downloads-tab-disk')
            ).toContainText('9');
            await expect(alphaCard).toBeVisible();
            await expect(betaCard).toHaveCount(0);
            await expect(activeItem).toHaveCount(0);

            await installDownloadPlayCapture(app);
            await alphaCard
                .getByRole('button', {
                    name: 'Open details: Alpha Movie',
                    exact: true,
                })
                .click();
            const expectedOfflinePath = `/workspace/xtreams/${sourceA}/downloads/${alphaMovieId}`;
            await app.mainWindow.waitForURL((url) =>
                url.pathname.endsWith(expectedOfflinePath)
            );
            await expect(
                app.mainWindow.getByText('Available offline').first()
            ).toBeVisible();
            const playOffline = app.mainWindow.getByRole('button', {
                name: 'Play offline',
                exact: true,
            });
            await expect(playOffline).toBeVisible();
            await expect(
                app.mainWindow.getByRole('button', {
                    name: /Play from (?:this )?source/i,
                })
            ).toHaveCount(0);
            await expect(
                app.mainWindow.locator('app-workspace-shell-context-sidebar')
            ).toHaveCount(0);

            await playOffline.click();
            await expect
                .poll(async () => (await getDownloadPlayPaths(app)).length)
                .toBe(1);
            expect(await getDownloadPlayPaths(app)).toEqual([
                join(downloadsDir, 'Alpha Movie.mp4'),
            ]);

            const viewInPortal = app.mainWindow.getByRole('button', {
                name: 'View in portal',
                exact: true,
            });
            await expect(viewInPortal).toBeEnabled({ timeout: 20000 });
            await viewInPortal.click();
            const expectedVodPath = `/workspace/xtreams/${sourceA}/vod/${vodCategoryId}/${vodXtreamId}`;
            await app.mainWindow.waitForURL((url) =>
                url.pathname.endsWith(expectedVodPath)
            );
            // A film sheet takes the whole page since F0 (462852dfe, 20 Nov
            // 2026): the categories stay mounted, hidden, for the way back.
            const categories = app.mainWindow.locator(
                'app-workspace-shell-context-sidebar'
            );
            await expect(categories).toHaveCount(1);
            await expect(categories).toBeHidden();
            const providerDetail = app.mainWindow.locator(
                'main app-portal-detail-shell'
            );
            // The primary action reads "Play" plus its runtime line.
            const primaryAction = providerDetail.locator(
                '[data-testid="vod-primary-action"]'
            );
            await expect(primaryAction).toBeVisible();
            await expect(primaryAction).toContainText('Play');
            await expect(
                providerDetail.getByText('Offline', { exact: true })
            ).toHaveCount(0);
            await expect(
                providerDetail.getByRole('button', {
                    name: 'Play Local',
                    exact: true,
                })
            ).toHaveCount(0);
            await expect(
                providerDetail.getByRole('button', {
                    name: 'Download',
                    exact: true,
                })
            ).toHaveCount(0);
            await expect(
                providerDetail.getByRole('button', {
                    name: /Play from (?:this )?source/i,
                })
            ).toHaveCount(0);

            await openDownloadsDisk(app.mainWindow);
            await expect(globalBadge).toHaveText('1');
            await expect(cards).toHaveCount(13);

            await selectDownloadCoverSize(app.mainWindow, 'small');
            await expect(cards).toHaveCount(13);
            const smallCover = await measureLibraryCard(app.mainWindow);
            await selectDownloadCoverSize(app.mainWindow, 'medium');
            await expect(cards).toHaveCount(13);
            const mediumCover = await measureLibraryCard(app.mainWindow);
            await selectDownloadCoverSize(app.mainWindow, 'large');
            await expect(cards).toHaveCount(13);
            const largeCover = await measureLibraryCard(app.mainWindow);

            expect(smallCover.gap).toBe(12);
            expect(mediumCover.gap).toBe(16);
            expect(largeCover.gap).toBe(20);
            expect(mediumCover.width).toBeGreaterThan(smallCover.width);
            expect(largeCover.width).toBeGreaterThan(mediumCover.width);

            const seriesCard = app.mainWindow.getByTestId(
                `download-library-series-${sourceA}-${seriesXtreamId}`
            );
            await expect(seriesCard).toContainText('2 episodes');
            await expect(
                seriesCard.getByText('Library Source A', { exact: true })
            ).toHaveCount(0);
            await seriesCard
                .getByRole('button', {
                    name: 'More actions: Aurora',
                })
                .click();
            await expect(
                app.mainWindow.locator(
                    '.cdk-overlay-pane app-download-source-menu-header'
                )
            ).toContainText('Library Source A');
            await app.mainWindow.keyboard.press('Escape');

            await seriesCard
                .getByRole('button', {
                    name: 'Open details: Aurora',
                    exact: true,
                })
                .click();
            const expectedSeriesPath = `/workspace/downloads/${secondSeriesEpisodeId}`;
            await app.mainWindow.waitForURL((url) =>
                url.pathname.endsWith(expectedSeriesPath)
            );
            await expect(
                app.mainWindow.getByText('Available offline').first()
            ).toBeVisible();
            await expect(
                app.mainWindow.locator('[data-testid^="offline-episode-"]')
            ).toHaveCount(2);
            await expect(
                app.mainWindow.getByRole('button', {
                    name: /Play offline: S01E01/,
                })
            ).toBeVisible();
            await expect(
                app.mainWindow.getByRole('button', {
                    name: /Play offline: S01E02/,
                })
            ).toBeVisible();
            await expect(
                app.mainWindow.locator('app-workspace-shell-context-sidebar')
            ).toHaveCount(0);

            await openDownloadsActive(app.mainWindow);
            await expect(activeItem).toBeVisible();
            await expect(history).toHaveCount(0);
            await expect(seriesCard).toHaveCount(0);

            // The pills of « En cours » count its own rows, never the disk.
            for (const [pill, count] of [
                ['all', '1'],
                ['movie', '1'],
                ['series', '0'],
                ['in-progress', '1'],
            ] as const) {
                await expect(
                    app.mainWindow
                        .getByTestId(`downloads-filter-${pill}`)
                        .locator('.downloads__filter-count')
                ).toHaveText(count);
            }
            await app.mainWindow
                .getByTestId('downloads-filter-in-progress')
                .click();
            await expect(activeItem).toBeVisible();
            await app.mainWindow.getByTestId('downloads-filter-series').click();
            await expect(activeItem).toHaveCount(0);
            await app.mainWindow.getByTestId('downloads-filter-movie').click();
            await expect(activeItem).toBeVisible();
            await app.mainWindow.getByTestId('downloads-filter-all').click();

            await activeItem
                .getByRole('button', { name: 'Pause Alpha Active Movie' })
                .click();
            await expect(
                activeItem.locator('.download-queue__status')
            ).toContainText('Paused', { timeout: 20000 });
            await expect(globalBadge).toHaveCount(0);

            // C200 (Hugo, 29 Nov 2026 at 17:33 and 18:05; « Q2, oui »): with
            // an Xtream account active, the page's own field filters the
            // rows, and the bar's magnifier looks through the whole account.
            const search = app.mainWindow.getByTestId('page-list-search');
            await search.fill('Beta Movie');
            await expect
                .poll(
                    () => new URL(app.mainWindow.url()).searchParams.get('q'),
                    { timeout: 10000 }
                )
                .toBe('Beta Movie');
            await expect(activeItem).toHaveCount(0);
            await search.fill('Alpha Active');
            await expect(activeItem).toBeVisible();
            await search.fill('');
            await expect
                .poll(
                    () => new URL(app.mainWindow.url()).searchParams.get('q'),
                    { timeout: 10000 }
                )
                .toBeNull();
            await expect(activeItem).toBeVisible();

            const bar = app.mainWindow.getByRole('searchbox', {
                name: 'Search',
                exact: true,
            });
            await bar.fill('Beta Movie');
            await bar.press('Enter');
            await app.mainWindow.waitForURL(
                (url) =>
                    /\/workspace\/xtreams\/[^/]+\/search$/.test(url.pathname) &&
                    url.searchParams.get('q') === 'Beta Movie' &&
                    url.searchParams.get('depuis') === 'downloads'
            );
            // The Search page covers the bar's tabs: back by the address.
            await navigateWithinWorkspace(
                app.mainWindow,
                '/workspace/downloads'
            );
            // Without `?view`, a download still in the list (paused) opens
            // the page on « En cours ».
            await expect(
                app.mainWindow.getByTestId('downloads-tab-active')
            ).toHaveAttribute('aria-selected', 'true');
            await expect(activeItem).toBeVisible();

            // « Sur le disque » scrolls its posters alone: its head, its
            // pills and the page's tabs stay put.
            await app.mainWindow.setViewportSize({ width: 1280, height: 720 });
            await chooseDownloadsTab(app.mainWindow, 'disk');
            await expect(cards).toHaveCount(13);
            const header = app.mainWindow.getByTestId('downloads-header');
            const filters = app.mainWindow.getByTestId('downloads-disk-kinds');
            const content = app.mainWindow.locator('.downloads-disk__content');
            const headerBefore = await header.boundingBox();
            const filtersBefore = await filters.boundingBox();
            const scroll = await content.evaluate((element) => {
                const outer =
                    element.closest<HTMLElement>('.workspace-content');
                element.scrollTop = element.scrollHeight;
                return {
                    clientHeight: element.clientHeight,
                    outerScrollTop: outer?.scrollTop ?? -1,
                    scrollHeight: element.scrollHeight,
                    scrollTop: element.scrollTop,
                };
            });
            const headerAfter = await header.boundingBox();
            const filtersAfter = await filters.boundingBox();

            expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
            expect(scroll.scrollTop).toBeGreaterThan(0);
            expect(scroll.outerScrollTop).toBe(0);
            expect(headerAfter?.y).toBe(headerBefore?.y);
            expect(filtersAfter?.y).toBe(filtersBefore?.y);

            // A pause keeps the partial, the resume asks for the rest (once
            // its own test, « pauses a download, retains the partial, and
            // resumes it with an HTTP Range request »): « Alpha Active Movie »,
            // paused, leaves the runtime free (one download at a time), and
            // this file goes to a folder of its own.
            await chooseDownloadsTab(app.mainWindow, 'active');
            const pauseDir = join(dataDir, 'e2e-pause-downloads');
            mkdirSync(pauseDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [folder],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, pauseDir);
            await app.mainWindow
                .getByRole('button', { name: 'Change Folder' })
                .click();
            await expect(
                app.mainWindow.getByTestId('downloads-folder')
            ).toContainText('e2e-pause-downloads');

            await watchTrayIcon(app.electronApp);
            const startResult = await app.mainWindow.evaluate(
                async ({ url, folder, sourceId }) =>
                    window.electron?.downloadsStart?.({
                        playlistId: sourceId,
                        xtreamId: 7373,
                        contentType: 'vod',
                        title: 'E2E Pause Movie',
                        url,
                        downloadFolder: folder,
                    }),
                {
                    url: rangeServer.url,
                    folder: pauseDir,
                    sourceId: sourceA,
                }
            );
            expect(startResult?.error ?? null).toBeNull();
            expect(startResult?.id).toEqual(expect.any(Number));

            const item = app.mainWindow.getByTestId(
                `download-queue-item-${startResult?.id}`
            );
            await expect(item).toBeVisible({ timeout: 20000 });
            await expect(item.locator('.download-queue__status')).toContainText(
                'Downloading',
                { timeout: 20000 }
            );
            // Near the clock, in blue, green, red, opacity: green.
            await expect
                .poll(() => lastTrayBar(app.electronApp))
                .toBe('5ec522ff');

            // Pause mid-transfer: the row flips to Paused and only a .part
            // file exists on disk (final file absent, progress retained).
            await item
                .getByRole('button', { name: 'Pause E2E Pause Movie' })
                .click();
            await expect(item.locator('.download-queue__status')).toContainText(
                'Paused',
                { timeout: 20000 }
            );
            // Yellow: the two of the list are paused.
            await expect
                .poll(() => lastTrayBar(app.electronApp))
                .toBe('15ccfaff');
            const pausedFiles = readdirSync(pauseDir);
            expect(pausedFiles).toEqual(['E2E Pause Movie.mp4.part']);
            const pausedBytes = statSync(
                join(pauseDir, 'E2E Pause Movie.mp4.part')
            ).size;
            expect(pausedBytes).toBeGreaterThan(0);
            expect(pausedBytes).toBeLessThan(rangeServer.payload.length);

            // Resume: the runtime must continue via Range/If-Range instead of
            // restarting, and the assembled file must match the payload.
            await item
                .getByRole('button', { name: 'Resume E2E Pause Movie' })
                .click();
            // Finished, it leaves « En cours » for « Sur le disque » (C205 b).
            await expect(item).toHaveCount(0, { timeout: 30000 });
            await chooseDownloadsTab(app.mainWindow, 'disk');
            await expect(
                app.mainWindow.getByTestId(
                    `download-library-movie-${startResult?.id}`
                )
            ).toBeVisible();

            const resumeRequest = rangeServer.requests.find(
                (entry) => entry.range
            );
            expect(resumeRequest?.range).toMatch(/^bytes=\d+-$/);
            expect(resumeRequest?.ifRange).toBe(RANGE_SERVER_ETAG);

            expect(readdirSync(pauseDir)).toEqual(['E2E Pause Movie.mp4']);
            const finalFile = readFileSync(
                join(pauseDir, 'E2E Pause Movie.mp4')
            );
            expect(finalFile.equals(rangeServer.payload)).toBe(true);
        } finally {
            await closeElectronApp(app);
            await activeServer.close();
            await rangeServer.close();
            await fileServer.close();
        }
    });

    test('@downloads @stalker @electron shows the add-a-playlist empty state before any source, then only downloaded non-contiguous series episodes offline', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);
        const seriesFixture = await fetchStalkerCategoryFixture(
            request,
            'series'
        );
        const { id: seriesId, title: providerTitle } =
            getStalkerSeriesDownloadTarget(seriesFixture.items[0]);

        const fileServer = await createMutableTextServer(
            'stalker offline episode',
            {
                contentType: 'video/mp4',
                resourcePath: '/media/stalker-series-episode.mp4',
            }
        );
        const app = await launchElectronApp(dataDir);

        try {
            // The page before any source, on a cold profile (once its own
            // test, « shows the add-a-playlist empty state when no sources
            // exist »): this test starts from no source too.
            await waitForDatabaseReady(app.mainWindow);
            await openDownloadsPage(app.mainWindow);

            await expect(
                app.mainWindow.locator('.downloads__header h1')
            ).toHaveText('Downloads');
            // First launch runs the IndexedDB→SQLite playlist migration before
            // the playlists query resolves, so allow extra time here.
            await expect(
                app.mainWindow.getByText('Add a playlist to start downloading')
            ).toBeVisible({ timeout: 20000 });

            await addStalkerPortal(app.mainWindow, {
                name: 'Stalker Download Source',
            });
            await waitForStalkerCatalog(app.mainWindow);
            const playlistId = await getPlaylistId(
                app.mainWindow,
                'Stalker Download Source'
            );
            await openDownloadsPage(app.mainWindow);

            const downloadsDir = join(dataDir, 'e2e-stalker-downloads');
            mkdirSync(downloadsDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [folder],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, downloadsDir);
            await app.mainWindow
                .getByRole('button', { name: 'Change Folder' })
                .click();
            // The folder is authorized once the dialog has answered: started
            // before, the download was refused (« not authorized by a native
            // folder dialog », seen on 19 Nov 2026 at 21:30).
            await expect(
                app.mainWindow.getByTestId('downloads-folder')
            ).toContainText('e2e-stalker-downloads');

            const common = {
                contentType: 'episode' as const,
                downloadFolder: downloadsDir,
                playlistId,
                seasonNumber: 1,
                seriesXtreamId: seriesId,
                url: fileServer.resourceUrl,
            };
            const firstEpisodeId = await startDownload(app.mainWindow, {
                ...common,
                episodeNumber: 1,
                title: `${providerTitle} - S01E01 - First`,
                xtreamId: seriesId * 100 + 1,
            });
            const thirdEpisodeId = await startDownload(app.mainWindow, {
                ...common,
                episodeNumber: 3,
                title: `${providerTitle} - S01E03 - Third`,
                xtreamId: seriesId * 100 + 3,
            });

            // The grouped series card lives in « Sur le disque » (C205 b).
            await openDownloadsDisk(app.mainWindow);
            const seriesCard = app.mainWindow.getByTestId(
                `download-library-series-${playlistId}-${seriesId}`
            );
            await expect(seriesCard).toBeVisible({ timeout: 30000 });
            await expect(seriesCard).toContainText('2 episodes');
            await seriesCard
                .getByRole('button', {
                    name: `Open details: ${providerTitle}`,
                    exact: true,
                })
                .click();
            await app.mainWindow.waitForURL((url) =>
                url.pathname.endsWith(`/workspace/downloads/${thirdEpisodeId}`)
            );

            const offlineEpisodes = app.mainWindow.locator(
                '[data-testid^="offline-episode-"]'
            );
            await expect(offlineEpisodes).toHaveCount(2);
            await expect(
                app.mainWindow.locator(
                    `[data-testid="offline-episode-${firstEpisodeId}"]`
                )
            ).toContainText('S01E01');
            await expect(
                app.mainWindow.locator(
                    `[data-testid="offline-episode-${thirdEpisodeId}"]`
                )
            ).toContainText('S01E03');
            await expect(
                app.mainWindow.getByText('S01E02', { exact: true })
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
            await fileServer.close();
        }
    });
});
