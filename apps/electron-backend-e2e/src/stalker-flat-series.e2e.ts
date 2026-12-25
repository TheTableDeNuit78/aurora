import {
    addStalkerPortal,
    fillWorkspaceSearch,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
    stalkerMockServer,
    restartElectronApp,
    openGlobalFavorites,
    switchUnifiedCollectionScope,
} from './electron-test-fixtures';
import type { Locator, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDownloads } from './workspace-bar.helpers';
import { openDownloadsDisk } from './downloads-disk.helpers';

/**
 * Under 600px of height the dialog shell lets Material's surface scroll a
 * dialog whole, so a stacked footer never squeezes the body. A dialog without
 * a footer has only the header close to dismiss it with the mouse, and a
 * scrolling surface would carry it away: such a dialog keeps the body as the
 * scroll owner instead. The downloaded episodes of a series are the one left
 * to open (the keyboard list, which `dialog-shell.e2e.ts` opened for this,
 * left the app); their rows are drawn tall here, as a long season would be.
 */
async function expectHeaderCloseInPlaceWhenShort(
    page: Page,
    dialog: Locator
): Promise<void> {
    // Over the component's own rule, which names its host too.
    const tall = await page.addStyleTag({
        content:
            '.downloaded-series-dialog__episode { min-height: 300px !important; }',
    });
    await page.setViewportSize({ width: 1024, height: 520 });
    await expect(dialog.locator('.mat-mdc-dialog-surface')).toHaveCSS(
        'transform',
        'none'
    );
    // Scroll both candidate owners to their end: a box with nothing to
    // scroll stays at 0, so the two scrollTop values name the owner (a wheel
    // event does not reach the surface under Playwright's Electron driver,
    // so this is set directly).
    const state = await dialog.evaluate((container) => {
        const body = container.querySelector(
            'mat-dialog-content'
        ) as HTMLElement;
        const surface = container.querySelector(
            '.mat-mdc-dialog-surface'
        ) as HTMLElement;
        for (const owner of [body, surface]) {
            owner.scrollTop = owner.scrollHeight;
        }
        const close = container
            .querySelector('.app-dialog__close')
            ?.getBoundingClientRect();
        const frame = surface.getBoundingClientRect();
        return {
            bodyScrolled: body.scrollTop,
            surfaceScrolled: surface.scrollTop,
            closeInsideFrame:
                !!close &&
                close.top >= frame.top - 1 &&
                close.bottom <= frame.bottom + 1,
        };
    });
    // The content is taller than the 520px window, and the body took the
    // scroll: the header, and its close, stayed in place.
    expect(state.bodyScrolled).toBeGreaterThan(0);
    expect(state.surfaceScrolled).toBe(0);
    expect(state.closeInsideFrame).toBe(true);
    await tall.evaluate((style) => (style as HTMLElement).remove());
    await page.setViewportSize({ width: 1280, height: 800 });
}

for (const tmdb of [false, true]) {
    test(`@stalker @electron flat season range preserves episodes and history (TMDB ${tmdb})`, async ({
        dataDir,
    }, testInfo) => {
        const app = await launchElectronApp(dataDir);
        const seasonRequests: string[] = [];
        const details = {
            id: 777,
            name: 'Signal House',
            original_name: 'Signal House',
            original_language: 'en',
            first_air_date: '2021-01-01',
            overview: 'Fictional show-level description.',
            vote_count: 500,
            vote_average: 7,
            genres: [],
            credits: { cast: [], crew: [] },
        };
        const mockTmdb = (page: Page) =>
            page.route('https://api.themoviedb.org/**', (route) => {
                const path = new URL(route.request().url()).pathname;
                if (path.includes('/season/')) seasonRequests.push(path);
                return route.fulfill({
                    json: path.includes('/search/')
                        ? { results: [details] }
                        : details,
                });
            });
        try {
            await mockTmdb(app.mainWindow);
            const downloadsDir = join(dataDir, 'flat-series-downloads');
            mkdirSync(downloadsDir, { recursive: true });
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [folder] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, downloadsDir);
            await openDownloads(app.mainWindow);
            await app.mainWindow
                .getByRole('button', { name: 'Change Folder', exact: true })
                .click();
            await expect(
                app.mainWindow.getByTestId('downloads-folder')
            ).toContainText('flat-series-downloads');
            await goToDashboard(app.mainWindow);
            if (tmdb) {
                await openSettings(app.mainWindow);
                await openSettingsSection(app.mainWindow, 'tmdb');
                await setSwitch(
                    app.mainWindow
                        .getByTestId('tmdb-enabled')
                        .getByRole('switch'),
                    true
                );
                await app.mainWindow
                    .getByTestId('tmdb-api-key')
                    .fill('fictional-e2e-key');
                await saveSettings(app.mainWindow);
                await goToDashboard(app.mainWindow);
            }
            await addStalkerPortal(app.mainWindow, {
                macAddress: '00:1A:79:18:44:03',
                name: 'Flat series fixture',
            });
            await app.mainWindow
                .getByRole('button', {
                    name: 'Signal House (1-9 season)',
                    exact: true,
                })
                .click();
            const episodes = app.mainWindow.locator('.episode-item');
            await expect(episodes).toHaveCount(189);
            await expect(app.mainWindow.locator('.season-tabs')).toHaveCount(0);
            await expect(
                app.mainWindow.locator('[data-testid="series-quick-start"]')
            ).not.toContainText(/S\d+E/);
            if (tmdb)
                await expect(
                    app.mainWindow.locator('app-content-hero')
                ).toContainText(details.overview);
            expect(seasonRequests).toEqual([]);
            await expect(episodes.first()).toBeVisible();
            await app.mainWindow.screenshot({
                path: testInfo.outputPath('flat-series-aurora.png'),
            });
            await app.mainWindow
                .getByRole('button', { name: 'Add to favorites', exact: true })
                .click();
            // Seed a legacy row whose season was incorrectly inferred as 9.
            const episodeId = Number(
                await episodes.first().getAttribute('data-episode-id')
            );
            const watchedId = Number(
                await episodes.nth(1).getAttribute('data-episode-id')
            );
            const playlistId = /\/stalker\/([^/]+)/.exec(
                new URL(app.mainWindow.url()).pathname
            )?.[1];
            if (!playlistId) throw new Error('Missing fixture source');
            await app.mainWindow
                .getByRole('button', {
                    name: 'Download Episode 189',
                    exact: true,
                })
                .click();
            const downloadedEpisode = () =>
                app.mainWindow.evaluate(async () =>
                    (await window.electron.downloadsGetList()).find(
                        (row) => row.episodeNumber === 189
                    )
                );
            await expect
                .poll(async () => (await downloadedEpisode())?.status)
                .toBe('completed');
            expect(
                (await downloadedEpisode())?.metadataSnapshot?.episode
            ).toMatchObject({
                seasonNumber: 9,
                episodeNumber: 189,
                seasonUnknown: true,
            });
            // A legacy download has the same storage coordinates but no new flag.
            const legacy = await app.mainWindow.evaluate(
                async ({ playlistId, episodeId, downloadsDir, server }) =>
                    window.electron.downloadsStart({
                        playlistId,
                        xtreamId: episodeId,
                        contentType: 'episode',
                        seriesXtreamId: 900001,
                        seasonNumber: 9,
                        episodeNumber: 1,
                        episodeIdentityScope: 'stalker-embedded-vod',
                        title: 'Signal House (1-9 season) - S09E01 - Episode 1',
                        url: `${server}/stream/issue1844/900001/1.mp4`,
                        downloadFolder: downloadsDir,
                        metadataSnapshot: {
                            version: 1,
                            language: 'en',
                            mediaKind: 'series',
                            title: 'Signal House (1-9 season)',
                            episode: { seasonNumber: 9, episodeNumber: 1 },
                        },
                    }),
                {
                    playlistId,
                    episodeId,
                    downloadsDir,
                    server: stalkerMockServer,
                }
            );
            expect(legacy.success).toBe(true);
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(
                        async () =>
                            (await window.electron.downloadsGetList()).filter(
                                (row) => row.status === 'completed'
                            ).length
                    )
                )
                .toBe(2);
            await app.mainWindow.evaluate(
                async ({ playlistId, episodeId, watchedId }) => {
                    await window.electron.dbSavePlaybackPosition(playlistId, {
                        contentXtreamId: episodeId,
                        contentType: 'episode',
                        seriesXtreamId: 900001,
                        seasonNumber: 9,
                        episodeNumber: 1,
                        positionSeconds: 120,
                        durationSeconds: 1200,
                    });
                    await window.electron.dbSavePlaybackPosition(playlistId, {
                        contentXtreamId: watchedId,
                        contentType: 'episode',
                        seriesXtreamId: 900001,
                        seasonNumber: 9,
                        episodeNumber: 2,
                        positionSeconds: 1200,
                        durationSeconds: 1200,
                    });
                },
                { playlistId, episodeId, watchedId }
            );
            const restarted = await restartElectronApp(app, dataDir);
            app.electronApp = restarted.electronApp;
            app.mainWindow = restarted.mainWindow;
            await mockTmdb(app.mainWindow);
            expect(
                (await downloadedEpisode())?.metadataSnapshot?.episode
                    ?.seasonUnknown
            ).toBe(true);
            await openGlobalFavorites(app.mainWindow);
            await switchUnifiedCollectionScope(app.mainWindow, 'All playlists');
            await app.mainWindow
                .getByRole('button', {
                    name: 'Signal House (1-9 season)',
                    exact: true,
                })
                .click();
            await expect(
                app.mainWindow.locator('.episode-item--in-progress')
            ).toHaveCount(1);
            await expect(
                app.mainWindow.locator('.episode-item--watched')
            ).toHaveCount(1);
            await expect(
                app.mainWindow.locator('[data-testid="series-quick-start"]')
            ).toContainText('E03');
            await expect(app.mainWindow.locator('.season-tabs')).toHaveCount(0);
            // By its rank: a long season lays its rows a few an image, and the
            // last one there would be any of them.
            await app.mainWindow.locator('.episode-item').nth(188).click();
            await expect
                .poll(() =>
                    app.mainWindow
                        .locator('video')
                        .evaluateAll((videos) =>
                            videos.map(
                                (video) =>
                                    (video as HTMLVideoElement).currentSrc
                            )
                        )
                )
                .toContain(
                    `${stalkerMockServer}/stream/issue1844/900001/189.mp4`
                );
            await expect(
                app.mainWindow.locator('app-portal-inline-player')
            ).toContainText('E189');
            expect(seasonRequests).toEqual([]);
            await app.mainWindow.screenshot({
                path: testInfo.outputPath('flat-series.png'),
            });
            // The grouped series lives in « Sur le disque » (C205 b).
            await openDownloadsDisk(app.mainWindow);
            const library = app.mainWindow.getByTestId(
                'downloads-library-section'
            );
            await expect(library).toContainText('Signal House (1-9 season)');
            await expect(library).not.toContainText('Season 9');
            await fillWorkspaceSearch(app.mainWindow, 'S09E01');
            await expect(library).not.toContainText('Season 9');
            await library.locator('.download-library__episodes-button').click();
            await expect(
                app.mainWindow.locator('.downloaded-series-dialog__number')
            ).toHaveText(['E01']);
            await app.mainWindow
                .getByRole('button', { name: 'Close dialog', exact: true })
                .click();
            await fillWorkspaceSearch(app.mainWindow, '');
            await library.locator('.download-library__episodes-button').click();
            await expect(
                app.mainWindow.locator('.downloaded-series-dialog__number')
            ).toHaveText(['E01', 'E189']);
            await expectHeaderCloseInPlaceWhenShort(
                app.mainWindow,
                app.mainWindow.locator('mat-dialog-container')
            );
            await app.mainWindow
                .getByRole('button', { name: 'Close dialog', exact: true })
                .click();
            await library
                .getByRole('button', {
                    name: 'Open details: Signal House (1-9 season)',
                    exact: true,
                })
                .click();
            await expect(
                app.mainWindow.locator('.offline-detail__season-tab')
            ).toHaveCount(1);
            await expect(
                app.mainWindow.locator('.offline-detail__episode')
            ).toHaveCount(2);
        } finally {
            await closeElectronApp(app);
        }
    });
}
