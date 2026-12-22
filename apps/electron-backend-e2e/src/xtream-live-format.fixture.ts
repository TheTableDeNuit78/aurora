import { expect, type Page } from '@playwright/test';
import {
    openSettings,
    openSettingsSection,
    saveSettings,
} from './electron-test-fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * Settings → Playback, the player chosen by its option's test id. Saved only
 * when it was not the saved player already: HTML5 is the default (C316 b),
 * and choosing it on a fresh profile changes nothing to save. The open list
 * marks the saved player (`aria-selected`); the select's text could still be
 * empty right after it shows, and read as « another player » (3 Dec 2026).
 */
export async function choosePlayer(page: Page, player: string): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'playback');
    const select = page.getByTestId('select-video-player');
    // The saved settings are in the form once the select names a player.
    await expect(select).toHaveText(/\S/);
    await select.click();
    const option = page.getByRole('listbox').getByTestId(player);
    await expect(option).toBeVisible();
    const already = (await option.getAttribute('aria-selected')) === 'true';
    await option.click();
    await expect(page.getByRole('listbox')).toBeHidden();
    if (!already) await saveSettings(page);
}

export const liveFormatMock = `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}`;
export type LiveFormatPlayer = 'html5';

export async function configureLiveFormat(
    page: Page,
    player: LiveFormatPlayer,
    format = 'auto'
) {
    await page.getByRole('link', { name: 'Open settings' }).click();
    await page.locator('[data-test-id="settings-section-playback"]').click();
    await page.locator('[data-test-id="select-video-player"]').click();
    await page
        .getByRole('option', {
            name: {
                html5: 'HTML5 video player',
            }[player],
            exact: true,
        })
        .click();
    await page.locator('[data-test-id="select-stream-format"]').click();
    await page.getByRole('option', { name: format, exact: true }).click();
    // C316 b: HTML5 and auto are the defaults; choosing them saves nothing.
    if (player !== 'html5' || format !== 'auto') {
        const save = page.getByRole('button', { name: 'Save changes' });
        await expect(save).toBeVisible();
        await save.click();
        await expect(save).toBeHidden();
    }
    // Back from a settings page is their summary, then the page before.
    const back = page.getByRole('button', { name: 'Back', exact: true });
    await back.click();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await back.click();
    await page.waitForURL((url) => !url.href.includes('/workspace/settings'));
}

export async function addLiveFormatPortal(page: Page) {
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Xtream credentials/i }).click();
    await dialog.locator('#title').fill('Synthetic live');
    await dialog.locator('#serverUrl').fill(liveFormatMock);
    await dialog.locator('#username').fill('live-fallback');
    await dialog.locator('#password').fill('live-fallback');
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await page.waitForURL(/xtreams.*vod/);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    // The column turns to the live categories only once the navigation
    // ends; clicked before, the first row is a Movies category.
    await expect(
        page.getByRole('heading', { name: 'Live Categories', exact: true })
    ).toBeVisible();
    await page.locator('.context-panel .category-item').first().click();
    await expect(liveChannels(page).first()).toBeVisible();
}

/**
 * A channel of Direct to play: its row, or its tile while a category shows
 * its tiles (C63 A, Hugo, 18 Nov 2026 at 12:55) — never both at once.
 */
export const liveChannels = (page: Page) =>
    page.locator(
        'app-live-stream-layout [data-test-id="channel-item"], app-live-stream-layout mat-card.grid-card--tile'
    );
export function observeLiveFormatMedia(page: Page) {
    const media: { file: string; status: number }[] = [];
    page.on('response', (response) => {
        if (response.url().startsWith(`${liveFormatMock}/live/`))
            media.push({
                file: new URL(response.url()).pathname.split('/').pop() ?? '',
                status: response.status(),
            });
    });
    return media;
}
export async function expectLiveFormatPlaying(
    page: Page,
    player: LiveFormatPlayer
) {
    await expect(
        page.locator(`app-${player === 'html5' ? 'html-video' : player}-player`)
    ).toBeVisible();
    const video = page.locator('app-web-player-view video').first();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), {
            timeout: 50_000,
        })
        .toBeGreaterThan(0.5);
    return video;
}
