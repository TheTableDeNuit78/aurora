import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromNativeDialog,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    leaveSettings,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';
import { openBarTab } from './workspace-bar.helpers';

// T18 (Hugo, 18 Nov 2026 at 02:43; 19 Nov at 19:14): « Playlists M3U »
// redrawn on the old Aurora (`notes/ecrans-ancien/playlists.md`) — the title
// alone, then the M3U playlists as cards on two columns (« N chaînes ·
// address · updated », the buttons always shown: « Chaînes », edit, refresh,
// the red delete), or, with none, the halo, « Aucune playlist M3U, et ce
// n'est pas un manque » and its two gestures. Sources keeps its rows. The
// captures come first, so the build before T18 leaves its own.

const FILE_NAME = 'aurora-look-file.m3u';
const URL_NAME = 'aurora-look-url.m3u';
const XTREAM_NAME = 'Look Xtream Portal';

async function openM3uInFrench(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openBarTab(page, 'M3U playlists');
    await page.waitForURL(/\/workspace\/sources/);
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await leaveSettings(page);
    await page.waitForURL(/\/workspace\/sources/);
    // Both builds: the page's title, in French.
    await expect(page.locator('.sources-title')).toHaveText(/M3U/);
    await page.mouse.move(1, 1);
    // The 2 s « saved » toast would hide a part of the captures.
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 10000,
    });
}

const style = (locator: Locator, property: string) =>
    locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );

test.describe('Electron « Playlists M3U » look (T18)', () => {
    test('@sources @electron draws the M3U playlists as the old Aurora’s cards, then says « Aucune playlist M3U » with an Xtream account only', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180000);
        await resetMockServers(request, ['xtream']);
        const filePath = writeTemporaryM3uFile(dataDir, FILE_NAME, [
            {
                groupTitle: 'News',
                name: 'Look News',
                url: 'https://streams.example.test/look-news.m3u8',
            },
            {
                groupTitle: 'News',
                name: 'Look Weather',
                url: 'https://streams.example.test/look-weather.m3u8',
            },
        ]);
        const urlServer = await createMutableTextServer(
            `#EXTM3U
#EXTINF:-1 group-title="Sports",Look Sports
https://streams.example.test/look-sports.m3u8
`,
            {
                contentType: 'application/vnd.apple.mpegurl',
                resourcePath: `/${URL_NAME}`,
            }
        );
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await importM3uPlaylistFromNativeDialog(app, filePath);
            await importM3uPlaylistFromUrl(page, urlServer.resourceUrl);
            await addXtreamPortal(page, { name: XTREAM_NAME });
            await openM3uInFrench(page);
            const cards = page.locator('app-workspace-sources app-source-row');
            await expect(cards).toHaveCount(2);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('m3u-rempli.png'),
            });

            // The title, as the bar's tab.
            await expect(page.locator('.sources-title')).toHaveText(
                'Playlists M3U'
            );

            // Two columns of cards; the Xtream account is not an M3U.
            const grid = page.locator('app-recent-playlists .sources-list');
            await expect(grid).toHaveCount(1);
            expect(
                (await style(grid, 'grid-template-columns')).split(' ')
            ).toHaveLength(2);
            await expect(cards.filter({ hasText: XTREAM_NAME })).toHaveCount(0);
            const [first, second] = [
                await cards.nth(0).boundingBox(),
                await cards.nth(1).boundingBox(),
            ];
            expect(first && second && Math.abs(first.y - second.y)).toBe(0);

            // The old `.acctCard`: its background, its line, its radius.
            const card = page
                .locator('.source-row')
                .filter({ hasText: URL_NAME });
            await expect(card).toHaveCount(1);
            expect(await style(card, 'background-color')).toBe(
                'rgb(21, 21, 28)'
            );
            expect(await style(card, 'border-top-color')).toBe(
                'rgb(36, 36, 46)'
            );
            expect(await style(card, 'border-top-left-radius')).toBe('14px');

            // « N chaînes · address · updated », then the buttons always
            // shown, left to right: Chaînes, edit, refresh, delete, ⋯.
            await expect(card.locator('.source-row__part').first()).toHaveText(
                /1\schaîne/
            );
            await expect(card).toContainText(urlServer.resourceUrl);
            // Just added, never refreshed: dated by its import, as the old
            // card always was (vu manquer le 20 nov. 2026 à 02:39).
            await expect(card).toContainText(/mis à jour le/);
            const order = [
                '.source-row__channels',
                '.source-row__edit',
                '.source-row__refresh',
                '.source-row__remove',
                '.source-row__more',
            ];
            const xs: number[] = [];
            for (const selector of order) {
                const button = card.locator(selector);
                await expect(button).toBeVisible();
                xs.push((await button.boundingBox())?.x ?? -1);
            }
            expect([...xs].sort((a, b) => a - b)).toEqual(xs);
            await expect(card.locator('.source-row__channels')).toHaveText(
                'Chaînes'
            );
            expect(
                await style(
                    card.locator('.source-row__remove mat-icon'),
                    'color'
                )
            ).toBe('rgb(255, 93, 103)');
            // A button in view reads at full strength; while the playlist
            // refreshes it is disabled, and dimmed as every button of the
            // app (the old `.btn:disabled`).
            const edit = card.locator('.source-row__edit');
            expect(await style(edit, 'opacity')).toBe('1');
            expect(
                await edit.evaluate((button) => {
                    button.setAttribute('disabled', '');
                    const { opacity } = getComputedStyle(button);
                    button.removeAttribute('disabled');
                    return opacity;
                })
            ).toBe('0.4');

            // C91 B (Hugo, 20 Nov 2026 at 03:33): the filters panel folds,
            // and the page ends on the old « Ajouter une playlist » card, as
            // wide as the cards, its « Importer » opening the Add dialog on
            // an M3U address.
            const sidebar = page.locator('app-workspace-shell-context-sidebar');
            await expect(sidebar).toBeHidden();
            const addCard = page.getByTestId('m3u-add-card');
            await expect(addCard.locator('h2')).toHaveText(
                'Ajouter une playlist'
            );
            const [gridBox, addBox] = [
                await grid.boundingBox(),
                await addCard.boundingBox(),
            ];
            expect(gridBox && addBox).toBeTruthy();
            if (gridBox && addBox) {
                expect(addBox.y).toBeGreaterThanOrEqual(
                    gridBox.y + gridBox.height
                );
                expect(Math.abs(addBox.x - gridBox.x)).toBeLessThanOrEqual(1);
                expect(
                    Math.abs(addBox.width - gridBox.width)
                ).toBeLessThanOrEqual(1);
            }
            expect(await style(addCard, 'border-top-left-radius')).toBe('14px');
            expect(await style(addCard, 'border-top-color')).toBe(
                'rgb(36, 36, 46)'
            );
            expect(await style(addCard, 'box-shadow')).toContain(
                'rgba(0, 0, 0, 0.35) 0px 8px 20px'
            );
            await addCard.getByRole('button', { name: 'Importer' }).click();
            const addDialog = page.locator('mat-dialog-container').last();
            await expect(
                addDialog.locator('input[formcontrolname="playlistUrl"]')
            ).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(addDialog).toHaveCount(0);

            // « Chaînes » opens the playlist.
            await card.locator('.source-row__channels').click();
            await expect(page).not.toHaveURL(/\/workspace\/sources/);
            await page.goBack();
            await expect(cards).toHaveCount(2);

            // « Comptes » is the account's poster alone (S2-6, C167 b, Hugo,
            // 28 Nov 2026 at 21:26: « je veux vraiment comme la maquette »):
            // neither the M3U cards nor the M3U « Ajouter » card under it.
            await openBarTab(page, 'Comptes');
            await expect(page.getByTestId('account-poster')).toBeVisible();
            await expect(page.locator('.source-row')).toHaveCount(0);
            await expect(
                page.locator('app-workspace-sources app-source-row')
            ).toHaveCount(0);
            await expect(sidebar).toBeHidden();
            await expect(page.getByTestId('m3u-add-card')).toHaveCount(0);

            // The Xtream account only: both playlists leave the database, and
            // the page loads anew without them.
            await page.evaluate(async (account) => {
                for (const row of await window.electron.dbGetAppPlaylists()) {
                    if (row.title !== account) {
                        await window.electron.dbDeletePlaylist(row._id);
                    }
                }
            }, XTREAM_NAME);
            await reloadFromRenderer(app);
            await expectRendererReloadedOnRoute(page, /\/workspace\/sources/);
            await openBarTab(page, 'Playlists M3U');
            await expect(page.locator('.sources-title')).toHaveText(/M3U/);
            const empty = page.getByTestId('m3u-empty');
            await expect(empty).toBeVisible();
            await page.mouse.move(1, 1);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('m3u-vide.png'),
            });

            // The title stays above it, with nothing to sort or clean.
            await expect(page.locator('.sources-title')).toHaveText(
                'Playlists M3U'
            );
            await expect(page.locator('.sources-header__actions')).toHaveCount(
                0
            );
            await expect(empty.locator('h2')).toHaveText(
                "Aucune playlist M3U, et ce n'est pas un manque"
            );
            await expect(empty.locator('.m3u-empty__halo')).toBeVisible();
            await expect(empty.locator('.m3u-empty__card')).toHaveCount(2);

            // C91 B: with none, the card still ends the page, under the empty
            // screen, the filters panel folded.
            await expect(
                page.locator('app-workspace-shell-context-sidebar')
            ).toBeHidden();
            await expect(addCard).toBeVisible();
            const [emptyBox, cardBox] = [
                await empty.boundingBox(),
                await addCard.boundingBox(),
            ];
            expect(emptyBox && cardBox).toBeTruthy();
            if (emptyBox && cardBox) {
                expect(cardBox.y).toBeGreaterThanOrEqual(
                    emptyBox.y + emptyBox.height
                );
            }
            await addCard.scrollIntoViewIfNeeded();
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('m3u-vide-carte.png'),
            });

            // « Coller une adresse M3U » opens the import on its address.
            await page.getByTestId('m3u-empty-paste').click();
            const dialog = page.locator('mat-dialog-container').last();
            await expect(
                dialog.locator('input[formcontrolname="playlistUrl"]')
            ).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);

            // « Ouvrir un fichier .m3u » opens it on a file.
            await page.getByTestId('m3u-empty-file').click();
            await expect(
                page
                    .locator('mat-dialog-container')
                    .last()
                    .locator('input[type="file"][name="playlist"]')
            ).toHaveCount(1);
        } finally {
            await closeElectronApp(app);
            await urlServer.close();
        }
    });
});
