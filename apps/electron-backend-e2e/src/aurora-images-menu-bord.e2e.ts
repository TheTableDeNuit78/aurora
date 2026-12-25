import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// Pictures of a channel's right-click menu near an edge, before and after:
// thrown away, never committed. A red dot shows where the mouse is.
const WIDTH = 1600;
const HEIGHT = 900;
const RIGHT_MARGIN = 20;
const BOTTOM_MARGIN = 4;

type Point = { x: number; y: number };
type Watched = Window & { menuPlaces?: string[]; menuWatching?: boolean };

/** The point nearest the corner (or the bottom, from `x`) on such an element. */
function pointOn(page: Page, selector: string, x?: number): Promise<Point> {
    return page.evaluate(
        ([wanted, fixed]) => {
            const across =
                typeof fixed === 'number'
                    ? [fixed]
                    : Array.from({ length: 40 }, (_, at) => 1588 - at * 4);
            for (let y = 888; y >= 810; y -= 3) {
                for (const at of across) {
                    const under = document.elementFromPoint(at, y);
                    if (under?.closest(String(wanted))) return { x: at, y };
                }
            }
            throw new Error(`nothing near the edge: ${wanted}`);
        },
        [selector, x ?? null] as const
    );
}

/** Right-clicks there: where the menu ends, and each place it was painted at. */
async function menuAt(page: Page, { x, y }: Point, picture: string) {
    await page.evaluate(
        ([left, top]) => {
            const dot = document.createElement('div');
            dot.id = 'e2e-pointer';
            dot.style.cssText = `position:fixed;left:${left - 6}px;top:${top - 6}px;width:12px;height:12px;border-radius:50%;background:#ff2d2d;border:2px solid #fff;box-sizing:border-box;pointer-events:none;z-index:2147483647`;
            document.body.append(dot);
            const host = window as Watched;
            host.menuPlaces = [];
            host.menuWatching = true;
            const watch = () => {
                if (!host.menuWatching) return;
                requestAnimationFrame(() =>
                    setTimeout(() => {
                        const box = document
                            .querySelector('.mat-mdc-menu-panel')
                            ?.closest('.cdk-overlay-pane')
                            ?.getBoundingClientRect();
                        const place = box && `${box.left},${box.top}`;
                        if (place && !host.menuPlaces?.includes(place)) {
                            host.menuPlaces?.push(place);
                        }
                        watch();
                    })
                );
            };
            watch();
        },
        [x, y] as const
    );
    await page.mouse.click(x, y, { button: 'right' });
    const panel = page.locator('.mat-mdc-menu-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS('opacity', '1');
    await page.screenshot({
        path: test.info().outputPath(picture),
        animations: 'disabled',
    });
    const read = await page.evaluate(() => {
        const host = window as Watched;
        host.menuWatching = false;
        document.getElementById('e2e-pointer')?.remove();
        const box = document
            .querySelector('.mat-mdc-menu-panel')
            ?.closest('.cdk-overlay-pane')
            ?.getBoundingClientRect();
        return {
            left: box?.left ?? -1,
            top: box?.top ?? -1,
            width: box?.width ?? 0,
            height: box?.height ?? 0,
            painted: host.menuPlaces ?? [],
        };
    });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    const left = Math.min(x, WIDTH - RIGHT_MARGIN - read.width);
    const top = Math.min(y, HEIGHT - BOTTOM_MARGIN - read.height);
    const wanted = { left, top, painted: [`${left},${top}`] };
    console.log(`${picture}: ${JSON.stringify({ x, y, wanted, read })}`);
    return { read, wanted };
}

test('@electron the right-click menu of a channel near an edge, in pictures', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.setViewportSize({ width: WIDTH, height: HEIGHT });
        await configureLiveFormat(page, 'html5', 'ts');
        await addXtreamPortal(page, { username: 'longue', password: 'longue' });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await saveSettings(page);
        await page.getByTestId('bar-tab-live').click();

        const tile =
            'app-grid-list.live-all-items-grid mat-card.grid-card--tile';
        await expect(page.locator(tile).first()).toBeVisible({
            timeout: 60_000,
        });
        // The page slides up 6px in its first 220ms (`live-page-fade-up`), and
        // the menu's fixed anchor with it: clicked before, 2.33px too low.
        await expect
            .poll(() =>
                page
                    .locator('app-live-stream-layout')
                    .evaluate((host) => host.getAnimations().length)
            )
            .toBe(0);
        const corner = await pointOn(page, tile);
        const onTile = await menuAt(page, corner, 'menu-bord-tuile.png');

        await page.locator(tile).first().click();
        await expectLiveFormatPlaying(page, 'html5');
        const row = page.locator('app-channel-list-item').first();
        const box = await row.boundingBox();
        const low = await pointOn(
            page,
            'app-channel-list-item',
            Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2)
        );
        const onRow = await menuAt(page, low, 'menu-bord-ligne.png');

        // The two places, last: the app before turns them over.
        expect.soft(onTile.read).toMatchObject(onTile.wanted);
        expect.soft(onRow.read).toMatchObject(onRow.wanted);
    } finally {
        await closeElectronApp(app);
    }
});
