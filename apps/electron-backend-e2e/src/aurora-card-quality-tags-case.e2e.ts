import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// D1 (Aurora, 18 Nov 2026 at 14:06): "FR - The Prosecutor (2024) vostfr" had
// no tag on its poster — 10 titles of Hugo's catalogue end so. The tags that
// are never words read in any case; those that can be words ("hd", "multi")
// stay capitals only. The `casse` portal closes its films with " vostfr",
// " 4k hdr", " hd multi", and nothing.
// ---------------------------------------------------------------------------

test.describe('Aurora: quality tags written small on the Films posters', () => {
    test('tags « vostfr » and « 4k hdr », not « hd multi »', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            const cards = page.locator(
                'app-grid-list.category-content-grid--showcase mat-card'
            );
            await expect(cards).toHaveCount(4, { timeout: 30_000 });

            // A card is found by the title written under its poster: its tags
            // come after the title in the page (20 Nov 2026), so the card's
            // whole text no longer ends with the title's closing words.
            const titled = (words: RegExp) =>
                page.locator('.title', { hasText: words });
            const cardTitled = (words: RegExp) =>
                cards.filter({ has: titled(words) });
            // Each closing exists on exactly one card: a missing tag is then
            // the card's, not a filter that found nothing.
            for (const words of [
                / vostfr\s*$/,
                / 4k hdr\s*$/,
                / hd multi\s*$/,
            ]) {
                await expect(cardTitled(words)).toHaveCount(1);
            }
            const tagsOf = (words: RegExp) =>
                cardTitled(words).locator(
                    '[data-test-id="grid-card-tags"] .grid-card-tag'
                );
            await expect(tagsOf(/ vostfr\s*$/)).toHaveText(['VOSTFR']);
            await expect(tagsOf(/ 4k hdr\s*$/)).toHaveText(['4K', 'HDR']);
            await expect(tagsOf(/ hd multi\s*$/)).toHaveCount(0);
            await expect(
                cards
                    .filter({
                        hasNot: titled(/ (vostfr|4k hdr|hd multi)\s*$/),
                    })
                    .locator('[data-test-id="grid-card-tags"]')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
