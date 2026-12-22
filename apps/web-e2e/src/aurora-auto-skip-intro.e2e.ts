import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * Idea 16 (the fenêtre 4's #13, « Passer le générique »): Settings → Playback
 * offers « Skip intros automatically », on by default like the old app, kept
 * off across a reload once turned off, and found by the settings search. The
 * player reads it (`web-player-view`, the fenêtre 4's own e2e).
 */

async function openPlaybackSettings(page: Page) {
    await page.goto('/workspace/settings/playback');
    await expect(
        page.locator('[data-setting-id="auto-skip-intro"]')
    ).toBeVisible();
}

const switchOf = (page: Page) =>
    page.locator(
        '[data-test-id="toggle-auto-skip-intro"] button[role="switch"]'
    );

test.describe('Settings — skip intros automatically', () => {
    test('@settings @web Skipping intros is on by default, and turning it off is saved', async ({
        page,
    }) => {
        await page.goto('/');
        await openPlaybackSettings(page);
        const row = page.locator('[data-setting-id="auto-skip-intro"]');
        await expect(row.locator('h4')).toHaveText('Skip intros automatically');
        await expect(switchOf(page)).toHaveAttribute('aria-checked', 'true');

        await switchOf(page).click();
        await expect(switchOf(page)).toHaveAttribute('aria-checked', 'false');
        // The row now differs from its default (mock-up reglages.html).
        await expect(row.locator('h4')).toContainText('changed');

        const save = page.locator('[data-test-id="save-settings"]');
        await save.click();
        await expect(save).toBeHidden();
        await page.reload();
        await openPlaybackSettings(page);

        await expect(switchOf(page)).toHaveAttribute('aria-checked', 'false');
    });

    test('@settings @search @web The settings search finds skipping intros', async ({
        page,
    }) => {
        await page.goto('/workspace/settings/general');
        const search = page.locator('[data-test-id="settings-page-search"]');

        await search.fill('skip intro');
        await search.press('Enter');

        await expect(page).toHaveURL(/\/workspace\/settings\/playback$/);
        await expect(
            page.locator('[data-setting-id="auto-skip-intro"]')
        ).toBeFocused();
    });
});
