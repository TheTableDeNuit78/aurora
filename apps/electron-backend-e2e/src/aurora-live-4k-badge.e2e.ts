import { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * The 4K badge of Direct (Hugo, 27 Nov 2026 at 12:45: « le badge 4K sur les
 * films, séries ou directs qui sont vraiment en 4K »; 12:52: « j'ai pas envie
 * de voir chaque flux »; 12:53: « Pas la page 4K, mais le badge 4K »): a
 * channel of a category whose name says 4K wears « 4K » after its name, on
 * its tile and on its row, as Films' cards do (8438b1069) — read on the
 * category's name, no stream opened. The `prefixes` account names three live
 * categories « |4K| … » of two channels each, named « <company> TV »
 * (`PREFIXED_CATEGORY_NAMES`, `live.generator.ts`).
 *
 * AURORA_E2E_SORTIE=<path> also writes <path>-4k-tuiles.png and
 * <path>-4k-rangees.png (the before/after captures shown to Hugo).
 */
const OUT = process.env['AURORA_E2E_SORTIE'];

function column(page: Page): Locator {
    return page.locator('app-workspace-context-panel');
}

function category(page: Page, name: string): Locator {
    return column(page).locator('.category-item', {
        has: page.locator('.nav-item-label', {
            hasText: new RegExp(`^\\s*${name}\\s*$`),
        }),
    });
}

async function capture(page: Page, name: string): Promise<void> {
    if (!OUT) return;
    // The page settled (the guide's programmes, the category's highlight),
    // so a « before » and an « after » show the same moment: with the badge,
    // nothing waits on its soft check (the first « after », 16:25, was taken
    // before the second channel's programme arrived).
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: `${OUT}-${name}.png` });
}

test.describe('Electron Xtream: the 4K badge of Direct', () => {
    test('a channel of a 4K category wears « 4K » on its tile and its row, the others none', async ({
        dataDir,
        request,
    }) => {
        test.slow();
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                username: 'prefixes',
                password: 'prefixes',
            });
            await openWorkspaceSection(page, 'Live TV');
            await waitForXtreamWorkspaceReady(page);
            const grid = page.locator('#live-channel-tiles');
            const cards = grid.locator('mat-card');
            const badges = grid.getByTestId('channel-tile-4k');

            // « |4K| Aventure »: both its channels wear the badge, after
            // their name, on the name's line. Soft: the captures are taken
            // with or without it (the « before » shown to Hugo).
            await category(page, 'Aventure').click();
            await expect(cards).toHaveCount(2, { timeout: 30_000 });
            await expect.soft(badges).toHaveCount(2);
            await capture(page, '4k-tuiles');
            if ((await badges.count()) > 0) {
                await expect(badges.first()).toHaveText('4K');
                await expect(badges.first()).toBeVisible();
                const title = await cards
                    .first()
                    .getByTestId('channel-tile-title')
                    .boundingBox();
                const badge = await badges.first().boundingBox();
                expect(title && badge).toBeTruthy();
                if (title && badge) {
                    expect(badge.x).toBeGreaterThanOrEqual(
                        title.x + title.width
                    );
                    expect(
                        Math.abs(
                            badge.y +
                                badge.height / 2 -
                                (title.y + title.height / 2)
                        )
                    ).toBeLessThan(6);
                }
            }
            // Read as written: the name, then « 4K ».
            await expect
                .soft(cards.first())
                .toHaveAttribute('aria-label', /^\S.* TV 4K(, .*)?$/);

            // A category that does not say 4K: no badge.
            await category(page, 'Nouveautés').click();
            await expect(cards).toHaveCount(2, { timeout: 30_000 });
            await expect(badges).toHaveCount(0);

            // The list view: the same badge on the rows of a 4K category.
            await page.getByTestId('live-view-list').click();
            await category(page, 'Espace').click();
            await expect(grid.locator('mat-card.grid-card--row')).toHaveCount(
                2,
                { timeout: 30_000 }
            );
            await expect
                .soft(grid.getByTestId('channel-row-4k'))
                .toHaveCount(2);
            await capture(page, '4k-rangees');
            await expect
                .soft(grid.getByTestId('channel-row-4k').first())
                .toHaveText('4K');
        } finally {
            await closeElectronApp(app);
        }
    });
});
