import { expect, type Page } from '@playwright/test';
import { openDownloads } from './workspace-bar.helpers';

/**
 * Downloads on « Sur le disque », for every account or one, whatever else its
 * query keeps.
 */
export const DOWNLOADS_DISK_URL =
    /\/workspace\/(?:xtreams\/[^/?]+\/)?downloads\?(?:[^#]*&)?view=disk(?:&|$)/;

const DOWNLOADS_ACTIVE_URL =
    /\/workspace\/(?:xtreams\/[^/?]+\/)?downloads\?(?:[^#]*&)?view=active(?:&|$)/;

/**
 * Picks a tab of the Downloads page already open, its account kept:
 * « Sur le disque », the finished files (C205 b, C215 a, Hugo, 29 Nov 2026 at
 * 20:41 and 20:48: the Library page is gone, its posters, list, pills, space
 * bar and « Rescanner » live in this tab), or « En cours », what runs, failed
 * or left the disk.
 */
export async function chooseDownloadsTab(
    page: Page,
    tab: 'active' | 'disk'
): Promise<void> {
    await page.getByTestId(`downloads-tab-${tab}`).click();
    await page.waitForURL(
        tab === 'disk' ? DOWNLOADS_DISK_URL : DOWNLOADS_ACTIVE_URL
    );
    await expect(
        page.getByTestId(
            tab === 'disk' ? 'downloads-disk' : 'downloads-panel-active'
        )
    ).toBeVisible();
}

/** The bar's Downloads, on « Sur le disque ». */
export async function openDownloadsDisk(page: Page): Promise<void> {
    await openDownloads(page);
    await chooseDownloadsTab(page, 'disk');
}

/** The bar's Downloads, on « En cours ». */
export async function openDownloadsActive(page: Page): Promise<void> {
    await openDownloads(page);
    await chooseDownloadsTab(page, 'active');
}

/**
 * A film's download finished — the list says « completed » — and its poster
 * is on « Sur le disque »: a file on the disk is
 * no row of « En cours » any more (C214 a, Hugo, 29 Nov 2026). The page is
 * left on « Sur le disque ».
 */
export async function expectFilmFinishedOnDisk(
    page: Page,
    playlistId: string,
    downloadId: number,
    timeout = 30_000
): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(
                    async ({ playlist, id }) =>
                        (
                            (await window.electron?.downloadsGetList?.(
                                playlist
                            )) ?? []
                        ).find((item) => item.id === id)?.status ?? null,
                    { playlist: playlistId, id: downloadId }
                ),
            { timeout }
        )
        .toBe('completed');
    await chooseDownloadsTab(page, 'disk');
    await expect(
        page.getByTestId(`download-library-movie-${downloadId}`)
    ).toBeVisible();
}
