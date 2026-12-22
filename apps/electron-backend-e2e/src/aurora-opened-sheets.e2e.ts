import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): « NOUVEAU » keeps its two
// weeks, and leaves a title as soon as its sheet is opened, per account,
// kept from one launch to the next — the other half of the old Aurora's
// D1186 (watched.ts:183-239), on IPTVnator's grid. The `nouveau` account
// dates its 6 films and 6 series these last hours, newest first.
// ---------------------------------------------------------------------------

test.describe('Aurora: « NOUVEAU » leaves a title once its sheet is opened (idée 22)', () => {
    test('drops the badge of an opened film and series, the others keep theirs, even after a restart', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        let app = await launchElectronApp(dataDir);
        let page = app.mainWindow;
        const cards = () =>
            page.locator(
                'app-grid-list.category-content-grid--showcase mat-card'
            );
        const badges = () =>
            cards().evaluateAll((all) =>
                all.map(
                    (card) =>
                        card.querySelector('[data-test-id="grid-card-new"]') !==
                        null
                )
            );
        const all = [true, true, true, true, true, true];
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'nouveau',
                password: 'nouveau',
            });
            await waitForXtreamWorkspaceReady(page);

            // Films: every card new, until the second one's sheet is opened.
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            await expect.poll(badges).toEqual(all);
            const film = (await cards().nth(1).getAttribute('title')) ?? '';
            expect(film).not.toBe('');
            await cards().nth(1).click();
            await expect(page).toHaveURL(/\/vod\/[^/?#]+\/\d+(?:[?#]|$)/);
            await page.goBack();
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            await expect
                .poll(badges)
                .toEqual([true, false, true, true, true, true]);
            await page.screenshot({
                path: test.info().outputPath('films-nouveau-fiche-ouverte.png'),
            });

            // Series keeps its own list: all new, until the first is opened.
            await page.getByTestId('bar-tab-series').click();
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            await expect.poll(badges).toEqual(all);
            await cards().first().click();
            await expect(page).toHaveURL(/\/series\/[^/?#]+\/\d+(?:[?#]|$)/);
            await page.goBack();
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            await expect
                .poll(badges)
                .toEqual([false, true, true, true, true, true]);

            // A restart keeps what was opened.
            app = await restartElectronApp(app, dataDir);
            page = app.mainWindow;
            await openActiveAccount(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            expect(await cards().nth(1).getAttribute('title')).toBe(film);
            await expect
                .poll(badges)
                .toEqual([true, false, true, true, true, true]);
            await page.getByTestId('bar-tab-series').click();
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            await expect
                .poll(badges)
                .toEqual([false, true, true, true, true, true]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
