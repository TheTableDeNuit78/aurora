import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture } from './portal-mock-fixtures';

// Idea 5 (CHOISIES.md:25; Hugo, 22 Nov 2026 at 14:45: « prend en compte que
// le reste dans ton tableau c'est a faire »): a film's sheet shows its file's
// real quality, from the provider's own scan, as the old sheet's chips did
// (MediaChips.tsx:19-52) — « 4K » (« 3840×1600 px »), « H.265 », the bit
// rate, « 23.98 i/s » (« fps » in English), just before « .mkv ». `marketing`'s first movie,
// « Black Harbor », carries an ffprobe scan; the others only the codec, in a
// list, as most panels send it.

const credentials = { username: 'marketing', password: 'marketing' };

function chipTexts(page: Page): Promise<string[]> {
    return page
        .locator('app-content-hero .details__tags app-meta-chip')
        .evaluateAll((elements) =>
            elements.map((element) =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            )
        );
}

async function openMovieCard(page: Page, index: number): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card: Locator = page
        .locator('.category-content-layout mat-card')
        .nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toBeVisible({
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
}

test('@electron @aurora shows the file quality the provider scanned, and nothing it did not', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const harbor = catalog.items.find((item) => item.name === 'Black Harbor');
    expect(harbor).toBeDefined();
    // The bit rate the provider states, in kb/s.
    const vodInfo = await request.get(
        `${xtreamMockServer}/player_api.php?action=get_vod_info&username=marketing&password=marketing&vod_id=${harbor?.stream_id}`
    );
    expect(vodInfo.ok()).toBe(true);
    const kbps = Number((await vodInfo.json()).info.bitrate);
    expect(kbps).toBeGreaterThan(1000);

    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);

        // « Black Harbor »: its scan, in the old order, « .mkv » last.
        await openMovieCard(page, 0);
        await expect(page.locator('.details__title')).toContainText(
            'Black Harbor'
        );
        const resolution = page.getByTestId('detail-resolution');
        await expect(resolution).toHaveText('4K');
        await expect(resolution).toHaveAttribute('title', '3840×1600 px');
        const texts = await chipTexts(page);
        expect(texts.slice(-5)).toEqual([
            '4K',
            'H.265',
            `${(kbps / 1000).toFixed(1)} Mb/s`,
            // The app runs in English here; French says « 23.98 i/s ».
            '23.98 fps',
            '.mkv',
        ]);
        // The plain `.chip`, as the old sheet drew them.
        expect(
            await resolution.evaluate(
                (element) => getComputedStyle(element).fontWeight
            )
        ).toBe('400');

        // Another movie: the codec alone in a list, a bit rate, no sizes —
        // no resolution and no frame rate are made up.
        await openMovieCard(page, 1);
        await expect(page.locator('.details__title')).not.toContainText(
            'Black Harbor'
        );
        await expect(page.getByTestId('detail-codec')).toHaveText('H.264');
        await expect(page.getByTestId('detail-bitrate')).toHaveText(
            /^\d+\.\d Mb\/s$/
        );
        await expect(page.getByTestId('detail-resolution')).toHaveCount(0);
        await expect(page.getByTestId('detail-frame-rate')).toHaveCount(0);
        expect((await chipTexts(page)).at(-1)).toBe('.mkv');
    } finally {
        await closeElectronApp(app);
    }
});
