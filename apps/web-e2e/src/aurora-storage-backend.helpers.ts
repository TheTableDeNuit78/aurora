import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { newServerPage } from './server-storage-pwa.helpers';

/**
 * 3R-E2E-VOISINS-ROUGES-MASTER-F5 (C492 B, Hugo, 10 Dec 2026 at 21:50:
 * « 492B »): Aurora's phone specs keep their accounts on a storage backend of
 * their own. The one of playwright.config.ts is server-storage.e2e.ts's alone
 * — it deletes every playlist before each of its tests (`DELETE
 * /v1/playlists`), which wiped the accounts of the phone specs running beside
 * it: a PUT answered 404, the phone fell back to « Ajoute ton abonnement ».
 */
export const AURORA_STORAGE_BACKEND_URL = `http://localhost:${
    process.env['AURORA_STORAGE_BACKEND_PORT'] ?? '3336'
}`;

/** A fresh « device » whose runtime config points at Aurora's backend. */
export function newAuroraServerPage(
    browser: Browser,
    screen?: BrowserContextOptions
): Promise<Page> {
    return newServerPage(browser, AURORA_STORAGE_BACKEND_URL, screen);
}
