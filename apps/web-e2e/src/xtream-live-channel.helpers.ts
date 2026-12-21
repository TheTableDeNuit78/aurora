import { expect, type Locator, type Page } from '@playwright/test';

const LIVE_ROWS = 'app-live-stream-layout [data-test-id="channel-item"]';
const LIVE_TILES = 'app-live-stream-layout mat-card.grid-card--tile';

/**
 * C63 A (Hugo, 18 Nov 2026 at 12:55): a category of Xtream Live TV shows its
 * channels as tiles until one plays; the channel list and the player come
 * with the first channel played. A channel of the open category is its row
 * once the list is there and its tile before — never both at once, as the
 * list replaces the tiles. A tile's `title` is the channel's name.
 */
export function xtreamLiveChannel(page: Page, name?: string): Locator {
    const rows = page.locator(LIVE_ROWS);
    if (name === undefined) {
        return rows.or(page.locator(LIVE_TILES));
    }
    return rows.filter({ hasText: name }).or(xtreamLiveTile(page, name));
}

/** The tile of a channel, before the category's list (its star: `grid-card-fav`). */
export function xtreamLiveTile(page: Page, name: string): Locator {
    return page.locator(LIVE_TILES).and(page.getByTitle(name, { exact: true }));
}

/**
 * Plays a channel of the open category — its tile, or its row once the list
 * is there — and waits for the list, so the caller reads the played channel's
 * row (`.active`, its programme, its favourite star) as before C63.
 */
export async function playXtreamLiveChannel(
    page: Page,
    name?: string
): Promise<Locator> {
    const channel = xtreamLiveChannel(page, name).first();
    await expect(channel).toBeVisible({ timeout: 20_000 });
    await channel.click();
    const rows = page.locator(LIVE_ROWS);
    const row = (
        name === undefined ? rows : rows.filter({ hasText: name })
    ).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    return row;
}
