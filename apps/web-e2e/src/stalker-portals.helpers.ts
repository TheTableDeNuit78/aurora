import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import { openAddPlaylist, switchOnInGeneral } from './workspace-bar.helpers';

/**
 * « Stalker portals » (C546 D, 3R-STALKER-REGLAGE-D-F1 — Hugo, 14 Dec 2026:
 * « Est-ce qu'il n'y a pas moyen juste de le désactiver? […] dans un
 * paramètre ou quoi, je vais le réactiver »): off by default in Settings →
 * General, it hides Stalker where an account is added until it is switched
 * on or a portal is already there. A test that adds a portal through the
 * dialog first switches it on, the way Hugo would.
 */

/** The add dialog's « Stalker portal » method, in English or French. */
export const STALKER_METHOD = /^\s*Stalker( portal)?\s*$/i;

/** « Stalker portals » switched on in Settings → General, then back. */
export async function showStalkerPortals(page: Page): Promise<void> {
    await switchOnInGeneral(page, 'show-stalker-portals-toggle');
}

/**
 * The add dialog with its « Stalker portal » method, opened by the app's own
 * door (`openAddPlaylist`). Without that method — the setting off and no
 * portal yet — the dialog is closed, the setting switched on, and the dialog
 * opened again. Returns the dialog.
 */
export async function openAddPlaylistWithStalker(page: Page): Promise<Locator> {
    const dialog = page.locator('mat-dialog-container');
    const stalker = dialog.getByRole('radio', { name: STALKER_METHOD });
    await openAddPlaylist(page);
    // The pills come with the dialog: the first one drawn means all are.
    await expect(dialog.getByRole('radio').first()).toBeVisible();
    if ((await stalker.count()) === 0) {
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await showStalkerPortals(page);
        await openAddPlaylist(page);
    }
    await expect(stalker).toBeVisible();
    return dialog;
}

/**
 * The add dialog closed, once « Add playlist » has found the portal. It says
 * « Validating portal… » until then, and the app gives each address it tries
 * 20 s (`PROBE_TIMEOUT_MS`, stalker-portal-discovery.service.ts); a plain
 * `toBeHidden()` gave it 5, too few on a busy machine (stalker.e2e.ts:190,
 * 16 Dec 2026 at 06:39). Only a failing test waits longer.
 */
export async function expectStalkerPortalAdded(dialog: Locator): Promise<void> {
    await expect(dialog).toBeHidden({ timeout: 20_000 });
}
