import { writeFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openGlobalFavorites,
    openGlobalRecent,
    openSettingsSection,
    test,
    workspaceRoot,
    CHANNEL_STAR,
} from './electron-test-fixtures';
import {
    expectTextContrast,
    expectDarkSurface,
    expectOverlayContrastOnWhite,
} from './theme-contrast';

// HTML5 is the only player left in the app (C318 c + C316 b, Hugo, 3 Dec
// 2026): the embedded MPV engines ('native', 'frame-copy') this suite also
// drove are gone, with their controls.
test('@playback @theme @electron html5 keeps controls readable in Aurora, in a window and fullscreen', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        // The app opens in Aurora, its only theme (C99 A): the controls
        // are checked there; the light palette is no longer put on the
        // page (3R-THEME-CLAIR-BOUCLES-E2E-F2).
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'playback');
        // HTML5 is the only player (3R-LECTEURS-HTML5-SEUL-F5): the page
        // opens with nothing to save. Before C99 the Light theme clicked
        // first made the form dirty.
        await expect(app.mainWindow.getByTestId('save-settings')).toHaveCount(
            0
        );
        await goToDashboard(app.mainWindow);
        const playlist = join(dataDir, 'theme.m3u');
        const url = pathToFileURL(
            join(
                workspaceRoot,
                'apps/web-e2e/src/fixtures/playback/episode.webm'
            )
        ).href;
        writeFileSync(playlist, `#EXTM3U\n#EXTINF:-1,Theme fixture\n${url}\n`);
        await importM3uPlaylistFromNativeDialog(app, playlist);
        await channelItemByTitle(app.mainWindow, 'Theme fixture')
            .first()
            .locator(CHANNEL_STAR)
            .first()
            .click();
        await channelItemByTitle(app.mainWindow, 'Theme fixture')
            .first()
            .click();
        // Past the two seconds after which the channel is recorded
        // as recently viewed: the HTML5 pass reopens it from there.
        await expect
            .poll(
                () =>
                    app.mainWindow
                        .locator('app-web-player-view video')
                        .evaluate(
                            (video: HTMLVideoElement) => video.currentTime
                        ),
                { timeout: 20000 }
            )
            .toBeGreaterThan(2.5);
        const controls = app.mainWindow.locator('app-player-controls');
        const pause = controls.getByRole('button', {
            name: 'Pause',
            exact: true,
        });
        await expect(pause).toBeEnabled({ timeout: 20000 });
        // Seconds of playback let the controls auto-hide; reveal them.
        await app.mainWindow.locator('app-web-player-view').hover();
        await pause.click();
        const play = controls.getByRole('button', {
            name: 'Play',
            exact: true,
        });
        await expect(play).toBeVisible();
        for (const fullscreen of [false, true]) {
            if (fullscreen) {
                await controls
                    .getByRole('button', {
                        name: 'Enter fullscreen',
                        exact: true,
                    })
                    .click();
            }
            await play.hover();
            await expectOverlayContrastOnWhite(controls, play);
            // Leave pointer hover, then Tab back into the control to
            // exercise a real keyboard focus-visible state.
            await play.press('Tab');
            await app.mainWindow.keyboard.press('Shift+Tab');
            await expect(play).toBeFocused();
            await expectOverlayContrastOnWhite(controls, play);
            if (!fullscreen) {
                const timeline = app.mainWindow.locator('app-epg-timeline');
                await expectDarkSurface(timeline);
                await expectTextContrast(timeline.locator('.epg-empty__title'));
                await expectTextContrast(timeline.locator('.epg-empty__sub'));
            }
            const controlBox = await controls.boundingBox();
            const playBox = await play.boundingBox();
            expect(playBox!.x).toBeGreaterThanOrEqual(controlBox!.x);
            expect(playBox!.y + playBox!.height).toBeLessThanOrEqual(
                controlBox!.y + controlBox!.height + 1
            );
            await app.mainWindow.screenshot({
                path: test
                    .info()
                    .outputPath(
                        `html5-aurora-${fullscreen ? 'fullscreen' : 'window'}.png`
                    ),
            });
        }
        await controls
            .getByRole('button', { name: 'Exit fullscreen', exact: true })
            .click();
        for (const openCollection of [openGlobalFavorites, openGlobalRecent]) {
            await openCollection(app.mainWindow);
            await channelItemByTitle(app.mainWindow, 'Theme fixture')
                .first()
                .click();
            const timeline = app.mainWindow.locator('app-epg-timeline');
            await expect(timeline).toBeVisible();
            await expectDarkSurface(timeline);
            await expectTextContrast(
                timeline.locator('.epg-timeline__heading b')
            );
        }
    } finally {
        await closeElectronApp(app);
    }
});
