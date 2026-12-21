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
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 11 (CHOISIES.md:48-51; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Serveur occupé » — a provider that refuses a stream
// because it is saturated (512 from Xtream panels when every connection of the
// account is taken, 429, 503) is named as such, where IPTVnator said a generic
// « cannot load the stream ». The old app said it too (FEATURES.md:180); here
// it is read from the HTTP code IPTVnator's engines already keep. The
// `occupe` portal logs in and lists its catalog, then answers every stream
// 512.
// ---------------------------------------------------------------------------

test.describe('Aurora: the player names a busy server (idea 11)', () => {
    test('a channel refused with 512 says « Serveur occupé »', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const refused: number[] = [];
        page.on('response', (response) => {
            if (new URL(response.url()).pathname.startsWith('/live/occupe/'))
                refused.push(response.status());
        });
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // Hugo's player, on the provider's own MPEG-TS.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'occupe',
                password: 'occupe',
            });
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs); Hugo
            // sees Aurora in French (C33 A): switch the way he would.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

            await page.getByTestId('bar-tab-live').click();
            const tile = page
                .locator(
                    'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
                )
                .first();
            await expect(tile).toBeVisible({ timeout: 60_000 });
            await tile.click();

            // The provider refuses the stream; the player says why.
            await expect
                .poll(() => refused, { timeout: 60_000 })
                .toContain(512);
            const banner = page.getByTestId('playback-diagnostic-banner');
            await expect(banner).toBeVisible({ timeout: 60_000 });
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('lecteur-serveur-occupe.png'),
            });
            await expect(banner).toContainText('Serveur occupé');
            await expect(banner).toContainText(
                /Le fournisseur refuse pour l['’]instant de nouvelles lectures/u
            );
            await expect(banner).toContainText('HTTP 512');
            await expect(banner).not.toContainText(
                'Impossible de charger le flux'
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
