import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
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
import { openDownloads } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// The old film card's menu (C75 A, Hugo, 19 Nov 2026 at 14:29; `films.md`
// § 3.2, `MediaCard.tsx:138-265`): « Ouvrir la fiche », the favourites,
// « Marquer comme vu », « Copier le lien du flux », « Télécharger », then
// « Masquer ce titre » (C73 B). Each row does what the app already does: the
// card's click, its star, the film page's watched toggle, the URL its player
// opens, and the film page's own download. The copy never reaches the
// machine's clipboard; the download goes to this test's folder.
// ---------------------------------------------------------------------------

async function vodDownloads(page: Page) {
    return page.evaluate(async () =>
        ((await window.electron?.downloadsGetList?.()) ?? [])
            .filter((row) => row.contentType === 'vod')
            .map((row) => ({ status: row.status, filePath: row.filePath }))
    );
}

test.describe('Aurora: the old card menu on Films (C75 A)', () => {
    test('opens, stars, marks, copies and downloads a film from its card menu', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator(
            'app-grid-list.category-content-grid--showcase mat-card'
        );
        const rows = page.locator('.mat-mdc-menu-panel [data-test-id]');
        const row = (name: string) => page.getByTestId(`catalog-card-${name}`);
        // A new toast replaces the last one; for a tick both are there.
        const toastSays = (text: string) =>
            expect(
                page.locator('mat-snack-bar-container.app-toast', {
                    hasText: text,
                })
            ).toBeVisible();
        // A row's click closes the menu; the next opens on a closed one.
        const menuOn = async (index = 0) => {
            await expect(rows).toHaveCount(0);
            await cards.nth(index).click({ button: 'right' });
            await expect(row('hide')).toBeVisible();
        };
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);

            // This test's folder, before anything downloads.
            const folder = join(dataDir, 'e2e-card-menu-downloads');
            mkdirSync(folder, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, target) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [target] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, folder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-card-menu-downloads'
            );

            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });
            const card = cards.first();
            const name = (await card.getAttribute('title')) ?? '';
            expect(name).not.toBe('');

            // The old menu: its six rows, its order, its words, its icons.
            await card.click({ button: 'right' });
            await expect(row('hide')).toBeVisible();
            expect(
                await rows.evaluateAll((all) =>
                    all.map((el) => [
                        el.getAttribute('data-test-id'),
                        el
                            .querySelector('.mat-mdc-menu-item-text')
                            ?.textContent?.trim(),
                        el
                            .querySelector('mat-icon')
                            ?.getAttribute('data-mat-icon-name'),
                    ])
                )
            ).toEqual([
                ['catalog-card-open', 'Open details', 'chevron_right'],
                ['catalog-card-favorite', 'Add to favorites', 'star_border'],
                ['catalog-card-watched', 'Mark as watched', 'check'],
                ['catalog-card-copy-link', 'Copy stream link', 'open_in_new'],
                ['catalog-card-download', 'Download', 'download'],
                ['catalog-card-hide', 'Hide this title', 'wifi_off'],
            ]);
            // C82 C: each icon is drawn by the registry (its lucide <svg>);
            // without it, it would stay empty, silently.
            await expect(rows.locator('mat-icon svg')).toHaveCount(6);
            // The picture once the menu has finished opening (130 ms, C80 B).
            const panel = page.locator('.mat-mdc-menu-panel');
            await expect(panel).not.toHaveClass(/mat-menu-panel-animating/);
            await expect(panel).toHaveCSS('opacity', '1');
            await page.screenshot({
                path: test.info().outputPath('films-menu-carte.png'),
            });

            // « Ouvrir la fiche »: the film's page, as a click opens it —
            // and nothing downloads on a plain open.
            // The film's page is `vod/:categoryId/:vodId`.
            const filmPage = /\/vod\/[^/?#]+\/(\d+)(?:[?#]|$)/;
            await row('open').click();
            await expect(page).toHaveURL(filmPage);
            const id = Number(filmPage.exec(page.url())?.[1]);
            expect(id).toBeGreaterThan(0);
            // The page's buttons carry `data-testid`, not this suite's id.
            await expect(
                page.locator('[data-testid="vod-download-start"]')
            ).toBeVisible({ timeout: 20_000 });
            expect(await vodDownloads(page)).toEqual([]);
            await page.goBack();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });

            // The favourites: the card's own star follows, both ways.
            const star = cards.first().getByTestId('grid-card-fav');
            await expect(star).toHaveAttribute('aria-pressed', 'false');
            await menuOn();
            await row('favorite').click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            await menuOn();
            await expect(row('favorite')).toContainText(
                'Remove from favorites'
            );
            await row('favorite').click();
            await expect(star).toHaveAttribute('aria-pressed', 'false');

            // « Marquer comme vu »: the film page's toggle, its name in the
            // toast, the card's « Vu » badge; then back again.
            const seen = cards.first().getByTestId('grid-card-seen');
            await expect(seen).toHaveCount(0);
            await menuOn();
            await row('watched').click();
            await toastSays(`Marked as watched: ${name}.`);
            await expect(seen).toBeVisible();
            await menuOn();
            await expect(row('watched')).toContainText('Mark as unwatched');
            await expect(row('watched').locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'check_circle_outline'
            );
            await row('watched').click();
            await toastSays(`Marked as unwatched: ${name}.`);
            await expect(seen).toHaveCount(0);

            // « Copier le lien du flux »: the URL the film's player opens,
            // with the provider's container (the old one wrote `.mp4`).
            const info = await (
                await request.get(
                    `${xtreamMockServer}/player_api.php?username=casse&password=casse&action=get_vod_info&vod_id=${id}`
                )
            ).json();
            const extension = info?.movie_data?.container_extension;
            expect(extension).toBeTruthy();
            await page.evaluate(() => {
                const host = window as unknown as { copied: string[] };
                host.copied = [];
                Object.defineProperty(navigator.clipboard, 'writeText', {
                    configurable: true,
                    value: async (text: string) => {
                        host.copied.push(text);
                    },
                });
            });
            await menuOn();
            await row('copy-link').click();
            await toastSays('Link copied.');
            expect(
                await page.evaluate(
                    () => (window as unknown as { copied: string[] }).copied
                )
            ).toEqual([
                `${xtreamMockServer}/movie/casse/casse/${id}.${extension}`,
            ]);

            // « Télécharger »: the film's page opens and downloads it once.
            await menuOn();
            await row('download').click();
            await expect(page).toHaveURL(
                new RegExp(`/vod/[^/?#]+/${id}(?:[?#]|$)`)
            );
            await expect(
                page.locator(
                    '[data-testid="vod-download-progress"], [data-testid="vod-download-done"]'
                )
            ).toBeVisible({ timeout: 20_000 });
            await expect.poll(() => vodDownloads(page)).toHaveLength(1);
            const downloaded = await vodDownloads(page);
            if (downloaded[0].filePath) {
                expect(downloaded[0].filePath.startsWith(folder)).toBe(true);
            }

            // Series: the film rows are gone, the others stay.
            await page.getByTestId('bar-tab-series').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });
            await menuOn();
            expect(
                await rows.evaluateAll((all) =>
                    all.map((el) => el.getAttribute('data-test-id'))
                )
            ).toEqual([
                'catalog-card-open',
                'catalog-card-favorite',
                'catalog-card-hide',
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
