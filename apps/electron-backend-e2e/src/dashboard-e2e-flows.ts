import type { Page } from '@playwright/test';
import { expect } from './electron-test-fixtures';

// Steps that put content on the dashboard: favourites from the Live TV list
// and from a detail page, and the way back from that detail page.

async function pressHeaderBack(page: Page): Promise<void> {
    const backButton = page.getByTestId('workspace-header-back');
    await expect(backButton).toBeVisible({ timeout: 20000 });
    try {
        await backButton.click({ timeout: 5000 });
    } catch {
        await backButton.evaluate((button: HTMLButtonElement) =>
            button.click()
        );
    }
}

/**
 * The first level of a playing detail's Back (S2-3b): its player closes, the
 * page stays. A test that leaves the page by the history afterwards leaves
 * nothing playing — on a PC, a page left while it plays keeps the film going
 * in the mini (4b-1, C559 1 A).
 */
export async function closePlayingDetail(page: Page): Promise<void> {
    const watching = page.locator('app-portal-detail-shell.shell-host--watch');
    if ((await watching.count()) > 0) {
        await pressHeaderBack(page);
        await expect(watching).toHaveCount(0, { timeout: 20000 });
    }
}

export async function goBackFromDetail(page: Page): Promise<void> {
    // Return to the list. The header's Back steps back one level, as Escape
    // (S2-3b): a playing detail closes its player first, then leaves.
    await closePlayingDetail(page);
    await pressHeaderBack(page);
}

// By accessible name, not class: the Xtream movie detail's favorite control is
// an icon-only button that carries its label in aria-label, while series and
// Stalker details still use the labeled variant. This matches both.
export async function addCurrentDetailToFavorites(page: Page): Promise<void> {
    const addButton = page
        .getByRole('button', { name: /add to favorites/i })
        .first();

    await expect(addButton).toBeVisible({ timeout: 20000 });
    await addButton.click();
    await expect(
        page.getByRole('button', { name: /remove from favorites/i }).first()
    ).toBeVisible({
        timeout: 20000,
    });
}

export async function toggleFavoriteForChannel(
    page: Page,
    title: string
): Promise<void> {
    const item = page
        .locator('[data-test-id="channel-item"]')
        .filter({ hasText: title })
        .first();
    // A category of Direct keeps its tiles until a channel plays (C63 A,
    // Hugo, 18 Nov 2026 at 12:55): then the star is the tile's (C68 A).
    const tile = page
        .locator(
            'app-live-stream-layout mat-card.grid-card--tile, app-m3u-live-tiles mat-card.grid-card--tile'
        )
        .and(page.getByTitle(title, { exact: true }))
        .first();

    await expect(item.or(tile).first()).toBeVisible({ timeout: 20000 });
    if (!(await item.isVisible())) {
        const star = tile.getByTestId('grid-card-fav');
        await tile.hover();
        await star.click();
        await expect(star).toHaveAttribute('aria-pressed', 'true');
        return;
    }
    await item.hover();
    await item.locator('.favorite-button').first().click();
    // The registry's star (C99 A: no icon font, so no ligature text).
    await expect(
        item.locator('.favorite-button mat-icon').first()
    ).toHaveAttribute('data-mat-icon-name', /star/);
}
