import type { Locator } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickFirstGridListCard,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamImportToFinish,
} from './electron-test-fixtures';
import { fetchXtreamSeriesFixture } from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// "On disk" on a downloaded episode (Aurora's series sheet, Serie.html: "what
// is already on the disk is written"). The download action already turns
// into "Play local" for a finished download, but the actions only show on
// hover; the row now says it in the open. The main process answers the
// download list with one finished episode whose file is there and one whose
// file is gone, then pings the renderer the way a finished transfer does.
// ---------------------------------------------------------------------------

const onDiskSelector = '[data-testid="episode-on-disk"]';

async function box(locator: Locator) {
    const value = await locator.boundingBox();
    expect(value).not.toBeNull();
    return value as NonNullable<typeof value>;
}

test.describe('Electron Episode On Disk', () => {
    test('@downloads @xtream @electron writes "On disk" on a downloaded episode, in the list and in the grid', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const seriesFixture = await fetchXtreamSeriesFixture(request, {
            password: defaultXtreamPassword,
            username: defaultXtreamUsername,
        });

        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await addXtreamPortal(page, { name: 'Episode On Disk' });
            await waitForXtreamImportToFinish(page);
            await openWorkspaceSection(page, 'Series');
            await clickCategoryByNameExact(page, seriesFixture.categoryName);
            await clickFirstGridListCard(page);
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/series\/[^/]+\/[^/]+$/
            );
            const playlistId =
                new URL(page.url()).pathname.match(
                    /\/workspace\/xtreams\/([^/]+)\//
                )?.[1] ?? '';
            expect(playlistId).not.toBe('');

            // The view toggle is a single-selection group: radios.
            await page
                .getByRole('radio', { name: 'List view', exact: true })
                .click();
            const rows = page.locator('app-episode-item');
            await expect(rows.first()).toBeVisible({ timeout: 20_000 });
            const [onDiskId, missingId] = await rows.evaluateAll((items) =>
                items
                    .slice(0, 2)
                    .map((item) => Number(item.getAttribute('data-episode-id')))
            );
            expect(onDiskId).toBeGreaterThan(0);
            expect(missingId).toBeGreaterThan(0);
            await expect(page.locator(onDiskSelector)).toHaveCount(0);
            // The season summary (Serie.html: "1 episode out of 24 is on your
            // disk"), at the far end of the seasons row; nothing is said
            // before. M is the season's episode count, the rows listed.
            const seasonEpisodes = await rows.count();
            const seasonOnDisk = page.locator(
                'app-season-container .section-header__end [data-testid="episodes-on-disk"]'
            );
            await expect(seasonOnDisk).toHaveCount(0);

            const finished = {
                playlistId,
                contentType: 'episode',
                url: 'https://media.example.test/episode.mp4',
                status: 'completed',
                bytesDownloaded: 1024,
                totalBytes: 1024,
            };
            await app.electronApp.evaluate(
                ({ BrowserWindow, ipcMain }, downloads) => {
                    ipcMain.removeHandler('DOWNLOADS_GET_LIST');
                    ipcMain.handle('DOWNLOADS_GET_LIST', () => downloads);
                    for (const window of BrowserWindow.getAllWindows()) {
                        window.webContents.send('DOWNLOADS_UPDATE_EVENT');
                    }
                },
                [
                    {
                        ...finished,
                        id: 9001,
                        xtreamId: onDiskId,
                        title: 'On disk episode',
                        fileAvailability: 'available',
                        filePath: '/fictional/downloads/on-disk.mp4',
                    },
                    {
                        ...finished,
                        id: 9002,
                        xtreamId: missingId,
                        title: 'Missing file episode',
                        fileAvailability: 'missing',
                        filePath: '/fictional/downloads/gone.mp4',
                    },
                ]
            );

            // Written once, on the row whose file is there, with nothing
            // hovered: the pointer rests away from the list.
            await page.mouse.move(2, 2);
            const onDiskRow = page.locator(
                `app-episode-item[data-episode-id="${onDiskId}"]`
            );
            const mark = onDiskRow.locator(onDiskSelector);
            await expect(mark).toHaveText('On disk', { timeout: 20_000 });
            await expect(page.locator(onDiskSelector)).toHaveCount(1);
            await expect(
                page.locator(
                    `app-episode-item[data-episode-id="${missingId}"] ${onDiskSelector}`
                )
            ).toHaveCount(0);
            await expect(mark).toHaveCSS('opacity', '1');
            // Aurora's blue for what is downloaded (Serie.html).
            await expect(mark).toHaveCSS('color', 'rgb(78, 168, 245)');
            // One playable file, the missing one not counted.
            await expect(seasonOnDisk).toHaveText(
                `1 episode of ${seasonEpisodes} is on your disk`
            );

            // In the row's state column (the old sheet's 96 px, on the
            // right), after the title and clear of the actions.
            const state = await box(onDiskRow.locator('.episode-item__state'));
            const markBox = await box(mark);
            expect(
                Math.abs(markBox.x + markBox.width - (state.x + state.width))
            ).toBeLessThanOrEqual(1);
            const actions = await box(
                onDiskRow.locator('.episode-item__actions')
            );
            expect(markBox.x + markBox.width).toBeLessThanOrEqual(actions.x);
            const title = await box(onDiskRow.locator('.episode-item__title'));
            expect(title.x + title.width).toBeLessThanOrEqual(markBox.x);

            // A card: a line of its own under the title, which keeps the
            // card's width.
            await page
                .getByRole('radio', { name: 'Grid view', exact: true })
                .click();
            const card = page.locator(
                `app-episode-item.episode-card[data-episode-id="${onDiskId}"]`
            );
            const cardMark = card.locator(onDiskSelector);
            await expect(cardMark).toHaveText('On disk');
            const cardTitleRow = await box(
                card.locator('.episode-item__title-row')
            );
            const cardMarkBox = await box(cardMark);
            expect(cardMarkBox.y).toBeGreaterThanOrEqual(
                cardTitleRow.y + cardTitleRow.height - 1
            );
            expect(
                Math.abs(cardMarkBox.x - cardTitleRow.x)
            ).toBeLessThanOrEqual(1);
        } finally {
            await closeElectronApp(app);
        }
    });
});
