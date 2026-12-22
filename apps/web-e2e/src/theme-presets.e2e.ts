import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora is the app's only
// theme. The theme row left the settings and their search, and a profile
// saved with another theme — System included — opens in Aurora, from the
// very first frame.

async function expectAurora(page: Page) {
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-app-theme', 'aurora');
    await expect(body).toHaveClass(/dark-theme/);
}

async function openAppearance(page: Page) {
    // The settings open on their summary: its Appearance card.
    await page.locator('a[href$="/workspace/settings"]').click();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await page.locator('[data-test-id="settings-section-appearance"]').click();
    await expect(
        page.locator('[data-test-id="select-cover-size"]')
    ).toBeVisible();
}

/**
 * Writes `theme` into the saved settings (the store `@ngx-pwa/local-storage`
 * keeps in IndexedDB: database « ngStorage », store « localStorage », key
 * « settings ») and the preset an older version left for its first frame.
 */
async function saveOldTheme(page: Page, theme: string, preset: string) {
    await page.evaluate(
        async ({ theme, preset }) => {
            localStorage.setItem('aurora:theme-preset', preset);
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open('ngStorage');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            try {
                await new Promise<void>((resolve, reject) => {
                    const tx = db.transaction('localStorage', 'readwrite');
                    const store = tx.objectStore('localStorage');
                    const read = store.get('settings');
                    read.onsuccess = () => {
                        const saved =
                            read.result && typeof read.result === 'object'
                                ? read.result
                                : {};
                        store.put({ ...saved, theme }, 'settings');
                    };
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error);
                });
            } finally {
                db.close();
            }
        },
        { theme, preset }
    );
}

test.describe('PWA theme: Aurora alone', () => {
    test('@theme @settings @search @persistence @pwa @web Aurora is the only theme, whatever is picked, searched, saved or left by an older version', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await page.goto('/');
        await openAppearance(page);

        await expect
            .poll(() =>
                page
                    .locator('[data-setting-id]')
                    .evaluateAll((rows) =>
                        rows.map((row) => row.getAttribute('data-setting-id'))
                    )
            )
            .toEqual(['cover-size', 'cover-titles', 'bar-order']);
        await expect(page.locator('[data-test-id="select-theme"]')).toHaveCount(
            0
        );
        await expect(page.locator('[data-theme-preview]')).toHaveCount(0);
        for (const colorScheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme });
            await expectAurora(page);
        }

        await test.step('the search reveals the Appearance rows, and no theme row', async () => {
            // The page's own field: the bar has none on Settings (defect #20).
            const search = page.locator(
                '[data-test-id="settings-page-search"]'
            );
            for (const [term, id] of [
                ['cover size', 'cover-size'],
                ['cover titles', 'cover-titles'],
            ]) {
                await page
                    .locator('[data-test-id="settings-section-general"]')
                    .click();
                await search.fill(term);
                await page
                    .locator(`[data-test-id="settings-search-result-${id}"]`)
                    .click();
                await expect(page).toHaveURL(
                    /\/workspace\/settings\/appearance$/
                );
                const row = page.locator(`[data-setting-id="${id}"]`);
                await expect(row).toBeFocused();
                await expect(row).toHaveClass(/setting-item--revealed/);
            }
            for (const term of ['theme', 'night owl', 'dark']) {
                await search.fill(term);
                await expect(
                    page.locator(
                        '[data-test-id="settings-search-result-theme"]'
                    )
                ).toHaveCount(0);
            }
            // The command palette, which found « cover size » too, left the app
            // (3R-PALETTE-CTRL-K-SUPPRIMER-F1): the page's field above is its door.
            await search.fill('');
        });

        await test.step('staged Appearance and General edits go through Save and Discard', async () => {
            const section = (id: string) =>
                page.locator(`[data-test-id="settings-section-${id}"]`);
            const dirty = (id: string) =>
                page.locator(`[data-test-id="settings-section-dirty-${id}"]`);
            const message = page.locator(
                '[data-test-id="settings-unsaved-message"]'
            );
            const prefix = page
                .locator('[data-test-id="strip-country-prefix-toggle"]')
                .getByRole('switch');
            const titles = page
                .locator('[data-test-id="cover-titles-toggle"]')
                .getByRole('switch');
            const large = page.locator('[data-test-id="cover-size-large"]');

            await section('general').click();
            await expect(page.locator('[data-setting-id="theme"]')).toHaveCount(
                0
            );
            const savedPrefix = await prefix.isChecked();
            await prefix.click();
            await section('appearance').click();
            await large.click();
            await titles.click();
            await expect(message).toHaveText('3 unsaved changes');
            await expect(dirty('general')).toBeVisible();
            await expect(dirty('appearance')).toBeVisible();
            await section('general').click();
            await expect(prefix).toBeChecked({ checked: !savedPrefix });
            await section('appearance').click();
            await expect(titles).not.toBeChecked();
            await page.locator('[data-test-id="discard-settings"]').click();
            await expectAurora(page);
            await expect(titles).toBeChecked();
            await expect(large).toHaveAttribute('aria-checked', 'false');
            await expect(dirty('appearance')).toHaveCount(0);
            await expect(dirty('general')).toHaveCount(0);
            await section('general').click();
            await expect(prefix).toBeChecked({ checked: savedPrefix });

            await prefix.click();
            await section('appearance').click();
            await large.click();
            await titles.click();
            await section('general').click();
            await page.keyboard.press('Control+s');
            await expect(message).toBeHidden();
            await page.reload();
            await expectAurora(page);
            await openAppearance(page);
            await expect(titles).not.toBeChecked();
            await expect(large).toHaveAttribute('aria-checked', 'true');
            await section('general').click();
            await expect(prefix).toBeChecked({ checked: !savedPrefix });
        });

        // The preset on <body> when the page is parsed: early-theme.ts
        // has run (module scripts run before DOMContentLoaded).
        await page.addInitScript(() => {
            document.addEventListener('DOMContentLoaded', () => {
                (window as { firstPreset?: string }).firstPreset =
                    document.body.dataset['appTheme'];
            });
        });
        await page.emulateMedia({ colorScheme: 'light' });
        // Each round picks a size the one before did not keep: there is a change to save.
        for (const [theme, preset, size] of [
            ['LIGHT_THEME', 'light', 'xsmall'],
            ['CREAM_THEME', 'cream', 'large'],
            ['MOCHA_THEME', 'mocha', 'xsmall'],
            ['SYSTEM_THEME', 'light', 'large'],
        ] as const) {
            await test.step(`a profile saved in ${theme} opens in Aurora from its first frame`, async () => {
                await saveOldTheme(page, theme, preset);
                await page.reload();
                await expectAurora(page);
                expect(
                    await page.evaluate(
                        () => (window as { firstPreset?: string }).firstPreset
                    )
                ).toBe('aurora');

                // The next save writes the settings without the old value. On
                // Appearance the staged size is a trial (no save bar): Ctrl+S
                // closes it, then the write lands.
                await openAppearance(page);
                await page
                    .locator(`[data-test-id="cover-size-${size}"]`)
                    .click();
                const trial = page.locator('[data-test-id="settings-trial"]');
                await expect(trial).toBeVisible();
                await page.keyboard.press('Control+s');
                await expect(trial).toHaveCount(0);
                await expect
                    .poll(() =>
                        page.evaluate(async () => {
                            const db = await new Promise<IDBDatabase>(
                                (resolve, reject) => {
                                    const request = indexedDB.open('ngStorage');
                                    request.onsuccess = () =>
                                        resolve(request.result);
                                    request.onerror = () =>
                                        reject(request.error);
                                }
                            );
                            try {
                                return await new Promise<unknown>(
                                    (resolve, reject) => {
                                        const read = db
                                            .transaction('localStorage')
                                            .objectStore('localStorage')
                                            .get('settings');
                                        read.onsuccess = () =>
                                            resolve(
                                                (
                                                    read.result as {
                                                        theme?: unknown;
                                                    }
                                                )?.theme
                                            );
                                        read.onerror = () => reject(read.error);
                                    }
                                );
                            } finally {
                                db.close();
                            }
                        })
                    )
                    .toBeUndefined();
            });
        }
    });
});
