import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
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
            if (played)
                await expect(marked).toHaveAttribute(
                    'aria-label',
                    new RegExp(
                        `^${played.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`,
                        'u'
                    )
                );
            await expect(marks.first()).toHaveAttribute(
                'title',
                'This title does not respond at your provider: its server accepts the request but sends no data.'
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
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 90_000 })
                .toBe(1);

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
    test('says somebody else is on the account when its provider refuses a channel with a 407, and marks no tile (C179)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = rootTiles(page);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'ailleurs',
                password: 'ailleurs',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });

            await tiles.first().click();
            const banner = page.getByTestId('playback-diagnostic-banner');
            await expect(banner).toContainText(
                'Somebody is already on this account',
                { timeout: 90_000 }
            );
            expect(await page.evaluate(mutedListed)).toBe(0);
            await expect(page.getByTestId('channel-tile-muted')).toHaveCount(0);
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
    // it shows them: the ⚠ leaves while Hugo looks at the tiles.
    test('takes the ⚠ off a refused channel once it plays again, without leaving Direct (S2-2)', async ({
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
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(0);

            // Played while its provider refuses it: kept, within its 30 s.
            await tiles.first().click();
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 25_000 })
                .toBe(1);
            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(1);
            await expect(muted).toContainText('Hide those not responding (1)');
            const shownAt = Date.now();

            // Nothing touched: a minute on, asked again, it answers.
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 120_000 })
                .toBe(0);
            expect(Date.now() - shownAt).toBeGreaterThan(50_000);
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

    // Hugo's player: Video.js never fails a live HLS stream (VHS retries
    // without end), so the channel was never asked about (the 5, 22 Nov 2026
    // at 00:04: 3 min on « En attente des données du flux », no list). Its
    // wait notice, 15 s without a byte, is when the provider is asked.
    test('with Video.js, asks about a channel still waiting after 15 s, and keeps the player on', async ({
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
            await configureLiveFormat(page, 'videojs', 'auto');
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
            await expect(marks).toHaveCount(0);

            await tiles.first().click();
            await expect(page.locator('app-vjs-player')).toHaveCount(1, {
                timeout: 30_000,
            });
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 90_000 })
                .toBe(1);
            // A wait is no failure: Video.js still holds the channel.
            await expect(page.locator('app-vjs-player')).toHaveCount(1);
            await expect(
                page.locator('app-playback-diagnostic-panel')
            ).toHaveCount(0);

            await page.getByTestId('bar-tab-movies').click();
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await expect(marks).toHaveCount(1);
            await expect(page.getByTestId('live-hide-muted')).toContainText(
                'Hide those not responding (1)'
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
