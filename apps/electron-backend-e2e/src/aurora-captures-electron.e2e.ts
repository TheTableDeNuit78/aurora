import type { Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// Aurora's screens, captured in the real app to lay them beside the old
// Aurora's (Hugo, 17 Nov 2026: "Un écran n'est fini qu'une fois sa capture
// posée à côté de sa référence"). A tool, not a check: it only runs when
// AURORA_CAPTURES_ELECTRON names the folder the pictures go to.
// ---------------------------------------------------------------------------

const folder = process.env['AURORA_CAPTURES_ELECTRON'] ?? '';

/** Hugo's capture of the old home page (notes/audit-ecrans-1250/ancien/
 * 125142.png): 2559 × 1398, the window's 23px title bar off. Same size, so
 * the two lay over each other pixel for pixel. */
const oldAuroraWindow = { width: 2559, height: 1375 };

async function settle(page: Page) {
    await page.mouse.move(1, 1);
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );
    await page.waitForTimeout(600);
}

async function capture(page: Page, name: string) {
    // The settings' "saved" message (2 s) must not sit on the picture.
    await expect(page.locator('.mat-mdc-snack-bar-container')).toHaveCount(0, {
        timeout: 15_000,
    });
    await settle(page);
    await page.screenshot({ path: join(folder, `${name}.png`) });
}

/** What the old Aurora's notes give in pixels (notes/ecrans-ancien), read
 * back from the real page: font size and weight, box size, colours. */
const measured = {
    title: '.hero__title',
    eyebrow: '.hero__eyebrow',
    reason: '.hero__reason',
    primary: '.hero__button--primary',
    secondary: '.hero__button--secondary',
    pause: '.hero__pause',
    thumbnail: '.hero__vignette',
    thumbnailName: '.hero__nom',
    poster: '.hero__poster',
    posterImage: '.hero__poster-image',
    hero: '[data-test-id="dashboard-hero"]',
    railTitle: '.rail__title',
    seeAll: '.rail__see-all',
    card: '.rail__card',
    cardTitle: '.rail__card-title',
    cardSubtitle: '.rail__card-subtitle',
    track: '.rail__track',
};

function measure(page: Page, blocks: Record<string, string> = measured) {
    return page.evaluate((selectors) => {
        const out: Record<string, unknown> = {};
        for (const [name, selector] of Object.entries(selectors)) {
            const element = Array.from(
                document.querySelectorAll<HTMLElement>(selector)
            ).find((candidate) => candidate.getClientRects().length > 0);
            if (!element) {
                out[name] = null;
                continue;
            }
            const box = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            out[name] = {
                text: element.innerText.slice(0, 60),
                x: Math.round(box.x * 10) / 10,
                y: Math.round(box.y * 10) / 10,
                width: Math.round(box.width * 10) / 10,
                height: Math.round(box.height * 10) / 10,
                fontSize: style.fontSize,
                fontWeight: style.fontWeight,
                lineHeight: style.lineHeight,
                color: style.color,
                background: style.backgroundColor,
                radius: style.borderRadius,
                padding: style.padding,
                gap: style.gap,
                margin: style.margin,
                border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
                shadow: style.boxShadow,
                letterSpacing: style.letterSpacing,
            };
        }
        return out;
    }, blocks);
}

/** A movie's sheet, read back block by block to lay beside the old one
 * rendered from its own code and stylesheet (notes/fenetre-5-fiche-film/
 * reference/mesures-reference.json). Both IPTVnator's class names and
 * Aurora's are listed: the ones not on the page read null. */
const measuredDetail = {
    hero: 'app-content-hero .hero',
    backdrop: '.hero__backdrop',
    head: '.hero__content',
    poster: 'app-content-hero .poster',
    posterImage: '.poster__image',
    eyebrow: '.details__kind',
    // The title's whole line (« Black Harbor (2026) »); the h1 inside it.
    titleLine: '.details__heading',
    title: '.details__title',
    year: '.details__year',
    tags: '.details__tags',
    chip: '.details__tags app-meta-chip, .details__tags .meta-chip',
    description: '.details__description',
    credits: '.details__credits',
    creditLine: '.details__credits .credits__line, .details__credit',
    meta: '.details__meta',
    actions: '.action-buttons',
    play: '.action-buttons app-detail-action-button button, .action-buttons .detail-action',
    iconButton: '.action-buttons app-detail-icon-button button',
    similarTitle:
        'app-similar-rail h2, app-similar-rail .detail-section-header',
    similarCard: 'app-similar-rail .similar-card, app-similar-rail button',
    similarPoster: 'app-similar-rail img',
};

async function scrollAll(page: Page, top: number) {
    await page.evaluate((y) => {
        for (const box of Array.from(
            document.querySelectorAll<HTMLElement>('*')
        )) {
            if (
                box.scrollHeight > box.clientHeight + 4 &&
                /(auto|scroll)/.test(getComputedStyle(box).overflowY)
            ) {
                box.scrollTo({ top: y, behavior: 'instant' });
            }
        }
    }, top);
}

async function captureHome(page: Page, prefix: string) {
    await goToDashboard(page);
    await expect(page.getByTestId('dashboard-hero')).toBeVisible({
        timeout: 20_000,
    });
    await page
        .locator('.workspace-content')
        .evaluate((content) =>
            content.scrollTo({ top: 0, behavior: 'instant' })
        );
    await capture(page, `${prefix}-haut`);
    writeFileSync(
        join(folder, `${prefix}-mesures.json`),
        JSON.stringify(await measure(page), null, 2)
    );
    await page
        .locator('.workspace-content')
        .evaluate((content) =>
            content.scrollTo({ top: 640, behavior: 'instant' })
        );
    await capture(page, `${prefix}-defile`);
    await page
        .locator('.workspace-content')
        .evaluate((content) =>
            content.scrollTo({ top: 0, behavior: 'instant' })
        );
}

test.describe('Aurora screen captures', () => {
    test.skip(!folder, 'AURORA_CAPTURES_ELECTRON is not set');

    test('captures the home page in the Aurora and light themes', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize(oldAuroraWindow);
            // `nouveautes` dates its series in seconds, as real panels do,
            // so « Nouvelles séries » fills like « Nouveautés » (C48 A).
            await addXtreamPortal(page, {
                username: 'nouveautes',
                password: 'nouveautes',
            });
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs) and the
            // add-account helpers read English labels; Hugo sees Aurora in
            // French (C33 A), so switch the way he would, in Settings.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await captureHome(page, 'accueil-aurora');

            // Aurora is the only theme (C99 A, Hugo, 20 Nov 2026 at 20:49):
            // no setting turns the app light any more, so the light palette,
            // still in the styles, is put on the page for this capture only.
            await page.evaluate(() => {
                document.body.dataset['appTheme'] = 'light';
                document.body.classList.remove('dark-theme');
                document.body.classList.add('light-theme');
            });
            await expect(page.locator('body')).toHaveAttribute(
                'data-app-theme',
                'light'
            );
            await captureHome(page, 'accueil-clair');

            await page.setViewportSize({ width: 1280, height: 800 });
            await capture(page, 'accueil-clair-1280');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('captures the movies page', async ({ dataDir, request }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            // Hugo's capture of the old Films page (notes/audit-ecrans-1250/
            // ancien/125202.png): 2557 × 1393, less the 23px title bar.
            await page.setViewportSize({ width: 2557, height: 1370 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            // The catalogue and its pictures come from the mock: let them land.
            await page.waitForTimeout(5_000);
            await capture(page, 'films-aurora-haut');
            for (const [top, name] of [
                [640, 'films-aurora-defile'],
                [1100, 'films-aurora-grille'],
            ] as const) {
                await scrollAll(page, top);
                await capture(page, name);
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    test('captures a movie sheet', async ({ dataDir, request }) => {
        test.setTimeout(180_000);
        // `marketing` keeps fixed dates and the mock's own artwork: its
        // first movie is « Black Harbor », the film of the old sheet's render.
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            // The render of the old sheet and the web captures: 1600 × 900.
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
            });
            await waitForXtreamWorkspaceReady(page);
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            await expect(
                page.locator('app-portal-detail-shell').first()
            ).toBeVisible({ timeout: 20_000 });
            await expect(page.locator('.details__title').first()).toBeVisible({
                timeout: 20_000,
            });
            // The backdrop, the poster and the similar titles' artwork.
            await page.waitForTimeout(3_000);
            await scrollAll(page, 0);
            await capture(page, 'fiche-film-haut');
            writeFileSync(
                join(folder, 'fiche-film-mesures.json'),
                JSON.stringify(await measure(page, measuredDetail), null, 2)
            );
            await scrollAll(page, 420);
            await capture(page, 'fiche-film-defile');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('captures a series sheet', async ({ dataDir, request }) => {
        test.setTimeout(180_000);
        // « Skyline Sentinels », the series of the old sheet's render
        // (notes/fenetre-5-fiche-serie/reference/rendre-serie.cjs).
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
            });
            await waitForXtreamWorkspaceReady(page);
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .filter({ hasText: 'Skyline Sentinels' })
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            await expect(page.locator('.details__title').first()).toContainText(
                'Skyline Sentinels',
                { timeout: 20_000 }
            );
            await expect(page.locator('app-episode-item').first()).toBeVisible({
                timeout: 20_000,
            });
            // The backdrop, the poster and the episodes' stills.
            await page.waitForTimeout(3_000);
            await scrollAll(page, 0);
            await capture(page, 'fiche-serie-haut');
            writeFileSync(
                join(folder, 'fiche-serie-mesures.json'),
                JSON.stringify(
                    await measure(page, {
                        ...measuredDetail,
                        seasonTabs: 'app-season-tabs',
                        seasonTab:
                            'app-season-tabs button, app-season-tabs [role="tab"]',
                        episodes: 'app-season-container',
                        episodeRow: 'app-episode-item',
                        episodeThumb: '.episode-item__thumb',
                    }),
                    null,
                    2
                )
            );
            await scrollAll(page, 420);
            await capture(page, 'fiche-serie-defile');
        } finally {
            await closeElectronApp(app);
        }
    });
});
