import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { configureLiveFormat } from './xtream-live-format.fixture';
import { quietLiveSweep } from './live-sweep-quiet.fixture';

// ---------------------------------------------------------------------------
// C103 A (Hugo, 21 Nov 2026 at 21:21: « faudrait masque ceux qui ne repond
// pas pour film serie et direct »): the old Direct kept the channels whose
// provider answered without a byte (`LivePage.tsx:117`, kind `live`): a round
// « ⚠ » on their tile, its logo faded (`styles.css:3381-3395`), and the
// toolbar's « Masquer ceux qui ne répondent pas (N) ». The `muted` portal
// answers every channel 200 without a byte: the one played stops, its
// provider is asked again, and the channel is kept.
// ---------------------------------------------------------------------------

/** How many channels the app has listed as muted, all accounts together. */
const mutedListed = () =>
    Object.keys(localStorage)
        .filter((key) => key.startsWith('aurora-muted-titles-'))
        .map(
            (key) =>
                (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[])
                    .length
        )
        .reduce((sum, length) => sum + length, 0);

const rootTiles = (page: Page) =>
    page.locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile');

/**
 * 3R-C179-M3U8-F4: every channel of the account opened last listed ⚠ before
 * Direct opens, as Hugo's were after the night his provider answered
 * « FAILED TO CONNECT ». How many.
 */
async function seedEveryChannelMuted(
    page: Page,
    request: APIRequestContext,
    account: string
): Promise<number> {
    const playlistId = decodeURIComponent(
        /\/xtreams\/([^/]+)/u.exec(page.url())?.[1] ?? ''
    );
    expect(playlistId).not.toBe('');
    const channels = (await (
        await request.get(
            `${xtreamMockServer}/player_api.php?username=${account}&password=${account}&action=get_live_streams`
        )
    ).json()) as { stream_id: number }[];
    const ids = channels.map((channel) => channel.stream_id);
    expect(ids.length).toBeGreaterThan(1);
    await page.evaluate(
        ({ key, ids }) => localStorage.setItem(key, JSON.stringify(ids)),
        { key: `aurora-muted-titles-${playlistId}-live`, ids }
    );
    return ids.length;
}

/**
 * 3R-DELAI-CHAINE-RATEE-10S-F4 (the 4th window, 10 Dec 2026): from the click
 * on a channel to what its provider's answer says — « Somebody is already on
 * this account » (C179), or the ⚠ of a 407 nobody explains (S2-1). The stopped
 * channel's fresh ask waited for the hold « Compte plein » keeps 10 s after
 * a start (as the films did: 3R-DELAI-INJOIGNABLE-11S-F4); a channel whose
 * player failed with nothing taking over now lets it go: 550 to 603 ms
 * measured (read every 50 ms), against 10.07 to 10.29 s before. Five times
 * that, for a loaded machine — a third of the hold.
 */
const STOPPED_CHANNEL_WORD_WITHIN_MS = 3_000;

/**
 * C484 C: Aurora minimised or behind another window (`hidden`), or in front
 * again. Under Playwright the page reads « visible » whatever its window (its
 * focus emulation: `electron-unautomated-launch.ts`), so the page is told,
 * with the event a real hiding sends; that a hidden window reads « hidden »
 * is window-visibility.e2e.ts's.
 */
async function setAuroraHidden(page: Page, hidden: boolean): Promise<void> {
    await page.evaluate((hidden) => {
        const own = document as unknown as Record<string, unknown>;
        if (hidden) {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'hidden',
            });
            Object.defineProperty(document, 'hidden', {
                configurable: true,
                get: () => true,
            });
        } else {
            delete own['visibilityState'];
            delete own['hidden'];
        }
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    expect(await page.evaluate(() => document.visibilityState)).toBe(
        hidden ? 'hidden' : 'visible'
    );
}

/** The number « N résultat(s) » says, its thousands' spaces read away. */
async function resultCount(page: Page): Promise<number> {
    const text = await page.getByTestId('live-result-count').innerText();
    return Number(text.replace(/[^\d]/gu, ''));
}

test.describe('Aurora: « Masquer ceux qui ne répondent pas » on Direct (C103 A)', () => {
    test('keeps a channel that answered without a byte, marks its tile, and hides it on demand', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = rootTiles(page);
        const marks = page.getByTestId('channel-tile-muted');
        const muted = page.getByTestId('live-hide-muted');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player, so the app sees the stream stop.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'muted',
                password: 'muted',
            });
            await waitForXtreamWorkspaceReady(page);
            // R4: the background sweep left quiet: the click alone asks.
            await quietLiveSweep(page, request, {
                username: 'muted',
                password: 'muted',
            });
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            // No channel played yet: no button, no mark.
            await expect(muted).toHaveCount(0);
            await expect(marks).toHaveCount(0);
            const total = await resultCount(page);
            const played = (await tiles.first().getAttribute('aria-label'))
                ?.split(',')[0]
                ?.trim();

            // Played, it stops: its provider answered without a byte.
            await tiles.first().click();
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 90_000 })
                .toBe(1);

            // Back on the tiles (another screen, then Direct again).
            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(1);
            const marked = page.locator(
                'app-grid-list.live-all-items-grid mat-card.grid-card--muted'
            );
            await expect(marked).toHaveCount(1);
            // The played tile's name, always checked (it was skipped
            // silently when the label could not be read).
            expect(played).toBeTruthy();
            await expect(marked).toHaveAttribute(
                'aria-label',
                new RegExp(
                    `^${(played ?? '').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`,
                    'u'
                )
            );
            await expect(marks.first()).toHaveAttribute(
                'title',
                'This title does not play at your provider: its server refuses it or sends no data.'
            );
            await expect(marks.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'warning'
            );
            expect(
                await marked
                    .locator('.channel-tile-logo')
                    .evaluate((logo) => getComputedStyle(logo).opacity)
            ).toBe('0.55');
            await expect(muted).toContainText('Hide those not responding (1)');
            await expect(muted).toHaveAttribute('aria-pressed', 'false');
            // Seen beside the old tile (`direct.md:542`): the mark, the logo.
            await page.mouse.move(0, 0);
            await marked.screenshot({
                path: test.info().outputPath('direct-tuile-muette.png'),
            });
            await page.screenshot({
                path: test.info().outputPath('direct-muettes-montrees.png'),
            });

            // On, the channel leaves the tiles and the count.
            await muted.click();
            await expect(muted).toHaveAttribute('aria-pressed', 'true');
            await expect(marks).toHaveCount(0);
            await expect.poll(() => resultCount(page)).toBe(total - 1);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-muettes-masquees.png'),
            });

            // Films keeps its own switch: off there.
            await page.getByTestId('bar-tab-movies').click();
            await expect(page.getByTestId('catalog-hide-muted')).toHaveCount(0);

            // Back on Direct: still hidden; off, the channel is back, marked.
            await page.getByTestId('bar-tab-live').click();
            await expect(muted).toHaveAttribute('aria-pressed', 'true', {
                timeout: 30_000,
            });
            await muted.click();
            await expect(muted).toHaveAttribute('aria-pressed', 'false');
            await expect(marks).toHaveCount(1);
            await expect.poll(() => resultCount(page)).toBe(total);
        } finally {
            await closeElectronApp(app);
        }
    });

    // S2-1 (Hugo, 28 Nov 2026 at 20:30: « pour Ciné Plus classique, ils me
    // disent impossible de charger le flux. Donc là, mettre une petite
    // pastille »): his provider refuses some channels at once with a 407, not
    // a byte, while nobody holds the account (`refuse` portal, 0 of 1 place).
    // The channel played is kept, its tile marked, as a silent one is.
    test('keeps a channel its provider refuses with a 407 while nobody holds the account, and marks its tile (S2-1)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = rootTiles(page);
        const marks = page.getByTestId('channel-tile-muted');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'refuse',
                password: 'refuse',
            });
            await waitForXtreamWorkspaceReady(page);
            // R4: the background sweep left quiet: the click alone asks.
            await quietLiveSweep(page, request, {
                username: 'refuse',
                password: 'refuse',
            });
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(0);

            await tiles.first().click();
            const clicked = Date.now();
            // Read every 50 ms: Playwright's own retries wait up to 1 s.
            await expect
                .poll(() => page.evaluate(mutedListed), {
                    timeout: 90_000,
                    intervals: [50],
                })
                .toBe(1);
            // 3R-DELAI-CHAINE-RATEE-10S-F4: the same hold held this ask.
            const took = Date.now() - clicked;
            test.info().annotations.push({
                type: 'muted-407-ms',
                description: String(took),
            });
            expect(took).toBeLessThan(STOPPED_CHANNEL_WORD_WITHIN_MS);

            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(1);
            await expect(page.getByTestId('live-hide-muted')).toContainText(
                'Hide those not responding (1)'
            );
            await page.mouse.move(0, 0);
            await page
                .locator(
                    'app-grid-list.live-all-items-grid mat-card.grid-card--muted'
                )
                .screenshot({
                    path: test.info().outputPath('direct-tuile-407.png'),
                });
        } finally {
            await closeElectronApp(app);
        }
    });

    // C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
    // mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
    // compte »): the `ailleurs` portal refuses every channel with a 407 while
    // somebody else holds one of its 2 places. The player says so, and the
    // tile gets no ⚠: a shared account is never a dead channel.
    // 3R-C179-M3U8-F4 (the 4th window, 10 Dec 2026): on a copy of Hugo's
    // profile (his Direct in m3u8, every channel already ⚠ from the night his
    // provider answered « FAILED TO CONNECT »), nothing but « Impossible de
    // charger le flux » came in 60 s in the packaged app — asked in both
    // formats, and with the account's channels already ⚠. What his account
    // has and `ailleurs` had not: the channel's versions (« TF1 HEVC » has
    // six) — `ailleurs-versions`, « FR - FRANCE 2 FHD ◉ » and its « HD ».
    // Chromium hands the player no 407 (`net::ERR_UNEXPECTED_PROXY_AUTH`, no
    // status): each version refused so was taken for a place of Hugo's.
    const firstTile = (page: Page) => rootTiles(page).first();
    // The channel that has a version.
    const versionedTile = (page: Page) =>
        rootTiles(page).and(page.locator('[aria-label*="FRANCE 2 FHD"]'));
    const noneSeeded = async () => 0;
    for (const { label, account, format, tile, seed } of [
        {
            label: 'ts',
            account: 'ailleurs',
            format: 'ts',
            tile: firstTile,
            seed: noneSeeded,
        },
        {
            label: 'm3u8',
            account: 'ailleurs',
            format: 'm3u8',
            tile: firstTile,
            seed: noneSeeded,
        },
        {
            label: 'm3u8, its channels already ⚠',
            account: 'ailleurs',
            format: 'm3u8',
            tile: firstTile,
            seed: seedEveryChannelMuted,
        },
        {
            label: 'm3u8, a version tried before',
            account: 'ailleurs-versions',
            format: 'm3u8',
            tile: versionedTile,
            seed: noneSeeded,
        },
        {
            label: 'ts, a version tried before',
            account: 'ailleurs-versions',
            format: 'ts',
            tile: versionedTile,
            seed: noneSeeded,
        },
    ] as const)
        test(`says somebody else is on the account when its provider refuses a channel with a 407, and marks no tile (C179, ${label})`, async ({
            dataDir,
            request,
        }) => {
            test.setTimeout(300_000);
            await resetMockServers(request, ['xtream']);
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            const clickedTile = tile(page);
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await configureLiveFormat(page, 'html5', format);
                await addXtreamPortal(page, {
                    username: account,
                    password: account,
                });
                await waitForXtreamWorkspaceReady(page);
                const mutedSeeded = await seed(page, request, account);
                await page.getByTestId('bar-tab-live').click();
                await expect(clickedTile).toBeVisible({ timeout: 60_000 });

                await clickedTile.click();
                const clicked = Date.now();
                const banner = page.getByTestId('playback-diagnostic-banner');
                // Read every 50 ms: Playwright's own retries wait up to 1 s.
                await expect
                    .poll(
                        () =>
                            page.evaluate(
                                () =>
                                    document.querySelector(
                                        '[data-test-id="playback-diagnostic-banner"]'
                                    )?.textContent ?? ''
                            ),
                        { timeout: 90_000, intervals: [50] }
                    )
                    .toContain('Somebody is already on this account');
                const took = Date.now() - clicked;
                await expect(banner).toContainText(
                    'Somebody is already on this account'
                );
                test.info().annotations.push({
                    type: 'account-in-use-word-ms',
                    description: String(took),
                });
                expect(took).toBeLessThan(STOPPED_CHANNEL_WORD_WITHIN_MS);
                // No ⚠ added: a shared account is never a dead channel. Its
                // category is listed beside the player now, with the list's
                // own ⚠ (C201 a) — the tiles' are gone with the grid.
                expect(await page.evaluate(mutedListed)).toBe(mutedSeeded);
                await expect(
                    page.getByTestId('channel-list-muted')
                ).toHaveCount(mutedSeeded);
                await banner.screenshot({
                    path: test.info().outputPath('direct-compte-ailleurs.png'),
                });
            } finally {
                await closeElectronApp(app);
            }
        });

    // S2-2 (Hugo, 28 Nov 2026 at 20:30: « il faudrait que la pastille se mette
    // à jour dès que la chaîne remarche. Genre automatiquement sans changer
    // d'écran »): the `revient` portal refuses each channel with a 407 for
    // 30 s, then sends it. Direct asks its muted channels again a minute after
    // it shows them: the ⚠ leaves without a click. C484 C (Hugo, 10 Dec 2026
    // at 15:12, his last word on one place: « il vérifie qu'on est à replan
    // alors » — « qu'en arrière-plan »): on this account of one place, only
    // while Aurora is hidden — in front, the place stays his click's (the
    // test after this one).
    /**
     * The `revient` account opened on Direct, its background left quiet, its
     * first channel played while its provider refuses it: kept, ⚠. When
     * Direct first showed its tiles — the minute recheck counts from there.
     */
    const refusedOnRevient = async (
        page: Page,
        request: APIRequestContext
    ): Promise<number> => {
        const tiles = rootTiles(page);
        await page.setViewportSize({ width: 1600, height: 900 });
        await configureLiveFormat(page, 'html5', 'ts');
        await addXtreamPortal(page, {
            username: 'revient',
            password: 'revient',
        });
        await waitForXtreamWorkspaceReady(page);
        // R4: the background sweep left quiet: the click alone asks.
        await quietLiveSweep(page, request, {
            username: 'revient',
            password: 'revient',
        });
        // The minute recheck runs from the first time a screen shows the
        // account's channels (live-channel-checker.ts: `show` → `wake`;
        // « the sooner of two rechecks wins », so neither the ⚠ nor the
        // Films round trip below sets it again): nothing shows them
        // before this click (a new account: no recent, no favourite).
        const directOpenedAt = Date.now();
        await page.getByTestId('bar-tab-live').click();
        await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
        await expect(page.getByTestId('channel-tile-muted')).toHaveCount(0);

        // Played while its provider refuses it: kept, within its 30 s.
        await tiles.first().click();
        await expect
            .poll(() => page.evaluate(mutedListed), { timeout: 25_000 })
            .toBe(1);
        return directOpenedAt;
    };

    test('takes the ⚠ off a refused channel once it plays again, Aurora hidden, without leaving Direct (S2-2, C484 C)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = rootTiles(page);
        const marks = page.getByTestId('channel-tile-muted');
        const muted = page.getByTestId('live-hide-muted');
        try {
            const directOpenedAt = await refusedOnRevient(page, request);
            // C484 C: Aurora minimised well before the minute is up.
            await setAuroraHidden(page, true);
            // 3R-E2E-S2-2-BORNE (the 5th window, 5 Dec 2026): the minute
            // counted from the ⚠ itself gave 49.6 s under the load of 13
            // tests (04:40) — the ⚠ comes a few seconds into that minute
            // (the refusal's 2nd ask), so it never was the recheck's start;
            // nor are the tiles shown again after the Films round trip (under
            // load the recheck came 48.5 s after them, the nightly e2e of
            // 4 Dec 2026, 12:03).
            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(1);
            await expect(muted).toContainText('Hide those not responding (1)');

            // Nothing touched: a minute on, asked again, it answers.
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 120_000 })
                .toBe(0);
            const goneAfterMs = Date.now() - directOpenedAt;
            expect(goneAfterMs).toBeGreaterThanOrEqual(60_000);
            // The test after this one waits past it, Aurora in front.
            console.log(`s2-2-gone-after-ms ${goneAfterMs}`);
            // Back in front: the tile without its ⚠.
            await setAuroraHidden(page, false);
            await expect(marks).toHaveCount(0);
            await expect(muted).toHaveCount(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-407-revenue.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    // 3R-DIRECT-SANS-ATTENTE-PLACE-F4 (C483 B, Hugo, 10 Dec 2026 at 14:37:
    // « Moi, je veux pas attendre. Moi, je le veux direct. »; 14:58: « 483B »;
    // C484 C at 15:12): on one place, Aurora in front, its ⚠ is not asked
    // again — the provider would count that probe 45 to 72 s after it closed,
    // and his next click waited for it. Before C484 C, it went in a minute,
    // as in the test above.
    test('keeps the ⚠ of a refused channel while Aurora is in front: its one place stays his click’s (C483 B, C484 C)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const directOpenedAt = await refusedOnRevient(page, request);
            // Past the minute recheck (« s2-2-gone-after-ms » above: the
            // channel answers by then), nothing touched.
            await page.waitForTimeout(
                Math.max(0, directOpenedAt + 90_000 - Date.now())
            );
            expect(await page.evaluate(mutedListed)).toBe(1);
            // The player still open on its error (no retry of its own): the
            // category is listed beside it, with the list's own ⚠ (C201 a).
            await expect(page.getByTestId('channel-list-muted')).toHaveCount(1);
            await page.screenshot({
                path: test.info().outputPath('direct-devant-garde.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    // C108 A (Hugo, 23 Nov 2026 at 19:00: « C108A »): with the switch on, the
    // TV guide's « All channels » leaves the muted channels out too, and
    // lists — so numbers — the rows as Direct's tiles (C87 A).
    test('leaves the muted channels out of the TV guide while the switch is on, as the tiles', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(360_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = rootTiles(page);
        const muted = page.getByTestId('live-hide-muted');
        const guide = page.locator('app-epg-guide');
        const shortcut = page.getByTestId('xtream-epg-guide');
        const tileNames = async (count: number) =>
            (
                await tiles.evaluateAll((cards) =>
                    cards.map((card) => card.getAttribute('title') ?? '')
                )
            ).slice(0, count);
        const guideNames = async (count: number) => {
            await guide
                .locator('cdk-virtual-scroll-viewport')
                .evaluate((element) => (element.scrollTop = 0));
            return (
                await guide
                    .locator('app-epg-guide-row .epg-guide-row__channel')
                    .evaluateAll((cells) =>
                        cells.map(
                            (cell) => cell.getAttribute('aria-label') ?? ''
                        )
                    )
            ).slice(0, count);
        };
        const showAllChannels = async () => {
            await guide
                .getByRole('button', { name: 'Display', exact: true })
                .click();
            await page
                .getByRole('menuitem', { name: /^Channels shown: / })
                .click();
            await page
                .getByRole('menuitemradio', {
                    name: 'All channels',
                    exact: true,
                })
                .click();
            await expect(
                page.locator('.guide-toolbar__display-menu')
            ).toHaveCount(0);
        };
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'muted',
                password: 'muted',
            });
            await waitForXtreamWorkspaceReady(page);
            // R4: the background sweep left quiet: the click alone asks.
            await quietLiveSweep(page, request, {
                username: 'muted',
                password: 'muted',
            });
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            // The grid renders its first tiles first: 5 are enough.
            await expect.poll(async () => (await tileNames(5)).length).toBe(5);
            const before = await tileNames(5);

            // The first channel, played, is kept as muted.
            await tiles.first().click();
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 90_000 })
                .toBe(1);
            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });

            // On: it leaves the tiles; the second one, played, is kept too.
            await muted.click();
            await expect(muted).toHaveAttribute('aria-pressed', 'true');
            await expect.poll(() => tileNames(4)).toEqual(before.slice(1));
            await tiles.first().click();
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 90_000 })
                .toBe(2);
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });

            // The guide lists the tiles « Tout » shows: neither muted channel.
            await shortcut.click();
            await showAllChannels();
            await expect
                .poll(() => guideNames(3), { timeout: 30_000 })
                .toEqual(before.slice(2));
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-muettes-masquees.png'),
            });

            // Off again, from Direct's toolbar: both are back, in their place.
            await shortcut.click();
            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(muted).toHaveAttribute('aria-pressed', 'true', {
                timeout: 30_000,
            });
            await muted.click();
            await expect(muted).toHaveAttribute('aria-pressed', 'false');
            await expect.poll(() => tileNames(5)).toEqual(before);
            // The switch's tooltip, under the pointer, covers the tiles below.
            await page.mouse.move(0, 0);
            await expect(page.locator('.mat-mdc-tooltip-surface')).toHaveCount(
                0
            );
            await tiles.nth(2).click();
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            await shortcut.click();
            await showAllChannels();
            await expect
                .poll(() => guideNames(5), { timeout: 30_000 })
                .toEqual(before);
        } finally {
            await closeElectronApp(app);
        }
    });
});
