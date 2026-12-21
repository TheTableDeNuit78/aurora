import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// D798 on a sheet opened from the Home screen before Films or Series were
// ever shown (099963300; checked again on Hugo's word of 21 Nov 2026 at 21:21:
// « verifie bien dans les derniers conv »). Nothing of the account's titles
// is in memory then: the sheet reads them from the database, so it writes a
// closing country as the card it comes from does — in full where it tells two
// titles apart (« Love Island (United States) »), gone where it tells nothing
// apart (« Wild Cards »). The app is closed and opened again after the
// account is added, as Hugo opens it: straight on the Home screen.
// ---------------------------------------------------------------------------

const heading = (page: Page) =>
    page.locator('app-content-hero .details__heading');

// `shown` begins the card's title (its `title`, the year may follow) and the
// sheet's heading; `gone` is in neither.
const cases = [
    {
        type: 'movie',
        stored: 'Love Island (US)',
        shown: 'Love Island (United States)',
        gone: /\((US|GB)\)|FR - /,
    },
    {
        type: 'movie',
        stored: 'Wild Cards (CA)',
        shown: 'Wild Cards',
        gone: /\((CA|Canada)\)|FR - /,
    },
    {
        type: 'series',
        stored: 'Shameless (US)',
        shown: 'Shameless (United States)',
        gone: /\(US\)|FR - /,
    },
] as const;

test('@electron @aurora a sheet opened from Home before Films writes its country as its card does', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);
    try {
        await app.mainWindow.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(app.mainWindow, {
            username: 'pays',
            password: 'pays',
        });
        await waitForXtreamWorkspaceReady(app.mainWindow);
        const playlistId = xtreamPlaylistIdFromUrl(app.mainWindow.url());
        if (!playlistId) throw new Error('Xtream playlist route is missing');
        // Into « Continue watching », each one a title the account names twice
        // or once.
        await app.mainWindow.evaluate(
            async ({ id, wanted }) => {
                for (const { type, stored } of wanted) {
                    const rows = (await window.electron.dbGetContent(
                        id,
                        type
                    )) as { id: number; xtream_id: number; title: string }[];
                    const item = rows.find((row) => row.title.includes(stored));
                    if (!item) throw new Error(`No « ${stored} » in the mock`);
                    await window.electron.dbAddRecentItem(item.id, id);
                    if (type === 'movie') {
                        await window.electron.dbSavePlaybackPosition(id, {
                            contentXtreamId: item.xtream_id,
                            contentType: 'vod',
                            positionSeconds: 120,
                            durationSeconds: 7200,
                        });
                    }
                }
            },
            {
                id: playlistId,
                wanted: cases.map(({ type, stored }) => ({ type, stored })),
            }
        );
        await closeElectronApp(app);

        // Opened again: nothing of Films or Series has been read.
        app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await page.setViewportSize({ width: 1600, height: 900 });
        for (const entry of cases) {
            await goToDashboard(page);
            const card = page
                .getByTestId('dashboard-continue-watching-rail-card')
                .and(page.locator(`[title^="${entry.shown}"]`));
            await expect(card).toHaveCount(1, { timeout: 30_000 });
            expect(await card.getAttribute('title')).not.toMatch(entry.gone);
            await card.getByRole('link').first().click();
            await expect(heading(page)).toBeVisible({ timeout: 30_000 });
            await expect(heading(page)).toContainText(entry.shown);
            await expect(heading(page)).not.toContainText(entry.gone);
            if (entry === cases[0]) {
                await page.screenshot({
                    path: test.info().outputPath('fiche-depuis-accueil.png'),
                });
            }
            await page.goBack();
            await page.waitForURL(/\/workspace\/dashboard$/);
        }
    } finally {
        await closeElectronApp(app);
    }
});
