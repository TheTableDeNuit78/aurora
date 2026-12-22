import type { Locator, Page } from '@playwright/test';

/**
 * The channels of « Toutes les chaînes » of an M3U playlist: tiles while
 * nothing plays, then the list's rows beside the player
 * (3R-ECRANS-IPTVNATOR-M3U-STALKER-F5, 19 Dec 2026); never both at once.
 * The row's attribute is spelled out: the app writes `data-test-id`, which
 * `getByTestId` only looks for in the specs that set `testIdAttribute`.
 */
export const m3uChannels = (page: Page): Locator =>
    page
        .locator('[data-test-id="channel-item"]')
        .or(page.locator('app-m3u-live-tiles mat-card.grid-card--tile'));

/** One of them by its name, which the list's rows write after a number. */
export const m3uChannel = (page: Page, name: string): Locator =>
    m3uChannels(page).filter({ hasText: name }).first();
