import type { Locator } from '@playwright/test';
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
// « Masquer ceux qui ne répondent pas » on Series (C103 A, Hugo, 21 Nov 2026
// at 21:21: « faudrait masque ceux qui ne repond pas pour film serie et
// direct »). Each series page opened asks its provider for the first episode
// of the season it shows; the `muted` portal answers every episode 200
// without a byte. Two pages opened: their cards fade (0.72), the button
// appears before « Sans doublons » with the count, and on, it hides those
// two. The verdict is kept under the series' id, so it is the series' card
// that fades — and Films, where no page was opened, stays as it was.
// ---------------------------------------------------------------------------

/** How many series the app has listed as muted, all accounts together. */
const mutedSeriesListed = () =>
    Object.keys(localStorage)
        .filter(
            (key) =>
                key.startsWith('aurora-muted-titles-') &&
                key.endsWith('-series')
        )
        .map(
            (key) =>
                (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[])
                    .length
        )
        .reduce((sum, length) => sum + length, 0);

/** The titles of the cards shown, in order. */
const cardTitles = (cards: Locator) =>
    cards.evaluateAll((shown) =>
        shown.map((card) => card.getAttribute('title') ?? '')
    );

test.describe('Aurora: « Masquer ceux qui ne répondent pas » in the Series toolbar', () => {
    test('lists the series pages whose episode answered without a byte, fades their cards, and hides them on demand', async ({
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
            // The workspace opens on Films, six cards too: « toHaveCount(6) »
            // passed on them, and the first « series » read was a film (the
            // run of 14 Dec 2026 at 04:19). The Series grid is the one whose
            // cards no longer carry a film's title (the mock portal names
            // films « song: words » and series by a catch phrase).
            const filmTitles = await cardTitles(cards);
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/, { timeout: 30_000 });
            await expect(cards).toHaveCount(6, { timeout: 30_000 });
            await expect
                .poll(
                    async () =>
                        (await cardTitles(cards)).filter((title) =>
                            filmTitles.includes(title)
                        ),
                    { timeout: 30_000 }
                )
                .toEqual([]);
            // No series page opened yet: no button, no faded card.
            await expect(muted).toHaveCount(0);
            await expect(faded).toHaveCount(0);

            // Two series pages opened, each left once its provider answered.
            const openedNames: string[] = [];
            for (const opened of [1, 2]) {
                const card = cards.nth(opened - 1);
                openedNames.push((await card.getAttribute('title')) ?? '');
                await card.click();
                await expect
                    .poll(() => page.evaluate(mutedSeriesListed), {
                        timeout: 30_000,
                    })
                    .toBe(opened);
                await page.goBack();
                await expect(cards).toHaveCount(6, { timeout: 30_000 });
            }

            // The two opened series are the faded ones.
            await expect(faded).toHaveCount(2);
            expect(openedNames.every((name) => name !== '')).toBe(true);
            expect(
                (
                    await faded.evaluateAll((shown) =>
                        shown.map((card) => card.getAttribute('title') ?? '')
                    )
                ).sort()
            ).toEqual([...openedNames].sort());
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
                path: test.info().outputPath('series-muettes-masquees.png'),
            });

            // Films: no film page opened, neither the button nor a faded card.
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(6, { timeout: 30_000 });
            await expect(muted).toHaveCount(0);
            await expect(faded).toHaveCount(0);

            // Back on Series: still hidden; off, both are back, faded.
            await page.getByTestId('bar-tab-series').click();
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
