import { expect, type Page } from '@playwright/test';
import { openAddPlaylist } from './workspace-bar.helpers';
import { xtreamLiveChannel } from './xtream-live-channel.helpers';

export const liveFormatMock = `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}`;
export type LiveFormatPlayer = 'html5';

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

/** C63 A: the category's tiles, then its list once a channel plays. */
export const liveChannels = (page: Page) => xtreamLiveChannel(page);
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
