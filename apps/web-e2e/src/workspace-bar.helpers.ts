import { expect, type Page } from '@playwright/test';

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

/**
 * Closes "More" by its own button (a toggle), as a pointer user would. A
 * cover that comes up over the button — Aurora's loading screen does, as
 * soon as a portal just added starts its import — can take the press: the
 * native popover closes on that press, outside it, and the click Playwright
 * retries once the cover leaves opens it again (xtream.e2e.ts, 28 Nov 2026;
 * `workspace-bar-more-cover.e2e.ts`). So the button is pressed again, three
 * times at most, until the panel stays closed.
 */
export async function closeBarMore(page: Page): Promise<void> {
    const panel = page.locator('#rail-more-panel');
    const more = page.locator('[data-test-id="rail-more"]');
    for (let press = 0; press < 3 && (await panel.isVisible()); press += 1) {
        await more.click();
        // Still open: the press was taken, the next one closes it.
        await panel
            .waitFor({ state: 'hidden', timeout: 2_000 })
            .catch(() => undefined);
    }
    await panel.waitFor({ state: 'hidden' });
}

/**
 * The active source as the app names it since R3 took IPTVnator's switcher
 * (its name and its "M3U · 4 channels" line) out of "More": an M3U
 * playlist's row on « M3U playlists », the current one (`aria-current`), has
 * the same name and line; an account's name is the poster's on « Sources ».
 * Read there through the bar, then the page comes back (history back,
 * without a reload), so the test goes on where it was. `timeout` waits for
 * the page to be inside a source first, as the switcher's text was waited
 * for.
 */
export async function expectActiveSource(
    page: Page,
    source: { name?: string; detail?: string },
    options: { timeout?: number } = {}
): Promise<void> {
    const inside = /\/workspace\/(playlists|xtreams|stalker)\/[^/?#]+/;
    await expect.poll(() => page.url(), options).toMatch(inside);
    const back = page.url();
    const m3u = inside.exec(new URL(back).pathname)?.[1] === 'playlists';
    if (m3u) {
        await openBarTab(page, await barName(page, 'M3U'));
        const row = page.locator(
            'app-source-row:has(.source-row__body[aria-current="true"])'
        );
        await expect(row).toHaveCount(1, options);
        if (source.name !== undefined) {
            await expect(row.locator('.source-row__name')).toHaveText(
                source.name,
                options
            );
        }
        if (source.detail !== undefined) {
            await expect(row.locator('.source-row__meta')).toContainText(
                source.detail,
                options
            );
        }
    } else {
        await openBarTab(page, await barName(page, 'ACCOUNTS'));
        if (source.name !== undefined) {
            await expect(
                page.locator('[data-test-id="account-poster"] .poster__name')
            ).toHaveText(source.name, options);
        }
    }
    await page.goBack();
    await page.waitForURL(back);
}

/**
 * The bar's names of the two Sources tabs (`WORKSPACE.BAR` in `en.json` and
 * `fr.json`), in the page's language.
 */
async function barName(page: Page, tab: 'M3U' | 'ACCOUNTS'): Promise<string> {
    const french = /^fr/.test(
        (await page.locator('html').getAttribute('lang')) ?? ''
    );
    if (tab === 'M3U') return french ? 'Playlists M3U' : 'M3U playlists';
    return french ? 'Comptes' : 'Sources';
}

/** A command of the palette (Ctrl+K), by its label. */
export async function runPaletteCommand(
    page: Page,
    label: RegExp
): Promise<void> {
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    const palette = page.locator(
        'mat-dialog-container app-workspace-command-palette'
    );
    // Right after `goto` the app is not listening yet, and its loading screen
    // holds the shortcut back (WorkspaceModalCoverService): one press there is
    // lost, and 198 web tests waited 30 s for nothing (R3, 30 Nov 2026 at
    // 00:07 — "+" in "More" used to wait to be clickable). Pressed again until
    // the palette shows, as a hand would; never while it shows, which closes it.
    await expect(async () => {
        if (!(await palette.isVisible())) {
            await page.locator('body').focus();
            await page.keyboard.press(`${modifier}+K`);
        }
        await expect(palette).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    // The palette opens on the page's search (IPTVnator's): with a term typed
    // it lists only what matches it. Its field emptied, every command shows.
    await palette.locator('input[type="search"]').fill('');
    await palette
        .locator('button.palette-command')
        .filter({
            has: page.locator('.palette-command__label', { hasText: label }),
        })
        .click();
    // A command closes the palette, then acts: a dialog it opens is looked
    // for once the leaving palette has gone (R3, 29 Nov 2026).
    await page
        .locator('app-workspace-command-palette')
        .waitFor({ state: 'detached' });
}

/**
 * IPTVnator's "+": the add-a-source dialog, from the command palette
 * (« Add new source », in English or French) since R3 took it out of "More".
 */
export async function openAddPlaylist(page: Page): Promise<void> {
    await runPaletteCommand(
        page,
        /^\s*(Add new source|Ajouter une nouvelle source)\s*$/
    );
}

/**
 * The open source's details (IPTVnator's `PlaylistInfoComponent`), from the
 * palette since R3 took the switcher's row menu out: « Playlist details »
 * opens the active one's.
 */
export async function openActiveSourceDetails(page: Page): Promise<void> {
    await runPaletteCommand(
        page,
        /^\s*(Playlist details|Détails de la source)\s*$/
    );
}

/** The open account's « Account info » (Xtream or Stalker), from the palette. */
export async function openActiveAccountInfo(page: Page): Promise<void> {
    await runPaletteCommand(page, /^\s*(Account info|Infos du compte)\s*$/);
}

/**
 * With no account (3B-BIENVENUE-MAQUETTE) the bar greys Home, Movies, Series
 * and Live and hides Favorites, History, M3U and Accounts: a test that opens
 * one of these screens before adding an account goes there by its route, in
 * the page (the router hears the popstate; nothing reloads).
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

async function openWithoutAccount(page: Page, path: string): Promise<void> {
    await page.evaluate((target) => {
        window.history.pushState(null, '', target);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await page.waitForURL((url) => url.pathname === path);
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
    const noAccountRoute = NO_ACCOUNT_ROUTES[name];
    const greyed = page.locator(
        'nav.rail-scroller a.bar-tab[aria-disabled="true"]'
    );
    // The bar's frame, and « Comptes » pinned right after it (never under
    // "More", 3B-COMPTES-VISIBLE).
    const tab = page
        .locator('nav.rail-scroller, .rail-pinned')
        .getByRole('link', { name, exact: true });
    const underMore = page
        .locator('#rail-more-panel')
        .getByRole('link', { name, exact: true });
    // The bar comes after the page, and a tab after its sources are read (an
    // upgraded IndexedDB playlist, 30 Nov 2026 at 00:07): looked at once, the
    // tab was not there yet, and "More" was searched for it in vain. Looked
    // at again, in the bar then under "More", until it shows in one of them.
    // Clicked there too, briefly: the bar measures what fits after drawing, so
    // a tab seen in it can move under "More" a moment later — clicked after
    // the loop, it was waited for in the bar until the test's 90 s ran out
    // (900 px wide, « M3U playlists », 30 Nov 2026 at 03:05).
    const click = { timeout: 2_000 };
    await expect(async () => {
        if (noAccountRoute && (await greyed.count()) > 0) {
            await openWithoutAccount(page, noAccountRoute);
            return;
        }
        if (await tab.isVisible()) {
            await tab.click(click);
            return;
        }
        await openBarMore(page);
        if (await underMore.isVisible()) {
            await underMore.click(click);
            return;
        }
        await closeBarMore(page);
        throw new Error(`« ${name} » is neither in the bar nor under "More"`);
    }).toPass({ timeout: options.timeout ?? 20_000 });
}

/** IPTVnator's downloads button, now the bar's "Downloads" tab. */
export async function openDownloads(page: Page): Promise<void> {
    await openBarTab(page, 'Downloads');
}
