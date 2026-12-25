import {
    copyFileSync,
    existsSync,
    mkdirSync,
    truncateSync,
    unlinkSync,
    writeFileSync,
} from 'fs';
import { dirname, join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    expect,
    launchElectronApp,
    openSettings,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';
import { startDownload } from './downloads.e2e-support';
import { openDownloads } from './workspace-bar.helpers';
import {
    chooseDownloadsTab,
    DOWNLOADS_DISK_URL,
} from './downloads-disk.helpers';
import { openTitleFurtherDown, placeOnceBack } from './list-place.helpers';

/**
 * C205 b, C214 a, C215 a (Hugo, 29 Nov 2026 at 20:41, 20:42 and 20:48): one
 * « Téléchargements », two tabs. « En cours » holds what runs, failed or left
 * the disk; « Sur le disque » the files there. Opened without a tab, the page
 * says where the files are; a file deleted outside the app leaves the disk
 * tab as soon as the tab changes (the defect of 20 Nov 2026: it stayed
 * « Lire »); « Effacer les échoués » never takes a file on the disk.
 *
 * « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08) is the third: the films and
 * series that were on his disks before Aurora, in the folders he chooses. An
 * episode there is read for real, by the app's own player, and its sheet goes
 * on where it was left.
 */

async function getPlaylistId(page: Page, title: string): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    const playlist = playlists.find((entry) => entry.title === title);
    expect(playlist, `playlist "${title}" should exist`).toBeDefined();
    return playlist?._id ?? '';
}

/** Each finished download's file, by its id. */
async function finishedPaths(
    page: Page,
    playlistId: string,
    count: number
): Promise<Map<number, string>> {
    let paths = new Map<number, string>();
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
                        .map((item) => [item.id, item.filePath as string])
                );
                return paths.size;
            },
            { timeout: 30_000 }
        )
        .toBe(count);
    return paths;
}

test('@downloads @electron the two tabs: where the files are, read again, and « Effacer les échoués » leaves the disk alone', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const file = await createMutableTextServer('T'.repeat(2000), {
        contentType: 'video/mp4',
        resourcePath: '/media/tabs.mp4',
    });
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;

    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            name: 'Tabs Source',
            username: 'multisrc1',
            password: 'multisrc1',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = await getPlaylistId(page, 'Tabs Source');
        const downloadFolder = join(dataDir, 'e2e-downloads-tabs');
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
            'e2e-downloads-tabs'
        );

        const kept = await startDownload(page, {
            downloadFolder,
            url: file.resourceUrl,
            playlistId,
            xtreamId: 8601,
            contentType: 'vod',
            title: 'Le Phare du Nord',
        });
        const lost = await startDownload(page, {
            downloadFolder,
            url: file.resourceUrl,
            playlistId,
            xtreamId: 8602,
            contentType: 'vod',
            title: 'La Ville Engloutie',
        });
        const paths = await finishedPaths(page, playlistId, 2);
        const keptPath = paths.get(kept) ?? '';
        const lostPath = paths.get(lost) ?? '';
        expect(existsSync(keptPath) && existsSync(lostPath)).toBe(true);
        const keptCard = page.getByTestId(`download-library-movie-${kept}`);
        const lostCard = page.getByTestId(`download-library-movie-${lost}`);
        const lostRow = page.getByTestId(`download-queue-item-${lost}`);

        // Back on the page, nothing running: it opens on « Sur le disque ».
        await openSettings(page);
        await openDownloads(page);
        await expect(page.getByTestId('downloads-tab-disk')).toHaveAttribute(
            'aria-selected',
            'true',
            { timeout: 20_000 }
        );
        const count = (tab: 'active' | 'disk') =>
            page
                .getByTestId(`downloads-tab-${tab}`)
                .locator('.downloads__tab-count');
        await expect(count('disk')).toHaveText('2');
        await expect(count('active')).toHaveText('0');
        await expect(keptCard).toBeVisible();
        await expect(lostCard).toBeVisible();
        // No page « Bibliothèque », no « Effacer » on the disk.
        await expect(
            page.getByRole('heading', { name: 'Library', exact: true })
        ).toHaveCount(0);
        await expect(page.getByTestId('downloads-clear-finished')).toHaveCount(
            0
        );

        // « En cours » with nothing in it points to the disk.
        await chooseDownloadsTab(page, 'active');
        await expect(page.getByTestId('downloads-active-empty')).toBeVisible();
        await expect(lostRow).toHaveCount(0);
        await page.getByTestId('downloads-active-empty-open-disk').click();
        await page.waitForURL(DOWNLOADS_DISK_URL);
        await expect(keptCard).toBeVisible();

        // A file deleted outside the app: the next tab change reads the list
        // again, so the disk no longer offers it and « En cours » says it.
        await chooseDownloadsTab(page, 'active');
        unlinkSync(lostPath);
        await chooseDownloadsTab(page, 'disk');
        await expect(lostCard).toHaveCount(0, { timeout: 20_000 });
        await expect(keptCard).toBeVisible();
        await expect(count('disk')).toHaveText('1');
        await expect(count('active')).toHaveText('1');
        await chooseDownloadsTab(page, 'active');
        await expect(
            page
                .getByTestId('downloads-history-section')
                .getByTestId(`download-queue-item-${lost}`)
                .getByTestId('download-file-not-found')
        ).toContainText('File not found');
        await expect(
            page.getByTestId(`download-queue-item-${kept}`)
        ).toHaveCount(0);

        // « Effacer les échoués »: the row of the gone file leaves; the file
        // on the disk and its poster stay.
        await page.getByTestId('downloads-clear-finished').click();
        const dialog = page.getByRole('dialog', {
            name: 'Clear failed downloads?',
        });
        await dialog
            .getByRole('button', { name: 'Clear failed', exact: true })
            .click();
        await expect(lostRow).toHaveCount(0, { timeout: 20_000 });
        await expect(page.getByTestId('downloads-active-empty')).toBeVisible();
        expect(existsSync(keptPath)).toBe(true);
        await expect
            .poll(() =>
                page.evaluate(
                    async (id) =>
                        (
                            (await window.electron?.downloadsGetList?.(id)) ??
                            []
                        ).map((item) => item.id),
                    playlistId
                )
            )
            .toEqual([kept]);
        await chooseDownloadsTab(page, 'disk');
        await expect(keptCard).toBeVisible();

        await page.screenshot({
            path: test.info().outputPath('telechargements-deux-onglets.png'),
        });

        const own = join(dataDir, 'e2e-mes-fichiers');
        const videos = [
            'Dune (2021)/Dune (2021).mkv',
            'Amelie.2001.1080p.mkv',
            'Le Bureau/Saison 1/Le Bureau S01E01.mkv',
            'Le Bureau/Saison 1/Le Bureau S01E02.mkv',
        ].map((name) => join(own, name));
        for (const video of videos) {
            mkdirSync(dirname(video), { recursive: true });
            // Any smaller, a video that says no episode is not a film.
            writeFileSync(video, '');
            truncateSync(video, 11 * 1024 * 1024);
        }
        // Sixty seconds that really play.
        copyFileSync(
            join(
                workspaceRoot,
                'apps/xtream-mock-server/src/fixtures/episode.mkv'
            ),
            videos[2]
        );
        // Any picture does for the poster beside a film.
        await page.screenshot({
            path: join(own, 'Dune (2021)', 'poster.png'),
            clip: { x: 0, y: 0, width: 300, height: 450 },
        });
        await page.getByTestId('downloads-tab-files').click();
        await page.waitForURL(/[?&]view=files(?:&|$)/);
        const noFolder = page.getByTestId('downloads-files-no-folder');
        await expect(noFolder).toBeVisible();
        // The button's « + », not as big as the icon above the text.
        await expect(
            noFolder.getByTestId('downloads-files-add').locator('mat-icon')
        ).toHaveCSS('width', '15px');
        await page.screenshot({
            path: test.info().outputPath('mes-fichiers-vide.png'),
            animations: 'disabled',
        });
        await app.electronApp.evaluate(({ dialog }, folder) => {
            dialog.showOpenDialog = async () =>
                ({
                    canceled: false,
                    filePaths: [folder],
                }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
        }, own);
        await noFolder.getByTestId('downloads-files-add').click();
        const files = page.getByTestId('downloads-files');
        const cards = files.locator('mat-card');
        await expect(cards).toHaveText([/Amelie/, /Dune/], {
            timeout: 20_000,
        });
        // Two films and one series, its episodes together.
        await expect(
            page
                .getByTestId('downloads-tab-files')
                .locator('.downloads__tab-count')
        ).toHaveText('3');
        await expect
            .poll(() =>
                cards
                    .nth(1)
                    .locator('img')
                    .evaluate((image: HTMLImageElement) => image.naturalWidth)
            )
            .toBe(300);
        await page.screenshot({
            path: test.info().outputPath('mes-fichiers.png'),
            animations: 'disabled',
        });

        // The sheet of a film, marked watched; the PC keeps it.
        const play = page.locator('[data-testid="pc-library-play"]');
        const watched = page.locator('[data-testid="pc-library-watched"]');
        await cards.nth(1).click();
        await page.waitForURL(/\/downloads\/files\/[^/?]+$/);
        await expect(play).toBeVisible();
        await watched.click();
        await expect(watched).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({
            path: test.info().outputPath('mes-fichiers-film.png'),
            animations: 'disabled',
        });
        await page.goBack();

        await page.getByTestId('downloads-files-kind-series').click();
        await expect(cards).toHaveText([/Le Bureau/]);
        await cards.first().click();
        await expect(play).toContainText('S01E01');
        const head = await play.boundingBox();
        await play.click();
        const player = page.locator('app-portal-inline-player');
        const video = player.locator('video').first();
        const at = () =>
            video.evaluate((element: HTMLVideoElement) => element.currentTime);
        await expect.poll(at, { timeout: 30_000 }).toBeGreaterThan(0);
        // In the place of the head, folded away, on the episodes' column.
        await expect
            .poll(async () => {
                const drawn = await player.boundingBox();
                const episodes = await page
                    .locator('.offline-detail__episodes')
                    .boundingBox();
                return {
                    aligned:
                        !!drawn &&
                        !!episodes &&
                        Math.abs(drawn.x - episodes.x) < 2,
                    onTop: !!drawn && !!head && drawn.y < head.y,
                };
            })
            .toEqual({ aligned: true, onTop: true });
        // From the disk, through the PC's own server.
        expect(
            await video.evaluate(
                (element: HTMLVideoElement) => element.currentSrc
            )
        ).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
        await video.evaluate((element: HTMLVideoElement) => {
            element.currentTime = 30;
        });
        await expect.poll(at, { timeout: 15_000 }).toBeGreaterThan(31);
        await page.screenshot({
            path: test.info().outputPath('mes-fichiers-lecture.png'),
            animations: 'disabled',
        });
        // « Back » closes the player and keeps the sheet, which goes on from
        // there: from its start, the episode would not be that far in time.
        const back = page.getByTestId('workspace-header-back');
        await back.click();
        await expect(player).toHaveCount(0);
        await expect(play).toContainText('Resume S01E01');
        await page.screenshot({
            path: test.info().outputPath('mes-fichiers-serie.png'),
            animations: 'disabled',
        });
        await play.click();
        await expect.poll(at, { timeout: 15_000 }).toBeGreaterThan(29);
        await back.click();
        await expect(player).toHaveCount(0);
        await back.click();
        await expect(cards).toHaveText([/Le Bureau/]);

        // Off the list, and still on the disk.
        await page
            .getByTestId('downloads-files-folders')
            .getByRole('button')
            .click();
        await expect(noFolder).toBeVisible();
        expect(videos.filter((video) => !existsSync(video))).toEqual([]);

        // DEFAUT-FAVORIS-HISTORIQUE-TELECHARGEMENTS-PLACE (24 Dec 2026): back
        // from a film's sheet, the page opened again at its top, on « Tout »,
        // what was typed gone.
        for (let rank = 1; rank <= 18; rank++) {
            await startDownload(page, {
                downloadFolder,
                url: file.resourceUrl,
                playlistId,
                xtreamId: 8700 + rank,
                contentType: 'vod',
                title: `Escale ${String(rank).padStart(2, '0')}`,
            });
        }
        await finishedPaths(page, playlistId, 19);
        await page.setViewportSize({ width: 1200, height: 820 });
        await openSettings(page);
        await openDownloads(page);
        await chooseDownloadsTab(page, 'disk');
        const filter = page.getByTestId('downloads-disk-filter');
        const onlyFilms = page.getByTestId('downloads-disk-kind-movies');
        await onlyFilms.click();
        await filter.fill('Escale');
        await expect(keptCard).toHaveCount(0);
        await page.screenshot({
            path: test.info().outputPath('champ-sur-le-disque.png'),
            animations: 'disabled',
        });
        // DEFAUT-DISQUE-CHAMP-CONTOUR-COUPE (24 Dec 2026): the field's ring is
        // whole, no box around it cuts one of its sides.
        const ring = await filter.evaluate((input) => {
            const field = input.closest(
                '.downloads-disk__filter'
            ) as HTMLElement;
            const drawn = getComputedStyle(field);
            const width =
                parseFloat(drawn.outlineWidth) +
                parseFloat(drawn.outlineOffset);
            const at = field.getBoundingClientRect();
            const cutBy: string[] = [];
            for (let box = field.parentElement; box; box = box.parentElement) {
                if (getComputedStyle(box).overflow === 'visible') continue;
                const edge = box.getBoundingClientRect();
                if (
                    edge.top > at.top - width ||
                    edge.right < at.right + width ||
                    edge.bottom < at.bottom + width ||
                    edge.left > at.left - width
                ) {
                    cutBy.push(box.className);
                }
            }
            return { style: drawn.outlineStyle, width, cutBy };
        });
        expect(ring).toEqual({ style: 'solid', width: 4, cutBy: [] });
        const disk = {
            box: '.downloads-disk__content',
            title: '.download-library__artwork-button',
        };
        await expect(page.locator(`${disk.box} ${disk.title}`)).toHaveCount(18);
        const left = await openTitleFurtherDown(page, disk);
        await expect(page).toHaveURL(/\/downloads\/\d+(?:\?.*)?$/);
        await page.getByTestId('workspace-header-back').click();
        await page.waitForURL(DOWNLOADS_DISK_URL);
        const found = await placeOnceBack(page, disk, left);
        await page.screenshot({
            path: test.info().outputPath('place-sur-le-disque.png'),
            animations: 'disabled',
        });
        expect.soft(found).toEqual(left);
        await expect.soft(filter).toHaveValue('Escale');
        await expect.soft(onlyFilms).toHaveAttribute('aria-pressed', 'true');
    } finally {
        await closeElectronApp(app);
        await file.close();
    }
});
