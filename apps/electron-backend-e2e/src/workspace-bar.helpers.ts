import type { Locator, Page } from '@playwright/test';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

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

/** What covers the page while an account loads: IPTVnator's card, Aurora's
 * loading screen, or the plain cover until that screen's chunk is there
 * (never two at once). */
const LOADING_OVER_PAGE =
    '.workspace-loading-overlay, .aurora-loading-placeholder, [data-test-id="aurora-loading-screen"]';

/**
 * Ctrl+K until the palette is there. The app ignores it on purpose while
 * Aurora's loading screen holds the page (`WorkspaceModalCoverService`), and
 * an account just added always brings that screen, as soon as its import
 * starts: pressed once right after `addXtreamPortal`, the key came before the
 * screen on a quick machine and was lost on a busy one, and the test waited
 * 30 s for nothing (sources.e2e.ts, 12 Dec 2026, C530).
 */
async function openPalette(page: Page, palette: Locator): Promise<void> {
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    const lastAttempt = 5;
    for (let attempt = 1; ; attempt++) {
        await page
            .locator(LOADING_OVER_PAGE)
            .waitFor({ state: 'detached', timeout: 60_000 });
        // Pressed on an open palette, Ctrl+K closes it.
        if (attempt === 1 || !(await palette.isVisible())) {
            await page.locator('body').focus();
            await page.keyboard.press(`${modifier}+K`);
        }
        try {
            await palette.waitFor({
                state: 'visible',
                timeout: attempt < lastAttempt ? 2_000 : 30_000,
            });
            return;
        } catch (error) {
            if (attempt === lastAttempt) throw error;
        }
    }
}

/** A command of the palette (Ctrl+K), by its label. */
export async function runPaletteCommand(
    page: Page,
    label: RegExp
): Promise<void> {
    const palette = page.locator(
        'mat-dialog-container app-workspace-command-palette'
    );
    await openPalette(page, palette);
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

/** The screens "More" always lists, never in the bar (Hugo, 3 Dec 2026). */
const UNDER_MORE_ONLY: ReadonlySet<string> = new Set([
    'M3U playlists',
    'Playlists M3U',
]);

/**
 * With no account (3B-BIENVENUE-MAQUETTE) the bar greys Home, Movies, Series
 * and Live and hides Favorites, History, M3U and Accounts: a test that opens
 * one of these screens before adding an account goes there by its route.
 */
const NO_ACCOUNT_ROUTES: Readonly<Record<string, string>> = {
    Dashboard: '/workspace/dashboard',
    Accueil: '/workspace/dashboard',
    'Global favorites': '/workspace/global-favorites',
    Favoris: '/workspace/global-favorites',
    'Recently viewed': '/workspace/global-recent',
    Historique: '/workspace/global-recent',
    'M3U playlists': '/workspace/sources',
    'Playlists M3U': '/workspace/sources',
    Sources: '/workspace/sources',
    Comptes: '/workspace/sources',
};

/**
 * A bar screen, or another page of the account, by its name: in the bar
 * while it fits, under "More" otherwise.
 */
export async function openBarTab(
    page: Page,
    name: string,
    options: { timeout?: number } = {}
): Promise<void> {
    // The bar's frame, and « Comptes » pinned right after it (never under
    // "More", 3B-COMPTES-VISIBLE).
    const bar = page.locator('nav.rail-scroller, .rail-pinned');
    // Right after a page load the bar is not drawn yet: a tab looked for
    // then was "not in the bar" and sent to "More" (downloads-style, 17 Nov
    // 2026). Its tabs first, then the one asked for.
    await bar.locator('a.bar-tab').first().waitFor({ state: 'visible' });
    const noAccountRoute = NO_ACCOUNT_ROUTES[name];
    const greyed = bar.locator('a.bar-tab[aria-disabled="true"]');
    if (noAccountRoute && (await greyed.count()) > 0) {
        await navigateWithinWorkspace(page, noAccountRoute);
        return;
    }
    // « Playlists M3U » lives under "More" only (3B-COMPTES-VISIBLE): no
    // 3 s spent looking for it in the bar first.
    if (UNDER_MORE_ONLY.has(name)) {
        await openBarMore(page);
        await page
            .locator('#rail-more-panel')
            .getByRole('link', { name, exact: true })
            .click(options);
        return;
    }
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
    // The bar turned to « no account » while the tab was looked for.
    if (noAccountRoute && (await greyed.count()) > 0) {
        await navigateWithinWorkspace(page, noAccountRoute);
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
