import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture } from './portal-mock-fixtures';
import {
    fulfillRange,
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { makeFilmWithBars } from './sound-film.fixture';

// ---------------------------------------------------------------------------
// Idea 35 (CHOISIES.md:165-168; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Mémoire par titre — piste audio, sous-titres,
// vitesse, décalage des sous-titres, format d'image retenus pour chaque titre,
// 400 titres ». The old player's `player/prefs.ts`, adapted to IPTVnator's
// shared controls: what their settings menu chooses for a title comes back
// the next time that title plays, on this device, and only for that title.
// ---------------------------------------------------------------------------

const MEMORY_KEY = 'aurora:player:title-memory';

const playbackRate = (page: Page) =>
    page
        .locator('app-web-player-view video')
        .first()
        .evaluate((video: HTMLVideoElement) => video.playbackRate);

/** The share of the film cut above, and below: « 5.56% », or nothing. */
const cutAbove = (page: Page) =>
    page
        .locator('app-web-player-view video')
        .first()
        .evaluate((video: HTMLVideoElement) =>
            video.style.getPropertyValue('--picture-cut')
        );

/**
 * Idea 3 (Hugo, 22 Dec 2026 at 17:40): « Enlarged » cuts the bars this film
 * has, read on a photo of the window — the page may not read a film of the
 * provider. A photo that comes too late on a busy machine leaves the cut of
 * the widest film (12.81 %): one more round of the button measures again.
 */
async function enlarge(page: Page, picture: string): Promise<string> {
    const player = page.locator('app-web-player-view');
    const format = page.getByTestId('player-controls-picture-format');
    await expect(async () => {
        await player.hover();
        await format.click({ timeout: 2_000 });
        await expect(format).toHaveAccessibleName('Picture format: Enlarged', {
            timeout: 1_000,
        });
        await player.screenshot({ path: picture });
        const cut = Number.parseFloat(await cutAbove(page));
        expect(cut).toBeGreaterThan(5);
        expect(cut).toBeLessThan(7);
    }).toPass({ timeout: 30_000 });
    return cutAbove(page);
}

async function playMovie(page: Page, index: number): Promise<void> {
    const card = page.locator('.category-content-layout mat-card').nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/);
    await startAndConfirmPlayback(page, async () => {
        const playButton = page.locator('button.play-btn').first();
        await expect(playButton).toBeVisible({ timeout: 20_000 });
        await playButton.click();
    });
}

async function leaveMovie(page: Page): Promise<void> {
    // Back steps back one level (S2-3b): it closes the player and keeps the
    // sheet, then the next Back returns to the list.
    const back = page.getByTestId('workspace-header-back');
    await back.click();
    await expect(page.locator('app-web-player-view')).toHaveCount(0, {
        timeout: 20_000,
    });
    await back.click();
    await expect(page.locator('app-portal-detail-shell')).toHaveCount(0, {
        timeout: 20_000,
    });
}

/** The speed buttons of the controls' settings, the panel opened. */
async function speedButtons(page: Page) {
    await page.locator('app-web-player-view').hover();
    const settings = page.getByTestId('player-controls-settings-panel');
    if (!(await settings.isVisible())) {
        await page.getByTestId('player-controls-settings-button').click();
    }
    const speed = page.getByTestId('player-settings-speed');
    await expect(speed).toBeVisible({ timeout: 10_000 });
    return speed.getByRole('radio');
}

async function closeSettings(page: Page): Promise<void> {
    await page.getByTestId('player-settings-close').click();
    await expect(
        page.getByTestId('player-controls-settings-panel')
    ).toBeHidden();
}

test.describe('Aurora: the player remembers its choices per title (idea 35)', () => {
    test('a speed and an enlarged picture chosen for a film come back with that film, and only with it', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        });
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        // Each film has black bars drawn in its picture.
        const film = makeFilmWithBars();
        await page.route(
            (url) => url.pathname.startsWith('/movie/'),
            (route) => fulfillRange(route, film, 'video/webm')
        );
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { name: 'Title Memory Source' });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Movies');
            await clickCategoryByNameExact(page, vodFixture.categoryName);

            // The first film, at 1.5×, its black bars cut.
            await playMovie(page, 0);
            expect(await playbackRate(page)).toBe(1);
            await (
                await speedButtons(page)
            )
                .filter({ hasText: '1.5×' })
                .click();
            await expect.poll(() => playbackRate(page)).toBe(1.5);
            await closeSettings(page);
            await page.locator('app-web-player-view').screenshot({
                path: testInfo.outputPath('entiere.png'),
            });
            const cut = await enlarge(
                page,
                testInfo.outputPath('agrandie.png')
            );
            await leaveMovie(page);

            // Another film keeps its own speed, and its whole picture.
            await playMovie(page, 1);
            await expect.poll(() => playbackRate(page)).toBe(1);
            expect(await cutAbove(page)).toBe('');
            await leaveMovie(page);

            // The first one again: back at 1.5×, its menu says so, and
            // the same cut, not measured again.
            await playMovie(page, 0);
            await expect
                .poll(() => playbackRate(page), { timeout: 15_000 })
                .toBe(1.5);
            expect(await cutAbove(page)).toBe(cut);
            await expect(
                (await speedButtons(page)).filter({ hasText: '1.5×' })
            ).toHaveAttribute('aria-checked', 'true');
            await closeSettings(page);

            // One title remembered, on this device.
            const memory = await page.evaluate(
                (key) => JSON.parse(localStorage.getItem(key) ?? '{}'),
                MEMORY_KEY
            );
            expect(Object.values(memory)).toEqual([
                expect.objectContaining({
                    speed: 1.5,
                    aspect: expect.stringMatching(/^zoom:[56]\.\d\d:0\.00$/),
                }),
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
