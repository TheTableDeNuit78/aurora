import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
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

test('@settings @sources @web radio choices follow the keyboard and Discard, and ordinary actions share the kit', async ({
    page,
}) => {
    test.setTimeout(90_000);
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

    await test.step('ordinary actions share the kit, including disabled controls', async () => {
        // The staged guide view, given back.
        await page.locator('[data-test-id="discard-settings"]').click();
        // Aurora is the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49): the
        // kit is checked on it, where IPTVnator checked its Light and Dark.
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

    await test.step('import methods keep one tab stop and select with arrows', async () => {
        await openAddPlaylist(page);
        const group = page.getByRole('radiogroup', {
            name: 'Connection method',
        });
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
});
