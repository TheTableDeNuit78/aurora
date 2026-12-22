import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// The old Aurora's home page (Hugo, 17 Nov 2026: "le même truc qu'avant dans
// l'ancien projet"): the showcase runs up under the 90px top bar, which
// drops its background and blur over it and writes in white on a veil; once
// less than 144px of the showcase is left in sight, the rows scroll under a
// bar back to its 90 % page colour and 18px blur. Films opens on the same
// showcase; Direct runs under the bar too (T12-D3), the bar at rest there
// (nothing passes under it);
// every other page starts under the bar, as before.
// ---------------------------------------------------------------------------

interface BarLook {
    overContent: boolean;
    overShowcase: boolean;
    background: string;
    filter: string;
    veil: string;
    tab: string;
}

function barLook(page: Page): Promise<BarLook> {
    return page
        .locator('app-workspace-shell-rail .app-rail')
        .evaluate((bar) => {
            const style = getComputedStyle(bar);
            const tab = bar.querySelector('.bar-tab:not(.is-active)');
            return {
                overContent: bar.classList.contains('is-over-content'),
                overShowcase: bar.classList.contains('is-over-showcase'),
                background: style.backgroundColor,
                filter: style.backdropFilter,
                veil: getComputedStyle(bar, '::before').opacity,
                tab: tab ? getComputedStyle(tab).color : '',
            };
        });
}

/** The bar's look once its 220ms transitions have settled. */
async function settledBarLook(page: Page): Promise<BarLook> {
    let last = '';
    await expect
        .poll(async () => {
            const look = JSON.stringify(await barLook(page));
            const settled = look === last;
            last = look;
            return settled;
        })
        .toBe(true);
    return JSON.parse(last) as BarLook;
}

function scrollContent(page: Page, top: number): Promise<number> {
    return page.locator('.workspace-content').evaluate((content, y) => {
        content.scrollTo({ top: y, behavior: 'instant' });
        return content.scrollTop;
    }, top);
}

const overShowcase = {
    overContent: true,
    overShowcase: true,
    background: 'rgba(0, 0, 0, 0)',
    filter: 'none',
    veil: '1',
    tab: 'rgb(244, 244, 248)',
};

test.describe('Dashboard hero under the top bar', () => {
    test('runs the showcase under a see-through bar until the rows take over', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            // 440px high: the page below the showcase is then long enough
            // to scroll it out from under the bar. The Home screen lost its
            // « Sources » row (Hugo, 17 Nov 2026 at 21:13): at 600px the
            // page then ran 209px, short of the 330 this needs (measured on
            // 8dec1ce6a, 23:01); the showcase stays 450px high either way.
            await page.setViewportSize({ width: 1280, height: 440 });
            // Xtream "recently added" titles alone give the hero its slides.
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);
            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible({ timeout: 20_000 });
            await page.mouse.move(1, 1);
            // It enters as the old one (`fadeUp`: 6px lower, 220ms): measured
            // once it has arrived.
            await hero.evaluate((element) =>
                Promise.all(element.getAnimations().map((a) => a.finished))
            );

            // The showcase starts at the window's top, behind the bar; its
            // text stays below the bar.
            const bar = await page
                .locator('app-workspace-shell-rail .app-rail')
                .boundingBox();
            const box = await hero.boundingBox();
            expect(bar?.y).toBe(0);
            expect(bar?.height).toBe(90);
            expect(Math.abs(box?.y ?? 99)).toBeLessThanOrEqual(0.5);
            const slideTop = await page
                .getByTestId('dashboard-hero-slide')
                .evaluate((slide) => slide.getBoundingClientRect().top);
            expect(slideTop).toBeGreaterThanOrEqual(90);

            expect(await settledBarLook(page)).toEqual(overShowcase);

            // A little scrolled: most of the showcase is still behind it.
            expect(await scrollContent(page, 60)).toBe(60);
            expect(await settledBarLook(page)).toEqual(overShowcase);

            // Less than 144px of the showcase left: the rows pass under a
            // bar back to its colour and its 18px blur.
            const height = box?.height ?? 0;
            expect(height).toBeGreaterThan(300);
            const under = Math.ceil(height - 120);
            expect(await scrollContent(page, under)).toBe(under);
            const overRows = await settledBarLook(page);
            expect(overRows).toMatchObject({
                overContent: true,
                overShowcase: false,
                filter: 'blur(18px)',
                veil: '0',
            });
            expect(overRows.background).not.toBe('rgba(0, 0, 0, 0)');
            expect(overRows.tab).not.toBe('rgb(244, 244, 248)');

            // Back up: the bar is see-through again.
            expect(await scrollContent(page, 0)).toBe(0);
            expect(await settledBarLook(page)).toEqual(overShowcase);

            // The bar's links still answer over the showcase. Films opens on
            // the same showcase, under the same see-through bar (the old
            // Aurora's Films, Hugo, 17 Nov 2026 at 13:22).
            await openWorkspaceSection(page, 'Movies');
            await page.waitForURL(/\/vod/);
            await expect(
                page.getByTestId('catalog-hero').getByTestId('dashboard-hero')
            ).toBeVisible({ timeout: 20_000 });
            expect(await settledBarLook(page)).toEqual(overShowcase);

            // Direct runs under the bar too, as the old app's did (T12-D3,
            // 1fcea53ed, 18 Nov 2026), but nothing passes under it there (its
            // grid and column scroll in their own boxes): the bar rests, with
            // no background of its own in Aurora (Hugo, 1 Dec 2026 at 14:13:
            // « Direct il y a encore un bloc noir » ; C263 a).
            await openWorkspaceSection(page, 'Live TV');
            await page.waitForURL(/\/live/);
            const overLive = await settledBarLook(page);
            expect(overLive).toMatchObject({
                overContent: false,
                overShowcase: false,
                filter: 'none',
                veil: '0',
            });
            expect(overLive.background).toBe('rgba(0, 0, 0, 0)');

            // Another page starts below the bar. Nothing scrolls under it
            // there: in Aurora it has no background of its own, the window's
            // halos run up to its top (C263 a, Hugo, 1 Dec 2026 at 03:33:
            // « ça sont dans un bloc noir »).
            await openDownloads(page);
            await page.waitForURL(/\/downloads/);
            const elsewhere = await settledBarLook(page);
            expect(elsewhere).toMatchObject({
                overContent: false,
                overShowcase: false,
                veil: '0',
            });
            expect(elsewhere.background).toBe('rgba(0, 0, 0, 0)');
            const contentTop = await page
                .locator('.workspace-content')
                .evaluate((content) => ({
                    top: content.getBoundingClientRect().top,
                    padding: getComputedStyle(content).paddingTop,
                }));
            expect(contentTop.top).toBeGreaterThanOrEqual(90);
            expect(contentTop.padding).not.toBe('90px');
        } finally {
            await closeElectronApp(app);
        }
    });
});
