import { mkdirSync, readdirSync, statSync } from 'fs';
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
import {
    DOWNLOADS_DISK_URL,
    openDownloadsActive,
    openDownloadsDisk,
} from './downloads-disk.helpers';
import { openDownloads } from './workspace-bar.helpers';

/**
 * « Sur le disque », the Downloads page's tab (C205 b, C215 a, Hugo, 29 Nov
 * 2026): what the gone « Bibliothèque » page showed (T13, Idée 4 of the
 * validated mock-up) — the kinds, « Posters / List », and the list that sorts
 * by size (biggest first) or by title.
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

function rowTitles(page: Page): Promise<string[]> {
    return page
        .locator(
            '[data-test-id^="library-list-row-"] [data-test-id="library-list-title"]'
        )
        .allInnerTexts()
        .then((titles) => titles.map((title) => title.trim()));
}

test.describe('Downloads, on the disk', () => {
    test('@downloads @electron the « On disk » tab shows the files: kinds, posters or a list that sorts by size and by title', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        // Three sizes, so the size order is not the title order.
        const big = await createMutableTextServer('B'.repeat(4000), {
            contentType: 'video/mp4',
            resourcePath: '/media/big.mp4',
        });
        const middle = await createMutableTextServer('M'.repeat(1000), {
            contentType: 'video/mp4',
            resourcePath: '/media/middle.mp4',
        });
        const small = await createMutableTextServer('S'.repeat(500), {
            contentType: 'video/mp4',
            resourcePath: '/media/small.mp4',
        });
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page, {
                name: 'Library Source',
                username: 'multisrc1',
                password: 'multisrc1',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = await getPlaylistId(page, 'Library Source');
            const seriesXtreamId = await getSeriesXtreamId(page, playlistId);
            // A download folder must be authorized by the native dialog
            // first (IPTVnator's guard, `downloads.e2e.ts` does the same).
            const downloadFolder = join(dataDir, 'e2e-library-view');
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
                'e2e-library-view'
            );

            await startDownload(page, {
                downloadFolder,
                url: big.resourceUrl,
                playlistId,
                xtreamId: 8101,
                contentType: 'vod',
                title: 'Zulu Big Movie',
            });
            await startDownload(page, {
                downloadFolder,
                url: small.resourceUrl,
                playlistId,
                xtreamId: 8102,
                contentType: 'vod',
                title: 'Alpha Small Movie',
            });
            for (const episodeNumber of [1, 2]) {
                await startDownload(page, {
                    downloadFolder,
                    url: middle.resourceUrl,
                    playlistId,
                    xtreamId: 8200 + episodeNumber,
                    contentType: 'episode',
                    seriesXtreamId,
                    seasonNumber: 1,
                    episodeNumber,
                    title: `Aurora - S01E0${episodeNumber}`,
                });
            }

            await openDownloadsDisk(page);
            // A tab of « Téléchargements », no « Library » page of its own.
            await expect(
                page.getByRole('tab', { name: /On disk/ })
            ).toHaveAttribute('aria-selected', 'true');
            await expect(page.getByRole('heading', { level: 1 })).toHaveCount(
                1
            );
            await expect(
                page.getByRole('heading', { name: 'Library', level: 1 })
            ).toHaveCount(0);
            await expect(
                page.getByTestId('downloads-disk-kind-all')
            ).toContainText('3', { timeout: 30_000 });
            await expect(
                page.getByTestId('downloads-disk-kind-movies')
            ).toContainText('2');
            await expect(
                page.getByTestId('downloads-disk-kind-series')
            ).toContainText('1');
            await expect(
                page.getByTestId('downloads-disk-total')
            ).toContainText('4 files');
            // The tab counts the 4 files on the disk.
            await expect(page.getByTestId('downloads-tab-disk')).toContainText(
                '4'
            );

            // « Posters » first: IPTVnator's library, under the new head.
            await expect(
                page.getByTestId('downloads-disk-view-posters')
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('app-download-library')).toBeVisible();

            // B4: « Posters » drawn like the old Aurora's « Ma bibliothèque »
            // (`notes/ecrans-ancien/bibliotheque.md` l. 194-252): a framed
            // row per series, its 44 × 66 poster, « Series (1) » in 15 px,
            // a film's title in 13 px, normal weight.
            const seriesRow = page
                .locator('.download-library__card--row')
                .first();
            await expect(seriesRow).toBeVisible();
            const looks = await page.evaluate(() => {
                const style = (selector: string, pseudo?: string) => {
                    const el = document.querySelector(selector);
                    return el ? getComputedStyle(el, pseudo) : null;
                };
                const row = style('.download-library__card--row');
                const poster = document
                    .querySelector('.download-library__row-poster')
                    ?.getBoundingClientRect();
                const heading = style('.download-library__group-heading');
                const count = document.querySelector(
                    '.download-library__group-count'
                );
                const middle = (selector: string) => {
                    const box = document
                        .querySelector(selector)
                        ?.getBoundingClientRect();
                    return box ? box.y + box.height / 2 : NaN;
                };
                const right = (selector: string) =>
                    document.querySelector(selector)?.getBoundingClientRect()
                        .right ?? NaN;
                const left = (selector: string) =>
                    document.querySelector(selector)?.getBoundingClientRect()
                        .left ?? NaN;
                const facts = style(
                    '.download-library__card--row .download-library__facts'
                );
                const episodes = style('.download-library__episodes-button');
                const title = style(
                    '.download-library__card--row .download-library__title-button'
                );
                const edge = (selector: string, side: 'top' | 'bottom') =>
                    document.querySelector(selector)?.getBoundingClientRect()[
                        side
                    ] ?? NaN;
                const film = '.download-library__grid .download-library__';
                const size = style(film + 'size');
                return {
                    // Frame 2 of the validated mock-up (telechargements.html):
                    // a group's heading 20 px under the bar; a film's poster,
                    // its size and its ⋮ round.
                    groupAir: Math.round(
                        edge('.download-library__group-heading', 'top') -
                            edge('.download-library__space', 'bottom')
                    ),
                    filmRadius: style(film + 'artwork')?.borderTopLeftRadius,
                    filmSize: `${size?.padding} ${size?.fontSize} ${size?.fontWeight}`,
                    filmMore: [
                        style(film + 'more', '::before')?.width,
                        style(film + 'more mat-icon')?.width,
                    ],
                    // the legend 18 px after the bar, on its line.
                    legendOnTheBar:
                        Math.abs(
                            middle('.download-library__legend') -
                                middle('.download-library__space-bar')
                        ) <= 1,
                    legendGap: Math.round(
                        left('.download-library__legend') -
                            right('.download-library__space-bar')
                    ),
                    facts: facts?.fontSize,
                    episodes:
                        episodes?.color === facts?.color
                            ? `${episodes?.fontSize} ${episodes?.fontWeight}`
                            : episodes?.color,
                    rowTitleWeight: title?.fontWeight,
                    rowRadius: row?.borderTopLeftRadius,
                    rowPadding: row?.padding,
                    poster: poster
                        ? `${Math.round(poster.width)}x${Math.round(poster.height)}`
                        : null,
                    posterRadius: style('.download-library__row-poster')
                        ?.borderTopLeftRadius,
                    headingSize: heading?.fontSize,
                    headingDot: style(
                        '.download-library__group-heading .download-library__dot'
                    )?.display,
                    countText: count?.textContent?.trim(),
                    countBrackets: [
                        style('.download-library__group-count', '::before')
                            ?.content,
                        style('.download-library__group-count', '::after')
                            ?.content,
                    ],
                    rowTitle: style(
                        '.download-library__card--row .download-library__title-button'
                    )?.fontSize,
                };
            });
            expect(looks).toEqual({
                groupAir: 20,
                filmRadius: '12px',
                filmSize: '2px 7px 10.5px 600',
                filmMore: ['24px', '13px'],
                legendOnTheBar: true,
                legendGap: 18,
                facts: '12.5px',
                episodes: '12.5px 400',
                rowTitleWeight: '600',
                rowRadius: '9px',
                rowPadding: '10px 14px',
                poster: '44x66',
                posterRadius: '5px',
                headingSize: '15px',
                headingDot: 'none',
                countText: '1',
                countBrackets: ['"("', '")"'],
                rowTitle: '14px',
            });
            const filmTitle = await page
                .locator(
                    '.download-library__grid .download-library__title-button'
                )
                .first()
                .evaluate((el) => {
                    const s = getComputedStyle(el);
                    return `${s.fontSize} ${s.fontWeight} ${s.lineHeight}`;
                });
            expect(filmTitle).toBe('13px 400 17.55px');

            await page.getByTestId('downloads-disk-view-list').click();
            await expect(page.locator('app-download-library')).toHaveCount(0);
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(3);
            await expect(
                page.getByTestId('library-list-sort-size')
            ).toContainText('↓');
            const bySize = await rowTitles(page);
            expect(bySize[0]).toBe('Zulu Big Movie');
            expect(bySize[2]).toBe('Alpha Small Movie');

            await page.getByTestId('library-list-sort-title').click();
            await expect(
                page.getByTestId('library-list-sort-title')
            ).toContainText('↑');
            const byTitle = await rowTitles(page);
            expect(byTitle.indexOf('Alpha Small Movie')).toBeLessThan(
                byTitle.indexOf('Zulu Big Movie')
            );

            // « Liste » holds for the next visit: leave the tab, come back
            // (seen on 20 Nov 2026: back on « Affiches » each time).
            await openDownloadsActive(page);
            await openDownloadsDisk(page);
            await expect(
                page.getByTestId('downloads-disk-view-list')
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(3);

            // B3: tick a row, the bar counts it; its button (C66 3 B,
            // « Retirer du disque ») deletes the file after one confirmation
            // — the row goes, and so does the file.
            const filesOnDisk = () =>
                readdirSync(downloadFolder, { recursive: true }).filter(
                    (entry) =>
                        statSync(join(downloadFolder, String(entry))).isFile()
                ).length;
            const filesBefore = filesOnDisk();
            expect(filesBefore).toBe(4);
            await page
                .locator('[data-test-id^="library-list-row-"]')
                .filter({ hasText: 'Alpha Small Movie' })
                .getByTestId('library-list-check')
                .check();
            await expect(page.getByTestId('library-list-chosen')).toContainText(
                '1 chosen'
            );
            await expect(page.getByTestId('library-list-bar')).toContainText(
                'Alpha Small Movie'
            );
            await expect(
                page.getByTestId('library-list-remove-chosen')
            ).toContainText('Delete from disk · frees');
            await page.getByTestId('library-list-remove-chosen').click();
            await expect(
                page.getByRole('heading', {
                    name: 'Delete 1 file from the disk?',
                })
            ).toBeVisible();
            await expect(
                page
                    .locator('mat-dialog-container')
                    .getByTestId('disk-removal-file')
            ).toContainText('Alpha Small Movie');
            await page
                .locator('mat-dialog-container')
                .getByRole('button', { name: 'Delete from disk', exact: true })
                .click();
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(2);
            await expect(page.getByTestId('library-list-bar')).toHaveCount(0);
            await expect.poll(filesOnDisk).toBe(filesBefore - 1);

            await page.getByTestId('downloads-disk-kind-movies').click();
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(1);
            await page.getByTestId('downloads-disk-kind-all').click();
            await page.getByTestId('downloads-disk-filter').fill('zulu');
            await expect(
                page.locator('[data-test-id^="library-list-row-"]')
            ).toHaveCount(1);

            await page.getByTestId('downloads-disk-view-posters').click();
            await expect(page.locator('app-download-library')).toBeVisible();
            await expect(page.locator('app-download-library-list')).toHaveCount(
                0
            );

            // A detail opened from « Sur le disque » sits under
            // « Téléchargements », and « Back » returns to the same tab.
            await page
                .locator('app-download-library')
                .getByRole('button', {
                    name: 'Open details: Zulu Big Movie',
                    exact: true,
                })
                .click();
            await page.waitForURL(/\/workspace\/downloads\/\d+$/);
            await expect(page.getByTestId('bar-tab-downloads')).toHaveAttribute(
                'aria-current',
                'page'
            );
            await page
                .getByRole('button', { name: 'Back to Downloads' })
                .first()
                .click();
            await page.waitForURL(DOWNLOADS_DISK_URL);
            await expect(page.getByTestId('downloads-disk')).toBeVisible();
            await expect(
                page.getByTestId('downloads-tab-disk')
            ).toHaveAttribute('aria-selected', 'true');

            // The Library page's old address opens « Sur le disque » and
            // leaves the address (Hugo, 20:48: « je veux pas qu'on retombe
            // sur l'écran bibliothèque »).
            await page.evaluate(() => {
                // The same page, only its query changed, then the router told.
                const url = new URL(window.location.href);
                url.search = '?view=library';
                window.history.pushState({}, '', url.href);
                window.dispatchEvent(new PopStateEvent('popstate'));
            });
            await page.waitForURL(DOWNLOADS_DISK_URL);
            await expect(page.getByTestId('downloads-disk')).toBeVisible();
        } finally {
            await closeElectronApp(app);
            await Promise.all([big.close(), middle.close(), small.close()]);
        }
    });
});
