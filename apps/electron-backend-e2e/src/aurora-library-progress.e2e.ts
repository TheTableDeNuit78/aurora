import { mkdirSync } from 'fs';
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
import { openBarTab, openDownloads } from './workspace-bar.helpers';
import { openDownloadsDisk } from './downloads-disk.helpers';

/**
 * C66 2 B (Hugo, 18 Nov 2026 at 12:55): the Library's list shows « Où vous en
 * êtes » — how far the same film or episode was watched in streaming (same
 * source, same number, the same series for an episode), else « pas encore
 * vu ». The positions are the app's own (`dbSavePlaybackPosition`, as the
 * player writes them); the list reads them when it opens.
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

type Position = {
    contentXtreamId: number;
    contentType: 'vod' | 'episode';
    seriesXtreamId?: number;
    positionSeconds: number;
    durationSeconds: number;
};

async function savePositions(
    page: Page,
    playlistId: string,
    positions: readonly Position[]
): Promise<void> {
    for (const data of positions) {
        await page.evaluate(
            ({ id, row }) => window.electron.dbSavePlaybackPosition(id, row),
            { id: playlistId, row: data }
        );
    }
}

/** The « Où vous en êtes » cell of the row whose title is `title`. */
function progressOf(page: Page, title: string) {
    return page
        .locator('[data-test-id^="library-list-row-"]')
        .filter({
            has: page.getByTestId('library-list-title').getByText(title, {
                exact: true,
            }),
        })
        .getByTestId('library-list-progress');
}

/**
 * Every text the cell of `title` shows from now on, each once in a row, the
 * empty one included: a page's first image is over before a test reads it.
 */
async function watchProgressOf(
    page: Page,
    title: string
): Promise<() => Promise<string[]>> {
    await page.evaluate((wanted) => {
        const seen: string[] = [];
        new MutationObserver(() => {
            const row = Array.from(
                document.querySelectorAll('[data-test-id^="library-list-row-"]')
            ).find(
                (each) =>
                    each
                        .querySelector('[data-test-id="library-list-title"]')
                        ?.textContent?.trim() === wanted
            );
            const cell = row?.querySelector(
                '[data-test-id="library-list-progress"]'
            );
            if (!cell) return;
            const shown = (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (seen[seen.length - 1] !== shown) seen.push(shown);
        }).observe(document.body, {
            characterData: true,
            childList: true,
            subtree: true,
        });
        Object.assign(window, { progressShown: seen });
    }, title);
    return () =>
        page.evaluate(
            () =>
                (window as unknown as { progressShown: string[] }).progressShown
        );
}

test.describe('Library list: « Où vous en êtes » (C66 2 B)', () => {
    test('@downloads @electron each row says how far the same title was watched in streaming', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const file = await createMutableTextServer('F'.repeat(2000), {
            contentType: 'video/mp4',
            resourcePath: '/media/progress.mp4',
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
            const downloadFolder = join(dataDir, 'e2e-library-progress');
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
                'e2e-library-progress'
            );

            const films = [
                [8101, 'Orbite Basse'],
                [8102, 'Les Cartographes'],
                [8103, 'Haute Marée'],
                [8104, 'Sous la Glace'],
            ] as const;
            for (const [xtreamId, title] of films) {
                await startDownload(page, {
                    downloadFolder,
                    url: file.resourceUrl,
                    playlistId,
                    xtreamId,
                    contentType: 'vod',
                    title,
                });
            }
            for (const episodeNumber of [1, 2, 3]) {
                await startDownload(page, {
                    downloadFolder,
                    url: file.resourceUrl,
                    playlistId,
                    xtreamId: 8200 + episodeNumber,
                    contentType: 'episode',
                    seriesXtreamId,
                    seasonNumber: 1,
                    episodeNumber,
                    // « Title - S01E01 - Name »: the series row's title.
                    title: `Les Gardiens du Phare - S01E0${episodeNumber} - Nuit ${episodeNumber}`,
                });
            }

            await savePositions(page, playlistId, [
                // 66 % of 1 h 52: « reste 38 min », as the mock-up.
                {
                    contentXtreamId: 8101,
                    contentType: 'vod',
                    positionSeconds: 4435,
                    durationSeconds: 6720,
                },
                // Watched to the credits.
                {
                    contentXtreamId: 8102,
                    contentType: 'vod',
                    positionSeconds: 6500,
                    durationSeconds: 6540,
                },
                // An EPISODE numbered like « Sous la Glace »: not its position.
                {
                    contentXtreamId: 8104,
                    contentType: 'episode',
                    seriesXtreamId,
                    positionSeconds: 2600,
                    durationSeconds: 2600,
                },
                // The series: episode 1 seen, episode 2 started.
                {
                    contentXtreamId: 8201,
                    contentType: 'episode',
                    seriesXtreamId,
                    positionSeconds: 2550,
                    durationSeconds: 2600,
                },
                {
                    contentXtreamId: 8202,
                    contentType: 'episode',
                    seriesXtreamId,
                    positionSeconds: 700,
                    durationSeconds: 2600,
                },
            ]);

            await openDownloadsDisk(page);
            await expect(
                page.getByTestId('downloads-disk-kind-all')
            ).toContainText('5', { timeout: 30_000 });
            await page.getByTestId('downloads-disk-view-list').click();
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(5);

            await expect(
                page.getByTestId('library-list-progress-head')
            ).toHaveText('Where you are');
            await expect(progressOf(page, 'Orbite Basse')).toHaveText(
                /^\s*38\smin left\s*$/
            );
            await expect(progressOf(page, 'Les Cartographes')).toHaveText(
                'Watched'
            );
            await expect(progressOf(page, 'Haute Marée')).toHaveText(
                'not watched yet'
            );
            await expect(progressOf(page, 'Sous la Glace')).toHaveText(
                'not watched yet'
            );
            // Where the series is, never how many were watched (C90 A, Hugo,
            // 20 Nov 2026 at 04:11): no « 1 watched of 3 » any more.
            await expect(progressOf(page, 'Les Gardiens du Phare')).toHaveText(
                /^\s*episode 2 started\s*$/
            );

            // The mock-up's `.piste`: 120 × 4 px, filled to 66 %.
            const track = progressOf(page, 'Orbite Basse').getByRole(
                'progressbar'
            );
            await expect(track).toHaveAttribute('aria-valuenow', '66');
            const box = await track.boundingBox();
            expect(box && Math.round(box.width)).toBe(120);
            expect(box && Math.round(box.height)).toBe(4);
            const fill = await track
                .locator('span')
                .evaluate((el) => el.getBoundingClientRect().width);
            expect(Math.round(fill)).toBe(79);

            await page.screenshot({
                path: test
                    .info()
                    .outputPath('bibliotheque-ou-vous-en-etes.png'),
            });

            // 5-TELECHARGEMENTS-DISQUE-PROGRESSION-DES-LA-1RE-IMAGE-F4: the
            // page left, then opened again. Its cells were empty at first.
            await openBarTab(page, 'Sources');
            await expect(page.getByTestId('downloads-disk')).toHaveCount(0);
            await savePositions(page, playlistId, [
                {
                    contentXtreamId: 8103,
                    contentType: 'vod',
                    positionSeconds: 1200,
                    durationSeconds: 3000,
                },
            ]);
            const shown = await watchProgressOf(page, 'Orbite Basse');
            await openDownloadsDisk(page);
            // Watched meanwhile: the database keeps the last word.
            await expect(progressOf(page, 'Haute Marée')).toHaveText(
                /^\s*30\smin left\s*$/
            );
            expect(await shown()).toEqual(['38 min left']);

            // Idea 140 (Hugo's pick): what was watched to the end, ticked in
            // one click, from the posters too; the bar says what it frees.
            await page.getByTestId('downloads-disk-view-posters').click();
            await page.getByTestId('downloads-disk-finished').click();
            await expect(page.getByTestId('library-list-chosen')).toContainText(
                '1 chosen'
            );
            await expect(
                page.getByRole('checkbox', { name: 'Choose Les Cartographes' })
            ).toBeChecked();
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('telechargements-disque-choisir-fini.png'),
            });
        } finally {
            await closeElectronApp(app);
            await file.close();
        }
    });
});
