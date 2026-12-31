import type { Locator, Page } from '@playwright/test';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';
import { openAuroraOnceReady } from './xtream-import-wait';

/**
 * The old Aurora's single top bar (Hugo, 17 Nov 2026 at 14:09: "tu fais
 * vraiment comme avant"): its "More" panel holds the screens a narrow window
 * cannot fit, then "M3U playlists" once an account is there; empty, its
 * button is not drawn. R3 (Hugo, 29 Nov 2026 at 20:15) took the rest out of
 * it ("+", the account switcher, the advanced and global searches, "Recently
 * added"), then the keyboard list left the app (18 Dec 2026 at 23:19).
 */
export async function openBarMore(page: Page): Promise<void> {
    const panel = page.locator('#rail-more-panel');
    if (!(await panel.isVisible())) {
        await page.locator('[data-test-id="rail-more"]').click();
    }
    await panel.waitFor({ state: 'visible' });
}

/**
 * What covers the page while an account loads: IPTVnator's card, Aurora's
 * loading screen, or the plain cover until that screen's chunk is there
 * (never two at once). The app's doors are looked for once it has gone: an
 * account just added always brings that screen, as soon as its import
 * starts, and a door looked for right after `addXtreamPortal` came before
 * the screen on a quick machine and under it on a busy one (sources.e2e.ts,
 * 12 Dec 2026, C530, then with the palette's key).
 */
const LOADING_OVER_PAGE =
    '.workspace-loading-overlay, .aurora-loading-placeholder, [data-test-id="aurora-loading-screen"]';

/** « Playlists M3U » under "More", open or not: there while M3U shows. */
const M3U_UNDER_MORE = '#rail-more-panel [data-test-id="rail-more-tab-m3u"]';

/**
 * Settings → General by the app's router, the switch `toggleId` on and saved,
 * then back to the page the test was on. (The web e2e's own copy does the
 * same.)
 */
export async function switchOnInGeneral(
    page: Page,
    toggleId: string
): Promise<void> {
    const url = new URL(page.url());
    const at = url.pathname.lastIndexOf('/workspace');
    const back = at >= 0 ? url.pathname.slice(at) : null;
    const settings = '/workspace/settings/general';
    const toggle = page.locator(`[data-test-id="${toggleId}"] [role="switch"]`);
    // Right after a launch, the router's first navigation (and its redirect)
    // can land after this one: tried again until Settings is there.
    for (let attempt = 1; ; attempt++) {
        await navigateWithinWorkspace(page, settings);
        try {
            await toggle.waitFor({ state: 'visible', timeout: 5_000 });
            break;
        } catch (error) {
            if (attempt === 3) throw error;
        }
    }
    // Already on: nothing to save (the save bar only comes with a change).
    if (!(await toggle.isChecked())) {
        await toggle.click();
        const save = page.locator('[data-test-id="save-settings"]');
        // A native submit Angular cancels: no navigation to wait for.
        await save.click({ noWaitAfter: true });
        await save.waitFor({ state: 'hidden' });
    }
    if (back && back !== settings) {
        await navigateWithinWorkspace(page, back);
    }
}

/**
 * « M3U playlists » (Hugo, 30 Dec 2026, #3309: « cache les trucs M3U et le
 * reactiver dans les reglages et tout s'affiche »): off by default, it hides
 * M3U everywhere until it is switched on or a playlist is there. A test that
 * needs M3U first switches it on, as Hugo would.
 */
export async function showM3uPlaylists(page: Page): Promise<void> {
    await switchOnInGeneral(page, 'show-m3u-playlists-toggle');
}

/**
 * Whether "More" has « Playlists M3U »: a moment for the sources to be read,
 * a playlist among them shows it with its setting off (#3309).
 */
function showsM3uTab(page: Page): Promise<boolean> {
    return page
        .locator(M3U_UNDER_MORE)
        .waitFor({ state: 'attached', timeout: 2_000 })
        .then(
            () => true,
            () => false
        );
}

/** The add-a-source dialog's first method, in English or French. */
const M3U_URL_METHOD = /^\s*(M3U URL|URL M3U)\s*$/;

/**
 * The welcome's own door to the dialog: its « M3U playlist » kind, then the
 * « or a file on this PC » link that kind shows (`openDialog('file')`). Not
 * its « A Stalker portal? » link: 3R-STALKER-REGLAGE-D-F1 hides Stalker until
 * it is switched on. M3U is hidden too since #3309: `showM3uPlaylists` first.
 */
async function openWelcomeFileDoor(page: Page, timeout: number): Promise<void> {
    const kind = page.locator('[data-test-id="welcome-kind-m3u"]');
    if ((await kind.getAttribute('aria-pressed', { timeout })) !== 'true') {
        await kind.click({ timeout });
    }
    await page.locator('[data-test-id="welcome-m3u-file"]').click({ timeout });
}

/**
 * IPTVnator's "+": the add-a-source dialog, by the app's own doors since the
 * command palette, its door since R3, leaves the app
 * (3R-PALETTE-CTRL-K-SUPPRIMER-F1, P2). With a source, « M3U playlists »
 * (under "More") and the button of its « Add a playlist » card, which opens
 * the dialog on « M3U URL » as the palette did; before any, the welcome on
 * « Sources », its « M3U playlist » kind and « or a file on this PC », then
 * « M3U URL » chosen again in the dialog. The caller picks its own method
 * there. An account being added keeps Aurora's loading screen over the page
 * a while: the door is looked for once it has gone, as the palette's key was.
 */
export async function openAddPlaylist(page: Page): Promise<void> {
    const dialog = page.locator('mat-dialog-container app-add-playlist');
    const welcome = page.locator('[data-test-id="welcome-kind-m3u"]');
    // The welcome, its M3U kind drawn or not (#3309).
    const noAccount = page.locator('[data-test-id="welcome-account"]');
    const card = page.locator('[data-test-id="m3u-add-card"] button');
    const bar = page.locator('nav.rail-scroller, .rail-pinned');
    const greyed = bar.locator('a.bar-tab[aria-disabled="true"]');
    for (let attempt = 1; ; attempt++) {
        await openAuroraOnceReady(page);
        await page
            .locator(LOADING_OVER_PAGE)
            .waitFor({ state: 'detached', timeout: 60_000 });
        try {
            if (!(await dialog.isVisible())) {
                if (await welcome.isVisible()) {
                    await openWelcomeFileDoor(page, 2_000);
                } else if (await noAccount.isVisible()) {
                    await showM3uPlaylists(page);
                    await openWelcomeFileDoor(page, 5_000);
                } else {
                    await bar
                        .locator('a.bar-tab')
                        .first()
                        .waitFor({ state: 'visible' });
                    if ((await greyed.count()) > 0) {
                        // No source: the welcome is on « Sources ».
                        await navigateWithinWorkspace(
                            page,
                            NO_ACCOUNT_ROUTES['Sources']
                        );
                        await noAccount.waitFor({
                            state: 'visible',
                            timeout: 5_000,
                        });
                        if ((await welcome.count()) === 0) {
                            await showM3uPlaylists(page);
                        }
                        await openWelcomeFileDoor(page, 5_000);
                    } else {
                        if (!(await card.isVisible())) {
                            await openBarTab(page, 'M3U playlists');
                        }
                        await card.click({ timeout: 5_000 });
                    }
                }
            }
            // The dialog's code loads on demand (`import()`): never a second
            // click while it comes.
            await dialog.waitFor({ state: 'visible', timeout: 15_000 });
            break;
        } catch (error) {
            if (attempt === 4) throw error;
        }
    }
    const url = dialog.getByRole('radio', { name: M3U_URL_METHOD });
    if ((await url.getAttribute('aria-checked')) !== 'true') {
        await url.click();
    }
    await url
        .and(page.locator('[aria-checked="true"]'))
        .waitFor({ state: 'visible' });
}

/**
 * The open account's refresh, from inside it: « Refresh » of the section's
 * toolbar — Movies' and Series' (`catalog-refresh`), Live TV's
 * (`live-refresh`) — the same `refreshCurrentPlaylist` the workspace lends
 * them (`workspace-shell.component.ts`, `catalogLayout.lend('refresh', …)`)
 * and the palette's « Refresh playlist » ran, since the palette leaves the
 * app (3R-PALETTE-CTRL-K-SUPPRIMER-F1, P2). Greyed while a refresh runs or
 * the account cannot refresh: the click waits for it to be enabled.
 */
export async function refreshOpenAccount(page: Page): Promise<void> {
    await page
        .locator(LOADING_OVER_PAGE)
        .waitFor({ state: 'detached', timeout: 60_000 });
    await page
        .locator(
            '[data-test-id="catalog-refresh"], [data-test-id="live-refresh"]'
        )
        .filter({ visible: true })
        .first()
        .click({ timeout: 30_000 });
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
 * What says, once `link` is clicked, that its page is open: the bar marks the
 * tab it belongs to `aria-current="page"` — in the bar or under "More", by
 * its key, as `activeTab()` comes from the route (`resolveActiveBarTab`), set
 * once the router has landed — and a page with no tab of its own (« Groups »)
 * lights its "More" link `is-active` (`routerLinkActive`). By the key, not the
 * address: « Comptes » and « Playlists M3U » share `/workspace/sources`. Null
 * when the link says neither.
 */
async function landingOf(link: Locator): Promise<string | null> {
    const key =
        (await link.getAttribute('data-rail-key')) ??
        /^rail-more-tab-(.+)$/u.exec(
            (await link.getAttribute('data-test-id')) ?? ''
        )?.[1] ??
        null;
    if (key) {
        return `a.bar-tab[data-rail-key="${key}"][aria-current="page"], a[data-test-id="rail-more-tab-${key}"][aria-current="page"]`;
    }
    const href = await link.getAttribute('href');
    return href
        ? `a.rail-more-link.is-active[href="${href}"], a[aria-current="page"][href="${href}"]`
        : null;
}

/**
 * Clicks `link` and says whether a link got the click. Playwright looks at
 * what is under the pointer as it presses, never as it releases: Aurora's
 * loading screen, up as soon as the import of an account just added starts,
 * came between the two and took the release; the browser gave the click to
 * the page, `click()` said done, and « Live TV » never opened
 * (aurora-categories-resize-reset.e2e.ts, 25 Dec 2026). Only such a click is
 * made again: one the app got and did not follow still fails its test.
 * (The web e2e's own copy does the same.)
 */
async function clickReachesLink(
    page: Page,
    link: Locator,
    options: { timeout?: number }
): Promise<boolean> {
    const got = await page.evaluateHandle(() => {
        const click = { link: false };
        window.addEventListener(
            'click',
            ({ target }) => {
                click.link =
                    target instanceof Element && target.closest('a') !== null;
            },
            { capture: true, once: true }
        );
        return click;
    });
    await link.click(options);
    return got.evaluate((click) => click.link);
}

/**
 * Clicks a screen of the bar and returns once the app is on it. A click
 * alone returned before the route: the next step read the page left behind —
 * the palette, which builds its commands as it opens, opened still on
 * « Comptes » without « Account info » (the 2's 12 l, 16 Dec 2026 at 05:01,
 * 3R-E2E-OPENBARTAB-SANS-ROUTE-F4). A dialog the click opens instead (the
 * Settings' unsaved-changes guard) ends the wait too: the test answers it.
 */
async function clickAndLand(
    page: Page,
    link: Locator,
    options: { timeout?: number }
): Promise<void> {
    const landing = await landingOf(link);
    if (!landing) {
        await link.click(options);
        return;
    }
    for (let press = 1; press <= 3; press += 1) {
        if (await clickReachesLink(page, link, options)) break;
    }
    await page
        .locator(`${landing}, mat-dialog-container`)
        .first()
        .waitFor({ state: 'attached', timeout: options.timeout ?? 30_000 });
}

/**
 * A bar screen, or another page of the account, by its name: in the bar
 * while it fits, under "More" otherwise. Returns once its page is open.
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
        if (!(await showsM3uTab(page))) await showM3uPlaylists(page);
        await openBarMore(page);
        await clickAndLand(
            page,
            page
                .locator('#rail-more-panel')
                .getByRole('link', { name, exact: true }),
            options
        );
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
        await clickAndLand(page, tab, options);
        return;
    }
    // The bar turned to « no account » while the tab was looked for.
    if (noAccountRoute && (await greyed.count()) > 0) {
        await navigateWithinWorkspace(page, noAccountRoute);
        return;
    }
    await openBarMore(page);
    await clickAndLand(
        page,
        page
            .locator('#rail-more-panel')
            .getByRole('link', { name, exact: true }),
        options
    );
}

/** IPTVnator's downloads button, now the bar's "Downloads" tab. */
export async function openDownloads(page: Page): Promise<void> {
    await openBarTab(page, 'Downloads');
}
