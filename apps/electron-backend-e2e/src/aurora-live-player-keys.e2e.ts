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
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// C151 (Hugo, 27 Nov 2026 at 02:12): « Flèche haut et bas pour peut-être
// monter le son et les flèches que tu as indiquées mettre sur pause ou passer
// à la prochaine chaîne. Et du coup, flèche droite et gauche ne font rien. »
// In Direct, once the player has the screen: ↑ ↓ move the volume and show it
// on the picture; ← → do nothing (a live has no time to jump in). The list,
// while it has the keyboard, keeps its arrows (C63 A).
// ---------------------------------------------------------------------------

/** The title the inline player is given, as the guide's heading writes it. */
const playingTitle = (page: Page) =>
    page.locator('.epg-timeline__heading b').first();

const volumeOf = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => element.volume);

/** What the player shows on the picture for a key: « 95% » for the volume. */
const shown = (page: Page) => page.locator('.player-controls__feedback span');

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

test.describe('Aurora: the arrows while a live channel plays (C151)', () => {
    test('↑ ↓ move the volume and show it, ← → do nothing, the list keeps its arrows', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'cadres',
                password: 'cadres',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await openFirstCategory(page);

            await liveChannels(page)
                .filter({ hasText: 'TF1 FHD' })
                .first()
                .click();
            await expect(playingTitle(page)).toHaveText('FR - TF1 FHD', {
                timeout: 30_000,
            });
            const video = await expectLiveFormatPlaying(page, 'html5');
            const start = await volumeOf(video);

            // The list has the keyboard (the tile just clicked): its arrows
            // stay its own, the volume does not move.
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('ArrowUp');
            await page.waitForTimeout(500);
            expect(await volumeOf(video)).toBeCloseTo(start, 2);

            // The player takes the screen, by its own button, as Hugo does:
            // the arrows are its own from there, the button still focused.
            await page
                .getByRole('button', { name: 'Enter fullscreen' })
                .click();
            await expect
                .poll(() =>
                    page.evaluate(() => document.fullscreenElement !== null)
                )
                .toBe(true);

            await page.keyboard.press('ArrowDown');
            const lower = Math.round((start - 0.05) * 100);
            await expect
                .poll(() => volumeOf(video))
                .toBeCloseTo(lower / 100, 2);
            await expect(shown(page)).toHaveText(`${lower}%`);
            await page.keyboard.press('ArrowUp');
            await expect.poll(() => volumeOf(video)).toBeCloseTo(start, 2);
            await expect(shown(page)).toHaveText(`${Math.round(start * 100)}%`);

            // ← →: nothing — the channel stays, and so do its time and its
            // volume (the live keeps going forward).
            const before = await video.evaluate(
                (element: HTMLVideoElement) => element.currentTime
            );
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowRight');
            await page.waitForTimeout(500);
            await expect(playingTitle(page)).toHaveText('FR - TF1 FHD');
            expect(await volumeOf(video)).toBeCloseTo(start, 2);
            expect(
                await video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            ).toBeGreaterThanOrEqual(before);
        } finally {
            await closeElectronApp(app);
        }
    });
});
