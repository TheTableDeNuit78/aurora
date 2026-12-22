import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';

// ---------------------------------------------------------------------------
// C99 A (Hugo, 20 Nov 2026 at 20:49) took the icon font out: every <mat-icon>
// draws its registry svg. Inside an icon button Material sizes every svg to
// `--mat-icon-button-icon-size` (24px); a font icon escaped that, an svg one
// did not — the guide's round « Affichage » chevron, 16px by its component,
// came out 24px tall (aurora-epg-guide-display.e2e.ts:162, red from
// 81904bb66, seen on 21 Nov 2026 at 01:56), and the dashboard rail cards'
// « ⋮ », 18px, drew a 24px svg (window 5, in the app, 02:01). The svg now
// fills its icon.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };
const RECENT_LIVE = 'dashboard-recent-live-rail';

interface IconLook {
    readonly button: string;
    readonly icon: string;
    readonly svg: string;
}

/** Every visible icon button's registry icon: its box, and its svg's. */
function iconLooks(page: Page): Promise<IconLook[]> {
    return page.evaluate(() => {
        const text = (box: DOMRect) =>
            `${box.x.toFixed(1)},${box.y.toFixed(1)} ${box.width.toFixed(1)}×${box.height.toFixed(1)}`;
        return [
            ...document.querySelectorAll<HTMLElement>(
                '.mat-mdc-icon-button mat-icon'
            ),
        ]
            .filter((icon) => {
                const box = icon.getBoundingClientRect();
                return (
                    box.width > 0 &&
                    box.height > 0 &&
                    icon.querySelector(':scope > svg') !== null
                );
            })
            .map((icon) => {
                const svg = icon.querySelector(':scope > svg') as SVGElement;
                const button = icon.closest(
                    '.mat-mdc-icon-button'
                ) as HTMLElement;
                return {
                    button:
                        button.getAttribute('data-test-id') ??
                        button.getAttribute('aria-label') ??
                        button.className,
                    icon: text(icon.getBoundingClientRect()),
                    svg: text(svg.getBoundingClientRect()),
                };
            });
    });
}

test.describe('Aurora: an icon button draws its registry svg at its icon size (C99 A)', () => {
    test('the live TV page, its guide and the dashboard: every icon button svg has its icon box', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const live = await fetchXtreamLiveFixture(request, credentials);
        const channel = live.items[0].name ?? '';
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        const guide = page.locator('app-epg-guide');
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                name: 'Synthetic Guide Portal',
                ...credentials,
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await startAndConfirmPlayback(page, () =>
                channelItemByTitle(page, channel).first().click()
            );
            await page.getByTestId('xtream-epg-guide').click();
            const display = guide.getByRole('button', {
                name: 'Display',
                exact: true,
            });
            await expect(display).toBeVisible({ timeout: 20_000 });

            // The maquette's 16px chevron (`guide-tv.html:69-71`).
            expect(
                await display.locator('mat-icon > svg').evaluate((svg) => {
                    const box = svg.getBoundingClientRect();
                    return { width: box.width, height: box.height };
                })
            ).toEqual({ width: 16, height: 16 });
            const onLive = await iconLooks(page);
            // The shell, the player and the guide have icon buttons.
            expect(onLive.length).toBeGreaterThan(5);
            expect(onLive.filter((look) => look.svg !== look.icon)).toEqual([]);

            // The dashboard: the recent channel's card and its « ⋮ » (18px).
            await page.keyboard.press('Escape');
            await goToDashboard(page);
            const actions = page.locator(
                `[data-test-id="${RECENT_LIVE}-card-actions"]`
            );
            await expect(actions.first()).toBeVisible({ timeout: 20_000 });
            const onDashboard = await iconLooks(page);
            expect(
                onDashboard.some(
                    (look) => look.button === `${RECENT_LIVE}-card-actions`
                )
            ).toBe(true);
            expect(
                onDashboard.filter((look) => look.svg !== look.icon)
            ).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
