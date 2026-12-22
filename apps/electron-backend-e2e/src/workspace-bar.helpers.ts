import type { Page } from '@playwright/test';

/**
 * The old Aurora's single top bar (Hugo, 17 Nov 2026 at 14:09: "tu fais
 * vraiment comme avant"): the screens a narrow window cannot fit, and the
 * keyboard list, end its "More" panel. R3 (Hugo, 29 Nov 2026 at 20:15)
 * took the rest out of it: "+", the account switcher, the advanced and
 * global searches, "Recently added".
 */
export async function openBarMore(page: Page): Promise<void> {
    const panel = page.locator('#rail-more-panel');
    if (!(await panel.isVisible())) {
        await page.locator('[data-test-id="rail-more"]').click();
    }
    await panel.waitFor({ state: 'visible' });
}

/** A command of the palette (Ctrl+K), by its label. */
export async function runPaletteCommand(
    page: Page,
    label: RegExp
): Promise<void> {
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.locator('body').focus();
    await page.keyboard.press(`${modifier}+K`);
    const palette = page.locator(
        'mat-dialog-container app-workspace-command-palette'
    );
    await palette.waitFor({ state: 'visible' });
    // The palette opens on the page's search (IPTVnator's): on a Search page
    // with « Fixture Beta » typed, it listed no command at all. Its field
    // emptied, every command shows.
    await palette.locator('input[type="search"]').fill('');
    await palette
        .locator('button.palette-command')
        .filter({
            has: page.locator('.palette-command__label', { hasText: label }),
        })
        .click();
    // A command closes the palette, then acts. While it leaves, it is still
    // the last dialog: a dialog the command opens is looked for once it has
    // gone (R3, 29 Nov 2026: the add-a-source dialog's buttons were looked
    // for in the leaving palette, and every account added timed out).
    await page
        .locator('app-workspace-command-palette')
        .waitFor({ state: 'detached' });
}

/**
 * IPTVnator's "+": the add-a-source dialog, from the command palette
 * (« Add new source ») since R3 took it out of "More".
 */
export async function openAddPlaylist(page: Page): Promise<void> {
    await runPaletteCommand(
        page,
        /^\s*(Add new source|Ajouter une nouvelle source)\s*$/
    );
}

/**
 * The open account's refresh, from inside it: the palette's « Refresh
 * playlist » (`refreshCurrentPlaylist`, the same `PlaylistRefreshActionService`
 * the switcher's row menu called) since R3 took the switcher out.
 */
export async function refreshOpenAccount(page: Page): Promise<void> {
    await runPaletteCommand(page, /^\s*Refresh playlist\s*$/);
}

/**
 * A bar screen, or another page of the account, by its name: in the bar
 * while it fits, under "More" otherwise.
 */
export async function openBarTab(
    page: Page,
    name: string,
    options: { timeout?: number } = {}
): Promise<void> {
    const bar = page.locator('nav.rail-scroller');
    // Right after a page load the bar is not drawn yet: a tab looked for
    // then was "not in the bar" and sent to "More" (downloads-style, 17 Nov
    // 2026). Its tabs first, then the one asked for.
    await bar.locator('a.bar-tab').first().waitFor({ state: 'visible' });
    const tab = bar.getByRole('link', { name, exact: true });
    // The account's own tabs (Movies, Series, Live TV) come once the account
    // is known, a moment after the bar's first: under load, « Movies » was
    // looked for then and sent to "More" too (sidebar-width, 18 Nov 2026).
    // A short wait for it in the bar before "More".
    const inBar = await tab.waitFor({ state: 'visible', timeout: 3_000 }).then(
        () => true,
        () => false
    );
    if (inBar) {
        await tab.click(options);
        return;
    }
    await openBarMore(page);
    await page
        .locator('#rail-more-panel')
        .getByRole('link', { name, exact: true })
        .click(options);
}

/** IPTVnator's downloads button, now the bar's "Downloads" tab. */
export async function openDownloads(page: Page): Promise<void> {
    await openBarTab(page, 'Downloads');
}
