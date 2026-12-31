import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openOldAddress,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import type { Page } from '@playwright/test';
import { openBarMore, showM3uPlaylists } from './workspace-bar.helpers';

/**
 * The narrowest desktop bar: at 640 px it turns mobile
 * (workspace-shell.component.scss). Without an account its five tabs still
 * fit; with one, « ⋯ » holds those the bar cannot.
 */
const NARROW_DESKTOP = 641;

/** What has the keyboard focus: its tag, and its test id when it has one. */
const focusedOf = (page: Page) =>
    page.evaluate(() => {
        const active = document.activeElement;
        if (!active) return 'none';
        const id = active.getAttribute('data-test-id');
        return `${active.tagName.toLowerCase()}${id ? `[${id}]` : ''}`;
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
 * One launch for the desktop bar: before any account, then with one, whose
 * « ⋯ » is read by the mouse, by width, then by the keyboard.
 *
 * R3c (C205 b, C215 a; Hugo, 29 Nov 2026 at 20:48: « c'est la bibliothèque
 * qu'on supprime. Je veux le supprimer complètement […] je veux pas qu'on
 * retombe sur l'écran bibliothèque »): the desktop bar has no « Bibliothèque »
 * tab, wide or narrow — the tabs it cannot fit, « ⋯ » shows, so « ⋯ » has none
 * either —, and the page's old address opens « Sur le disque », the bar on
 * « Téléchargements ». Before any account « ⋯ » would be empty (the keyboard
 * list, always in it, left the app: 3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4), so
 * it is not drawn; with one, « Playlists M3U » switched on in Settings (#3309)
 * is in it, at any width.
 *
 * R3-bulle-plus (seen on the case captures of 30 Nov 2026 at 01:10, wide and
 * narrow): the « ⋯ » button's tooltip, « Les autres écrans », was drawn under
 * its open menu. From the frame the menu opens until it closes, no frame
 * draws the tooltip. With « Playlists M3U » shown: it lives under « ⋯ » at any
 * width, and an empty « ⋯ » is not drawn.
 *
 * 3B-PETITES-CHOSES, the focus after « ⋯ » (seen by the 5 on 29 Nov 2026 at
 * 09:16: « focus":"body" » once « Plus » closed, so the keyboard needed one
 * more Tab to come back): closed by Escape, or after a screen is chosen from
 * it, the focus is never left on the page's body.
 */
test('@electron @downloads no « Bibliothèque » tab is left, « ⋯ » hides its tooltip and never drops the focus, and the old address opens « Sur le disque »', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const tabs = page.locator('nav.rail-scroller a.bar-tab');
    const more = page.locator('[data-test-id="rail-more"]');
    const panel = page.locator('#rail-more-panel');
    const tooltip = page.locator('.mat-mdc-tooltip', {
        hasText: 'Other screens',
    });
    const library = /\bLibrary\b|Bibliothèque/;
    // 900 px: the window's minWidth (app.ts). 641 px: emulated, as
    // workspace-visual-consistency does.
    const resize = async (width: number) => {
        if (width === NARROW_DESKTOP) {
            await page.setViewportSize({ width, height: 900 });
        } else {
            await app.electronApp.evaluate(({ BrowserWindow }, w) => {
                BrowserWindow.getAllWindows()[0].setSize(w, 900);
            }, width);
        }
        await tabs.first().waitFor({ state: 'visible' });
    };
    const expectNoLibraryTab = async (width: number) => {
        const keys = await tabs.evaluateAll((links) =>
            links.map((link) => link.getAttribute('data-rail-key'))
        );
        expect(keys, `bar at ${width} px`).not.toContain('library');
        await expect(tabs.filter({ hasText: library })).toHaveCount(0);
    };
    try {
        await test.step('no account: every tab fits, none is « Bibliothèque », « ⋯ » is empty and not drawn', async () => {
            // The desktop tabs are drawn: « Téléchargements » is there.
            for (const width of [1600, 900]) {
                await resize(width);
                await expect(
                    page.locator(
                        'nav.rail-scroller a.bar-tab[data-rail-key="downloads"]'
                    )
                ).toHaveCount(1);
                await expectNoLibraryTab(width);
                await expect(
                    page.locator('[data-test-id="rail-more"]')
                ).toBeHidden();
                await expect(panel.locator('.rail-more-link')).toHaveCount(0);
            }
        });

        // An account, M3U shown: « ⋯ » is drawn, « Playlists M3U » in it at
        // any width.
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        await showM3uPlaylists(page);

        // The window's own widths first: once a viewport is emulated
        // (NARROW_DESKTOP, below), it stays so.
        await test.step('the « ⋯ » tooltip is never drawn while its menu is open', async () => {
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
                    (
                        window as unknown as { moreFrames: MoreFrame[] }
                    ).moreFrames = frames;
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
        });

        await test.step('with an account, no « Bibliothèque » in the bar nor under « ⋯ », which holds tabs too when narrow', async () => {
            for (const width of [1600, 900, NARROW_DESKTOP]) {
                await resize(width);
                await expectNoLibraryTab(width);
                await openBarMore(page);
                await expect
                    .poll(() => panel.locator('a.rail-more-link').count())
                    .toBeGreaterThan(width === NARROW_DESKTOP ? 1 : 0);
                await expect(panel).not.toContainText(library);
                await expect(
                    panel.locator('a[href*="view=library"]')
                ).toHaveCount(0);
                await page.keyboard.press('Escape');
                await expect(panel).toBeHidden();
            }
        });

        // Still NARROW_DESKTOP wide: « ⋯ » holds screens.
        await test.step('the keyboard focus is never dropped on the body when « ⋯ » closes', async () => {
            await page.mouse.move(5, 450);
            await expect(tooltip).toHaveCount(0);
            await more.waitFor({ state: 'visible' });

            // 1. Opened and closed from the keyboard: back on « ⋯ ».
            await more.focus();
            await page.keyboard.press('Enter');
            await expect(panel).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
            expect(await focusedOf(page), 'after Escape').toBe(
                'button[rail-more]'
            );

            // 2. A screen chosen with Enter: the page changes, the focus stays
            //    somewhere the keyboard can go on from.
            await page.keyboard.press('Enter');
            await expect(panel).toBeVisible();
            // « M3U playlists », the last one: never the page already open.
            const link = panel.locator('a.rail-more-link').last();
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
        });

        await test.step('the old address opens « Sur le disque », the bar on « Téléchargements »', async () => {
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
            await expect(
                page.getByRole('heading', { name: library })
            ).toHaveCount(0);
        });
    } finally {
        await closeElectronApp(app);
    }
});
