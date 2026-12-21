import { expect, test } from './fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// C577 B (3R-ENLEVER-ECRAN-SOURCE-F5 ; Hugo, 19 Dec 2026 at 01:13: « Écran de
// source, faut le supprimer. On n'a pas besoin. ; 01:14: « l'écran source,
// c'est un peu l'écran que je veux plus »): with M3U playlists and no account,
// « Comptes » opened IPTVnator's « Sources » — « All Playlists », a count, a
// filters column. It shows « Playlists M3U » now, the same cards as its tab.
// ---------------------------------------------------------------------------

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

const PLAYLIST = [
    '#EXTM3U',
    '#EXTINF:-1 group-title="Info",Synthetic channel',
    'https://aurora-comptes-fixture.local/live/1.ogv',
].join('\n');

test('@m3u « Comptes » without an account shows « Playlists M3U », with no filters column', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog.getByLabel('Insert m3u(8) playlist as text').fill(PLAYLIST);
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);

    const screen = page.locator('app-workspace-sources .sources-page--m3u');
    const look = async () => ({
        title: await screen
            .getByRole('heading', { level: 2 })
            .first()
            .innerText(),
        cards: await screen.locator('.source-row').count(),
        add: await screen.locator('[data-test-id="m3u-add-card"]').count(),
        column: await page
            .locator('app-workspace-shell-context-sidebar')
            .count(),
    });

    await page.getByTestId('bar-tab-accounts').click();
    await expect(screen.locator('.source-row')).toHaveCount(1);
    expect(await look()).toEqual({
        title: 'M3U playlists',
        cards: 1,
        add: 1,
        column: 0,
    });
    const dir = process.env['CAPTURE_DIR'];
    if (dir) {
        await page.screenshot({
            path: `${dir}/3R-ENLEVER-ECRAN-SOURCE-F5-${process.env['CAPTURE_TAG'] ?? 'apres'}.png`,
        });
    }
});
