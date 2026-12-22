import type { Locator, Page } from '@playwright/test';
import { setSwitch } from './e2e-helpers';
import { expect } from './fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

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

/**
 * Settings → General, « Stalker portals » switched on and saved, then back to
 * the page the test was on. Both moves go through the app's router (the
 * popstate it hears): nothing reloads, and a phone's bar, where Settings is
 * not a tab, is never needed.
 */
export async function showStalkerPortals(page: Page): Promise<void> {
    const back = new URL(page.url());
    const settings = '/workspace/settings/general';
    const goTo = (path: string) =>
        page.evaluate((target) => {
            window.history.pushState(null, '', target);
            window.dispatchEvent(new PopStateEvent('popstate'));
        }, path);
    const toggle = page.locator(
        '[data-test-id="show-stalker-portals-toggle"] [role="switch"]'
    );
    // Right after a page load, the router's first navigation (and its
    // redirect) can land after this one: tried again until Settings is there.
    for (let attempt = 1; ; attempt++) {
        await goTo(settings);
        try {
            await toggle.waitFor({ state: 'visible', timeout: 5_000 });
            break;
        } catch (error) {
            if (attempt === 3) throw error;
        }
    }
    // Already on: nothing to save (the save bar only comes with a change).
    if (!(await toggle.isChecked())) {
        await setSwitch(toggle, true);
        const save = page.locator('[data-test-id="save-settings"]');
        // A native submit Angular cancels: no navigation to wait for.
        await save.click({ noWaitAfter: true });
        await expect(save).toBeHidden();
    }
    // Back where the test was; the app may still redirect from there.
    await goTo(`${back.pathname}${back.search}`);
    await page.waitForURL((url) => url.pathname !== settings);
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
