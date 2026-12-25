import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import type { Page } from '@playwright/test';

/** Enter in the bar's loupe with nothing typed: the account's search. */
async function openAccountSearch(page: Page): Promise<void> {
    await fillWorkspaceSearch(page, '', { submit: true });
    await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
}

// ---------------------------------------------------------------------------
// Seen by the 5 in global search on 22 Nov 2026 at 00:09: « FR - Dune
// (2021) » where Films, Series, the new titles and the sheets write « Dune
// (2021) » under a poster framed « FR ». The old search card did too
// (`MediaCard.tsx:318`, `TitreMedia avecLangue={false}`). The `pays` portal
// names its films « FR - Love Island (US) (2019) », « … (GB) (2019) »: with
// several accounts to search, the closing country stays as written (D798).
// ---------------------------------------------------------------------------

/** A wide logo, as « M6 MUSIC »: three times wider than high. */
const WIDE_LOGO =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100">' +
    '<rect width="300" height="100" fill="#c8102e"/>' +
    '<text x="150" y="68" font-size="52" font-family="sans-serif" ' +
    'text-anchor="middle" fill="#fff">M6 MUSIC</text></svg>';

test.describe('Aurora: a search result is named as Films names it', () => {
    test('writes the name without « FR - » and frames « FR » on the poster', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator(
            'app-search-results .results-grid app-content-card'
        );
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await page.route(
                (url) => /\/seed\/live-/u.test(url.pathname),
                (route) =>
                    route.fulfill({
                        contentType: 'image/svg+xml',
                        body: WIDE_LOGO,
                    })
            );
            await addXtreamPortal(page, { username: 'pays', password: 'pays' });
            await waitForXtreamWorkspaceReady(page);
            // The global search page left the app (R3, C215 a): the
            // account's own search, by the bar's loupe (C218 a).
            await openAccountSearch(page);
            await fillWorkspaceSearch(page, 'Love Island');

            const us = cards.filter({
                has: page.locator('h3', {
                    hasText: /^\s*Love Island \(US\) \(2019\)\s*$/u,
                }),
            });
            await expect(us).toHaveCount(1, { timeout: 30_000 });
            await expect(
                cards.filter({
                    has: page.locator('h3', {
                        hasText: /^\s*Love Island \(GB\) \(2019\)\s*$/u,
                    }),
                })
            ).toHaveCount(1);
            // No name keeps its language tag.
            const names = await cards.locator('h3').allInnerTexts();
            expect(names.length).toBeGreaterThanOrEqual(2);
            expect(names.filter((name) => /^\s*FR\s*-/u.test(name))).toEqual(
                []
            );

            // « FR » framed on the poster's bottom right, as on Films.
            const frame = us.getByTestId('content-card-language');
            await expect(frame).toHaveText('FR');
            await expect(frame).toHaveAttribute('aria-hidden', 'true');
            const poster = await us.locator('.thumbnail-wrapper').boundingBox();
            const framed = await frame.boundingBox();
            expect(poster).not.toBeNull();
            expect(framed).not.toBeNull();
            if (poster && framed) {
                // 6px inside the frame (the poster's border may add one).
                for (const gap of [
                    poster.x + poster.width - (framed.x + framed.width),
                    poster.y + poster.height - (framed.y + framed.height),
                ]) {
                    expect(gap).toBeGreaterThanOrEqual(5.5);
                    expect(gap).toBeLessThanOrEqual(7.5);
                }
            }
            // Its button keeps the provider's name, the shown one in it.
            await expect(
                us.locator('.content-card__activation')
            ).toHaveAttribute('aria-label', 'FR - Love Island (US) (2019)');

            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('recherche-noms-et-langue.png'),
            });
            await expect(us.locator('img.poster')).toHaveCSS(
                'object-fit',
                'cover'
            );

            // DEFAUT-LOGO-CHAINE-RECHERCHE (24 Dec 2026): a channel's logo
            // filled the 2/3 poster and was cut (« W9 » without its 9).
            await fillWorkspaceSearch(page, 'TF1');
            const channel = cards.filter({
                has: page.locator('h3', { hasText: /TF1 \(FR\)/u }),
            });
            const logo = channel.locator('img.poster');
            await expect(logo).toHaveCount(1, { timeout: 30_000 });
            await expect
                .poll(() =>
                    logo.evaluate(
                        (image: HTMLImageElement) => image.naturalWidth
                    )
                )
                .toBe(300);
            // Soft: the picture is taken even when it is cut, to compare.
            await expect.soft(logo).toHaveCSS('object-fit', 'contain');
            // The card keeps the poster's 2/3 frame, the logo inside it.
            const card = await channel
                .locator('.thumbnail-wrapper')
                .boundingBox();
            expect(card).not.toBeNull();
            if (card) {
                expect(card.height / card.width).toBeCloseTo(1.5, 1);
            }
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('recherche-logo-chaine.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
