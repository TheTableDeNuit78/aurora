import type { Locator, Page } from '@playwright/test';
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
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 10 (CHOISIES.md:43-47; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Pause du direct et « Revenir au direct » » —
// « ● DIRECT » becomes « −1:23 · Revenir au direct » once the channel falls
// behind, and a click goes back to the broadcast. The old player's badge
// (`PlayerHost.tsx:3402-3414`), adapted to IPTVnator's shared controls. The
// `cadres` portal loops a real MPEG-TS clip on its `.ts`, which the built-in
// HTML5 player — Hugo's — reads with mpegts.js.
// ---------------------------------------------------------------------------

const readVideo = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => ({
        paused: element.paused,
        time: element.currentTime,
    }));

async function openFirstCategory(page: Page): Promise<void> {
    const categories = async () =>
        (await readVisibleSidebarCategories(page)).filter((category) =>
            /^\d+$/u.test(category.id)
        );
    await expect
        .poll(async () => (await categories()).length, { timeout: 60_000 })
        .toBe(2);
    const [first] = await categories();
    await page
        .locator(
            `app-workspace-context-panel .category-item[data-category-id="${first.id}"]`
        )
        .click();
    await expect(liveChannels(page)).toHaveCount(3, { timeout: 30_000 });
}

test.describe('Aurora: Direct goes back to the broadcast (idea 10)', () => {
    test('a paused channel shows how far behind it is, and a click catches up', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // Hugo's player, on the provider's own MPEG-TS.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'cadres',
                password: 'cadres',
            });
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs); Hugo
            // sees Aurora in French (C33 A), and the badge's words are read
            // here: switch the way he would, in Settings.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await page.getByTestId('bar-tab-live').click();
            await openFirstCategory(page);

            await liveChannels(page)
                .filter({ hasText: 'TF1 FHD' })
                .first()
                .click();
            const video = await expectLiveFormatPlaying(page, 'html5');
            const player = page.locator('app-web-player-view');
            const badge = page.locator(
                '.player-controls__live-badge:not(.player-controls__live-badge--behind)'
            );
            const back = page.getByTestId('player-controls-back-to-live');

            // On time: the usual red « DIRECT ».
            await player.hover();
            await expect(badge).toHaveText('DIRECT');
            await expect(back).toHaveCount(0);

            await page.getByTestId('player-controls-play').click();
            await expect
                .poll(async () => (await readVideo(video)).paused)
                .toBe(true);
            const pausedAt = (await readVideo(video)).time;

            // Six seconds behind, the badge becomes the way back.
            await player.hover();
            await expect(back).toBeVisible({ timeout: 15_000 });
            await expect(back).toHaveText(
                /^\s*−0:0[6-9] · Revenir au direct\s*$/u
            );
            await expect(back).toHaveAttribute(
                'aria-label',
                /^Revenir au direct — 0:0[6-9] de retard$/u
            );
            await expect(badge).toHaveCount(0);
            await page.screenshot({
                path: testInfo.outputPath('direct-revenir-au-direct.png'),
            });

            // The click moves ahead into what arrived during the pause (the
            // first six-second clip at least), and plays again.
            await back.click();
            const caughtUp = await readVideo(video);
            expect(caughtUp.time).toBeGreaterThan(pausedAt + 3);
            await expect
                .poll(async () => (await readVideo(video)).paused)
                .toBe(false);
            await player.hover();
            await expect(back).toHaveCount(0);
            await expect(badge).toHaveText('DIRECT');
            await page.screenshot({
                path: testInfo.outputPath('direct-revenu-au-direct.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
