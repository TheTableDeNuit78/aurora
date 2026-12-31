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
import { expectOverlayContrastOnWhite } from './theme-contrast';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Direct's player, in one launch: its arrows, the previous channel, then the
// way back to the broadcast. The `cadres` portal's first category holds « FR -
// TF1 FHD ◉ », « FR - FRANCE 2 » and « FR| DISNEY+ 5 - »; it loops a real
// MPEG-TS clip on its `.ts`, which the built-in HTML5 player — Hugo's — reads
// with mpegts.js.
//
// C151 (Hugo, 27 Nov 2026 at 02:12): « Flèche haut et bas pour peut-être
// monter le son et les flèches que tu as indiquées mettre sur pause ou passer
// à la prochaine chaîne. Et du coup, flèche droite et gauche ne font rien. »
// Once the player has the screen: ↑ ↓ move the volume and show it on the
// picture; ← → do nothing (a live has no time to jump in). The list, while it
// has the keyboard, keeps its arrows (C63 A).
//
// Idea 34 (CHOISIES.md:161-164; Hugo, 22 Nov 2026 at 14:56, C105, then
// 15:09 « commencer a code »): « Revenir à la chaîne précédente — les 12
// dernières chaînes retenues ; la touche ⌫ ou un bouton du lecteur bascule
// entre les deux dernières ». The old player's « Chaîne précédente (⌫) »
// (`PlayerHost.tsx:2514-2516`, `:3265-3272`), adapted to IPTVnator's Direct.
//
// Idea 10 (CHOISIES.md:43-47; the same messages): « Pause du direct et
// « Revenir au direct » » — « ● DIRECT » becomes « −1:23 · Revenir au direct »
// once the channel falls behind, and a click goes back to the broadcast. The
// old player's badge (`PlayerHost.tsx:3402-3414`), adapted to IPTVnator's
// shared controls.
// ---------------------------------------------------------------------------

/** The title the inline player is given, as the guide's heading writes it. */
const playingTitle = (page: Page) =>
    page.locator('.epg-timeline__heading b').first();

const volumeOf = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => element.volume);

const readVideo = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => ({
        paused: element.paused,
        time: element.currentTime,
    }));

/** The stream the player reads: another one for each channel. */
const streamOf = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => element.currentSrc);

/** What the player shows on the picture for a key: « 95% » for the volume. */
const shown = (page: Page) => page.locator('.player-controls__feedback span');

/** What the list of channels draws for the keyboard: its ring, twice. */
const listRing = (page: Page) =>
    page.locator('#live-channels').evaluate((list) => ({
        focused: list.matches(':focus-visible'),
        outline: getComputedStyle(list).outlineStyle,
        frame: getComputedStyle(list.parentElement as Element, '::after')
            .outlineStyle,
    }));

const inFullscreen = (page: Page) =>
    page.evaluate(() => document.fullscreenElement !== null);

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

async function play(page: Page, channel: string, title: string) {
    await liveChannels(page).filter({ hasText: channel }).first().click();
    await expect(playingTitle(page)).toHaveText(title, { timeout: 30_000 });
}

test.describe('Aurora: the player of Direct (C151, ideas 34 and 10)', () => {
    test('its arrows, the previous channel by ⌫ and by its button, then the way back to the broadcast', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const player = page.locator('app-web-player-view');
        const previous = page.getByTestId('player-controls-previous-channel');
        const corner = page.locator('.player-controls__corner');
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
            // sees Aurora in French (C33 A), and the player's words are read
            // here: switch the way he would, in Settings.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await page.getByTestId('bar-tab-live').click();
            await openFirstCategory(page);

            await play(page, 'TF1 FHD', 'FR - TF1 FHD');
            const video = await expectLiveFormatPlaying(page, 'html5');

            await test.step('one channel played: nothing to go back to, ⌫ does nothing', async () => {
                await page.keyboard.press('Backspace');
                await expect(playingTitle(page)).toHaveText('FR - TF1 FHD');
                await player.hover();
                await expect(
                    page.locator('.player-controls__bar--visible')
                ).toBeVisible();
                await expect(previous).toHaveCount(0);
                // The channel has an archive: the corner holds « Revoir depuis
                // le début » (idea 17), alone. That an empty corner is not
                // drawn, nor its scrim, is
                // player-controls.component.channel-recall.spec.
                await expect(
                    corner.getByTestId('player-controls-start-over')
                ).toBeVisible();
                await expect(corner.locator('button')).toHaveCount(1);
            });

            await test.step('the list keeps its arrows; full screen, ↑ ↓ move the volume and show it, ← → do nothing', async () => {
                const start = await volumeOf(video);

                // The list has the keyboard (the tile just clicked): its
                // arrows stay its own, the volume does not move.
                await page.keyboard.press('ArrowDown');
                await page.keyboard.press('ArrowUp');
                // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
                await page.waitForTimeout(500);
                // read once: it never moved, a retry would hide a jump
                expect(await volumeOf(video)).toBeCloseTo(start, 2);

                // The player takes the screen, by its own button, as Hugo
                // does: the arrows are its own from there, the button still
                // focused.
                await page
                    .getByRole('button', { name: 'Passer en plein écran' })
                    .click();
                await expect.poll(() => inFullscreen(page)).toBe(true);

                await page.keyboard.press('ArrowDown');
                const lower = Math.round((start - 0.05) * 100);
                await expect
                    .poll(() => volumeOf(video))
                    .toBeCloseTo(lower / 100, 2);
                await expect(shown(page)).toHaveText(`${lower}%`);
                await page.keyboard.press('ArrowUp');
                await expect.poll(() => volumeOf(video)).toBeCloseTo(start, 2);
                await expect(shown(page)).toHaveText(
                    `${Math.round(start * 100)}%`
                );

                // ← →: nothing — the channel stays, and so do its time and its
                // volume (the live keeps going forward).
                const before = await video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                );
                await page.keyboard.press('ArrowLeft');
                await page.keyboard.press('ArrowRight');
                // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
                await page.waitForTimeout(500);
                await expect(playingTitle(page)).toHaveText('FR - TF1 FHD');
                // read once: it never moved, a retry would hide a jump
                expect(await volumeOf(video)).toBeCloseTo(start, 2);
                // read once: a live catches up, a retry would hide a jump back
                expect(
                    await video.evaluate(
                        (element: HTMLVideoElement) => element.currentTime
                    )
                ).toBeGreaterThanOrEqual(before);

                // Back in the window, for the list.
                await player.hover();
                await page
                    .getByRole('button', { name: 'Quitter le plein écran' })
                    .click();
                await expect.poll(() => inFullscreen(page)).toBe(false);
            });

            await test.step('⌫ and the player’s button switch between the last two channels', async () => {
                // A second one: ⌫ goes back to the first, a second ⌫ comes
                // back.
                await play(page, 'FRANCE 2', 'FR - FRANCE 2');
                await page.keyboard.press('Backspace');
                await expect(playingTitle(page)).toHaveText('FR - TF1 FHD', {
                    timeout: 30_000,
                });
                await page.screenshot({
                    path: testInfo.outputPath('liste-apres-retour.png'),
                });
                // DEFAUT-LISTE-CADRE-MAUVE-APRES-RETOUR-F8: the list clicked
                // into keeps the keyboard, and ⌫ ringed the whole of it. Its
                // own keys still do.
                await expect
                    .poll(() => listRing(page))
                    .toEqual({ focused: true, outline: 'none', frame: 'none' });
                await page.keyboard.press('ArrowDown');
                await expect
                    .poll(() => listRing(page))
                    .toEqual({
                        focused: true,
                        outline: 'solid',
                        frame: 'solid',
                    });
                await page.keyboard.press('Backspace');
                await expect(playingTitle(page)).toHaveText('FR - FRANCE 2', {
                    timeout: 30_000,
                });

                // The button, in the player's top corner, names the channel it
                // goes back to.
                await player.hover();
                await expect(previous).toBeVisible();
                // The colon holds to its word (3R-FR-INSECABLE-PONCTUATION);
                // an attribute is compared as written, not as `toHaveText`.
                await expect(previous).toHaveAttribute(
                    'aria-label',
                    'Chaîne précédente\u00a0: FR - TF1 FHD (⌫)'
                );
                await expect(corner.locator('button')).toHaveCount(2);
                await previous.hover();
                // The icon sits over live video, so it is only readable because
                // of the top scrim: asserted against a white backing, the worst
                // case the scrim exists for, which no unit test can see.
                const scrim = page.locator('.player-controls__top-scrim');
                await expect(scrim).toHaveCSS('opacity', '1');
                await expect(scrim).toHaveCSS('background-image', /gradient/u);
                await expectOverlayContrastOnWhite(
                    page.locator('app-player-controls'),
                    previous
                );
                await expect(page.locator('.mat-mdc-tooltip')).toHaveText(
                    'Chaîne précédente : FR - TF1 FHD (⌫)'
                );
                await page.screenshot({
                    path: testInfo.outputPath('direct-chaine-precedente.png'),
                });

                const left = await streamOf(video);
                await previous.click();
                await expect(playingTitle(page)).toHaveText('FR - TF1 FHD', {
                    timeout: 30_000,
                });
                await player.hover();
                await expect(previous).toHaveAttribute(
                    'aria-label',
                    'Chaîne précédente\u00a0: FR - FRANCE 2 (⌫)'
                );
                // TF1's own picture, for what follows.
                await expect.poll(() => streamOf(video)).not.toBe(left);
            });

            await test.step('a paused channel shows how far behind it is, and a click catches up', async () => {
                await expectLiveFormatPlaying(page, 'html5');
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
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
