import { expect, type Locator, type Page } from '@playwright/test';
import { setSwitch } from './e2e-helpers';

/**
 * The old Aurora's single top bar (Hugo, 17 Nov 2026 at 14:09: "tu fais
 * vraiment comme avant"): its "More" panel holds the screens a narrow window
 * cannot fit, then "M3U playlists" once an account is there; empty, its
 * button is not drawn. R3 (Hugo, 29 Nov 2026 at 20:15) took the rest out of
 * it ("+", the account switcher, the advanced and global searches, "Recently
 * added"), then the keyboard list left the app (18 Dec 2026 at 23:19).
 * `timeout` bounds its press: without one, it waits for the button as long
 * as the test lasts (see `openBarTab`).
 */
export async function openBarMore(
    page: Page,
    options: { timeout?: number } = {}
): Promise<void> {
    const panel = page.locator('#rail-more-panel');
    if (!(await panel.isVisible())) {
        await page.locator('[data-test-id="rail-more"]').click(options);
    }
    await panel.waitFor({ state: 'visible', ...options });
}

/**
 * Closes "More" by its own button (a toggle), as a pointer user would. A
 * cover that comes up over the button — Aurora's loading screen does, as
 * soon as a portal just added starts its import — can take the press: the
 * native popover closes on that press, outside it, and the click Playwright
 * retries once the cover leaves opens it again (xtream.e2e.ts, 28 Nov 2026;
 * `workspace-bar-more-cover.e2e.ts`). So the button is pressed again, three
 * times at most, until the panel stays closed. `timeout` bounds each press,
 * as in `openBarMore`.
 */
export async function closeBarMore(
    page: Page,
    options: { timeout?: number } = {}
): Promise<void> {
    const panel = page.locator('#rail-more-panel');
    const more = page.locator('[data-test-id="rail-more"]');
    for (let press = 0; press < 3 && (await panel.isVisible()); press += 1) {
        await more.click(options);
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

/** « Playlists M3U » under "More", open or not: there while M3U shows. */
const M3U_UNDER_MORE = '#rail-more-panel [data-test-id="rail-more-tab-m3u"]';

/** The bar's « Playlists M3U », in English or French. */
const M3U_TAB_NAMES: ReadonlySet<string> = new Set([
    'M3U playlists',
    'Playlists M3U',
]);

/**
 * Settings → General, the switch `toggleId` on and saved, then back to the
 * page the test was on. Both moves go through the app's router (the popstate
 * it hears): nothing reloads, and a phone's bar, where Settings is not a tab,
 * is never needed.
 */
export async function switchOnInGeneral(
    page: Page,
    toggleId: string
): Promise<void> {
    const back = new URL(page.url());
    const settings = '/workspace/settings/general';
    const goTo = (path: string) =>
        page.evaluate((target) => {
            window.history.pushState(null, '', target);
            window.dispatchEvent(new PopStateEvent('popstate'));
        }, path);
    const toggle = page.locator(`[data-test-id="${toggleId}"] [role="switch"]`);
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
    if (back.pathname === settings) return;
    // Back where the test was; the app may still redirect from there.
    await goTo(`${back.pathname}${back.search}`);
    await page.waitForURL((url) => url.pathname !== settings);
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

/** The add-a-source dialog's first method, in English or French. */
const M3U_URL_METHOD = /^\s*(M3U URL|URL M3U)\s*$/;

/**
 * The welcome's own door to the dialog: its « M3U playlist » kind, then the
 * « or a file on this PC » link that kind shows (`openDialog('file')`). Not
 * its « A Stalker portal? » link: 3R-STALKER-REGLAGE-D-F1 hides Stalker until
 * it is switched on. M3U is hidden too since #3309: `showM3uPlaylists` first.
 */
async function openWelcomeFileDoor(page: Page, timeout: number): Promise<void> {
    // The web config has no `testIdAttribute`: the attribute, spelt out.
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
 * « M3U URL » chosen again in the dialog. The phone held upright has no
 * « M3U playlists » tab: there, with an account, « Add an account » on
 * « Comptes », which opens the welcome in a box, then the same two steps.
 * The caller picks its own method there. Retried as a hand would: right
 * after a load the bar and the welcome come a moment late.
 */
export async function openAddPlaylist(page: Page): Promise<void> {
    const dialog = page.locator('mat-dialog-container app-add-playlist');
    const welcome = page.locator('[data-test-id="welcome-kind-m3u"]');
    // The welcome, its M3U kind drawn or not (#3309).
    const noAccount = page.locator('[data-test-id="welcome-account"]');
    const greyed = page.locator(
        'nav.rail-scroller a.bar-tab[aria-disabled="true"]'
    );
    const card = page.locator('[data-test-id="m3u-add-card"] button');
    const phoneBar = page.locator('nav.bottom-bar');
    await expect(async () => {
        if (await dialog.isVisible()) return;
        if (await welcome.isVisible()) {
            await openWelcomeFileDoor(page, 2_000);
        } else if (await noAccount.isVisible()) {
            await showM3uPlaylists(page);
            await openWelcomeFileDoor(page, 5_000);
        } else if ((await greyed.count()) > 0) {
            // No source: the welcome is on « Sources », by its route.
            await openByRoute(page, NO_ACCOUNT_ROUTES['Sources']);
            await noAccount.waitFor({ state: 'visible', timeout: 5_000 });
            if ((await welcome.count()) === 0) await showM3uPlaylists(page);
            await openWelcomeFileDoor(page, 5_000);
        } else if (await phoneBar.isVisible()) {
            await showM3uPlaylists(page);
            await openByRoute(page, NO_ACCOUNT_ROUTES['Sources']);
            await page
                .locator('[data-test-id="account-add"]')
                .click({ timeout: 5_000 });
            await openWelcomeFileDoor(page, 5_000);
        } else {
            if (!(await card.isVisible())) {
                await openBarTab(page, await barName(page, 'M3U'));
            }
            await card.click({ timeout: 5_000 });
        }
        // The dialog's code loads on demand (`import()`): 15 s under load,
        // as `sources-pwa.helpers.ts` waits — never a second click before.
        await expect(dialog).toBeVisible({ timeout: 15_000 });
    }).toPass({ timeout: 60_000 });
    const url = dialog.getByRole('radio', { name: M3U_URL_METHOD });
    if ((await url.getAttribute('aria-checked')) !== 'true') {
        await url.click();
    }
    await expect(url).toHaveAttribute('aria-checked', 'true');
}

/**
 * The add dialog closed by its « Cancel », its drafts gone with it. Never by
 * Escape: an open help bubble takes that key first.
 */
export async function cancelAddPlaylist(page: Page): Promise<void> {
    const dialog = page.locator('mat-dialog-container');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
}

/**
 * The open account's details (IPTVnator's `PlaylistInfoComponent`), by
 * « Edit » of its poster on « Sources », which shows the active account
 * (3R-PALETTE-CTRL-K-SUPPRIMER-F1, P2: the palette's « Playlist details »,
 * its door since R3, leaves the app). The page stays on « Sources ».
 */
export async function openActiveSourceDetails(page: Page): Promise<void> {
    await openBarTab(page, await barName(page, 'ACCOUNTS'));
    await page
        .locator(
            '[data-test-id="account-poster"] [data-test-id="account-edit"]'
        )
        .click();
}

/**
 * « Comptes » on the open account, by its tab: its one door since the
 * command palette and its « Account info » left the app
 * (3R-PALETTE-CTRL-K-SUPPRIMER-F1). IPTVnator's two account dialogs are out
 * since C531: its poster shows what they did.
 */
export async function openActiveAccountPage(page: Page): Promise<void> {
    await openBarTab(page, await barName(page, 'ACCOUNTS'));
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

async function openByRoute(page: Page, path: string): Promise<void> {
    await page.evaluate((target) => {
        window.history.pushState(null, '', target);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await page.waitForURL((url) => url.pathname === path);
}

/**
 * What says, once `link` is clicked, that its page is open: the bar marks the
 * tab it belongs to `aria-current="page"` — in the bar or under "More", by
 * its key, as `activeTab()` comes from the route (`resolveActiveBarTab`), set
 * once the router has landed — and a page with no tab of its own (« Groups »)
 * lights its "More" link `is-active` (`routerLinkActive`). By the key, not the
 * address: « Comptes » and « Playlists M3U » share `/workspace/sources`. Null
 * when the link says neither. (The Electron e2e's own copy:
 * apps/electron-backend-e2e/src/workspace-bar.helpers.ts.)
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
 * (The Electron e2e's own copy does the same.)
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
 * A bar screen, or another page of the account, by its name: in the bar
 * while it fits, under "More" otherwise. Returns once its page is open — a
 * click alone returned before the route, and the next step read the page
 * left behind (3R-E2E-OPENBARTAB-WEB-SANS-ROUTE-F4, as the Electron copy's
 * 3R-E2E-OPENBARTAB-SANS-ROUTE-F4, the 2's 12 l, 16 Dec 2026 at 05:01). A
 * dialog the click opens instead (the Settings' unsaved-changes guard) ends
 * the wait too: the test answers it.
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
    //
    // Each press ends with the loop at the latest: `toPass` gives up a round
    // without stopping it, and a press still waiting then goes through later,
    // in the middle of what the test does next. « More » is hidden until an
    // account is there: pressed as the app started, it was waited for past
    // the loop, then pressed itself when the test added its account, and took
    // the page to « M3U playlists » (pwa-detail-overscroll, 19 Dec 2026 at
    // 12:41, under the full web suite; `workspace-bar-landing.e2e.ts`).
    const timeout = options.timeout ?? 20_000;
    const end = Date.now() + timeout;
    const press = () => {
        const left = end - Date.now();
        if (left <= 0) throw new Error(`« ${name} »: out of time`);
        return { timeout: Math.min(2_000, left) };
    };
    // What the click that went through says of its page (set in the loop).
    const clicked: { landing: string | null } = { landing: null };
    await expect(async () => {
        clicked.landing = null;
        if (noAccountRoute && (await greyed.count()) > 0) {
            await openByRoute(page, noAccountRoute);
            return;
        }
        // Never near the loop's end: a round given up goes on by itself.
        if (
            M3U_TAB_NAMES.has(name) &&
            end - Date.now() > 10_000 &&
            !(await showsM3uTab(page))
        ) {
            await showM3uPlaylists(page);
        }
        if (await tab.isVisible()) {
            clicked.landing = await landingOf(tab);
            if (await clickReachesLink(page, tab, press())) return;
            throw new Error(`« ${name} »: a cover took the click`);
        }
        await openBarMore(page, press());
        if (await underMore.isVisible()) {
            clicked.landing = await landingOf(underMore);
            if (await clickReachesLink(page, underMore, press())) return;
            throw new Error(`« ${name} »: a cover took the click`);
        }
        await closeBarMore(page, press());
        throw new Error(`« ${name} » is neither in the bar nor under "More"`);
    }).toPass({ timeout });
    if (!clicked.landing) return;
    await page
        .locator(`${clicked.landing}, mat-dialog-container`)
        .first()
        .waitFor({ state: 'attached', timeout: options.timeout ?? 30_000 });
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

/** IPTVnator's downloads button, now the bar's "Downloads" tab. */
export async function openDownloads(page: Page): Promise<void> {
    await openBarTab(page, 'Downloads');
}
