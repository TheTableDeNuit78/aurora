import type { Page } from '@playwright/test';
import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { quietLiveSweep } from './live-sweep-quiet.fixture';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// R4 (C208 b, Hugo, 29 Nov 2026 at 19:35: « Quand j'atterris dans le direct,
// je vois tous les films qui ne marchent pas » — « films » meaning channels;
// C210 b at 20:15: the categories he opens, plus his recent and favourite
// channels, and the home page; C212 a at 20:24: a channel that works is
// asked again every 30 minutes): the channels he looks at are asked in the
// background, the ones on screen first, so a dead one wears its ⚠ before he
// clicks it. The `muted` portal answers every channel 200 without a byte;
// `ailleurs` refuses every one with a 407 while somebody else holds one of
// its 2 places — a shared account, never a dead channel.
// ---------------------------------------------------------------------------

const rootTiles = (page: Page) =>
    page.locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile');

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

/** The tiles wholly inside the window: [all of them, those marked ⚠]. */
const tilesOnScreen = () => {
    const tiles = [
        ...document.querySelectorAll<HTMLElement>(
            'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
        ),
    ].filter((tile) => {
        const box = tile.getBoundingClientRect();
        return (
            box.width > 0 &&
            box.top >= 0 &&
            box.left >= 0 &&
            box.bottom <= window.innerHeight &&
            box.right <= window.innerWidth
        );
    });
    return [
        tiles.length,
        tiles.filter((tile) =>
            tile.querySelector('[data-test-id="channel-tile-muted"]')
        ).length,
    ];
};

/** How many of the account's channels the background has asked. */
const askedCount = (playlistId: string) =>
    (
        JSON.parse(
            localStorage.getItem(`aurora-live-asked-${playlistId}`) ?? '[]'
        ) as unknown[]
    ).length;

test.describe('Aurora: the ⚠ before a click, asked in the background (R4)', () => {
    test('marks the dead channels on screen as Direct opens, without a click', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'muted',
                password: 'muted',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(rootTiles(page).first()).toBeVisible({
                timeout: 60_000,
            });
            // Nothing played: only the background asked.
            const [shown] = await page.evaluate(tilesOnScreen);
            expect(shown).toBeGreaterThan(1);
            await expect
                .poll(async () => (await page.evaluate(tilesOnScreen))[1], {
                    timeout: 120_000,
                })
                .toBe(shown);
            expect(await page.evaluate(mutedListed)).toBeGreaterThanOrEqual(
                shown
            );
            await expect(page.getByTestId('live-hide-muted')).toContainText(
                'Hide those not responding ('
            );
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-muettes-en-fond.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    // 3R-DIRECT-SANS-ATTENTE-PLACE-F4 (C483 B, Hugo, 10 Dec 2026 at 14:37:
    // « Moi, je veux pas attendre. Moi, je le veux direct. »; 14:58: « 483B »):
    // somebody else holds one of its 2 places — the last one is his click's,
    // never the background's (the provider counts a probe 45 to 72 s after it
    // closed). Before C483 B, the round asked each tile there (a 407 each).
    test('asks no channel and marks no tile while somebody else holds one of its two places: the last is his', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'ailleurs',
                password: 'ailleurs',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
            await page.getByTestId('bar-tab-live').click();
            await expect(rootTiles(page).first()).toBeVisible({
                timeout: 60_000,
            });
            // The test above (2 of 3 places free) has its tiles asked within
            // seconds (the round starts 3 s after a screen shows them); here,
            // 30 s on, none.
            await page.waitForTimeout(30_000);
            expect(await page.evaluate(askedCount, playlistId)).toBe(0);
            expect(await page.evaluate(mutedListed)).toBe(0);
            await expect(page.getByTestId('channel-tile-muted')).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('marks a dead favourite channel on the home page, and Direct shows the same ⚠', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const credentials = { username: 'muted', password: 'muted' };
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, credentials);
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
            // Direct asks nothing here: every channel dated a moment ago.
            await quietLiveSweep(page, request, credentials);
            await page.getByTestId('bar-tab-live').click();
            const first = rootTiles(page).first();
            await expect(first).toBeVisible({ timeout: 60_000 });
            // Its exact name (the mock's names hold commas: not the label).
            const title = (await first.getAttribute('title'))?.trim() as string;
            expect(title).toBeTruthy();
            const streams = (await (
                await request.get(`${xtreamMockServer}/player_api.php`, {
                    params: { ...credentials, action: 'get_live_streams' },
                })
            ).json()) as { name: string; stream_id: number }[];
            const streamId = streams.find(
                (stream) => stream.name.trim() === title
            )?.stream_id;
            expect(streamId).toBeDefined();
            await toggleFavoriteForChannel(page, title);
            await expect(page.getByTestId('channel-tile-muted')).toHaveCount(0);

            // That channel only is due again: as if asked 31 minutes ago —
            // before the home page, whose arrival starts the app's one
            // checker at once (3R-T1).
            await page.evaluate(
                ({ key, streamId }) => {
                    const asked = JSON.parse(
                        localStorage.getItem(key) ?? '[]'
                    ) as [number, number][];
                    localStorage.setItem(
                        key,
                        JSON.stringify(
                            asked.map(([id, at]) => [
                                id,
                                id === streamId ? at - 31 * 60_000 : at,
                            ])
                        )
                    );
                },
                { key: `aurora-live-asked-${playlistId}`, streamId }
            );

            await goToDashboard(page);
            const rail = page.getByTestId('dashboard-live-favorites-rail');
            const card = rail
                .locator('[data-test-id="dashboard-live-favorites-rail-card"]')
                .first();
            await expect(card).toBeVisible({ timeout: 30_000 });
            const mark = card.getByTestId('dashboard-card-muted');
            await expect(mark).toBeVisible({ timeout: 60_000 });
            await expect(mark.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'warning'
            );
            await expect(mark).toHaveAttribute(
                'title',
                'This title does not play at your provider: its server refuses it or sends no data.'
            );
            expect(await page.evaluate(mutedListed)).toBe(1);
            await page.mouse.move(0, 0);
            await card.screenshot({
                path: test.info().outputPath('accueil-chaine-muette.png'),
            });

            // The same list: Direct shows it on the channel's tile.
            await page.getByTestId('bar-tab-live').click();
            const tile = rootTiles(page).and(
                page.getByTitle(title, { exact: true })
            );
            await expect(
                tile.first().getByTestId('channel-tile-muted')
            ).toBeVisible({ timeout: 60_000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});
