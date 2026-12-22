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

// Idea 6 (CHOISIES.md:29; Hugo, 22 Nov 2026 at 14:45: « prend en compte que
// le reste dans ton tableau c'est a faire »): a film's sheet says which
// subtitles its provider lists, as the old app read them (client.ts:1155-1170)
// — « Sous-titres : français, anglais » (« Subtitles: French, English » in
// English, as the e2e app runs), the whole list in its hint, just before
// « .mkv ». `marketing` lists French and English for the movie next to
// « Black Harbor », whose sheet lists none and shows none.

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

test('@electron @aurora shows the subtitles the provider lists, and none it does not', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const harbor = catalog.items.find((item) => item.name === 'Black Harbor');
    expect(harbor).toBeDefined();
    const subtitled = catalog.items.filter(
        (item) => item.category_id === harbor?.category_id
    )[1];
    expect(subtitled).toBeDefined();
    // What the provider answers for it: two tracks, French and English.
    const vodInfo = await request.get(
        `${xtreamMockServer}/player_api.php?action=get_vod_info&username=marketing&password=marketing&vod_id=${subtitled?.stream_id}`
    );
    expect(vodInfo.ok()).toBe(true);
    const listed = (await vodInfo.json()).movie_data?.subtitles;
    expect(
        (listed as { language: string }[]).map((track) => track.language)
    ).toEqual(['fr', 'en']);

    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);

        // The movie next to « Black Harbor »: its two languages, named.
        await openMovieCard(page, 1);
        await expect(page.locator('.details__title')).toContainText(
            String(subtitled?.name)
        );
        const chip = page.getByTestId('detail-subtitles');
        await expect(chip).toHaveText('Subtitles: French, English');
        await expect(chip).toHaveAttribute(
            'title',
            'Subtitles your provider lists: French, English'
        );
        // After the file's quality, just before its format.
        expect((await chipTexts(page)).slice(-2)).toEqual([
            'Subtitles: French, English',
            '.mkv',
        ]);

        // « Black Harbor » lists none: no chip is made up.
        await openMovieCard(page, 0);
        await expect(page.locator('.details__title')).toContainText(
            'Black Harbor'
        );
        await expect(page.getByTestId('detail-resolution')).toHaveText('4K');
        await expect(page.getByTestId('detail-subtitles')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
