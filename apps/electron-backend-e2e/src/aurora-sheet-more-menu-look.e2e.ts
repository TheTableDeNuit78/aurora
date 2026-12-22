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

// 4.2 (Hugo, 24 Nov 2026 at 20:23: « faudrait faire par série […] commence
// par la série 1 »): the list of a sheet's « ⋯ » was still IPTVnator's — 260
// px, #1a1a22, radius 10, a lighter shadow, 18 px grey icons, opening under
// the button's right edge, 6 px lower. The old sheet's list
// (`.ctxMenu.menuActionsListe`, styles.css:4813-4822 and 7166-7204;
// notes/ecrans-ancien/fiche-film.md:98-109, fiche-serie.md:328-332): 200 px
// at least, #15151c, its #24242e line, radius 9, `0 18px 50px rgba(0,0,0,.6)`,
// 4 px inside, rising 6 px in 130 ms, under the button's left edge, 4 px
// lower; a row 9 px between its 15 px icon and its 13 px words, radius 9,
// 35.5 px high, the icon the colour of its words, the hover #24242e.
// `marketing` keeps the mock's own catalogue.

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

async function openSheet(
    page: Page,
    tab: 'movies' | 'series',
    title: string
): Promise<void> {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await expect(page).toHaveURL(tab === 'movies' ? /\/vod/ : /\/series/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: title })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(title, {
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
}

for (const sheet of [
    { tab: 'movies', title: 'Black Harbor', trigger: 'vod-more-menu' },
    {
        tab: 'series',
        title: 'Skyline Sentinels',
        trigger: 'series-more-menu',
    },
] as const) {
    test(`@electron @aurora ${sheet.tab}: the « ⋯ » list is the old sheet's`, async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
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
            await openSheet(page, sheet.tab, sheet.title);

            // `getByTestId` reads `data-test-id` here: the trigger carries
            // `data-testid`, the list `data-test-id`.
            const trigger = page.locator(`[data-testid="${sheet.trigger}"]`);
            await expect(trigger).toBeVisible({ timeout: 20_000 });
            await trigger.click();
            const panel = page.locator('[data-test-id="vod-more-menu"]');
            await expect(panel).toBeVisible();

            // It rises in: 130 ms, the old easing; read once it has landed.
            expect(await css(panel, 'animation-name')).toContain(
                'vod-more-menu-rise'
            );
            expect(await css(panel, 'animation-duration')).toBe('0.13s');
            expect(await css(panel, 'animation-timing-function')).toBe(
                'cubic-bezier(0.2, 0.7, 0.3, 1)'
            );
            await expect.poll(() => css(panel, 'opacity')).toBe('1');
            await expect.poll(() => css(panel, 'transform')).toBe('none');

            // The frame.
            expect(await css(panel, 'min-width')).toBe('200px');
            expect(await css(panel, 'padding')).toBe('4px');
            expect(await css(panel, 'border-top')).toBe(
                '1px solid rgb(36, 36, 46)'
            );
            expect(await css(panel, 'border-top-left-radius')).toBe('9px');
            expect(await css(panel, 'background-color')).toBe(
                'rgb(21, 21, 28)'
            );
            expect(await css(panel, 'box-shadow')).toBe(
                'rgba(0, 0, 0, 0.6) 0px 18px 50px 0px'
            );

            // Its place: left edges aligned, 4 px under the button — or 4 px
            // over it when it does not fit under it, the old
            // `position-try-fallbacks: flip-block, …` (`.ctxMenu
            // .menuActionsListe`, styles.css:4813-4822, the line 4820; the
            // series' « ⋯ » sits low on a 900 px window). The overlay keeps
            // 18 px to the edge.
            const triggerBox = await box(trigger);
            const panelBox = await box(panel);
            expect(panelBox.x).toBeCloseTo(triggerBox.x, 0);
            const triggerFoot = triggerBox.y + triggerBox.height;
            const below = panelBox.y >= triggerFoot;
            expect(
                below
                    ? panelBox.y - triggerFoot
                    : triggerBox.y - (panelBox.y + panelBox.height)
            ).toBeCloseTo(4, 0);
            const room = 900 - 18 - (triggerFoot + 4);
            if (Math.abs(panelBox.height - room) > 2) {
                expect(below).toBe(panelBox.height < room);
            }

            // A row, and its icon in the colour of its words.
            const row = panel
                .locator('.more-menu__item:not([disabled])')
                .filter({ has: page.locator('.more-menu__icon') })
                .first();
            await expect(row).toBeVisible();
            expect(await css(row, 'gap')).toBe('9px');
            expect(await css(row, 'padding')).toBe('8px 10px');
            expect(await css(row, 'border-top-left-radius')).toBe('9px');
            expect(await css(row, 'font-size')).toBe('13px');
            expect(await css(row, 'color')).toBe('rgb(238, 238, 242)');
            expect((await box(row)).height).toBeCloseTo(35.5, 0);
            const icon = row.locator('.more-menu__icon');
            expect((await box(icon)).width).toBeCloseTo(15, 0);
            expect(await css(icon, 'color')).toBe('rgb(238, 238, 242)');

            await row.hover();
            await expect
                .poll(() => css(row, 'background-color'))
                .toBe('rgb(36, 36, 46)');

            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
        } finally {
            await closeElectronApp(app);
        }
    });
}
