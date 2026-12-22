import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    buildM3uContent,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSourceEditor,
    openSources,
    test,
} from './electron-test-fixtures';

test('@electron @epg the playlist dialog: EPG saving names its independent scope, main Save includes new EPG and fits a short phone window, and waits for a pending source cleanup without losing a new source', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(120_000);
    // One guide per playlist, then the race's three.
    const servers = await Promise.all(
        [0, 1, 2, 3, 4].map(() =>
            createMutableTextServer('<?xml version="1.0"?><tv></tv>', {
                contentType: 'application/xml',
                resourcePath: '/guide.xml',
            })
        )
    );
    const [scopeGuide, mainGuide, keep, removed, added] = servers.map(
        (server) => server.resourceUrl
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const importPlaylist = async (name: string, content: string) => {
        const file = join(dataDir, `${name}.m3u`);
        writeFileSync(file, content);
        await importM3uPlaylistFromNativeDialog(app, file);
        await openSources(page);
    };
    try {
        // The EPG block saves its own sources, not the rest of the dialog.
        const uiChannel = buildM3uContent([
            {
                name: 'UI channel',
                url: 'https://example.test/channel.m3u8',
            },
        ]);
        await importPlaylist('epg-actions', uiChannel);
        let dialog = await openSourceEditor(page, 'epg-actions');
        await dialog.locator('[formControlName="title"]').fill('Unsaved title');
        const epg = dialog.locator('[data-test-id="playlist-epg-sources"]');
        await epg
            .locator('.playlist-epg-source-form input')
            .first()
            .fill(scopeGuide);
        const saveSources = epg.getByRole('button', {
            name: 'Save EPG sources',
            exact: true,
        });
        await expect(saveSources).toHaveText(/Save EPG sources/);
        await expect(saveSources).toHaveCSS('height', '40px');
        await expect(saveSources).toHaveCSS('border-top-left-radius', '10px');
        await expect(saveSources).toHaveCSS('border-top-style', 'none');
        await saveSources.click();
        await expect(epg.locator('input[readonly]')).toHaveValue(scopeGuide);
        const close = dialog.getByRole('button', {
            name: 'Close',
            exact: true,
        });
        await close.click();
        dialog = await openSourceEditor(page, 'epg-actions');
        await expect(dialog.locator('[formControlName="title"]')).toHaveValue(
            'epg-actions'
        );
        await expect(
            dialog.locator('.playlist-epg-sources input[readonly]')
        ).toHaveValue(scopeGuide);
        await close.click();
        await expect(dialog).toBeHidden();

        // Main Save takes the source typed and not yet added; the dialog
        // fits a short phone window.
        await importPlaylist('main-save', uiChannel);
        dialog = await openSourceEditor(page, 'main-save');
        const title = dialog.locator('[formControlName="title"]');
        await expect(title).toBeFocused();
        await title.fill('');
        await expect(title).toHaveValue('');
        await title.fill('Saved with EPG');
        await expect(title).toHaveValue('Saved with EPG');
        await dialog.locator('.playlist-epg-source-form input').fill(mainGuide);
        await page.setViewportSize({ width: 390, height: 500 });
        await expect
            .poll(() =>
                dialog.evaluate((container) => {
                    const surface = container.querySelector(
                        '.mat-mdc-dialog-surface'
                    )!;
                    const box = surface.getBoundingClientRect();
                    return (
                        box.top >= 0 &&
                        box.bottom <= innerHeight + 1 &&
                        surface.scrollWidth <= surface.clientWidth + 1
                    );
                })
            )
            .toBe(true);
        const save = dialog.locator('button[type="submit"]');
        await save.scrollIntoViewIfNeeded();
        await expect(save).toBeInViewport();
        await page.screenshot({
            path: testInfo.outputPath('epg-main-save-aurora.png'),
        });
        await save.click();
        await expect(dialog).toBeHidden();
        await expect
            .poll(() =>
                page.evaluate(async () => {
                    const playlists = await window.electron.dbGetAppPlaylists();
                    return playlists.find((p) => p.title === 'Saved with EPG')
                        ?.epgUrls;
                })
            )
            .toEqual([mainGuide]);
        await page.setViewportSize({ width: 1280, height: 720 });
        dialog = await openSourceEditor(page, 'Saved with EPG');
        await expect(dialog.locator('input[readonly]')).toHaveValue(mainGuide);
        await expect(
            dialog.locator('.playlist-epg-source-form input')
        ).toHaveValue('');
        await close.click();
        await expect(dialog).toBeHidden();

        // Main Save during a source's cleanup waits for it, and keeps the
        // new source. Last: it replaces the app's own handler for good.
        await importPlaylist(
            'synthetic-epg-race',
            buildM3uContent([
                {
                    name: 'Synthetic channel',
                    url: 'https://media.example.test/live',
                },
            ]).replace('#EXTM3U', `#EXTM3U x-tvg-url="${keep},${removed}"`)
        );
        dialog = await openSourceEditor(page, 'synthetic-epg-race');
        await app.electronApp.evaluate(({ ipcMain }) => {
            const barrier = ipcMain as typeof ipcMain & {
                releaseTestEpgClear?: () => void;
            };
            ipcMain.removeHandler('EPG_CLEAR_SOURCE');
            ipcMain.handle(
                'EPG_CLEAR_SOURCE',
                () =>
                    new Promise((resolve) => {
                        barrier.releaseTestEpgClear = () =>
                            resolve({ success: true });
                    })
            );
        });
        await dialog
            .locator(
                `[data-epg-source-state="enabled"][data-epg-source-url="${removed}"]`
            )
            .getByRole('button', {
                name: 'Remove from this playlist',
                exact: true,
            })
            .click();
        await expect
            .poll(() =>
                app.electronApp.evaluate(({ ipcMain }) =>
                    Boolean(
                        (
                            ipcMain as typeof ipcMain & {
                                releaseTestEpgClear?: () => void;
                            }
                        ).releaseTestEpgClear
                    )
                )
            )
            .toBe(true);
        await dialog.locator('.playlist-epg-source-form input').fill(added);
        await save.click();
        await expect(save).toBeDisabled();
        await expect(save).toHaveText('Saving playlist…');
        await app.electronApp.evaluate(({ ipcMain }) =>
            (
                ipcMain as typeof ipcMain & { releaseTestEpgClear?: () => void }
            ).releaseTestEpgClear?.()
        );
        await expect(dialog).toBeHidden();
        await expect
            .poll(() =>
                page.evaluate(
                    async () =>
                        (await window.electron.dbGetAppPlaylists()).find(
                            (p) => p.title === 'synthetic-epg-race'
                        )?.epgUrls
                )
            )
            .toEqual([keep, added]);
        const stored = await page.evaluate(async () =>
            (await window.electron.dbGetAppPlaylists()).find(
                (p) => p.title === 'synthetic-epg-race'
            )
        );
        expect(stored?.manualEpgUrls).toEqual([added]);
        expect(stored?.disabledEpgUrls).toEqual([removed]);
    } finally {
        await closeElectronApp(app);
        await Promise.all(servers.map((server) => server.close()));
    }
});
