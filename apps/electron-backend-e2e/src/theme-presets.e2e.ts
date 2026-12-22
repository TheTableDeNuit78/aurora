import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    restartElectronApp,
    saveSettings,
    test,
} from './electron-test-fixtures';
import { expectTextContrast } from './theme-contrast';

// C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora is the app's only
// theme. Settings offer no theme any more, and a profile saved with another
// one — System included — opens in Aurora after a real restart.

async function expectAurora(page: Page) {
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-app-theme', 'aurora');
    await expect(body).toHaveClass(/dark-theme/);
    await expect(body).not.toHaveClass(/light-theme/);
}

/** The settings as `@ngx-pwa/local-storage` keeps them in IndexedDB. */
function savedSettings(page: Page, theme?: string, preset?: string) {
    return page.evaluate(
        async ({ theme, preset }) => {
            if (preset) localStorage.setItem('aurora:theme-preset', preset);
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open('ngStorage');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            try {
                return await new Promise<unknown>((resolve, reject) => {
                    const tx = db.transaction(
                        'localStorage',
                        theme ? 'readwrite' : 'readonly'
                    );
                    const store = tx.objectStore('localStorage');
                    const read = store.get('settings');
                    read.onsuccess = () => {
                        const saved =
                            read.result && typeof read.result === 'object'
                                ? (read.result as Record<string, unknown>)
                                : {};
                        if (theme) store.put({ ...saved, theme }, 'settings');
                        resolve(theme ?? saved['theme']);
                    };
                    tx.onerror = () => reject(tx.error);
                });
            } finally {
                db.close();
            }
        },
        { theme, preset }
    );
}

test.describe('Electron theme: Aurora alone', () => {
    test('@theme @settings @electron offers no theme to pick, and stays Aurora whatever the OS says', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(page.getByTestId('select-cover-size')).toBeVisible();
            await expect(page.getByTestId('select-theme')).toHaveCount(0);
            await expect(page.locator('[data-theme-preview]')).toHaveCount(0);
            for (const colorScheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme });
                await expectAurora(page);
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    for (const [theme, preset] of [
        ['LIGHT_THEME', 'light'],
        ['NIGHT_OWL_THEME', 'night-owl'],
        ['BLACK_OLED_THEME', 'black-oled'],
        ['SYSTEM_THEME', 'light'],
    ] as const) {
        test(`@theme @settings @persistence @electron opens a profile saved in ${theme} in Aurora across a process restart`, async ({
            dataDir,
        }) => {
            let app = await launchElectronApp(dataDir);
            try {
                // A complete saved profile first, then the old theme in it.
                await openSettings(app.mainWindow);
                await openSettingsSection(app.mainWindow, 'appearance');
                await app.mainWindow.getByTestId('cover-size-large').click();
                await saveSettings(app.mainWindow);
                expect(await savedSettings(app.mainWindow, theme, preset)).toBe(
                    theme
                );

                app = await restartElectronApp(app, dataDir);
                await app.mainWindow.emulateMedia({ colorScheme: 'light' });
                await expectAurora(app.mainWindow);
                await openSettings(app.mainWindow);
                await openSettingsSection(app.mainWindow, 'appearance');
                await expect(
                    app.mainWindow.getByTestId('cover-size-large')
                ).toHaveAttribute('aria-checked', 'true');
                await expect(
                    app.mainWindow.getByTestId('select-theme')
                ).toHaveCount(0);

                // The next save writes Aurora over the old value.
                await app.mainWindow.getByTestId('cover-size-medium').click();
                await saveSettings(app.mainWindow);
                await expect
                    .poll(() => savedSettings(app.mainWindow))
                    .toBe('AURORA_THEME');
                await expectAurora(app.mainWindow);
            } finally {
                await closeElectronApp(app);
            }
        });
    }

    test('@theme @settings @accessibility @electron keeps one tab stop on Appearance, the cover size', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            const group = page.getByTestId('select-cover-size');
            await expect(
                page.locator('#appearance [role="radiogroup"]')
            ).toHaveCount(1);
            await expect(group.getByRole('radio')).toHaveCount(4);
            const notch = (size: string) =>
                page.getByTestId(`cover-size-${size}`);
            await notch('medium').focus();
            for (const [key, selected] of [
                ['Home', 'xsmall'],
                ['ArrowRight', 'small'],
                ['ArrowDown', 'medium'],
                ['End', 'large'],
                ['ArrowRight', 'xsmall'],
                ['ArrowLeft', 'large'],
            ] as const) {
                await page.keyboard.press(key);
                await expect(notch(selected)).toBeFocused();
                await expect(notch(selected)).toHaveAttribute(
                    'aria-checked',
                    'true'
                );
                await expect(
                    group.locator('[role="radio"][tabindex="0"]')
                ).toHaveCount(1);
            }
            await page.getByTestId('discard-settings').click();
            await expect(notch('medium')).toHaveAttribute(
                'aria-checked',
                'true'
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@theme @settings @accessibility @electron renders readable settings and Material overlays in Aurora', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expectAurora(page);
            for (const notch of await page
                .getByTestId('select-cover-size')
                .getByRole('radio')
                .all()) {
                await expectTextContrast(notch);
            }
            await openSettingsSection(page, 'general');
            await expectTextContrast(page.locator('#language-label'));
            await expectTextContrast(
                page.locator('[data-setting-id="language"] p')
            );
            const select = page.getByTestId('select-language');
            await expectTextContrast(
                select.locator('.mat-mdc-select-value-text')
            );
            await select.click();
            const selected = page.locator(
                'mat-option[aria-selected="true"] .mdc-list-item__primary-text'
            );
            await expectTextContrast(selected);
            await page.keyboard.press('Escape');
            await expect(selected).toBeHidden();
        } finally {
            await closeElectronApp(app);
        }
    });
});

test('@theme @settings @electron cover-size names fit a narrow desktop settings pane', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await openSettings(page);
        await page.getByTestId('select-language').click();
        // Aurora ships English and French only (Hugo, 16 nov. 2026).
        await page
            .getByRole('option', { name: 'Français', exact: true })
            .click();
        await openSettingsSection(page, 'appearance');
        const slider = page.getByTestId('select-cover-size');
        await expect(slider.getByRole('radio')).toHaveCount(4);
        // The theme screens this test measured left with the theme row
        // (C99 A): the slider's four French names, left to right or right to
        // left, stay whole in a 700px desktop window and the phone layout
        // (under 640px).
        for (const width of [700, 560]) {
            await app.electronApp.evaluate(
                ({ BrowserWindow }, contentWidth) => {
                    const window = BrowserWindow.getAllWindows()[0];
                    window.setMinimumSize(500, 500);
                    window.setContentSize(contentWidth, 1000);
                },
                width
            );
            await expect
                .poll(() => page.evaluate(() => window.innerWidth))
                .toBe(width);
            for (const direction of ['ltr', 'rtl'] as const) {
                await slider.evaluate((el, dir) => {
                    el.setAttribute('dir', dir);
                }, direction);
                await expect
                    .poll(() =>
                        slider.evaluate((el) => {
                            const box = el.getBoundingClientRect();
                            const notches = [
                                ...el.querySelectorAll<HTMLElement>(
                                    '[role="radio"]'
                                ),
                            ];
                            return (
                                notches.length === 4 &&
                                box.left >= 0 &&
                                box.right <= window.innerWidth &&
                                notches.every((notch) => {
                                    const name = notch.getBoundingClientRect();
                                    return (
                                        name.left >= box.left - 0.5 &&
                                        name.right <= box.right + 0.5 &&
                                        notch.scrollWidth <=
                                            notch.clientWidth + 1
                                    );
                                })
                            );
                        })
                    )
                    .toBe(true);
            }
        }
    } finally {
        await closeElectronApp(app);
    }
});
