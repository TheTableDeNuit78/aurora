import type { Locator, Page } from '@playwright/test';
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
// Aurora, 21 Nov 2026 (Hugo, 18:08: « vous terminez à 100% l'accueil, film,
// série et direct »). Seen in the app at 18:57: the sheets read « FR - Un bon
// avocat (2026) » and « FR - Wild Cards (CA) (2024) ». The old Aurora's sheet
// wrote the name without the provider's language tag and framed that language
// in its first chip, `.chipLangue` (MovieDetailPage.tsx:448-458; the series
// sheet, fiche-serie.md:17-21): the strong line colour for its border, bold,
// 0.04em apart, and a tooltip. The `langues` portal heads two films and two
// series « FR - ».
// ---------------------------------------------------------------------------

function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

async function openFrenchTitle(page: Page, tab: string): Promise<void> {
    await page.getByTestId(tab).click();
    const french = page
        .locator('app-grid-list mat-card')
        .filter({
            has: page.locator('[data-test-id="grid-card-language"]', {
                hasText: /^FR$/,
            }),
        })
        .first();
    await expect(french).toBeVisible({ timeout: 30_000 });
    await french.click();
    await expect(
        page.locator('app-content-hero .details__heading')
    ).toBeVisible({ timeout: 20_000 });
    await page.mouse.move(1, 1);
}

async function expectLanguageChip(page: Page, hint: string): Promise<void> {
    // The title without « FR - », the year still beside it.
    const heading = page.locator('app-content-hero .details__heading');
    await expect(heading).toHaveText(/\S/);
    await expect(heading).not.toHaveText(/(^|\s)(FR|DE) - /);

    // The language first among the chips, as the old `.chipLangue`.
    const chips = page.locator('app-content-hero .details__tags app-meta-chip');
    const language = page.getByTestId('detail-language');
    await expect(chips.first()).toHaveAttribute(
        'data-test-id',
        'detail-language'
    );
    await expect(language).toHaveText('FR');
    await expect(language).toHaveAttribute('title', hint);
    expect(await css(language, 'border-top')).toBe('1px solid rgb(58, 58, 71)');
    expect(await css(language, 'font-weight')).toBe('700');
    expect(await css(language, 'letter-spacing')).toBe('0.48px');
    expect(await css(language, 'font-size')).toBe('12px');
    expect(await css(language, 'padding')).toBe('3px 10px');
    expect(await css(language, 'background-color')).toBe('rgb(26, 26, 34)');
    // The chips after it keep the plain `.chip`.
    expect(await css(chips.nth(1), 'font-weight')).toBe('400');
    expect(await css(chips.nth(1), 'border-top')).toBe(
        '1px solid rgb(36, 36, 46)'
    );
}

test('@electron @aurora a sheet writes its title without « FR - » and frames the language first', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            username: 'langues',
            password: 'langues',
        });
        await waitForXtreamWorkspaceReady(page);

        await openFrenchTitle(page, 'bar-tab-movies');
        await expectLanguageChip(
            page,
            'The language your provider gives this movie'
        );

        await openFrenchTitle(page, 'bar-tab-series');
        await expectLanguageChip(
            page,
            'The language your provider gives this series'
        );
    } finally {
        await closeElectronApp(app);
    }
});
