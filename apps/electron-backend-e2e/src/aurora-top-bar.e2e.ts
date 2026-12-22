import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openOldAddress,
    test,
} from './electron-test-fixtures';
import type { Page } from '@playwright/test';
import { openBarMore } from './workspace-bar.helpers';

/**
 * The narrowest desktop bar: at 640 px it turns mobile
 * (workspace-shell.component.scss). Without an account its five tabs need
 * about 690 px, so here « ⋯ » holds some of them.
 */
const NARROW_DESKTOP = 641;

/**
 * R3c (C205 b, C215 a; Hugo, 29 Nov 2026 at 20:48: « c'est la bibliothèque
 * qu'on supprime. Je veux le supprimer complètement […] je veux pas qu'on
 * retombe sur l'écran bibliothèque »): the desktop bar has no « Bibliothèque »
 * tab, wide or narrow — the tabs it cannot fit, « ⋯ » shows, so « ⋯ » has none
 * either —, and the page's old address opens « Sur le disque », the bar on
 * « Téléchargements ».
 */
test('@electron @downloads no « Bibliothèque » tab is left, and its old address opens « Sur le disque »', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const tabs = page.locator('nav.rail-scroller a.bar-tab');
    const panel = page.locator('#rail-more-panel');
    const library = /\bLibrary\b|Bibliothèque/;
    try {
        // 900 px: the window's minWidth (app.ts). 641 px (emulated, as
        // workspace-visual-consistency does): the narrowest desktop bar (at
        // 640 it turns mobile), where tabs overflow for sure — since
        // « Comptes » stays pinned and « Playlists M3U » lives under « ⋯ »
        // (3B-COMPTES-VISIBLE), a profile without account fits its five tabs
        // at 900.
        for (const width of [1600, 900, NARROW_DESKTOP]) {
            if (width === NARROW_DESKTOP) {
                await page.setViewportSize({ width, height: 900 });
            } else {
                await app.electronApp.evaluate(({ BrowserWindow }, w) => {
                    BrowserWindow.getAllWindows()[0].setSize(w, 900);
                }, width);
            }
            await tabs.first().waitFor({ state: 'visible' });
            // The desktop tabs are drawn: « Téléchargements » is there.
            await expect(
                page.locator(
                    'nav.rail-scroller a.bar-tab[data-rail-key="downloads"]'
                )
            ).toHaveCount(1);
            const keys = await tabs.evaluateAll((links) =>
                links.map((link) => link.getAttribute('data-rail-key'))
            );
            expect(keys, `bar at ${width} px`).not.toContain('library');
            await expect(tabs.filter({ hasText: library })).toHaveCount(0);

            await openBarMore(page);
            if (width === NARROW_DESKTOP) {
                // Narrow, « ⋯ » does hold the tabs the bar cannot fit.
                await expect
                    .poll(() => panel.locator('a.rail-more-link').count())
                    .toBeGreaterThan(0);
            }
            await expect(panel).not.toContainText(library);
            await expect(panel.locator('a[href*="view=library"]')).toHaveCount(
                0
            );
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
        }

        await page.setViewportSize({ width: 1600, height: 900 });
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].setSize(1600, 900);
        });
        await openOldAddress(page, '/workspace/downloads?view=library');
        await expect(
            page.locator('[data-test-id="downloads-disk"]')
        ).toBeVisible();
        await expect(
            page.locator('[data-test-id="downloads-tab-disk"]')
        ).toHaveAttribute('aria-selected', 'true');
        await expect(
            page.locator('nav.rail-scroller a.bar-tab[aria-current="page"]')
        ).toHaveAttribute('data-rail-key', 'downloads');
        await expect(page.getByRole('heading', { name: library })).toHaveCount(
            0
        );
    } finally {
        await closeElectronApp(app);
    }
});

/** What has the keyboard focus: its tag, and its test id when it has one. */
const focusedOf = (page: Page) =>
    page.evaluate(() => {
        const active = document.activeElement;
        if (!active) return 'none';
        const id = active.getAttribute('data-test-id');
        return `${active.tagName.toLowerCase()}${id ? `[${id}]` : ''}`;
    });

/**
 * 3B-PETITES-CHOSES, the focus after « ⋯ » (seen by the 5 on 29 Nov 2026 at
 * 09:16: « focus":"body" » once « Plus » closed, so the keyboard needed one
 * more Tab to come back): closed by Escape, after a screen is chosen from it,
 * or after its keyboard list is shut, the focus is never left on the page's
 * body.
 */
test('@electron the keyboard focus is never dropped on the body when « ⋯ » closes', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const more = page.locator('[data-test-id="rail-more"]');
    const panel = page.locator('#rail-more-panel');
    try {
        // The narrowest desktop bar, where « ⋯ » holds screens (at 900 px a
        // profile without account fits them all since 3B-COMPTES-VISIBLE).
        await page.setViewportSize({ width: NARROW_DESKTOP, height: 900 });
        await more.waitFor({ state: 'visible' });

        // 1. Opened and closed from the keyboard: back on « ⋯ ».
        await more.focus();
        await page.keyboard.press('Enter');
        await expect(panel).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        expect(await focusedOf(page), 'after Escape').toBe('button[rail-more]');

        // 2. A screen chosen with Enter: the page changes, the focus stays
        //    somewhere the keyboard can go on from.
        await page.keyboard.press('Enter');
        await expect(panel).toBeVisible();
        const link = panel.locator('a.rail-more-link').first();
        await expect(link).toBeVisible();
        const before = page.url();
        await link.focus();
        await page.keyboard.press('Enter');
        await expect(panel).toBeHidden();
        await expect.poll(() => page.url()).not.toBe(before);
        await page.waitForTimeout(500);
        const afterScreen = await focusedOf(page);
        console.log(`focus after a screen from « ⋯ »: ${afterScreen}`);
        expect(afterScreen, 'after a screen chosen from « ⋯ »').not.toBe(
            'body'
        );

        // 3. The keyboard list opened from « ⋯ », then shut with Escape.
        await more.focus();
        await page.keyboard.press('Enter');
        await expect(panel).toBeVisible();
        await panel.locator('button.rail-more-link').last().click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await page.waitForTimeout(300);
        const afterList = await focusedOf(page);
        console.log(`focus after the keyboard list: ${afterList}`);
        expect(afterList, 'after the keyboard list').not.toBe('body');
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * One animation frame: ms since the recording began, the menu open, the
 * tooltip's opacity (null: no tooltip) and its visibility.
 */
type MoreFrame = [number, boolean, string | null, string | null];

/** A frame draws the tooltip when it is there, visible and not transparent. */
const drawsTooltip = ([, , opacity, visibility]: MoreFrame): boolean =>
    opacity !== null && Number(opacity) > 0 && visibility !== 'hidden';

/**
 * R3-bulle-plus (seen on the case captures of 30 Nov 2026 at 01:10, wide and
 * narrow): the « ⋯ » button's tooltip, « Les autres écrans », was drawn under
 * its open menu. From the frame the menu opens until it closes, no frame
 * draws the tooltip.
 */
test('@electron the « ⋯ » tooltip is never drawn while its menu is open', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const more = page.locator('[data-test-id="rail-more"]');
    const panel = page.locator('#rail-more-panel');
    const tooltip = page.locator('.mat-mdc-tooltip', {
        hasText: 'Other screens',
    });
    try {
        for (const width of [1600, 900]) {
            await app.electronApp.evaluate(({ BrowserWindow }, w) => {
                BrowserWindow.getAllWindows()[0].setSize(w, 900);
            }, width);
            await page.mouse.move(5, 450);
            await expect(tooltip).toHaveCount(0);
            // Hovered, the button names what it opens.
            await more.hover();
            await expect(tooltip).toBeVisible();
            // The class the rail's stylesheet hides under the open menu.
            await expect(tooltip).toHaveClass(/\brail-more-tip\b/);

            await page.evaluate(() => {
                const frames: MoreFrame[] = [];
                (window as unknown as { moreFrames: MoreFrame[] }).moreFrames =
                    frames;
                const start = performance.now();
                const tick = () => {
                    const open =
                        document
                            .querySelector('#rail-more-panel')
                            ?.matches(':popover-open') ?? false;
                    const tip = document.querySelector('.mat-mdc-tooltip');
                    const style = tip ? getComputedStyle(tip) : null;
                    frames.push([
                        Math.round(performance.now() - start),
                        open,
                        style ? style.opacity : null,
                        style ? style.visibility : null,
                    ]);
                    if (performance.now() - start < 1200) {
                        requestAnimationFrame(tick);
                    }
                };
                requestAnimationFrame(tick);
            });
            await more.click();
            await panel.waitFor({ state: 'visible' });
            await page.waitForTimeout(1400);
            const frames = await page.evaluate(
                () =>
                    (window as unknown as { moreFrames: MoreFrame[] })
                        .moreFrames
            );
            console.log(
                `R3-bulle-plus ${width} px: ${frames.length} frames, with a tooltip: ${JSON.stringify(
                    frames.filter(([, , opacity]) => opacity !== null)
                )}`
            );
            expect(
                frames.some(([, open]) => open),
                `${width} px`
            ).toBe(true);
            expect(
                frames.filter((frame) => frame[1] && drawsTooltip(frame)),
                `${width} px: frames drawing the tooltip under the open menu`
            ).toEqual([]);

            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
        }
    } finally {
        await closeElectronApp(app);
    }
});
