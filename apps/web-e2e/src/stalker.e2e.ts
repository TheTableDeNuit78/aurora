import { type APIRequestContext } from '@playwright/test';
import { configureMockProviderBackend } from './provider-target-route';
import {
    closeSeriesMenu,
    expectSeriesSurfacesInBothThemes,
    seasonWatchedButton,
    seriesMenuRow,
    setInputValue,
} from './e2e-helpers';
import {
    verifyStalkerCategorySearch,
    verifyStalkerPlaybackCategoryReturn,
    verifyUncachedStalkerSearch,
} from './stalker-category-search.fixture';
import {
    findEmbeddedSeriesItem,
    openEmbeddedSeriesItem,
    releaseExtraEpisodeInSearchResponses,
} from './stalker-embedded-series.fixture';
import { verifyStalkerSeasonMarkers } from './stalker-season-markers.fixture';
import { verifyStalkerOpenInPlaylist } from './stalker-open-in-playlist.fixture';
import { playFirstItvChannel } from './stalker-itv-playback.fixture';
import {
    AUTH_REJECTED_MAC,
    BACKEND_PROXY,
    CONTENT_ACTIONS,
    DEFAULT_MAC,
    EMBEDDED_SERIES_MAC,
    FULL_PORTAL_URL,
    LEGACY_PAGINATION_MAC,
    MOCK_SERVER,
    STATIC_CMD_MAC,
    type StatefulAuthMacs,
    addFullStalkerPortal,
    addStalkerPortal,
    getStatefulAuthMacs,
    interceptStalkerRequests,
    recordPortalRequests,
} from './stalker-portal.fixture';
import {
    openAddPlaylistWithStalker,
    STALKER_METHOD,
} from './stalker-portals.helpers';
import { expect, test } from './fixtures';
import {
    expectActiveSource,
    openActiveAccountPage,
} from './workspace-bar.helpers';

/**
 * Stalker Portal E2E Tests
 *
 * These tests use the stalker-mock-server (apps/stalker-mock-server) to simulate
 * a real Stalker portal. The mock server starts automatically alongside the Angular
 * dev server when running e2e tests (see playwright.config.ts).
 *
 * Default scenario MAC (00:1A:79:00:00:01) provides:
 *   - 8 categories per content type (VOD / Series / ITV / Radio)
 *   - 40 items per category
 *   - 3 seasons × 8 episodes per series item
 *
 * Tag: @stalker — run only stalker tests with: nx e2e web-e2e --grep "@stalker"
 *
 * ISOLATION works on three levels, because one mock-server process is shared by
 * every spec file and its state is keyed by MAC:
 *
 * - ACROSS FILES: `beforeEach` resets only the MACs in `OWNED_MACS`, and the
 *   self-hosted suite owns `00:1A:79:5F:*`. PWA source consumers allocate
 *   per-test MACs in `00:1A:79:C0:*` through `00:1A:79:FF:*`, so their
 *   scoped resets cannot clear this file's sessions.
 * - WITHIN THIS FILE: tests deliberately share scenario MACs (`default`,
 *   `embedded-series` — their fixture shapes are what the
 *   assertions are written against), and every `beforeEach` resets all of
 *   them. Under the workspace-wide `fullyParallel` preset that would let one
 *   test wipe another's data or session mid-run, so each project/repeat group
 *   runs its tests serially in one worker.
 *
 * Giving each test its own MAC instead would mean inventing a scenario per
 * test; serializing one file is the cheaper trade.
 *
 * - ACROSS BROWSER PROJECTS/WORKERS: state-sensitive auth tests use one MAC
 *   range per Playwright parallel slot. Their `beforeEach` adds only that
 *   slot's MACs to the scoped reset, so concurrent projects cannot clear one
 *   another's token, invalidated session or pinned device id. A restarted
 *   worker retains its bounded `parallelIndex`.
 */

test.describe.configure({ mode: 'serial' });
// These provider fixtures own page.route mocks, including after hard reload.
test.use({ serviceWorkers: 'block' });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Every MAC this file owns; all are cleared in one batched reset request. */
const OWNED_MACS = [
    DEFAULT_MAC,
    EMBEDDED_SERIES_MAC,
    LEGACY_PAGINATION_MAC,
    STATIC_CMD_MAC,
    AUTH_REJECTED_MAC,
];

/**
 * Reset only the MACs this file owns, in a single request. Mock state is
 * per-MAC and sibling spec files talk to the same server from parallel
 * workers, so a global reset here would wipe their state mid-test — and
 * theirs would wipe ours.
 */
async function resetMockServer(
    request: APIRequestContext,
    statefulAuthMacs: StatefulAuthMacs
): Promise<void> {
    const resetMacs = [...OWNED_MACS, ...Object.values(statefulAuthMacs)];
    const query = resetMacs
        .map((mac) => `macAddress=${encodeURIComponent(mac)}`)
        .join('&');
    let lastError: unknown;

    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            const response = await request.post(
                `${MOCK_SERVER}/reset?${query}`
            );
            if (response.ok()) {
                return;
            }

            lastError = new Error(
                `Reset failed with status ${response.status()}`
            );
        } catch (error) {
            lastError = error;
        }

        await new Promise((resolve) =>
            setTimeout(resolve, 250 * (attempt + 1))
        );
    }

    throw lastError;
}

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

test.beforeEach(async ({ page, request }, testInfo) => {
    // Reset mock server state (clears in-memory favorites and cache)
    await resetMockServer(request, getStatefulAuthMacs(testInfo));

    await configureMockProviderBackend(page);

    // Playwright creates a fresh browser context per test, so extra
    // IndexedDB cleanup here only risks racing with app-managed DB handles.
    await page.goto('/');

    // Redirect backend proxy calls to the mock server
    await interceptStalkerRequests(page);
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('@stalker health check — mock server is running', async ({ request }) => {
    const response = await request.get(`${MOCK_SERVER}/health`);
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    expect(body.status).toBe('ok');
});

test('@stalker auth MAC allocation survives worker process restarts', () => {
    const restartedWorker = { parallelIndex: 7, workerIndex: 256 };

    expect(getStatefulAuthMacs(restartedWorker).loginRequired).toBe(
        '00:1A:79:AE:07:02'
    );
});

test('@stalker an added portal — its VOD categories, their contents, then its name and MAC on « Comptes »', async ({
    page,
}) => {
    test.setTimeout(60_000);
    await addStalkerPortal(page);

    await test.step('VOD — the categories load from the mock server', async () => {
        // Default scenario has 8 VOD categories (+ 1 "All categories" prepended by the store)
        const categoryItems = page.locator('.category-item');
        await expect(categoryItems.first()).toBeVisible({ timeout: 10_000 });
        const count = await categoryItems.count();
        expect(count).toBeGreaterThanOrEqual(9);
    });

    await test.step('VOD — the content list loads after selecting a category', async () => {
        // Click the first non-"All" category
        const categories = page.locator('.category-item');
        await categories.nth(1).click();

        // Content grid / list should appear with items
        const contentItems = page.locator(
            '.content-card, [data-test-id="channel-item"], mat-card'
        );
        await expect(contentItems).not.toHaveCount(0, { timeout: 10_000 });
        await expect(contentItems.first()).toBeVisible({ timeout: 10_000 });
    });

    await test.step('it is the active account, by its name', async () => {
        // The new portal is the active account, named on « Sources ».
        await expectActiveSource(page, { name: 'Mock Stalker Portal' });
    });

    await test.step('« Comptes » shows the open portal, its MAC in « Edit »', async () => {
        // C531 (Hugo, 16 Dec 2026 at 16:38: « infos du compte oui tout est dans
        // compte »): IPTVnator's account dialog is gone, the Comptes page shows
        // the portal. By its tab, since the palette's « Account info » left the
        // app (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
        await openActiveAccountPage(page);
        await expect(page).toHaveURL(/\/workspace\/sources$/);
        // The web config has no `testIdAttribute`: the attribute, spelt out.
        const poster = page.locator('[data-test-id="account-poster"]');
        await expect(poster.locator('.poster__name')).toHaveText(
            'Mock Stalker Portal'
        );
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);

        // The MAC stays where it is changed: the portal's « Edit ».
        await poster.locator('[data-test-id="account-edit"]').click();
        const dialog = page.locator('mat-dialog-container');
        await expect(dialog).toBeVisible();
        await expect(
            dialog.locator('input[formcontrolname="macAddress"]')
        ).toHaveValue(DEFAULT_MAC);
    });
});

test('@stalker ITV full channel list loads via get_all_channels, search covers it, and a censored category pages from the portal', async ({
    page,
}) => {
    test.setTimeout(90_000);
    await addStalkerPortal(page);
    const portalUrl = page.url();

    await test.step('the full list, its counts, its rail, the fullscreen list and the search', async () => {
        const allChannelsRequests: string[] = [];
        page.on('request', (request) => {
            if (request.url().includes('action=get_all_channels')) {
                allChannelsRequests.push(request.url());
            }
        });
        await page.getByRole('link', { name: /live|itv/i }).click();
        await page.waitForURL(/stalker.*itv/);

        const categories = page.locator('.category-item');
        await expect(categories.nth(1)).toBeVisible({ timeout: 10_000 });

        // BEFORE any category click (Xtream parity): entering the Live TV section
        // preloads the full list, so the main area shows the paginated
        // all-channels grid and the categories already carry count badges.
        const allItemsGrid = page.locator('app-stalker-itv-all-items');
        await expect(allItemsGrid.locator('mat-card').first()).toBeVisible({
            timeout: 20_000,
        });
        // The grid is an infinite-scroll window over the cached full list — no
        // paginator; Direct's header reports the complete channel count.
        await expect(allItemsGrid.locator('mat-paginator')).toHaveCount(0);
        await expect(
            allItemsGrid.locator('[data-test-id="live-page-counts"]')
        ).toContainText('320');
        await expect(categories.nth(0).locator('.item-count')).toHaveText(
            '320',
            {
                timeout: 10_000,
            }
        );
        await expect(categories.nth(1).locator('.item-count')).toHaveText('40');

        // The categories column can be folded on "All Items" too: the page then
        // floats the way back over the grid's header.
        const categoriesRailOnRoot = page.locator('aside.context-panel--route');
        await page
            .getByRole('button', { name: 'Hide categories', exact: true })
            .click();
        await expect(categoriesRailOnRoot).toHaveAttribute('inert', '');
        const showCategories = page.locator(
            '[data-test-id="live-show-categories"]'
        );
        await expect(showCategories).toBeFocused();
        await showCategories.click();
        await expect(categoriesRailOnRoot).not.toHaveAttribute('inert');
        await expect(showCategories).toHaveCount(0);

        // Starting from All Items leaves the category unset. Its fullscreen
        // list must still show and window the full cache without a search term.
        await allItemsGrid.locator('mat-card').first().click();
        const playerView = page.locator('app-web-player-view');
        await expect(playerView).toBeVisible();
        await playerView.hover();
        await playerView
            .getByRole('button', { name: 'Enter fullscreen' })
            .click();
        await expect(
            playerView.getByRole('button', { name: 'Exit fullscreen' })
        ).toBeVisible();
        await page
            .locator('[data-test-id="fullscreen-channel-panel-hot-zone"]')
            .hover();
        const panel = page.locator('[data-test-id="fullscreen-channel-panel"]');
        await expect(panel).toHaveAttribute('aria-hidden', 'false');
        const panelRows = panel.locator('[data-test-id="channel-item"]');
        await expect(panelRows).toHaveCount(100);
        await panel.locator('.channels-list').evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await expect(panelRows).toHaveCount(200);
        await page.evaluate(() => document.exitFullscreen());
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(false);

        await categories.nth(1).click();

        const channels = page.locator(
            '#live-channels [data-test-id="channel-item"]'
        );
        await expect(channels.first()).toBeVisible({ timeout: 20_000 });

        // Regression for "search only finds the first 14 loaded items": once the
        // full list is cached, the whole category (40 channels) is available
        // without scrolling through 14-item pages.
        await expect(page.locator('.category-subtitle')).toHaveText(
            '40 items',
            {
                timeout: 20_000,
            }
        );
        await expect.poll(() => allChannelsRequests.length).toBeGreaterThan(0);
        const firstCategoryNames = await channels
            .locator('.channel-name')
            .allTextContents();

        // Regression: switching to another category once the full list is cached
        // must serve that category from the cache, not get stuck on an empty
        // skeleton. (The reset-on-category-change effect used to clobber the
        // synchronously served list.)
        await categories.nth(2).click();
        await expect(page.locator('.category-subtitle')).toHaveText(
            '40 items',
            {
                timeout: 20_000,
            }
        );
        await expect(channels.first()).toBeVisible({ timeout: 10_000 });
        // No further get_all_channels request — it's served from the session cache.
        const requestsAfterFirstCategory = allChannelsRequests.length;
        await categories.nth(3).click();
        await expect(channels.first()).toBeVisible({ timeout: 10_000 });
        expect(allChannelsRequests.length).toBe(requestsAfterFirstCategory);

        // Back to the first category for the search assertions below.
        await categories.nth(1).click();
        await expect(page.locator('.category-subtitle')).toHaveText(
            '40 items',
            {
                timeout: 20_000,
            }
        );

        // Counts are identical across categories; wait for the actual category
        // rows before choosing a search term, or it may come from the previous one.
        await expect(channels.locator('.channel-name')).toHaveText(
            firstCategoryNames
        );

        // Search a channel from deep in the list (beyond the first 14 items).
        const deepChannelName = (
            await channels.nth(30).locator('.channel-name').textContent()
        )?.trim();
        expect(deepChannelName).toBeTruthy();

        // Typed, not entered: since C217 a (R3a) Enter on the Direct opens the
        // portal's whole search, and the page left (stalker-category-search.fixture).
        const searchInput = page.locator('input[type="search"]');
        await searchInput.fill(deepChannelName as string);

        await expect(
            page
                .locator('[data-test-id="channel-item"] .channel-name')
                .filter({ hasText: deepChannelName as string })
                .first()
        ).toBeVisible({ timeout: 10_000 });
        // The "loaded only" degraded-search hint must be gone in full-list mode.
        await expect(page.locator('.search-chip--status')).toHaveCount(0);
        await verifyStalkerCategorySearch(page);
    });

    await test.step('a censored category pages from the portal and hides its badge', async () => {
        const adultListRequests: string[] = [];
        page.on('request', (request) => {
            const url = request.url();
            if (
                url.includes('action=get_ordered_list') &&
                url.includes('type=itv') &&
                url.includes('genre=1099')
            ) {
                adultListRequests.push(url);
            }
        });

        // Afresh on the portal: nothing of the part above is left.
        await page.goto(portalUrl);

        await page.getByRole('link', { name: /live|itv/i }).click();
        await page.waitForURL(/stalker.*itv/);

        const categories = page.locator('.category-item');
        // Wait until the full list is cached (a regular category shows its badge).
        await expect(categories.nth(1).locator('.item-count')).toHaveText(
            '40',
            {
                timeout: 20_000,
            }
        );

        // The censored genre is excluded from get_all_channels, so its real count
        // is unknown — no badge instead of a misleading "0".
        const adultCategory = page.locator('.category-item', {
            hasText: 'For adults',
        });
        await expect(adultCategory).toBeVisible();
        await expect(adultCategory.locator('.item-count')).toHaveCount(0);

        // Clicking it falls back to the legacy paged flow and still shows channels.
        await adultCategory.click();
        const channels = page.locator('[data-test-id="channel-item"]');
        await expect(channels.first()).toBeVisible({ timeout: 20_000 });
        await expect.poll(() => adultListRequests.length).toBeGreaterThan(0);
        await verifyUncachedStalkerSearch(page, MOCK_SERVER);
    });
});

test('@stalker ITV falls back to page crawling on portals without get_all_channels', async ({
    page,
}) => {
    await addStalkerPortal(page, {
        name: 'Legacy Stalker Portal',
        mac: LEGACY_PAGINATION_MAC,
    });

    const allChannelsRequests: string[] = [];
    const crawlRequests: string[] = [];
    page.on('request', (request) => {
        const url = request.url();
        if (url.includes('action=get_all_channels')) {
            allChannelsRequests.push(url);
        }
        // The full-list crawl pages through ALL genres (genre=*).
        if (
            url.includes('action=get_ordered_list') &&
            url.includes('type=itv') &&
            (url.includes('genre=*') || url.includes('genre=%2A'))
        ) {
            crawlRequests.push(url);
        }
    });

    await page.getByRole('link', { name: /live|itv/i }).click();
    await page.waitForURL(/stalker.*itv/);

    const categories = page.locator('.category-item');
    await expect(categories.nth(1)).toBeVisible({ timeout: 10_000 });
    await categories.nth(1).click();

    const channels = page.locator('[data-test-id="channel-item"]');
    await expect(channels.first()).toBeVisible({ timeout: 20_000 });

    // The crawl collects all 6 × 40 channels; the selected category then
    // shows its full 40 items without manual lazy-load scrolling.
    await expect(page.locator('.category-subtitle')).toHaveText('40 items', {
        timeout: 30_000,
    });
    await expect.poll(() => allChannelsRequests.length).toBeGreaterThan(0);
    expect(crawlRequests.length).toBeGreaterThan(1);
});

test('@stalker mock server reset clears cached state', async ({ request }) => {
    // Generate data for default MAC
    const before = await request.get(
        `${MOCK_SERVER}/stalker?action=get_categories&type=vod&macAddress=${DEFAULT_MAC}`
    );
    expect(before.ok()).toBeTruthy();

    // Scoped reset — a global one would clear MACs owned by parallel specs.
    const reset = await request.post(
        `${MOCK_SERVER}/reset?macAddress=${encodeURIComponent(DEFAULT_MAC)}`
    );
    expect(reset.ok()).toBeTruthy();
    expect((await reset.json()).macs).toEqual([DEFAULT_MAC]);

    // Data is regenerated identically (deterministic seed)
    const after = await request.get(
        `${MOCK_SERVER}/stalker?action=get_categories&type=vod&macAddress=${DEFAULT_MAC}`
    );
    const beforeBody = (await before.json()).payload.js;
    const afterBody = (await after.json()).payload.js;
    expect(afterBody).toEqual(beforeBody);
});

test('@stalker create_link returns a playable stream URL', async ({
    request,
}) => {
    const response = await request.get(
        `${MOCK_SERVER}/stalker?action=create_link&cmd=ffrt4://vod/20001/index.m3u8&macAddress=${DEFAULT_MAC}`
    );
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    const streamUrl: string = body.payload.js.cmd;
    expect(streamUrl).toMatch(/^https?:\/\//);
    expect(streamUrl).toMatch(/\.m3u8$/);
});

/**
 * Play the first channel of the first ITV category and report every
 * `create_link` request the page made while doing so.
 */
test('@stalker ITV plays an unflagged channel without minting a link', async ({
    page,
}) => {
    // The reference client only calls create_link when the row sets
    // use_http_tmp_link or use_load_balancing; this portal sets neither, so
    // the static cmd must reach the player untouched. The companion test
    // below proves the recorder does see a create_link when one is due.
    await addStalkerPortal(page, {
        name: 'Static Cmd Portal',
        mac: STATIC_CMD_MAC,
    });

    expect(await playFirstItvChannel(page)).toEqual([]);
});

test('@stalker @epg live TV — the rails, the guide, a minted link, a category switch, the global favorites, then a guide the portal refuses', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await addStalkerPortal(page);
    const portalUrl = page.url();

    const epgInfoRequests: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('action=get_epg_info')) {
            epgInfoRequests.push(request.url());
        }
    });

    await test.step('no radio section, and the live rails fold and come back', async () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28: « pour la radio,
        // ouais, si tu peux tout enlever »): the rail offers no Radio section and
        // the portal is never asked for its radio list. The rail folding this
        // test used to check on the radio page lives in the layout Live TV
        // shares, so it is checked here.
        const radioRequests: string[] = [];
        page.on('request', (request) => {
            if (request.url().includes('type=radio')) {
                radioRequests.push(request.url());
            }
        });

        const liveLink = page.getByRole('link', { name: /live|itv/i });
        await expect(liveLink).toBeVisible();
        await expect(page.getByRole('link', { name: /radio/i })).toHaveCount(0);

        await liveLink.click();
        await page.waitForURL(/stalker.*itv/);

        const categories = page.locator('.category-item');
        await expect(categories.nth(1)).toBeVisible({ timeout: 10_000 });
        await categories.nth(1).click();

        const channels = page.locator(
            '#live-channels [data-test-id="channel-item"]'
        );
        await expect(channels.first()).toBeVisible({ timeout: 20_000 });

        // Level 2: only the categories rail folds; the channels header turns
        // its title into a category dropdown that opens the same rail as a
        // popover, whose footer brings the rail back.
        await page
            .getByRole('button', { name: 'Hide categories', exact: true })
            .click();
        const categoryDropdown = page.locator(
            '[data-test-id="live-category-dropdown"]'
        );
        // The folded rail is 0px wide and inert; its rows keep their own boxes,
        // so the rail's attribute is the reliable signal.
        const categoriesRail = page.locator('aside.context-panel--route');
        await expect(categoryDropdown).toBeVisible();
        await expect(categoriesRail).toHaveAttribute('inert', '');
        await categoryDropdown.click();
        // The popover wears Aurora's floating panel, not IPTVnator's frame
        // (3R-ECRAN-DIRECT-FENETRE-CATEGORIES-F1): the kit's 12px card with the
        // menu's hairline and the popover shadow, and its way back to the rail
        // is the kit's ghost text action in the body colour, not an accent link.
        const categoriesPopover = page.locator(
            'app-workspace-live-categories-popover'
        );
        await expect(categoriesPopover).toHaveCSS(
            'border-top-left-radius',
            '12px'
        );
        await expect(categoriesPopover).toHaveCSS('border-top-style', 'solid');
        await expect(categoriesPopover).toHaveCSS('border-top-width', '1px');
        await expect
            .poll(() =>
                categoriesPopover.evaluate((host) => {
                    const probe = document.createElement('div');
                    probe.style.color = 'var(--app-body-color)';
                    probe.style.borderTop = '1px solid var(--app-line-strong)';
                    probe.style.boxShadow = 'var(--app-popover-shadow)';
                    host.appendChild(probe);
                    const token = getComputedStyle(probe);
                    const frame = getComputedStyle(host);
                    const action = host.querySelector(
                        '[data-test-id="live-categories-popover-show-panel"]'
                    );
                    const result = {
                        hairline: frame.borderTopColor === token.borderTopColor,
                        shadow: frame.boxShadow === token.boxShadow,
                        ghostAction:
                            !!action &&
                            action.classList.contains('mat-mdc-button') &&
                            getComputedStyle(action).color === token.color,
                    };
                    probe.remove();
                    return result;
                })
            )
            .toEqual({ hairline: true, shadow: true, ghostAction: true });
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('direct-categories-fenetre.png'),
        });
        await page
            .getByRole('dialog')
            .getByRole('button', { name: 'Show categories panel' })
            .click();
        await expect(categoryDropdown).toBeHidden();
        await expect(categoriesRail).not.toHaveAttribute('inert');
        await expect(categories.nth(1)).toBeVisible();

        // Level 3: both rails fold; the floating handle restores them.
        await page
            .getByRole('button', { name: 'Hide categories and channels' })
            .click();
        const restoreButton = page.getByRole('button', {
            name: 'Show categories and channels',
        });
        await expect(restoreButton).toBeVisible();
        await expect(categoriesRail).toHaveAttribute('inert', '');
        await expect(page.locator('.sidebar')).toHaveAttribute('inert', '');
        // The workspace header carries a second toggle that mirrors the state.
        const headerToggle = page.locator(
            'app-workspace-shell-header .header-sidebar-toggle'
        );
        await expect(headerToggle).toHaveAttribute('aria-pressed', 'false');
        await restoreButton.click();
        await expect(restoreButton).toBeHidden();
        await expect(headerToggle).toHaveAttribute('aria-pressed', 'true');
        await expect(categoriesRail).not.toHaveAttribute('inert');
        await expect(page.locator('.sidebar')).not.toHaveAttribute('inert');
        await expect(channels.first()).toBeVisible();

        expect(radioRequests).toHaveLength(0);
    });

    const channelName =
        await test.step("the provider's guide fills the channel rows", async () => {
            // The bulk guide comes through the backend proxy and fills the row line;
            // the mock titles every programme "<channel name>: …".
            const channels = page.locator('[data-test-id="channel-item"]');
            await expect(channels.first()).toBeVisible({ timeout: 20_000 });
            const channelName = (
                await channels.first().locator('.channel-name').innerText()
            ).trim();
            await expect(channels.first().locator('.epg-title')).toContainText(
                `${channelName}:`,
                { timeout: 20_000 }
            );
            expect(epgInfoRequests.length).toBeGreaterThan(0);

            return channelName;
        });

    await test.step('a channel that asks for a link gets one, and the next channel does not fetch the guide again', async () => {
        // A new session: the guide is counted from here.
        epgInfoRequests.length = 0;
        await page.goto(portalUrl);
        const createLinkRequests = await playFirstItvChannel(page);

        expect(createLinkRequests.length).toBeGreaterThan(0);
        expect(createLinkRequests[0]).toContain('type=itv');
        await expect(
            page.locator('app-epg-timeline .epg-timeline__block.is-now')
        ).toContainText(`${channelName}:`, { timeout: 20_000 });

        const channels = page.locator('[data-test-id="channel-item"]');
        await expect(channels.nth(1)).toBeVisible({ timeout: 20_000 });

        await expect(page.locator('app-epg-timeline')).toBeVisible({
            timeout: 20_000,
        });

        await channels.nth(1).click();
        await expect(channels.nth(1)).toHaveClass(/active/, {
            timeout: 20_000,
        });
        await expect(page.locator('app-epg-timeline')).toBeVisible({
            timeout: 20_000,
        });

        // Fetched once per playlist session, never per channel switch.
        expect(epgInfoRequests).toHaveLength(1);
    });

    await test.step('playback survives a category switch', async () => {
        // Afresh on the portal: nothing of the part above is left.
        await page.goto(portalUrl);
        await verifyStalkerPlaybackCategoryReturn(page);
        await expect(page.locator('app-web-player-view')).toBeVisible();
    });

    await test.step('an ITV favorite opens inside its portal from the global favorites', async () => {
        await page.goto(portalUrl);
        await verifyStalkerOpenInPlaylist(page, 'Mock Stalker Portal');
    });

    await test.step('failed background guides stay off the snackbar', async () => {
        let rejectedGuides = 0;
        await page.route('**/localhost:3000/stalker**', async (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (action === 'get_epg_info' || action === 'get_short_epg') {
                rejectedGuides++;
                await route.fulfill({
                    status: 500,
                    contentType: 'application/json',
                    body: JSON.stringify({ message: 'Guide unavailable' }),
                });
            } else await route.fallback();
        });
        await page.goto(portalUrl);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        await page.waitForURL(/stalker.*itv/);
        await page.locator('.category-item').nth(1).click();
        const channels = page.locator(
            'app-stalker-live-stream-layout [data-test-id="channel-item"]'
        );
        await expect(channels.first()).toBeVisible();
        await expect.poll(() => rejectedGuides).toBeGreaterThan(1);
        await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
        await channels.first().click();
        await expect(page.locator('app-web-player-view')).toBeVisible();
        await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
    });
});

test('@stalker mock server returns radio categories and stations', async ({
    request,
}) => {
    const categoriesResponse = await request.get(
        `${MOCK_SERVER}/stalker?action=get_categories&type=radio&macAddress=${DEFAULT_MAC}`
    );
    expect(categoriesResponse.ok()).toBeTruthy();
    const categoriesBody = await categoriesResponse.json();
    expect(categoriesBody.payload.js.length).toBeGreaterThan(0);

    const firstCategory = categoriesBody.payload.js[0].id;
    const stationsResponse = await request.get(
        `${MOCK_SERVER}/stalker?action=get_ordered_list&type=radio&category=${firstCategory}&p=1&macAddress=${DEFAULT_MAC}&JsHttpRequest=1-xml`
    );
    expect(stationsResponse.ok()).toBeTruthy();
    const stationsBody = await stationsResponse.json();
    const firstStation = stationsBody.payload.js.data[0];
    expect(firstStation).toEqual(
        expect.objectContaining({
            category_id: firstCategory,
            radio: true,
        })
    );
});

test('@stalker title season markers align lazy VOD labels, TMDB episodes and watched state', async ({
    page,
}) => {
    await verifyStalkerSeasonMarkers(page, () =>
        addStalkerPortal(page, { name: 'Season Marker Portal' })
    );
});

test('@stalker embedded series — the season and series watched toggles mark and clear every episode, and a favorite refreshes newly released ones', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(90_000);
    // Reuse the modeled embedded-series flow: find a VOD item carrying an
    // embedded series[] array, open it from its category, and land on the
    // series detail with its episode list.
    const { embeddedItem, episodeCount } =
        await findEmbeddedSeriesItem(request);

    await addStalkerPortal(page, {
        name: 'Embedded Series Watch Portal',
        mac: EMBEDDED_SERIES_MAC,
    });
    const portalUrl = page.url();

    const card = await openEmbeddedSeriesItem(
        page,
        embeddedItem.name,
        episodeCount
    );

    await test.step('the season toggle marks and clears every episode', async () => {
        await expectSeriesSurfacesInBothThemes(page, testInfo);

        // The hero menu's bulk toggle (data-test-id with a dash — getByTestId
        // only matches data-testid in this suite) counts every unwatched episode.
        let seasonToggle = await seasonWatchedButton(page);
        await expect(seasonToggle).toHaveAccessibleDescription(
            `Mark season as watched (${episodeCount})`
        );
        const watchedCards = page.locator('.episode-item--watched');
        await expect(watchedCards).toHaveCount(0);

        await seasonToggle.click();

        // All episodes get full-progress positions: the row flips and every
        // episode card plus per-episode toggle shows the watched state.
        await expect(watchedCards).toHaveCount(episodeCount, {
            timeout: 15_000,
        });
        await expect(
            page.locator(
                '[data-testid="episode-watched-toggle"].episode-item__watched-toggle--watched'
            )
        ).toHaveCount(episodeCount);
        seasonToggle = await seasonWatchedButton(page);
        await expect(seasonToggle).toHaveAccessibleDescription(
            'Mark season as unwatched'
        );

        // Second click clears every episode's position again.
        await seasonToggle.click();
        await expect(watchedCards).toHaveCount(0, { timeout: 15_000 });
        seasonToggle = await seasonWatchedButton(page);
        await expect(seasonToggle).toHaveAccessibleDescription(
            `Mark season as watched (${episodeCount})`
        );
        await closeSeriesMenu(page);
    });

    await test.step('the series toggle marks and clears from the header menu, then Escape closes the menu and the detail', async () => {
        // Back to the project's own window: the surfaces above were read in a taller one.
        await page.setViewportSize({ width: 1280, height: 720 });

        // The series row sits in the hero's "…" menu (data-test-id with a dash —
        // getByTestId only matches data-testid in this suite; the row renders
        // into the CDK overlay).
        let seriesToggle = await seriesMenuRow(page, 'toggle-series-watched');
        await expect(seriesToggle).toContainText(
            `Mark series as watched (${episodeCount})`
        );
        await seriesToggle.click();

        // Every episode of the embedded season flips to watched and the action
        // becomes unwatch-all.
        const watchedCards = page.locator('.episode-item--watched');
        await expect(watchedCards).toHaveCount(episodeCount, {
            timeout: 15_000,
        });
        seriesToggle = await seriesMenuRow(page, 'toggle-series-watched');
        await expect(seriesToggle).toContainText('Mark series as unwatched');
        await seriesToggle.click();

        await expect(watchedCards).toHaveCount(0, { timeout: 15_000 });
        seriesToggle = await seriesMenuRow(page, 'toggle-series-watched');
        await expect(seriesToggle).toContainText(
            `Mark series as watched (${episodeCount})`
        );
        // The menu owns the first Escape; inline Stalker detail owns the next.
        const detailUrl = page.url();
        await page.keyboard.press('Escape');
        await expect(seriesToggle).toBeHidden();
        // CDK removes its closing backdrop after the panel disappears. Until
        // then the detail shell correctly leaves Escape to the overlay.
        await expect(page.locator('.cdk-overlay-backdrop')).toHaveCount(0);
        await page.locator('[data-testid="series-more-menu"]').focus();
        await page.keyboard.press('Escape');
        await expect(page.locator('app-portal-detail-shell')).toHaveCount(0);
        await expect(page).toHaveURL(detailUrl);
        await expect(card).toBeVisible();
    });

    await test.step('an embedded-series favorite refreshes newly released episodes', async () => {
        // Afresh on the portal: a second click on the open category would close it.
        await page.goto(portalUrl);

        // Open the embedded-series item from its category and favorite it —
        // this persists a snapshot with the current episode list
        await openEmbeddedSeriesItem(page, embeddedItem.name, episodeCount);
        await page.getByRole('button', { name: 'Add to favorites' }).click();
        // Wait for the async favorite persistence before navigating away
        await expect(
            page.getByRole('button', { name: 'Remove from favorites' })
        ).toBeVisible({ timeout: 10_000 });

        // From now on the portal has "released" one more episode: extend
        // series[] in every search response (the background snapshot refresh
        // re-fetches the item via a title search)
        await releaseExtraEpisodeInSearchResponses(page);

        // Open the item from the Favorites view: the stored snapshot renders
        // first, then the background refresh patches in the new episode
        const favoritesUrl = new URL(page.url());
        favoritesUrl.pathname = favoritesUrl.pathname.replace(
            /\/vod.*$/,
            '/favorites'
        );
        favoritesUrl.search = '';
        await page.goto(favoritesUrl.toString());

        const favoriteCard = page.getByText(embeddedItem.name).first();
        await expect(favoriteCard).toBeVisible({ timeout: 10_000 });
        await favoriteCard.click();

        // Snapshot episodes are visible immediately…
        await expect(
            page.getByRole('heading', { name: 'Episode 1', exact: true })
        ).toBeVisible({ timeout: 10_000 });
        // …and the newly released episode appears after the background refresh
        await expect(
            page.getByRole('heading', {
                name: `Episode ${episodeCount + 1}`,
                exact: true,
            })
        ).toBeVisible({ timeout: 10_000 });
    });
});

test('@stalker series — seasons load for a series item', async ({
    request,
}) => {
    // First fetch a series item to get its ID
    const listResponse = await request.get(
        `${MOCK_SERVER}/stalker?action=get_ordered_list&type=series&category=3001&p=1&macAddress=${DEFAULT_MAC}&JsHttpRequest=1-xml`
    );
    const listBody = await listResponse.json();
    const firstItem = listBody.payload.js.data[0];
    expect(firstItem).toBeDefined();

    // Fetch seasons for the first series item
    const seasonsResponse = await request.get(
        `${MOCK_SERVER}/stalker?action=get_ordered_list&type=series&movie_id=${firstItem.id}&macAddress=${DEFAULT_MAC}`
    );
    const seasonsBody = await seasonsResponse.json();
    const seasons = seasonsBody.payload.js;
    expect(Array.isArray(seasons)).toBeTruthy();
    // Default scenario has 3 seasons per series
    expect(seasons.length).toBe(3);
    expect(seasons[0].name).toBe('Season 1');
    expect(Array.isArray(seasons[0].series)).toBeTruthy();
    // Default scenario has 8 episodes per season
    expect(seasons[0].series.length).toBe(8);
});

/**
 * Full-portal authentication. The tests above import through the tolerant
 * `/portal.php` alias (simple portal, no auth); these use the canonical
 * Ministra endpoint, which the mock guards like the real middleware:
 *
 *   - every action except handshake/get_profile/get_localization/do_auth needs
 *     `Authorization: Bearer <token>`
 *   - a token only counts once `get_profile` has adopted it
 *   - auth failures come back as HTTP 200 with a plain-text body, never a 401
 */
test.describe('@stalker full portal authentication', () => {
    // Importing a full portal costs a handshake, a profile call and the first
    // content load — on a cold dev server that alone approaches Playwright's
    // 30s default budget.
    test.beforeEach(() => {
        test.setTimeout(90_000);
    });

    test('imports and reopens a full portal without SubtleCrypto on LAN HTTP', async ({
        page,
    }, testInfo) => {
        // localhost is trustworthy even over HTTP. Remove only the API that
        // Chrome omits on a real NAS/LAN HTTP origin, including after reload.
        await page.addInitScript(() => {
            Object.defineProperty(window.crypto, 'subtle', {
                configurable: true,
                value: undefined,
            });
        });
        await page.reload();
        expect(await page.evaluate(() => typeof crypto.subtle)).toBe(
            'undefined'
        );
        const requests = recordPortalRequests(page);
        const mac = getStatefulAuthMacs(testInfo).authenticatedFlow;

        await addFullStalkerPortal(page, { mac });
        await expect(page.locator('.category-item').first()).toBeVisible();
        expect(requests.some((entry) => entry.action === 'handshake')).toBe(
            true
        );
        expect(requests.some((entry) => entry.action === 'get_profile')).toBe(
            true
        );

        await page.reload();
        await expect(page.locator('.category-item').first()).toBeVisible();
        expect(await page.evaluate(() => typeof crypto.subtle)).toBe(
            'undefined'
        );
    });

    test('a full portal session — authenticated before any content, its token reused after a reload, a new one once the portal drops it', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(120_000);
        const requests = recordPortalRequests(page);
        const actionsInOrder = () => requests.map((entry) => entry.action);
        const mac = getStatefulAuthMacs(testInfo).authenticatedFlow;

        await addFullStalkerPortal(page, { mac });

        await test.step('handshakes and authenticates before loading content', async () => {
            // The portal only answers content actions for an adopted token, so
            // reaching the VOD categories at all proves the whole chain ran.
            await expect(page.locator('.category-item').first()).toBeVisible({
                timeout: 30_000,
            });

            // Endpoint discovery classifies the portal with a token-less
            // get_genres probe BEFORE any authentication: the plain-text
            // "Authorization failed." answer is what proves this endpoint
            // enforces the token, so the probe must precede the handshake.
            const probeIndex = requests.findIndex(
                (entry) => entry.action === 'get_genres'
            );
            expect(probeIndex).toBeGreaterThanOrEqual(0);
            expect(requests[probeIndex].token).toBeFalsy();

            const actions = actionsInOrder();
            expect(actions).toContain('handshake');
            expect(actions).toContain('get_profile');
            expect(probeIndex).toBeLessThan(actions.indexOf('handshake'));
            expect(actions.indexOf('handshake')).toBeLessThan(
                actions.indexOf('get_profile')
            );

            // The first authenticated content request comes after get_profile
            // and must carry the adopted token; the handshake must not.
            const contentEntry = requests
                .slice(actions.indexOf('get_profile') + 1)
                .find((entry) => CONTENT_ACTIONS.includes(entry.action));
            expect(contentEntry).toBeDefined();
            expect(contentEntry?.token).toBeTruthy();
            expect(
                requests.find((entry) => entry.action === 'handshake')?.token
            ).toBeFalsy();

            // The full-portal workflow must also keep the watchdog alive — an
            // authenticated get_events fires immediately (init=1) on activation.
            // Without this assertion the suite would stay green if the watchdog
            // wiring silently died, because its failures are swallowed by design.
            await expect
                .poll(
                    () =>
                        requests.some(
                            (entry) =>
                                entry.action === 'get_events' && entry.token
                        ),
                    { timeout: 30_000 }
                )
                .toBe(true);
        });

        await test.step('reuses the persisted token after a reload instead of re-running get_profile', async () => {
            await expect
                .poll(
                    () =>
                        requests.some(
                            (entry) =>
                                CONTENT_ACTIONS.includes(entry.action) &&
                                entry.token
                        ),
                    { timeout: 30_000 }
                )
                .toBe(true);

            const sessionToken = requests.find(
                (entry) => CONTENT_ACTIONS.includes(entry.action) && entry.token
            )?.token;
            expect(sessionToken).toBeTruthy();

            const requestCountBeforeReload = requests.length;
            await page.reload();

            // Wait on the UI rather than the request log: a reload restores the
            // route, boots the app and re-authenticates before the first content
            // request goes out, and rendered categories prove that whole chain
            // finished (the portal only answers content for an adopted token).
            await expect(page.locator('.category-item').first()).toBeVisible({
                timeout: 60_000,
            });

            const afterReload = requests.slice(requestCountBeforeReload);

            // Content came back under the SAME token, negotiated by re-presenting
            // the persisted one in the handshake.
            expect(
                afterReload.filter(
                    (entry) =>
                        CONTENT_ACTIONS.includes(entry.action) &&
                        entry.token === sessionToken
                ).length
            ).toBeGreaterThan(0);

            // The handshake re-presented the persisted token...
            const reloadHandshake = afterReload.find(
                (entry) => entry.action === 'handshake'
            );
            expect(reloadHandshake?.token).toBe(sessionToken);

            // ...and because the portal returned it unchanged (idempotent
            // handshake, still-adopted session), the profile round trip was
            // skipped entirely.
            expect(
                afterReload.filter((entry) => entry.action === 'get_profile')
            ).toHaveLength(0);
        });

        await test.step('re-authenticates after the portal drops the session', async () => {
            // The token the initial import authenticated with — recovery must end
            // up on a DIFFERENT one, or nothing was actually re-negotiated.
            const tokenBeforeInvalidation = requests.find(
                (entry) => CONTENT_ACTIONS.includes(entry.action) && entry.token
            )?.token;
            expect(tokenBeforeInvalidation).toBeTruthy();

            // Server-side session loss is what a real expired/replaced token looks
            // like: the next request gets "Authorization failed." with HTTP 200.
            const invalidated = await request.post(
                `${MOCK_SERVER}/invalidate-session?macAddress=${encodeURIComponent(
                    mac
                )}`
            );
            expect(invalidated.ok()).toBe(true);

            const requestCountBeforeNavigation = requests.length;

            // Navigating to another content type forces a fresh portal request.
            await page.getByRole('link', { name: /live|itv/i }).click();

            // Recovery is only proven end to end when a CONTENT request goes out
            // under a freshly negotiated token — a re-handshake alone could still
            // leave the original request unreplayed or unauthorized. The mock only
            // answers content for an adopted token, so this doubles as proof the
            // new token was adopted via get_profile.
            await expect
                .poll(
                    () =>
                        requests
                            .slice(requestCountBeforeNavigation)
                            .filter(
                                (entry) =>
                                    CONTENT_ACTIONS.includes(entry.action) &&
                                    entry.token &&
                                    entry.token !== tokenBeforeInvalidation
                            ).length,
                    { timeout: 30_000 }
                )
                .toBeGreaterThan(0);

            const recovered = requests.slice(requestCountBeforeNavigation);
            expect(
                recovered.filter((entry) => entry.action === 'handshake').length
            ).toBeGreaterThan(0);

            // And the recovered session must actually render: the ITV categories
            // can only come from an authorized request against the new token.
            await expect(page.locator('.category-item').first()).toBeVisible({
                timeout: 15_000,
            });

            await expect(page.locator('body')).not.toContainText(
                'Authorization failed.'
            );
        });
    });

    test('completes the documented login flow behind get_profile status 2', async ({
        page,
    }, testInfo) => {
        const requests = recordPortalRequests(page);
        const mac = getStatefulAuthMacs(testInfo).loginRequired;
        // The second auth step must only be claimed on the retry AFTER
        // do_auth — a client that always sends auth_second_step=1 works
        // against the mock but violates the documented protocol.
        const profileSteps: string[] = [];
        page.on('request', (request) => {
            const url = new URL(request.url());
            if (!url.pathname.endsWith('/stalker')) {
                return;
            }
            if (url.searchParams.get('action') !== 'get_profile') {
                return;
            }
            profileSteps.push(url.searchParams.get('auth_second_step') ?? '');
        });

        await addFullStalkerPortal(page, {
            mac,
            username: 'user',
            password: 'secret',
        });

        // The mock only adopts the token (and answers content) after do_auth
        // completed with non-empty credentials, so rendered categories prove
        // the whole status 2 -> do_auth -> profile retry chain ran.
        await expect(page.locator('.category-item').first()).toBeVisible({
            timeout: 30_000,
        });

        const actions = requests.map((entry) => entry.action);
        expect(actions).toContain('do_auth');
        expect(actions.indexOf('get_profile')).toBeLessThan(
            actions.indexOf('do_auth')
        );
        expect(actions.lastIndexOf('get_profile')).toBeGreaterThan(
            actions.indexOf('do_auth')
        );

        expect(profileSteps[0]).toBe('0');
        expect(profileSteps).toContain('1');

        // Content only flows once the token is adopted, which the mock does
        // only after do_auth completed. Look AFTER the last get_profile:
        // discovery's classification probe is itself a token-less
        // `get_genres`, so the first CONTENT_ACTIONS hit is that probe.
        const contentRequest = requests
            .slice(actions.lastIndexOf('get_profile') + 1)
            .find((entry) => CONTENT_ACTIONS.includes(entry.action));
        expect(contentRequest).toBeDefined();
        expect(contentRequest?.token).toBeTruthy();
    });

    test('an import the portal refuses — a rejected device, a device conflict, then a login it asks for and gets', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(120_000);
        await test.step('refuses a rejected portal at import and never renders its plain-text failure', async () => {
            // A MAC outside the Infomir OUI makes the strict endpoint answer
            // get_profile with a bare {status:1}, so no token is ever adopted and
            // every content request keeps returning the plain-text failure. Unlike
            // an invalidated session this cannot be repaired by the app's retry,
            // which is what makes the negative assertion below meaningful instead
            // of vacuous.
            const failureBody = await (
                await request.get(
                    `${BACKEND_PROXY}?url=${encodeURIComponent(
                        FULL_PORTAL_URL
                    )}&macAddress=${encodeURIComponent(
                        AUTH_REJECTED_MAC
                    )}&action=get_categories&type=vod`
                )
            ).json();
            expect(failureBody.payload).toBe('Authorization failed.');

            const dialog = await openAddPlaylistWithStalker(page);
            await dialog.getByRole('radio', { name: STALKER_METHOD }).click();

            await setInputValue(
                dialog.locator('input#title'),
                'Rejected Portal'
            );
            await setInputValue(
                dialog.locator('input#portalUrl'),
                FULL_PORTAL_URL
            );
            await setInputValue(
                dialog.locator('input#macAddress'),
                AUTH_REJECTED_MAC
            );

            const addButton = dialog.getByRole('button', {
                name: 'Add playlist',
                exact: true,
            });
            await expect(addButton).toBeEnabled({ timeout: 10_000 });
            await addButton.click();

            // `status: 1` means the portal refused this device, so the import must
            // stop there instead of persisting a portal that can never load. (It
            // used to be treated as success whenever the portal sent no msg text,
            // which imported a dead source.)
            await expect(dialog.getByRole('status')).toContainText(
                /refused access/i,
                { timeout: 15_000 }
            );
            await expect(dialog).toBeVisible();
            await expect(page).not.toHaveURL(/stalker/);

            // And the raw portal response is never painted as UI. A portal answers
            // auth failures with HTTP 200 + plain text, so an app that trusts the
            // status code would happily render these strings.
            await expect(page.locator('body')).not.toContainText(
                'Authorization failed.'
            );
            await expect(page.locator('body')).not.toContainText(
                'Unauthorized request.'
            );
        });

        await test.step('explains a device conflict instead of relaying "STB is damaged"', async () => {
            // The refused import left its box open: closed, then opened anew.
            await page.keyboard.press('Escape');
            await expect(page.locator('mat-dialog-container')).toHaveCount(0);

            const mac = getStatefulAuthMacs(testInfo).deviceConflict;
            // Pin a device id the way another client (StbEmu, a set-top box)
            // would have: the stock server binds the first non-empty `device_id`
            // it sees to the MAC and refuses every different one afterwards.
            const pinned = await (
                await request.get(
                    `${BACKEND_PROXY}?url=${encodeURIComponent(
                        FULL_PORTAL_URL
                    )}&macAddress=${encodeURIComponent(
                        mac
                    )}&action=get_profile&type=stb&device_id=PINNED-DEVICE-A`
                )
            ).json();
            // Guard against a vacuous test: if the pin did not take, the import
            // below would fail for some other reason and still show an error.
            expect(pinned.js?.msg).toBeUndefined();

            const dialog = await openAddPlaylistWithStalker(page);
            await dialog.getByRole('radio', { name: STALKER_METHOD }).click();

            await setInputValue(
                dialog.locator('input#title'),
                'Conflict Portal'
            );
            await setInputValue(
                dialog.locator('input#portalUrl'),
                FULL_PORTAL_URL
            );
            await setInputValue(dialog.locator('input#macAddress'), mac);
            await dialog.locator('app-stalker-portal-import summary').click();
            await setInputValue(
                dialog.locator('input#deviceId1'),
                'DIFFERENT-DEVICE-B'
            );

            const addButton = dialog.getByRole('button', {
                name: 'Add playlist',
                exact: true,
            });
            await expect(addButton).toBeEnabled({ timeout: 10_000 });
            await addButton.click();

            // The conflict gets its own headline. Asserting the generic one is
            // ABSENT is what makes this test fail if the classification is
            // removed — `blocked` would still surface the portal's text.
            const status = dialog.getByRole('status');
            await expect(status).toContainText(
                /different device ID registered/i,
                {
                    timeout: 15_000,
                }
            );
            await expect(page.getByText(/refused access/i)).toHaveCount(0);
            // The portal's own words still travel with it, markup stripped.
            await expect(status).toContainText(/device_id mismatch/i);
            await expect(page.locator('body')).not.toContainText('<br/>');

            await expect(dialog).toBeVisible();
            await expect(page).not.toHaveURL(/stalker/);
        });

        await test.step('explains a login-required portal and recovers once credentials are entered', async () => {
            // The refused import left its box open: closed, then opened anew.
            await page.keyboard.press('Escape');
            await expect(page.locator('mat-dialog-container')).toHaveCount(0);

            const mac = getStatefulAuthMacs(testInfo).loginRequired;
            // First attempt without credentials: the import must fail with the
            // portal's actual reason, not a generic "check URL and MAC" error.
            const dialog = await openAddPlaylistWithStalker(page);
            await dialog.getByRole('radio', { name: STALKER_METHOD }).click();

            await setInputValue(dialog.locator('input#title'), 'Login Portal');
            await setInputValue(
                dialog.locator('input#portalUrl'),
                FULL_PORTAL_URL
            );
            await setInputValue(dialog.locator('input#macAddress'), mac);

            // Existing identity values must not suppress feedback-driven opening.
            const summary = dialog.locator('app-stalker-portal-import summary');
            await summary.click();
            await setInputValue(
                dialog.locator('input#serialNumber'),
                'LOGIN-RETRY-SN'
            );
            await summary.click();
            await expect(dialog.locator('input#username')).toBeHidden();

            const addButton = dialog.getByRole('button', {
                name: 'Add playlist',
                exact: true,
            });
            await expect(addButton).toBeEnabled({ timeout: 10_000 });
            await addButton.click();

            // Inline under the portal URL, like the Xtream connection test.
            await expect(dialog.getByRole('status')).toContainText(
                /requires a login and password/i,
                { timeout: 15_000 }
            );
            // The dialog stays open so the user can add the credentials.
            await expect(dialog).toBeVisible();
            await expect(dialog.locator('input#username')).toBeVisible();

            // Second attempt with credentials in the same dialog succeeds.
            await setInputValue(dialog.locator('input#username'), 'user');
            await setInputValue(dialog.locator('input#password'), 'secret');
            await expect(addButton).toBeEnabled({ timeout: 10_000 });
            await addButton.click();
            await expect(dialog).toBeHidden({ timeout: 30_000 });

            await page.waitForURL(/stalker.*vod/, { timeout: 30_000 });
            await expect(page.locator('.category-item').first()).toBeVisible({
                timeout: 30_000,
            });
        });
    });
});
