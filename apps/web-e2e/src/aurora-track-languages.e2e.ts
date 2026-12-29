import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56): Settings → Playback offers a
 * preferred audio language and a preferred subtitle language, « None » until
 * picked, kept across a reload and found by the settings search. The players
 * read them (`libs/ui/playback`, the fenêtre 4's own e2e).
 */

async function openPlaybackSettings(page: Page) {
    await page.goto('/workspace/settings/playback');
    await expect(
        page.locator('[data-test-id="track-languages-card"]')
    ).toBeVisible();
}

test.describe('Settings — preferred track languages', () => {
    test('@settings @web Preferred audio and subtitle languages are picked in a list and saved', async ({
        page,
    }) => {
        await page.goto('/');
        await openPlaybackSettings(page);
        const card = page.locator('[data-test-id="track-languages-card"]');
        const audio = page.locator(
            '[data-test-id="select-preferred-audio-language"]'
        );
        const subtitles = page.locator(
            '[data-test-id="select-preferred-subtitle-language"]'
        );
        await expect(card.locator('h3')).toHaveText('Track languages');
        await expect(audio).toContainText('None');
        await expect(subtitles).toContainText('None');

        await audio.click();
        const options = page.locator('mat-option');
        await expect(options).toHaveCount(16);
        await expect(options.nth(0)).toHaveText('None');
        await expect(options.nth(1)).toHaveText('French');
        await expect(options.nth(2)).toHaveText('English');
        await page
            .locator('mat-option[data-test-id="track-language-en"]')
            .click();
        await subtitles.click();
        await page
            .locator('mat-option[data-test-id="track-language-fr"]')
            .click();

        // Each row now differs from its default (mock-up reglages.html).
        await expect(
            page.locator('[data-setting-id="preferred-audio-language"] h4')
        ).toContainText('changed');

        const save = page.locator('[data-test-id="save-settings"]');
        await save.click();
        await expect(save).toBeHidden();
        await page.reload();
        await openPlaybackSettings(page);

        await expect(audio).toContainText('English');
        await expect(subtitles).toContainText('French');
    });

    test('@settings @search @web The settings search finds the preferred subtitle language', async ({
        page,
    }) => {
        await page.goto('/workspace/settings/general');
        const search = page.locator('[data-test-id="settings-page-search"]');

        await search.fill('preferred subtitle');
        await search.press('Enter');

        await expect(page).toHaveURL(/\/workspace\/settings\/playback$/);
        await expect(
            page.locator('[data-setting-id="preferred-subtitle-language"]')
        ).toBeFocused();
    });
});
