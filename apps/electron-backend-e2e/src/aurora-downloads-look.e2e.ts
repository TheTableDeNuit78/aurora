import { copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    failDownloads,
    seedDownloadStyles,
    styleDownloads,
} from './downloads-style.fixture';
import { chooseDownloadsTab } from './downloads-disk.helpers';
import { openDownloads } from './workspace-bar.helpers';

// T15 (Hugo, 18 Nov 2026 at 02:43; 19 Nov at 19:14): the Downloads page
// redrawn on the old Aurora (`notes/ecrans-ancien/telechargements.md`, its
// capture `125243.png`) — the title alone, the throughput panel, the chips,
// then « En cours (N) » and « Historique »: rows with a ring each, their
// buttons in words. Since C205 b and C214 a (Hugo, 29 Nov 2026 at 20:41),
// that is the « En cours » tab; the files on the disk are posters in the
// « Sur le disque » tab, never rows.

async function toFrench(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    // R1b (29 Nov 2026 at 21:09 and 21:17): `goBack()` sometimes landed on
    // the home page; the bar's tab opens the page as a hand would (by its
    // id: the app speaks French now, `openDownloads` looks for "Downloads").
    await page.getByTestId('bar-tab-downloads').click();
    await page.waitForURL(/\/workspace\/downloads/);
    await expect(page.locator('#downloads-title')).toHaveText(
        'Téléchargements'
    );
    await page.mouse.move(1, 1);
    // The 2 s « saved » toast would hide a row of the captures.
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 10000,
    });
}

// Four of the steps below were tests of their own, each with its launch, the
// same seeded downloads and the same switch to French: one launch holds them
// all. « Sur le disque » comes last: it leaves the « En cours » tab.
test('@downloads @electron draws the Downloads page like the old Aurora, « En cours » then « Sur le disque »', async ({
    dataDir,
}) => {
    test.setTimeout(120000);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await seedDownloadStyles(app);
        await toFrench(page);

        await test.step('draws « En cours »: its rows, their rings, their buttons in words', async () => {
            const active = page.getByTestId('downloads-active-section');
            const history = page.getByTestId('downloads-history-section');
            // The downloading and the paused file.
            await expect(active.getByRole('heading')).toHaveText(
                'En cours (2)'
            );
            await expect(history.getByRole('heading')).toHaveText('Historique');
            // The failed and the missing file; the three on the disk (a film,
            // two episodes) are in « Sur le disque », which says so.
            await expect(
                history.locator('article[data-test-id^="download-queue-item-"]')
            ).toHaveCount(2);
            await expect(page.locator('app-download-library')).toHaveCount(0);
            await expect(
                page.getByTestId('downloads-tab-active')
            ).toHaveAttribute('aria-selected', 'true');
            // Each tab counts what it lists: « En cours », its four rows (the
            // recordings left Aurora: C125); « Sur le disque », its three files.
            await expect(
                page
                    .getByTestId('downloads-tab-active')
                    .locator('.downloads__tab-count')
            ).toHaveText('4');
            await expect(
                page
                    .getByTestId('downloads-tab-disk')
                    .locator('.downloads__tab-count')
            ).toHaveText('3');

            // A ring on every row, none of the old posters.
            const rows = page.locator('.download-queue__item');
            await expect(rows).toHaveCount(4);
            await expect(
                page.locator('.download-queue__item app-download-progress-ring')
            ).toHaveCount(4);

            // The old Aurora's buttons, in words.
            const row = (id: number) =>
                page.getByTestId(`download-queue-item-${id}`);
            await expect(
                row(1).locator('[data-test-action="pause"]')
            ).toHaveText('Pause');
            await expect(
                row(1).locator('[data-test-action="cancel"]')
            ).toHaveText('Annuler');
            await expect(
                row(2).locator('[data-test-action="resume"]')
            ).toHaveText('Reprendre');
            await expect(
                row(3).locator('[data-test-action="retry"]')
            ).toHaveText('Réessayer');
            await expect(
                row(4).locator('[data-test-action="redownload"]')
            ).toContainText('Retélécharger');
            // Idea 132: what the disk has left (under 10 GB, the figure
            // warns), and what the paused one waits for.
            const free = page.getByTestId('downloads-free-space');
            await expect(free).toContainText(/6\sGo de libre/);
            await expect(free).toHaveClass(/is-low/);
            await expect(
                row(2).getByTestId('download-waits-for-space')
            ).toContainText(/il faut 5,4\sGo de libre/);
            // Idea 136: a reason the app does not know is said plainly, the
            // main process's own words in its tooltip.
            const failure = row(3).locator('.download-queue__error');
            await expect(failure).toHaveText('Le téléchargement a raté.');
            await expect(failure).toHaveAttribute(
                'title',
                /^The connection was interrupted/
            );
            // A file gone from the disk: « Terminé », then « Fichier introuvable ».
            await expect(
                row(4).locator('.download-queue__status')
            ).toContainText('Terminé');
            await expect(
                row(4).getByTestId('download-file-not-found')
            ).toContainText('Fichier introuvable');
            // A file on the disk is never a row (C214 a).
            await expect(row(5)).toHaveCount(0);

            // `.pageHeader` 28 px, `.sectionTitle` 15 px, `.dlRow` 15 px round.
            const looks = await page.evaluate(() => {
                const style = (selector: string) => {
                    const el = document.querySelector(selector);
                    return el ? getComputedStyle(el) : null;
                };
                return {
                    title: style('#downloads-title')?.fontSize,
                    heading: style('.download-queue__heading')?.fontSize,
                    rowRadius: style('.download-queue__item')
                        ?.borderTopLeftRadius,
                    rowPadding: style('.download-queue__item')?.padding,
                };
            });
            expect(looks).toEqual({
                title: '28px',
                heading: '15px',
                rowRadius: '15px',
                rowPadding: '15px 17px',
            });

            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('telechargements-rempli.png'),
            });

            // 3R-TELECHARGEMENTS-ROND-DISPARAIT-AU-SURVOL-F4: the row under the
            // mouse took the very grey of its ring's track, which vanished.
            const greys = () =>
                row(1).evaluate((item) => {
                    const track = item.querySelector('.download-ring__track');
                    return {
                        row: getComputedStyle(item).backgroundColor,
                        track: track && getComputedStyle(track).stroke,
                    };
                });
            await expect.poll(greys).toEqual({
                row: 'rgb(26, 26, 34)',
                track: 'rgb(36, 36, 46)',
            });
            await row(1).hover();
            // The row's grey fades in over 220 ms.
            await expect.poll(greys).toEqual({
                row: 'rgb(36, 36, 46)',
                track: 'rgb(58, 58, 71)',
            });
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('telechargements-survol.png'),
            });
        });

        // Seen on 20 Nov 2026 in the exe, at its default 1280 px: a file gone from the
        // disk — « Fichier introuvable », « Retélécharger », « Retirer de la liste »
        // — left its title 57 px (« FR - Fin… ») and put « 3,1 Go sur 3,1 Go » on two
        // lines. The old Aurora's row while there is room (one line, the buttons
        // against the right); with less than 180 px for the copy, the buttons go
        // under it, still against the right.
        await test.step('a missing file keeps its title whole and its sizes on one line', async () => {
            // The mouse leaves the row the step above hovers.
            await page.mouse.move(1, 1);
            const layout = (id: number) =>
                page
                    .getByTestId(`download-queue-item-${id}`)
                    .evaluate((row) => {
                        const element = (selector: string) =>
                            row.querySelector(selector) as HTMLElement;
                        const title = element('.download-queue__title');
                        const bytes = element('.download-queue__bytes');
                        const content = element(
                            '.download-queue__content'
                        ).getBoundingClientRect();
                        const actions = element(
                            '.download-queue__actions'
                        ).getBoundingClientRect();
                        const rowStyle = getComputedStyle(row);
                        const buttons = Array.from(
                            row.querySelectorAll(
                                '.download-queue__missing, .download-queue__btn'
                            ),
                            (button) => button.getBoundingClientRect()
                        );
                        return {
                            titleWhole: title.scrollWidth <= title.clientWidth,
                            buttonsLines: buttons.filter(
                                (button, index) =>
                                    index === 0 ||
                                    button.top >= buttons[index - 1].bottom
                            ).length,
                            bytesLines: Math.round(
                                bytes.getBoundingClientRect().height /
                                    parseFloat(
                                        getComputedStyle(bytes).lineHeight
                                    )
                            ),
                            buttonsUnder: actions.top >= content.bottom,
                            buttonsRight: Math.round(
                                row.getBoundingClientRect().right -
                                    actions.right -
                                    parseFloat(rowStyle.paddingRight) -
                                    parseFloat(rowStyle.borderRightWidth)
                            ),
                        };
                    });
            const oneLine = {
                titleWhole: true,
                bytesLines: 1,
                buttonsUnder: false,
                buttonsLines: 1,
                buttonsRight: 0,
            };

            // Room enough: the old row, as it was. Since idea 145 and its
            // « Retrouver… », it takes a row as wide as the page: the list has
            // one column up to 1235 px, and its narrowest two just after.
            await page.setViewportSize({ width: 1200, height: 900 });
            const findFile = page
                .getByTestId('download-queue-item-4')
                .locator('[data-test-action="find-file"]');
            await expect(findFile).toContainText('Retrouver…');
            expect(await layout(4)).toEqual(oneLine);
            for (const width of [1600, 1366, 1240, 1280]) {
                await page.setViewportSize({ width, height: 900 });
                expect(await layout(4), `${width} px`).toEqual({
                    ...oneLine,
                    buttonsUnder: true,
                });
                // The rows with fewer buttons keep their single line (« City
                // Lights », on the disk, is no row since C214 a).
                expect(await layout(1), `${width} px`).toEqual(oneLine);
            }

            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('telechargements-1280.png'),
            });

            // Words too long for the row (another language): the buttons take
            // a second line, never the room past the row.
            await findFile.evaluate((button) =>
                button.append(' this file again, wherever it went')
            );
            await expect
                .poll(() => layout(4))
                .toEqual({
                    ...oneLine,
                    buttonsUnder: true,
                    buttonsLines: 2,
                });
            await findFile.evaluate((button) => button.lastChild?.remove());
        });

        // Hugo, 29 Nov 2026 at 19:29 (his capture of 19:26): « Retirer du
        // gestionnaire de téléchargements » went under « Annuler » — too long for the
        // 440 px confirmation. He wants it to the left of « Annuler », on one line.
        // 20:15: « j'avais trop de vide à gauche du bouton rouge » — the 560 px dialog
        // left 118 px empty before it (139 px from the dialog's edge); the dialog now
        // takes the width its footer row needs: about as little is left of the red
        // action as right of « Annuler ».
        await test.step('the remove confirmation keeps « Retirer » left of « Annuler », on one line', async () => {
            await page.setViewportSize({ width: 1600, height: 900 });

            // The failed file: the partial download's confirmation.
            await page
                .getByTestId('download-queue-item-3')
                .locator('[data-test-action="remove"]')
                .click();
            const dialog = page.getByRole('dialog');
            await expect(
                dialog.getByRole('heading', {
                    name: 'Retirer le téléchargement partiel ?',
                })
            ).toBeVisible();
            const confirm = dialog.getByTestId('confirm-dialog-confirm');
            const cancel = dialog.getByTestId('confirm-dialog-cancel');
            await expect(confirm).toHaveText(
                'Retirer du gestionnaire de téléchargements'
            );
            await expect(cancel).toHaveText('Annuler');
            // The open animation scales the surface: read the boxes once it ends.
            await expect
                .poll(async () => {
                    const a = await confirm.boundingBox();
                    const b = await cancel.boundingBox();
                    const d = await dialog.boundingBox();
                    if (!a || !b || !d) return null;
                    return {
                        sameLine: Math.abs(a.y - b.y) < 1,
                        leftOfCancel: a.x + a.width <= b.x,
                        // As little empty left of the red action as right of
                        // « Annuler »: the footer’s padding on both sides, plus
                        // the gap after the shell’s empty spacer and a hair of
                        // rounding (29 px against 21 px; 139 px before).
                        littleEmptyLeft:
                            a.x - d.x <= d.x + d.width - (b.x + b.width) + 10,
                    };
                })
                .toEqual({
                    sameLine: true,
                    leftOfCancel: true,
                    littleEmptyLeft: true,
                });
            // The safe answer keeps the focus.
            await expect(cancel).toBeFocused();

            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('retirer-confirmation.png'),
            });

            await cancel.click();
            await expect(dialog).toHaveCount(0);
            await expect(
                page.getByTestId('download-queue-item-3')
            ).toBeVisible();
        });

        // Idea 136: what fails while the app runs is tried again on its own, and
        // its line says when; « Tout réessayer » takes every failed one.
        await test.step('a film cut by the network says when it is tried again, « Tout réessayer » takes them all', async () => {
            const history = page.getByTestId('downloads-history-section');
            const heading = history.getByRole('heading');
            const list = history.locator('.download-queue__list');
            const gap = async () => {
                const top = (await heading.boundingBox())?.y ?? 0;
                return ((await list.boundingBox())?.y ?? 0) - top;
            };
            const before = await gap();
            await expect(page.getByTestId('downloads-retry-all')).toHaveCount(
                0
            );
            const tried = await failDownloads(app, {
                1: 'DOWNLOAD_NETWORK_INTERRUPTED (ECONNRESET): Retry to continue from the saved partial file',
                2: 'DOWNLOAD_REFUSED (404): Retry to continue from the saved partial file',
            });
            const failure = (id: number) =>
                page
                    .getByTestId(`download-queue-item-${id}`)
                    .locator('.download-queue__error');
            await expect(failure(1)).toHaveText(
                /^\s*La connexion s’est coupée avant la fin\. Nouvel essai à \d\d:\d\d\.\s*$/
            );
            await expect(failure(2)).toHaveText(
                'Ton fournisseur ne trouve pas ce fichier. Réessaie plus tard.'
            );
            const retryAll = page.getByTestId('downloads-retry-all');
            await expect(retryAll).toHaveText('Tout réessayer');
            // The button beside the title does not push the list down.
            await expect.poll(gap).toBeCloseTo(before, 0);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('telechargements-rates.png'),
            });

            await retryAll.click();
            await expect
                .poll(async () => (await tried()).sort())
                .toEqual([1, 2, 3]);
        });

        // DEFAUT-TELECHARGEMENT-ATTEND-LE-COMPTE: he watches something on
        // the account, so the download waits: it has not failed.
        await test.step('a download that waits for the account’s place says so, in the color of a wait', async () => {
            await app.electronApp.evaluate(
                ({ BrowserWindow, ipcMain }, downloads) => {
                    ipcMain.removeHandler('DOWNLOADS_GET_LIST');
                    ipcMain.handle('DOWNLOADS_GET_LIST', () => downloads);
                    for (const window of BrowserWindow.getAllWindows()) {
                        window.webContents.send('DOWNLOADS_UPDATE_EVENT');
                    }
                },
                styleDownloads.map((item) =>
                    item.id === 1
                        ? {
                              ...item,
                              status: 'queued' as const,
                              errorMessage:
                                  'DOWNLOAD_WAITS_FOR_PLACE: Something plays on the account, it then starts on its own',
                          }
                        : item
                )
            );
            const waiting = page.getByTestId('download-queue-item-1');
            await expect(
                waiting.locator('.download-queue__status')
            ).toContainText('En file');
            const said = waiting.locator('.download-queue__error');
            await expect(said).toBeVisible();
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('telechargements-attente.png'),
            });
            await expect(said).toHaveText(
                'Tu regardes quelque chose sur ton compte : il partira tout seul après.'
            );
            await expect(said).toHaveCSS('color', 'rgb(242, 179, 74)');
        });

        // 3R-TELECHARGEMENTS-DISQUE-SERIES-JAMAIS-CAPTURE-F1 (Hugo #2251, 8 Dec 2026
        // at 08:24: « La maquette du PC, faudrait voir si toute la maquette est bien
        // ce qui correspond aux écrans. »): frame 2 of
        // notes/maquettes-validees/telechargements.html — « Sur le disque » with its
        // « Séries » group above « Films » — had never been captured with a series:
        // aurora-downloads-tabs.e2e.ts captures the tab with one film, and
        // downloads-style.e2e.ts opens it only to capture the episodes' window and
        // the offline page. The seeded disk holds a film and two episodes of one
        // series; the tab is captured at the frame's 1280 × 1010.
        await test.step('« Sur le disque » draws its series above its films, like the mock-up’s frame 2', async () => {
            await page.setViewportSize({ width: 1280, height: 1010 });
            await chooseDownloadsTab(page, 'disk');
            await expect(
                page
                    .getByTestId('downloads-tab-disk')
                    .locator('.downloads__tab-count')
            ).toHaveText('3');

            // « Séries », then « Films », each with its count.
            const series = page.getByTestId('downloads-library-group-series');
            const movies = page.getByTestId('downloads-library-group-movies');
            await expect(
                series.locator('.download-library__group-heading')
            ).toContainText('Séries');
            await expect(
                series.locator('.download-library__group-count')
            ).toHaveText('1');
            await expect(
                movies.locator('.download-library__group-heading')
            ).toContainText('Films');
            await expect(
                movies.locator('.download-library__group-count')
            ).toHaveText('1');
            const seriesTop = (await series.boundingBox())?.y ?? Infinity;
            const moviesTop = (await movies.boundingBox())?.y ?? -Infinity;
            expect(seriesTop).toBeLessThan(moviesTop);

            // The series as one framed row: its season, its two episodes, one
            // green cell each; the film as a poster.
            const row = series.locator('.download-library__card--row');
            await expect(row).toHaveCount(1);
            // Named after its series, like the frame's « Canal Saint-Ours »,
            // never after one of its episodes.
            await expect(
                row.locator('.download-library__title-button')
            ).toHaveText('The Glass Coast');
            await expect(row.locator('.download-library__facts')).toContainText(
                'Saison 1'
            );
            await expect(row.locator('.download-library__facts')).toContainText(
                '2 épisodes'
            );
            await expect(
                row
                    .getByTestId('download-library-cells')
                    .locator('.download-library__cell.is-on')
            ).toHaveCount(2);
            await expect(movies.locator('.download-library__card')).toHaveCount(
                1
            );
            await expect(movies).toContainText('City Lights');
            // The space bar's legend names both.
            const space = page.getByTestId('downloads-library-space');
            await expect(space).toContainText('Films');
            await expect(space).toContainText('Séries');

            await page.mouse.move(1, 1);
            await page.screenshot({
                animations: 'disabled',
                path: test
                    .info()
                    .outputPath('telechargements-disque-series.png'),
            });
        });

        // Idea 138 (Hugo's pick, 23 Dec 2026): « hors ligne, tes films
        // téléchargés gardent leur affiche au lieu d'une case vide ». The app
        // names a kept picture by the sha1 of its address, without extension:
        // only the real page tells that Chromium draws it. The address itself
        // leads nowhere, as without Internet.
        await test.step('a film on the disk wears its poster kept on this PC, without Internet', async () => {
            const posterUrl = 'https://media.example.test/city-lights.jpg';
            const kept = join(dataDir, 'a'.repeat(40));
            await copyFile(
                resolve(
                    __dirname,
                    '../../web/src/assets/icons/apple-touch-icon.png'
                ),
                kept
            );
            await app.electronApp.evaluate(
                ({ BrowserWindow, ipcMain }, downloads) => {
                    ipcMain.removeHandler('DOWNLOADS_GET_LIST');
                    ipcMain.handle('DOWNLOADS_GET_LIST', () => downloads);
                    for (const window of BrowserWindow.getAllWindows()) {
                        window.webContents.send('DOWNLOADS_UPDATE_EVENT');
                    }
                },
                styleDownloads.map((item) =>
                    item.id === 5
                        ? {
                              ...item,
                              posterUrl,
                              keptImages: {
                                  [posterUrl]: pathToFileURL(kept).href,
                              },
                          }
                        : item
                )
            );

            const poster = page
                .getByTestId('download-library-movie-5')
                .locator('img');
            await expect(poster).toHaveAttribute('src', /^file:/);
            await expect
                .poll(() =>
                    poster.evaluate(
                        (image) => (image as HTMLImageElement).naturalWidth
                    )
                )
                .toBeGreaterThan(0);
            await page.screenshot({
                animations: 'disabled',
                path: test
                    .info()
                    .outputPath('telechargements-disque-affiche-gardee.png'),
            });
        });
    } finally {
        await closeElectronApp(app);
    }
});

test('@downloads @electron says « Aucun téléchargement. » like the old Aurora', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, {
            name: 'Empty Downloads Portal',
            username: 'user1',
            password: 'pass1',
        });
        await waitForXtreamWorkspaceReady(page);
        await openDownloads(page);
        await toFrench(page);

        await expect(page.getByTestId('downloads-empty')).toHaveText(
            'Aucun téléchargement.'
        );
        await expect(page.getByTestId('downloads-throughput-idle')).toHaveText(
            'Aucun transfert'
        );
        await expect(
            page.getByTestId('downloads-throughput-record')
        ).toHaveText('Record : —');
        await expect(
            page.getByTestId('downloads-throughput-session')
        ).toHaveText('Session : 0 o');
        await expect(page.getByTestId('downloads-speed-test-label')).toHaveText(
            'Tester le débit du serveur'
        );

        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('telechargements-vide.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
