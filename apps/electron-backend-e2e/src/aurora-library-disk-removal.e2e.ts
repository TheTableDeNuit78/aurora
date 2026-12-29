import { existsSync, mkdirSync, rmSync } from 'fs';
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
} from './electron-test-fixtures';
import { startDownload } from './downloads.e2e-support';
import { openDownloads } from './workspace-bar.helpers';
import {
    openDownloadsActive,
    openDownloadsDisk,
} from './downloads-disk.helpers';

/**
 * C66 3 B (Hugo, 18 Nov 2026 at 12:55): the Library list's bar, « Retirer du
 * disque · libère X Go » — a confirmation that lists each chosen file with
 * its size, then the files deleted from the disk for good and their rows
 * gone; a file that cannot go stays, and the message says why. Everything on
 * a throwaway folder under the test's own data directory.
 */

async function getPlaylistId(page: Page, title: string): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    const playlist = playlists.find((entry) => entry.title === title);
    expect(playlist, `playlist "${title}" should exist`).toBeDefined();
    return playlist?._id ?? '';
}

async function getSeriesXtreamId(
    page: Page,
    playlistId: string
): Promise<number> {
    const target = await page.evaluate(
        async (sourceId) =>
            (await window.electron?.dbGetContent?.(sourceId, 'series'))?.[0] ??
            null,
        playlistId
    );
    expect(target?.xtream_id ?? 0).toBeGreaterThan(0);
    return target?.xtream_id ?? 0;
}

/** Each finished download's file, by its title. */
async function finishedPaths(
    page: Page,
    playlistId: string,
    count: number
): Promise<Map<string, string>> {
    let paths = new Map<string, string>();
    await expect
        .poll(
            async () => {
                const list = await page.evaluate(
                    async (id) =>
                        (await window.electron?.downloadsGetList?.(id)) ?? [],
                    playlistId
                );
                paths = new Map(
                    list
                        .filter(
                            (item) =>
                                item.status === 'completed' && !!item.filePath
                        )
                        .map((item) => [item.title, item.filePath as string])
                );
                return paths.size;
            },
            { timeout: 30_000 }
        )
        .toBe(count);
    return paths;
}

/** The box and the snack bar fade in: a capture waits for their end. */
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

function row(page: Page, title: string) {
    return page.locator('[data-test-id^="library-list-row-"]').filter({
        has: page.getByTestId('library-list-title').getByText(title, {
            exact: true,
        }),
    });
}

test.describe('Library list: « Retirer du disque » (C66 3 B)', () => {
    test('@downloads @electron the bar deletes the chosen files from the disk after a confirmation that lists them', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const big = await createMutableTextServer('B'.repeat(4000), {
            contentType: 'video/mp4',
            resourcePath: '/media/disk-big.mp4',
        });
        const small = await createMutableTextServer('S'.repeat(1000), {
            contentType: 'video/mp4',
            resourcePath: '/media/disk-small.mp4',
        });
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                name: 'Library Source',
                username: 'multisrc1',
                password: 'multisrc1',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = await getPlaylistId(page, 'Library Source');
            const seriesXtreamId = await getSeriesXtreamId(page, playlistId);
            // The throwaway folder, under the test's data directory.
            const downloadFolder = join(dataDir, 'e2e-library-disk-removal');
            mkdirSync(downloadFolder, { recursive: true });
            await openDownloads(page);
            await app.electronApp.evaluate(({ dialog }, folder) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [folder],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, downloadFolder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-library-disk-removal'
            );

            const films = [
                [8101, 'Orbite Basse', big.resourceUrl],
                [8102, 'Les Cartographes', small.resourceUrl],
                [8103, 'Haute Marée', small.resourceUrl],
            ] as const;
            for (const [xtreamId, title, url] of films) {
                await startDownload(page, {
                    downloadFolder,
                    url,
                    playlistId,
                    xtreamId,
                    contentType: 'vod',
                    title,
                });
            }
            for (const episodeNumber of [1, 2]) {
                await startDownload(page, {
                    downloadFolder,
                    url: small.resourceUrl,
                    playlistId,
                    xtreamId: 8200 + episodeNumber,
                    contentType: 'episode',
                    seriesXtreamId,
                    seasonNumber: 1,
                    episodeNumber,
                    title: `Les Gardiens du Phare - S01E0${episodeNumber} - Nuit ${episodeNumber}`,
                });
            }
            const paths = await finishedPaths(page, playlistId, 5);
            for (const path of paths.values()) {
                expect(path.startsWith(downloadFolder)).toBe(true);
                expect(existsSync(path)).toBe(true);
            }
            const fileOf = (title: string) => paths.get(title) ?? '';
            const episodes = [
                'Les Gardiens du Phare - S01E01 - Nuit 1',
                'Les Gardiens du Phare - S01E02 - Nuit 2',
            ];

            await openDownloadsDisk(page);
            await expect(
                page.getByTestId('downloads-disk-kind-all')
            ).toContainText('4', { timeout: 30_000 });
            await page.getByTestId('downloads-disk-view-list').click();
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(4);

            for (const title of [
                'Orbite Basse',
                'Les Cartographes',
                'Les Gardiens du Phare',
            ]) {
                await row(page, title)
                    .getByTestId('library-list-check')
                    .check();
            }
            await expect(page.getByTestId('library-list-chosen')).toContainText(
                '3 chosen'
            );
            const barButton = page.getByTestId('library-list-remove-chosen');
            // The bin is the registry's drawing (C99 A: no icon font, so no
            // ligature text before the words).
            await expect(barButton).toHaveText(
                /^\s*Delete from disk · frees \d[\d.,]*\sKB\s*$/
            );
            await expect(barButton.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'delete_outline'
            );

            // The confirmation lists each FILE — the series, its episodes —
            // with its size; Cancel deletes nothing.
            await barButton.click();
            const box = page.locator('mat-dialog-container');
            await expect(
                box.getByRole('heading', {
                    name: 'Delete 4 files from the disk?',
                })
            ).toBeVisible();
            await expect(box).toContainText('without going to the Recycle Bin');
            const listed = box.getByTestId('disk-removal-file');
            await expect(listed).toHaveCount(4);
            const titles = await listed
                .locator('.disk-removal__title')
                .allInnerTexts();
            expect([...titles].sort()).toEqual(
                ['Orbite Basse', 'Les Cartographes', ...episodes].sort()
            );
            for (const size of await listed
                .locator('.disk-removal__size')
                .allInnerTexts()) {
                expect(size).toMatch(/^\d[\d.,]*\s(B|KB)$/);
            }
            await expect(box.getByTestId('disk-removal-total')).toHaveText(
                /^\s*Frees \d[\d.,]*\sKB\s*$/
            );
            await settled(page);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('bibliotheque-retirer-du-disque.png'),
            });
            await box.getByRole('button', { name: 'Cancel' }).click();
            await expect(box).toHaveCount(0);
            for (const path of paths.values()) {
                expect(existsSync(path)).toBe(true);
            }

            // « Les Cartographes » leaves the disk behind the app's back: it
            // stays in the list, and the message says why.
            rmSync(fileOf('Les Cartographes'));
            await barButton.click();
            await box
                .getByRole('button', { name: 'Delete from disk', exact: true })
                .click();

            await expect(page.locator('mat-snack-bar-container')).toContainText(
                /3 files deleted from the disk \(\d[\d.,]*\sKB\) · 1 file kept: file already gone from the disk/
            );
            for (const title of ['Orbite Basse', ...episodes]) {
                expect(existsSync(fileOf(title)), title).toBe(false);
            }
            expect(existsSync(fileOf('Haute Marée'))).toBe(true);
            // The Library keeps the files on the disk: « Haute Marée » alone.
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(1);
            await expect(row(page, 'Haute Marée')).toHaveCount(1);
            await expect(page.getByTestId('library-list-chosen')).toHaveCount(
                0
            );
            await settled(page);
            await page.screenshot({
                path: test.info().outputPath('bibliotheque-apres-retrait.png'),
            });
            // « Les Cartographes » was kept, not deleted: its download is
            // still there, and « En cours » shows it in its history with
            // « File not found », as before C66 (T15: « Historique »).
            const kept = await page.evaluate(
                async (id) =>
                    ((await window.electron?.downloadsGetList?.(id)) ?? []).map(
                        (item) => item.title
                    ),
                playlistId
            );
            expect(kept.sort()).toEqual(['Haute Marée', 'Les Cartographes']);
            await openDownloadsActive(page);
            await expect(
                page
                    .getByTestId('downloads-history-section')
                    .getByText('Les Cartographes')
            ).toBeVisible();
            await expect(
                page.getByTestId('downloads-history-section')
            ).toContainText('File not found');
        } finally {
            await closeElectronApp(app);
            await Promise.all([big.close(), small.close()]);
        }
    });
});
