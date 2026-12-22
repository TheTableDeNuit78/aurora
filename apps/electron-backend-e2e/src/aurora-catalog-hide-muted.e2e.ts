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
// The old Films toolbar's « Masquer ceux qui ne répondent pas (N) » (C72 A,
// Hugo, 18 Nov 2026 at 20:05; notes/ecrans-ancien/films.md § 2.2). Each film
// page opened asks its provider for 4 KB; the `muted` portal answers every
// film 200 without a byte. Two pages opened: their cards fade (0.72), the
// button appears before « Sans doublons » with the count, and on, it hides
// those two; Series never shows it.
// ---------------------------------------------------------------------------

/** How many films the app has listed as muted, all accounts together. */
const mutedListed = () =>
    Object.keys(localStorage)
        .filter((key) => key.startsWith('aurora-muted-titles-'))
        .map(
            (key) =>
                (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[])
                    .length
        )
        .reduce((sum, length) => sum + length, 0);

test.describe('Aurora: « Masquer ceux qui ne répondent pas » in the Films toolbar', () => {
    test('lists the film pages that answered without a byte, fades their cards, and hides them on demand', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const grid = page.locator(
            'app-grid-list.category-content-grid--showcase'
        );
        const cards = grid.locator('mat-card');
        const faded = grid.locator('mat-card.grid-card--muted');
        const muted = page.getByTestId('catalog-hide-muted');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'muted',
                password: 'muted',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(6, { timeout: 30_000 });
            // No film page opened yet: no button, no faded card.
            await expect(muted).toHaveCount(0);
            await expect(faded).toHaveCount(0);

            // Two film pages opened, each left once its provider answered.
            for (const opened of [1, 2]) {
                await cards.nth(opened - 1).click();
                await expect
                    .poll(() => page.evaluate(mutedListed), { timeout: 30_000 })
                    .toBe(opened);
                await page.goBack();
                await expect(cards).toHaveCount(6, { timeout: 30_000 });
            }

            await expect(faded).toHaveCount(2);
            expect(
                await faded
                    .first()
                    .locator('.card-thumbnail-container')
                    .evaluate((poster) => getComputedStyle(poster).opacity)
            ).toBe('0.72');
            await expect(muted).toContainText('Hide those not responding (2)');
            await expect(muted.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'warning'
            );
            await expect(muted).toHaveAttribute('aria-pressed', 'false');
            expect(
                await muted.evaluate((button) =>
                    button.nextElementSibling?.getAttribute('data-test-id')
                )
            ).toBe('catalog-merge-duplicates');

            await muted.click();
            await expect(muted).toHaveAttribute('aria-pressed', 'true');
            await expect(cards).toHaveCount(4);
            await expect(faded).toHaveCount(0);
            await expect(
                page.getByTestId('catalog-result-count')
            ).toContainText('4');
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('films-muets-masques.png'),
            });

            // Series: neither the button nor a faded card.
            await page.getByTestId('bar-tab-series').click();
            await expect(muted).toHaveCount(0);
            await expect(faded).toHaveCount(0);

            // Back on Films: still hidden; off, both are back, faded.
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });
            await muted.click();
            await expect(muted).toHaveAttribute('aria-pressed', 'false');
            await expect(cards).toHaveCount(6);
            await expect(faded).toHaveCount(2);
        } finally {
            await closeElectronApp(app);
        }
    });
});
