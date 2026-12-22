import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { newServerPage } from './server-storage-pwa.helpers';
import { openAddPlaylist } from './workspace-bar.helpers';

async function openSection(page: Page, section = 'appearance') {
    await page.goto(`/workspace/settings/${section}`);
    await expect(page.locator('.settings-container')).toBeVisible({
        timeout: 20000,
    });
}

async function expectRovingGroup(group: Locator, selected: Locator) {
    await expect(selected).toHaveAttribute('aria-checked', 'true');
    await expect(selected).toHaveAttribute('tabindex', '0');
    await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
}

test('@settings @web radio choices follow arrows, Home/End and Discard', async ({
    page,
}) => {
    await openSection(page);
    // The cover size (the theme group left: Aurora alone, C99 A).
    const covers = page.locator('[data-test-id="select-cover-size"]');
    const size = (name: string) =>
        covers.getByRole('radio', { name, exact: true });
    const small = size('Small');
    const medium = size('Medium');
    await small.click();
    // The click is drawn first: an arrow pressed within the same frame
    // would still see Medium as the checked notch (no person is that quick).
    await expectRovingGroup(covers, small);
    // Back to the saved size by the keyboard: the trial closes, and the tab
    // stop follows.
    await small.press('ArrowRight');
    await expectRovingGroup(covers, medium);
    await expect(medium).toBeFocused();
    await medium.press('Home');
    await expectRovingGroup(covers, size('Extra small'));
    await size('Extra small').press('End');
    await expectRovingGroup(covers, size('Large'));
    await size('Large').press('ArrowRight');
    await expectRovingGroup(covers, size('Extra small'));
    await page.locator('[data-test-id="discard-settings"]').click();
    // Back to the saved size, Medium.
    await expectRovingGroup(covers, medium);

    await medium.press('ArrowDown');
    await expectRovingGroup(covers, size('Large'));
    await page.locator('[data-test-id="discard-settings"]').click();
    await page.locator('[data-test-id="settings-section-epg"]').click();
    const guide = page.locator('[data-test-id="select-epg-view-mode"]');
    await guide
        .getByRole('radio', { name: 'Timeline', exact: true })
        .press('ArrowRight');
    await expectRovingGroup(
        guide,
        guide.getByRole('radio', { name: 'List', exact: true })
    );
});

test('@sources @web import methods keep one tab stop and select with arrows', async ({
    page,
}) => {
    await page.goto('/');
    await openAddPlaylist(page);
    const group = page.getByRole('radiogroup', { name: 'Connection method' });
    const first = group.getByRole('radio', { name: /^M3U URL/ });
    await first.press('ArrowRight');
    const file = group.getByRole('radio', { name: /^M3U file/ });
    await expectRovingGroup(group, file);
    await expect(file).toBeFocused();
    await file.press('End');
    await expectRovingGroup(
        group,
        group.getByRole('radio', { name: /^Auto-detect/ })
    );
    await group
        .getByRole('radio', { name: /^Auto-detect/ })
        .press('ArrowRight');
    await expectRovingGroup(group, first);
});

// Aurora is the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49): the
// kit is checked on it, where IPTVnator checked its Light and Dark.
for (const theme of ['Aurora'] as const) {
    test(`@settings @web ${theme} ordinary actions share the kit, including disabled controls`, async ({
        page,
    }) => {
        await openSection(page);
        await expect(page.locator('body')).toHaveAttribute(
            'data-app-theme',
            'aurora'
        );
        await page.locator('[data-test-id="settings-section-backup"]').click();
        const importButton = page.getByRole('button', {
            name: 'Import',
            exact: true,
        });
        await expect(importButton).toHaveCSS('border-top-left-radius', '10px');
        await expect(importButton).toHaveCSS('height', '40px');
        await expect(importButton).toHaveCSS('border-top-style', 'none');
        await importButton.hover();
        await importButton.press('Tab');
        await expect(
            page.getByRole('button', { name: 'Export', exact: true })
        ).toBeFocused();
        await page.locator('[data-test-id="settings-section-tmdb"]').click();
        const clear = page.getByRole('button', {
            name: 'Clear cache',
            exact: true,
        });
        await expect(clear).toBeDisabled();
        await expect(clear).toHaveCSS('border-top-left-radius', '10px');
        await expect(clear).toHaveCSS('opacity', '0.4');
    });
}

for (const theme of ['light', 'dark'] as const) {
    test(`@settings @self-hosted ${theme} shared-source actions use the kit primary, secondary and destructive roles`, async ({
        browser,
    }) => {
        const page = await newServerPage(browser);
        try {
            await page.emulateMedia({ colorScheme: theme });
            await openSection(page, 'server');
            const section = page.locator('#server');
            const connect = section.getByRole('button', {
                name: 'Connected',
                exact: true,
            });
            const check = section.getByRole('button', {
                name: 'Check connection',
                exact: true,
            });
            const importSources = section.getByRole('button', {
                name: 'Import local sources',
                exact: true,
            });
            const disconnect = section.getByRole('button', {
                name: 'Disconnect',
                exact: true,
            });
            await expect(connect).toBeDisabled();
            await expect(connect).toHaveCSS('opacity', '0.4');
            await expect(connect).toHaveClass(/settings-primary-button/);
            await expect(disconnect).toHaveClass(/app-destructive-button/);
            for (const button of [connect, check, importSources, disconnect]) {
                await expect(button).toHaveCSS('height', '40px');
                await expect(button).toHaveCSS(
                    'border-top-left-radius',
                    '10px'
                );
                await expect(button).toHaveCSS('border-top-style', 'none');
            }

            const background = (button: Locator) =>
                button.evaluate(
                    (element) => getComputedStyle(element).backgroundColor
                );
            const secondary = await background(check);
            expect(await background(importSources)).toBe(secondary);
            expect(await background(connect)).not.toBe(secondary);
            expect(await background(disconnect)).not.toBe(secondary);

            await check.press('Tab');
            await expect(importSources).toBeFocused();
            await check.press('Enter');
            await expect(check).toBeEnabled();
        } finally {
            await page.context().close();
        }
    });
}
