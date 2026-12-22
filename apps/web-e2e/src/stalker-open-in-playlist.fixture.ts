import { expect, Page } from '@playwright/test';

/**
 * Favorites → "Open in <portal>" → the same channel selected and playing in
 * the portal's ITV section (the live counterpart of "View in portal").
 *
 * The row context menu is the entry point: it works without selecting the
 * row, unlike the EPG panel's "Open in" chip. The mock portal answers
 * `get_all_channels`, so the layout locates the channel through the full ITV
 * list and lands in its genre.
 *
 * Expects the portal to be imported already (`addStalkerPortal`).
 */
export async function verifyStalkerOpenInPlaylist(
    page: Page,
    portalName: string
): Promise<void> {
    await page.getByRole('link', { name: /live|itv/i }).click();
    await page.waitForURL(/stalker.*itv/);
    const portalUrl = new URL(page.url());
    const itvPath = portalUrl.pathname;

    // Favorite the first channel of the second category (the first row is
    // "All"), remembering its name for the round-trip assertion.
    const categories = page.locator('.category-item');
    await expect(categories.nth(1)).toBeVisible({ timeout: 10_000 });
    await categories.nth(1).click();
    const channels = page.locator('[data-test-id="channel-item"]');
    await expect(channels.first()).toBeVisible({ timeout: 20_000 });
    const channelName = (
        await channels.first().locator('.channel-name').innerText()
    ).trim();
    expect(channelName).not.toBe('');
    await channels.first().locator('.favorite-button').click();
    // The registry's star (C99 A: no icon font, so no ligature text).
    await expect(
        channels.first().locator('.favorite-button mat-icon')
    ).toHaveAttribute('data-mat-icon-name', 'star', { timeout: 10_000 });
    // The star is optimistic; the toast follows the committed local write.
    // A full reload must not destroy an in-flight favorite mutation.
    // This toast, not the only one: on a busy machine the portal is added
    // "without validation", and that toast still slides out under this one.
    const toast = page
        .locator('mat-snack-bar-container')
        .filter({ hasText: 'Added to favorites' });
    await expect(toast).toBeVisible();
    // The old Aurora's corner, the bottom right, for a lazy chunk's
    // MatSnackBar injected directly too (5-R5: the defaults are written once
    // the snack-bar chunk is loaded, not provided at startup). Centred, the
    // toast would end at about 65% of the width.
    const width = page.viewportSize()?.width ?? 0;
    await expect
        .poll(async () => {
            const box = await toast.boundingBox();
            return box ? (box.x + box.width) / width : 0;
        })
        .toBeGreaterThan(0.9);

    // Global favorites, all playlists: the row offers the jump.
    await page.goto('/workspace/global-favorites');
    // With one account the favourites draw no scope switch (both scopes hold
    // the same rows) and say so on their header; never pass on neither.
    const scopeToggle = page.locator('.scope-toggle');
    const singleAccount = page.locator(
        '.collection-header[data-scope-switch="single-account"]'
    );
    await expect(scopeToggle.or(singleAccount).first()).toBeVisible();
    if (await scopeToggle.count()) {
        await scopeToggle.getByRole('radio', { name: 'All playlists' }).click();
    }
    // The row and its menu live on « Chaînes » (« Tout » shows tiles).
    await page.locator('.fav-pill[data-pill="live"]').click();
    const favoriteRow = page
        .locator('app-global-favorites-list [data-test-id="channel-item"]')
        .filter({ hasText: channelName })
        .first();
    await expect(favoriteRow).toBeVisible({ timeout: 20_000 });
    await favoriteRow.click({ button: 'right' });
    const openInPlaylist = page.locator(
        '[data-testid="channel-open-in-playlist"]'
    );
    await expect(openInPlaylist).toBeVisible({ timeout: 10_000 });
    await expect(openInPlaylist).toContainText(portalName);
    await openInPlaylist.click();

    // Lands inside the portal's ITV section with that channel selected and
    // playing, in its own genre.
    await page.waitForURL((url) => url.pathname === itvPath, {
        timeout: 20_000,
    });
    const activeRow = page.locator('[data-test-id="channel-item"].active');
    await expect(activeRow).toContainText(channelName, { timeout: 30_000 });
    await expect(page.locator('app-web-player-view')).toBeVisible({
        timeout: 20_000,
    });
}
