import { m3uChannels } from './m3u-channels.helpers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { selectWebPlayer } from './xtream-series-playback.fixture';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * 4-27 (idea 57, Hugo, 9 Dec 2026 at 20:50: « 57. »): offline, the player
 * blamed the stream or its provider (the old Aurora's D692, Hugo, 10 Oct
 * 2026: « il me dit reconnexion puis apres ile me dit le serveur refuse ce
 * flux […] alors que nan juste pas de connexion »). Its panel now says « No
 * Internet connection » first; the network back, the channel starts again
 * by itself (idea 37), the panel gone.
 *
 * The device's network is played by the page (`navigator.onLine` and the
 * window's « offline » / « online »), and the provider's address refused as
 * a missing connection refuses it: Playwright's `setOffline` would cut the
 * app's own server too.
 */

const origin = 'https://hors-ligne.fixture.invalid';
/** Six seconds of H.264 + AAC (fixtures/README.md), replayed as each segment. */
const segment = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const SEGMENT_SECONDS = 6;
const banner = '[data-test-id="playback-diagnostic-banner"]';

interface PageNetwork {
    __offline?: boolean;
}

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});

test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'media assertions target Chromium'
);

/** A live channel whose every request fails as offline while `state.offline`. */
async function routeLiveChannel(page: Page) {
    const state = { offline: false, refused: 0 };
    const startedAt = Date.now();
    await page.route(`${origin}/**`, async (route) => {
        if (state.offline) {
            state.refused++;
            return route.abort('internetdisconnected');
        }
        if (!new URL(route.request().url()).pathname.endsWith('.m3u8')) {
            return route.fulfill({ contentType: 'video/mp2t', body: segment });
        }
        const first = Math.floor(
            (Date.now() - startedAt) / 1000 / SEGMENT_SECONDS
        );
        const lines = [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
            `#EXT-X-MEDIA-SEQUENCE:${first}`,
            `#EXT-X-DISCONTINUITY-SEQUENCE:${first}`,
        ];
        for (let index = first; index < first + 3; index++) {
            lines.push(
                '#EXT-X-DISCONTINUITY',
                `#EXTINF:${SEGMENT_SECONDS}.0,`,
                `segment-${index}.ts`
            );
        }
        return route.fulfill({
            contentType: 'application/vnd.apple.mpegurl',
            headers: { 'Cache-Control': 'no-store' },
            body: `${lines.join('\n')}\n`,
        });
    });
    return state;
}

/** The device's network as the page reads it, then its events. */
async function setDeviceOffline(page: Page, offline: boolean) {
    await page.evaluate((value) => {
        (window as unknown as PageNetwork).__offline = value;
        window.dispatchEvent(new Event(value ? 'offline' : 'online'));
    }, offline);
}

test('@web offline, the player says « No Internet connection »; the network back, the channel starts again by itself', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000);
    const state = await routeLiveChannel(page);
    await configureMockProviderBackend(page);
    await selectWebPlayer(page, 'HTML5 video player');
    await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'onLine', {
            configurable: true,
            get: () => (window as unknown as PageNetwork).__offline !== true,
        });
    });
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/ }).click();
    await dialog
        .locator('textarea')
        .fill(`#EXTM3U\n#EXTINF:-1,Hors ligne\n${origin}/live.m3u8`);
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();

    state.offline = true;
    await setDeviceOffline(page, true);
    await m3uChannels(page).first().click();

    const panel = page.locator(banner);
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.locator('.web-player-diagnostic__badge')).toHaveText(
        'No Internet connection'
    );
    await expect(panel.locator('.web-player-diagnostic__headline')).toHaveText(
        'Your device is no longer connected to the Internet'
    );
    await expect(
        panel.locator('.web-player-diagnostic__description')
    ).toContainText('playback starts again by itself');
    // No download offer in a browser: downloads live on the PC only.
    await expect(
        page.locator('[data-test-id="playback-offline-downloads"]')
    ).toHaveCount(0);
    expect(state.refused).toBeGreaterThan(0);
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('hors-ligne-panneau.png'),
    });

    state.offline = false;
    await setDeviceOffline(page, false);
    const video = page.locator('app-html-video-player video');
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), {
            timeout: 30_000,
        })
        .toBeGreaterThan(0.5);
    await expect(panel).toHaveCount(0);
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath('hors-ligne-reparti.png'),
    });
});
