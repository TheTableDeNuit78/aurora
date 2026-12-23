// LA PHOTO DE LA 4.16, jamais donnée à master : la page « L'app » des Réglages,
// au téléphone, avec une fausse app Android. Les gestes sont prouvés par
// settings-phone-app-section.component.spec.ts et android-calm.mjs.
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

const LANGUE = 'iptvnator:preferred-language';

test.describe('@telephone la page « L’app » des Réglages', () => {
    test.use({
        viewport: { width: 390, height: 1500 },
        hasTouch: true,
        isMobile: true,
    });

    test('« Mettre à jour en Wi-Fi seulement »', async ({ page, request }) => {
        test.setTimeout(120_000);
        await request.post(
            `${MOCK_SERVER}/reset?username=marketing&password=marketing`
        );
        await page.route('https://**', (route) => route.abort());
        await configureMockProviderBackend(page);
        await page.goto('/');
        await interceptXtreamRequests(page);
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.addInitScript(() => {
            const etat = {
                version: 'Aurora 1.0 (12)',
                openedAt: new Date(2026, 11, 23, 9, 12).getTime(),
                memory: 150_000_000,
                diagnostics: 'WebView : 143',
                appBytes: 42_000_000,
                dataBytes: 80_000_000,
                imageBytes: 20_000_000,
                wifiBytes: 3_000_000_000,
                mobileBytes: 120_000_000,
                smallWindow: true,
                otherPlayer: true,
                wifiOnly: true,
                webDebug: false,
                player: '',
                players: [{ id: 'org.videolan.vlc', label: 'VLC' }],
            };
            const tell = (order: string) => {
                if (order !== 'askApp') return;
                setTimeout(() =>
                    window.dispatchEvent(
                        new CustomEvent('aurora:app', {
                            detail: { order: 'appState', args: [etat] },
                        })
                    )
                );
            };
            Object.assign(window, { AuroraPhone: { tell } });
        });
        await page.goto('/workspace/settings/phone-app');
        await expect(
            page.locator('[data-test-id="phone-small-window"]')
        ).toBeVisible({ timeout: 30_000 });
        await page.screenshot({ path: 'dist/wifi-416-page.png' });
        const reglage = page.locator('[data-test-id="phone-wifi-only"]');
        await expect(reglage).toBeVisible();
        await reglage.getByRole('switch').click();
        await expect(reglage.getByRole('switch')).not.toBeChecked();
    });
});
