import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    expect,
    fillWorkspaceSearch,
    openGlobalFavorites,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { startDownload } from './downloads.e2e-support';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { openDownloads } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// C200 (Hugo, 29 Nov 2026 at 18:05: « qu'importe l'écran où je suis, quand je
// tape un truc, ça recherche dans les 4 écrans. Direct, film, série,
// téléchargement. Puis après, ça recherche aussi dans l'écran où je suis »;
// 18:09: « QA en tête, Qb B, QC oui »): the account's search page adds its
// downloads (a series as one card), and, opened from Téléchargements, Favoris,
// Historique or Comptes (`?depuis=`), that page's matches first.
// ---------------------------------------------------------------------------

/** Every account's favorites, asked of the base. */
const ALL_FAVORITES = 'DB_GET_ALL_GLOBAL_FAVORITES';

/** Opens an address of the app with its query, as the router would. */
async function openInApp(page: Page, address: string): Promise<void> {
    await page.evaluate((target) => {
        const url = new URL(window.location.href);
        const at = url.pathname.lastIndexOf('/workspace');
        const base = at >= 0 ? url.pathname.slice(0, at) : '';
        const next = new URL(`${base}${target}`, url.origin);
        url.pathname = next.pathname;
        url.search = next.search;
        url.hash = '';
        window.history.pushState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }, address);
    // The router may write the query again (its own encoding): compare the
    // path and each parameter, decoded.
    const wanted = new URL(address, 'http://x');
    await page.waitForURL(
        (url) =>
            url.pathname.endsWith(wanted.pathname) &&
            [...wanted.searchParams].every(
                ([key, value]) => url.searchParams.get(key) === value
            )
    );
}

/** The groups and the catalog's first card, in the order on screen. */
async function screenOrder(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const root = document.querySelector('app-search-results');
        if (!root) return [];
        const order: string[] = [];
        for (const element of Array.from(
            root.querySelectorAll('section.search-group, app-content-card')
        )) {
            if (element.matches('section.search-group')) {
                order.push(element.getAttribute('data-test-id') ?? '?');
            } else if (
                !element.closest('section.search-group') &&
                !order.includes('catalog')
            ) {
                order.push('catalog');
            }
        }
        return order;
    });
}

test.describe('C200 — the account search, with the page it came from', () => {
    test('adds the downloads, a series as one card, and puts the page’s group first', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const fileServer = await createMutableTextServer('loupe payload', {
            contentType: 'video/mp4',
            resourcePath: '/media/loupe-item.mp4',
        });
        const app = await launchElectronWithChannelHolds(dataDir, [
            ALL_FAVORITES,
        ]);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { name: 'Zorglub Compte' });
            await waitForXtreamWorkspaceReady(page);

            const target = await page.evaluate(async () => {
                const metas =
                    (await window.electron?.dbGetAppPlaylistMetas?.()) ?? [];
                const account = metas.find((m) => m.title === 'Zorglub Compte');
                if (!account) return null;
                const [film] = await window.electron.dbGetContent(
                    account._id,
                    'movie'
                );
                const [series] = await window.electron.dbGetContent(
                    account._id,
                    'series'
                );
                await window.electron.dbAddFavorite(film.id, account._id);
                return {
                    playlistId: account._id,
                    filmTitle: film.title as string,
                    filmXtreamId: film.xtream_id as number,
                    seriesXtreamId: series.xtream_id as number,
                };
            });
            expect(target).not.toBeNull();
            if (!target) throw new Error('no account');
            const { playlistId, filmTitle, filmXtreamId, seriesXtreamId } =
                target;

            // This test's folder, chosen as Hugo would, before anything
            // downloads (never the machine's Downloads).
            const folder = join(dataDir, 'e2e-search-groups');
            mkdirSync(folder, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, chosen) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [chosen] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, folder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-search-groups'
            );

            const common = {
                downloadFolder: folder,
                url: fileServer.resourceUrl,
                playlistId,
            };
            const filmDownloadId = await startDownload(page, {
                ...common,
                xtreamId: filmXtreamId,
                contentType: 'vod',
                title: filmTitle,
            });
            for (const episode of [1, 2]) {
                await startDownload(page, {
                    ...common,
                    xtreamId: 8800 + episode,
                    contentType: 'episode',
                    seriesXtreamId,
                    seasonNumber: 1,
                    episodeNumber: episode,
                    title: `Zorglub Saga - S01E0${episode} - Partie ${episode}`,
                });
            }
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            async () =>
                                (
                                    (await window.electron?.downloadsGetList?.()) ??
                                    []
                                ).filter((row) => row.status === 'completed')
                                    .length
                        ),
                    { timeout: 60_000 }
                )
                .toBe(3);

            const search = `/workspace/xtreams/${playlistId}/search`;
            const term = encodeURIComponent(filmTitle);

            // Without an origin: Direct, Films and Séries, then the downloads.
            await openInApp(page, `${search}?q=${term}`);
            const downloads = page.getByTestId('search-group-downloads');
            await expect(downloads).toBeVisible({ timeout: 30_000 });
            await expect(downloads.locator('app-content-card')).toHaveCount(1);
            await expect
                .poll(() => screenOrder(page), { timeout: 30_000 })
                .toEqual(['catalog', 'search-group-downloads']);
            await page.screenshot({
                path: test.info().outputPath('loupe-sans-depuis.png'),
            });
            // From Téléchargements: the same group, first.
            await openInApp(page, `${search}?q=${term}&depuis=downloads`);
            await expect
                .poll(() => screenOrder(page), { timeout: 30_000 })
                .toEqual(['search-group-downloads', 'catalog']);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('loupe-depuis-telechargements.png'),
            });

            // From Favoris, its loupe: every account's favorites first. The
            // page has just shown them: they are there before the base
            // answers (5-RECHERCHE-GROUPE-FAVORIS-DES-LA-1RE-IMAGE-F3).
            await openGlobalFavorites(page);
            await expect(
                page
                    .locator('app-content-card:visible')
                    .filter({ hasText: filmTitle })
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            const favorites = await holdIpcChannel(app, ALL_FAVORITES);
            await fillWorkspaceSearch(page, filmTitle, { submit: true });
            await page.waitForURL(/\/search\?.*depuis=global-favorites/);
            await expect
                .poll(() => screenOrder(page), { timeout: 30_000 })
                .toContain('catalog');
            await favorites.waitUntilHeld();
            await page.screenshot({
                path: test.info().outputPath('loupe-avant-la-base.png'),
                animations: 'disabled',
            });
            expect((await screenOrder(page))[0]).toBe('search-group-favorites');
            await favorites.release();
            await expect
                .poll(() => screenOrder(page), { timeout: 30_000 })
                .toEqual([
                    'search-group-favorites',
                    'catalog',
                    'search-group-downloads',
                ]);
            await page.screenshot({
                path: test.info().outputPath('loupe-depuis-favoris.png'),
            });
            // A favorite opens as on the Favoris page: its sheet there.
            await page
                .getByTestId('search-group-favorites')
                .locator('app-content-card')
                .first()
                .click();
            await page.waitForURL(/\/workspace\/global-favorites/);

            // From Comptes: the accounts whose name matches, first.
            await openInApp(page, `${search}?q=zorglub&depuis=sources`);
            const account = page.getByTestId(
                `search-row-sources-${playlistId}`
            );
            await expect(account).toBeVisible({ timeout: 30_000 });
            await expect(account).toContainText('Zorglub Compte');
            await expect(account).toContainText('Xtream');
            // Back from Favoris, the search still looks in Direct, Films and
            // Séries: their three boxes stay ticked.
            for (const name of ['Live TV', 'Movies', 'Series']) {
                await expect(
                    page
                        .locator('app-search-results')
                        .getByRole('checkbox', { name, exact: true })
                ).toBeChecked();
            }
            await expect
                .poll(() => screenOrder(page), { timeout: 30_000 })
                .toEqual(['search-group-sources', 'search-group-downloads']);
            // The downloaded series: one card for its two episodes.
            const seriesCards = page
                .getByTestId('search-group-downloads')
                .locator('app-content-card');
            await expect(seriesCards).toHaveCount(1);
            await expect(seriesCards.first()).toContainText('Zorglub Saga');
            await page.screenshot({
                path: test.info().outputPath('loupe-depuis-comptes.png'),
            });

            // The series opens Téléchargements with its window (Qb b); the
            // window open, `?serie=` leaves the address (so Back or a reload
            // never reopens it): what is waited for is the window itself.
            await seriesCards.first().click();
            await page.waitForURL((url) =>
                url.pathname.endsWith(
                    `/workspace/xtreams/${playlistId}/downloads`
                )
            );
            const seriesWindow = page.getByRole('dialog');
            await expect(seriesWindow).toBeVisible({ timeout: 30_000 });
            // C225 a (Hugo, 30 Nov 2026 at 15:24): the loupe's way in shows
            // the bar's page — no side column, whose « Tous 0 » lied over
            // the disk.
            await expect(
                page.locator('app-workspace-shell-context-sidebar')
            ).toHaveCount(0);
            await expect(seriesWindow).toContainText('Zorglub Saga');
            await expect(seriesWindow).toContainText('S01E01');
            await expect(seriesWindow).toContainText('S01E02');
            await expect
                .poll(() => new URL(page.url()).searchParams.get('serie'))
                .toBeNull();
            await page.keyboard.press('Escape');
            await expect(seriesWindow).toBeHidden();
            expect(seriesXtreamId).toBeGreaterThan(0);

            // A downloaded film opens its own sheet.
            await openInApp(page, `${search}?q=${term}&depuis=downloads`);
            await page
                .getByTestId('search-group-downloads')
                .locator('app-content-card')
                .first()
                .click();
            await page.waitForURL((url) =>
                url.pathname.endsWith(
                    `/workspace/xtreams/${playlistId}/downloads/${filmDownloadId}`
                )
            );

            // The account opens as on the Comptes page.
            await openInApp(page, `${search}?q=zorglub&depuis=sources`);
            await page.getByTestId(`search-row-sources-${playlistId}`).click();
            await page.waitForURL(
                (url) =>
                    url.pathname.includes(`/workspace/xtreams/${playlistId}`) &&
                    !url.pathname.endsWith('/search')
            );
        } finally {
            await closeElectronApp(app);
            await fileServer.close();
        }
    });
});
