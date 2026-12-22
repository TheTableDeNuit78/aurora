import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectActiveSource, openAddPlaylist } from './workspace-bar.helpers';

const FIXTURE_DIR = join(__dirname, 'fixtures/playback');
const FIXTURE_HOST = 'https://playback-fixture.local';
const FATAL_HLS_PLAYLIST = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="fatal-hls" group-title="Playback",Fatal HLS',
    `${FIXTURE_HOST}/fatal-media.m3u8`,
].join('\n');

const PLAYBACK_FIXTURES = new Map([
    [
        '/fatal-media.m3u8',
        {
            body: readFileSync(join(FIXTURE_DIR, 'fatal-media.m3u8')),
            contentType: 'application/vnd.apple.mpegurl',
        },
    ],
    [
        '/corrupt.ts',
        {
            body: readFileSync(join(FIXTURE_DIR, 'corrupt.ts')),
            contentType: 'video/mp2t',
        },
    ],
]);

test.use({
    launchOptions: {
        args: ['--autoplay-policy=no-user-gesture-required'],
    },
    serviceWorkers: 'block',
});

test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'HLS recovery coverage targets Chromium'
);

async function servePlaybackFixtures(page: Page): Promise<void> {
    await page.route(`${FIXTURE_HOST}/**`, async (route) => {
        const fixture = PLAYBACK_FIXTURES.get(
            new URL(route.request().url()).pathname
        );
        if (!fixture) {
            await route.fulfill({
                status: 404,
                contentType: 'text/plain',
                body: 'not found',
            });
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: fixture.contentType,
            body: fixture.body,
        });
    });
}

async function openSettings(page: Page): Promise<void> {
    await page.getByRole('link', { name: 'Open settings' }).click();
    // The bare settings URL redirects to the summary; the player select
    // lives on the playback section page, behind its card.
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await expect(
        page.getByRole('button', { name: 'Back', exact: true })
    ).toBeVisible();
    await page.locator('[data-test-id="settings-section-playback"]').click();
    await page.waitForURL(/\/workspace\/settings\/playback$/);
}

async function selectAndSaveHtml5(page: Page): Promise<void> {
    const playerSelect = page.locator('[data-test-id="select-video-player"]');
    // C316 b: HTML5 is the default; choosing it again leaves nothing to save.
    // The saved settings are in the form once the select names a player; the
    // open list marks the saved one.
    await expect(playerSelect).toHaveText(/\S/);
    await playerSelect.click();
    const html5 = page.getByRole('option', {
        name: 'HTML5 video player',
        exact: true,
    });
    await expect(html5).toBeVisible();
    const already = (await html5.getAttribute('aria-selected')) === 'true';
    await html5.click();
    await expect(playerSelect).toContainText('HTML5 video player');
    if (already) return;

    const saveButton = page.getByRole('button', { name: 'Save changes' });
    await saveButton.click();
    // A successful save removes the unsaved-changes bar with its button.
    await expect(saveButton).toBeHidden();
}

async function importFatalHlsPlaylist(page: Page): Promise<void> {
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog
        .getByLabel('Insert m3u(8) playlist as text')
        .fill(FATAL_HLS_PLAYLIST);
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);
    await expectActiveSource(page, { detail: '1 channel' });
}

test('@web @m3u @playback a fatal HLS error offers no other inline player (C318 c)', async ({
    page,
}) => {
    await servePlaybackFixtures(page);
    await page.goto('/');

    await openSettings(page);
    await selectAndSaveHtml5(page);
    // Back from a settings page is their summary, then the dashboard.
    const back = page.getByRole('button', { name: 'Back', exact: true });
    await back.click();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await back.click();
    await page.waitForURL(/\/workspace\/dashboard$/);

    await importFatalHlsPlaylist(page);
    await page.getByText('1. Fatal HLS', { exact: true }).click();

    const banner = page.locator('[data-test-id="playback-diagnostic-banner"]');
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(
        banner.locator('[data-test-id="playback-diagnostic-details"]')
    ).toContainText(
        /HLS\.js[\s\S]*type=mediaError[\s\S]*details=fragParsingError[\s\S]*disposition=fatal/
    );
    // C318 c (Hugo, 3 Dec 2026 at 14:18: « supprime les autres »): HTML5 is
    // the one inline player; the web has no other player to offer.
    await expect(
        page.locator('[data-test-id^="playback-recommendation-"]')
    ).toHaveCount(0);
});
