import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { expectOverlayContrastOnWhite } from './theme-contrast';
import { liveChannels } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 34 (CHOISIES.md:161-164; Hugo, 22 Nov 2026 at 14:56, C105, then
// 15:09 « commencer a code »): « Revenir à la chaîne précédente — les 12
// dernières chaînes retenues ; la touche ⌫ ou un bouton du lecteur bascule
// entre les deux dernières ». The old player's « Chaîne précédente (⌫) »
// (`PlayerHost.tsx:2514-2516`, `:3265-3272`), adapted to IPTVnator's Direct.
// The `cadres` portal's first category holds « FR - TF1 FHD ◉ », « FR -
// FRANCE 2 » and « FR| DISNEY+ 5 - ».
// ---------------------------------------------------------------------------

/** The title the inline player is given, as the guide's heading writes it. */
const playingTitle = (page: Page) =>
    page.locator('.epg-timeline__heading b').first();

async function play(page: Page, channel: string, title: string) {
    await liveChannels(page).filter({ hasText: channel }).first().click();
    await expect(playingTitle(page)).toHaveText(title, { timeout: 30_000 });
}

test.describe('Aurora: Direct goes back to the previous channel (idea 34)', () => {
    test('⌫ and the player button switch between the last two channels', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'cadres',
                password: 'cadres',
            });
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs); Hugo
            // sees Aurora in French (C33 A), and the button's words are read
            // here: switch the way he would, in Settings.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await page.getByTestId('bar-tab-live').click();

            const categories = async () =>
                (await readVisibleSidebarCategories(page)).filter((category) =>
                    /^\d+$/u.test(category.id)
                );
            await expect
                .poll(async () => (await categories()).length, {
                    timeout: 60_000,
                })
                .toBe(2);
            const [first] = await categories();
            await page
                .locator(
                    `app-workspace-context-panel .category-item[data-category-id="${first.id}"]`
                )
                .click();
            await expect(liveChannels(page)).toHaveCount(3, {
                timeout: 30_000,
            });

            // One channel played: nothing to go back to, ⌫ does nothing.
            await play(page, 'TF1 FHD', 'FR - TF1 FHD');
            const button = page.getByTestId('player-controls-previous-channel');
            await page.keyboard.press('Backspace');
            await expect(playingTitle(page)).toHaveText('FR - TF1 FHD');
            await page.locator('app-web-player-view').hover();
            await expect(
                page.locator('.player-controls__bar--visible')
            ).toBeVisible();
            await expect(button).toHaveCount(0);
            // The channel has an archive: the corner holds « Revoir depuis
            // le début » (idea 17), alone. That an empty corner is not drawn,
            // nor its scrim, is player-controls.component.channel-recall.spec.
            const corner = page.locator('.player-controls__corner');
            const scrim = page.locator('.player-controls__top-scrim');
            await expect(
                corner.getByTestId('player-controls-start-over')
            ).toBeVisible();
            await expect(corner.locator('button')).toHaveCount(1);

            // A second one: ⌫ goes back to the first, a second ⌫ comes back.
            await play(page, 'FRANCE 2', 'FR - FRANCE 2');
            await page.keyboard.press('Backspace');
            await expect(playingTitle(page)).toHaveText('FR - TF1 FHD', {
                timeout: 30_000,
            });
            await page.keyboard.press('Backspace');
            await expect(playingTitle(page)).toHaveText('FR - FRANCE 2', {
                timeout: 30_000,
            });

            // The button, in the player's top corner, names the channel it
            // goes back to.
            await page.locator('app-web-player-view').hover();
            await expect(button).toBeVisible();
            // The colon holds to its word (3R-FR-INSECABLE-PONCTUATION);
            // an attribute is compared as written, not as `toHaveText`.
            await expect(button).toHaveAttribute(
                'aria-label',
                'Chaîne précédente\u00a0: FR - TF1 FHD (⌫)'
            );
            await expect(corner.locator('button')).toHaveCount(2);
            await button.hover();
            // The icon sits over live video, so it is only readable because of
            // the top scrim: asserted against a white backing, the worst case
            // the scrim exists for, which no unit test can see.
            await expect(scrim).toHaveCSS('opacity', '1');
            await expect(scrim).toHaveCSS('background-image', /gradient/u);
            await expectOverlayContrastOnWhite(
                page.locator('app-player-controls'),
                button
            );
            await expect(page.locator('.mat-mdc-tooltip')).toHaveText(
                'Chaîne précédente : FR - TF1 FHD (⌫)'
            );
            await page.screenshot({
                path: testInfo.outputPath('direct-chaine-precedente.png'),
            });

            await button.click();
            await expect(playingTitle(page)).toHaveText('FR - TF1 FHD', {
                timeout: 30_000,
            });
            await page.locator('app-web-player-view').hover();
            await expect(button).toHaveAttribute(
                'aria-label',
                'Chaîne précédente\u00a0: FR - FRANCE 2 (⌫)'
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
