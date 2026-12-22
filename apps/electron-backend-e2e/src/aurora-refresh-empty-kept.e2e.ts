import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    expectPlaylistUpdatedToast,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSources,
    sourceRowByTitle,
    test,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// Idea 31 (CHOISIES.md:151; Hugo, 22 Nov 2026 at 14:45): a playlist that
// comes back without any channel on a refresh never replaces the full one:
// its channels stay, and the app says why. A refresh that brings channels
// still goes through.
// ---------------------------------------------------------------------------

const EMPTIED =
    'The playlist file no longer holds any channel: your channels were kept. Check the file.';
const NOT_M3U =
    'The file is no longer an M3U playlist: your channels were kept. Check the file.';

function m3u(names: readonly string[]): string {
    return [
        '#EXTM3U',
        ...names.flatMap((name, index) => [
            `#EXTINF:-1 tvg-id="kept-${index}" group-title="Kept",${name}`,
            `http://127.0.0.1:9/kept-${index}.m3u8`,
        ]),
        '',
    ].join('\n');
}

async function refreshFromSources(page: Page, title: string): Promise<void> {
    await openSources(page);
    const row = sourceRowByTitle(page, title);
    await expect(row).toBeVisible({ timeout: 20000 });
    await row
        .getByRole('button', { name: 'Refresh playlist', exact: true })
        .click();
}

async function openPlaylist(page: Page, title: string): Promise<void> {
    await openSources(page);
    // The title is plain text in the row (activity-sync.e2e.ts does the same).
    await sourceRowByTitle(page, title)
        .getByText(title, { exact: true })
        .click();
    await page.waitForURL(/\/workspace\/playlists\/.+/);
}

test.describe('Aurora — a refresh that comes back empty keeps the channels', () => {
    test('@m3u @electron an emptied file or an error page keeps the channels; a real refresh goes through', async ({
        dataDir,
    }) => {
        const file = join(dataDir, 'aurora-kept.m3u');
        writeFileSync(file, m3u(['Kept One', 'Kept Two', 'Kept Three']));
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await importM3uPlaylistFromNativeDialog(app, file);
            await page.waitForURL(/\/workspace\/playlists\/.+/);
            await expect(page.getByTestId('channel-item')).toHaveCount(3);
            const playlistId = decodeURIComponent(
                page.url().split('/workspace/playlists/')[1] ?? ''
            ).split(/[/?#]/)[0];
            const title = (
                await page.evaluate(
                    (id) => window.electron.dbGetAppPlaylist(id),
                    playlistId
                )
            )?.title as string;
            expect(title).toBeTruthy();

            const snack = page.locator('.mat-mdc-snack-bar-label');
            const success = snack.filter({
                hasText: 'Success! The playlist was successfully updated.',
            });

            // A list that keeps its header but lost every channel — an
            // expired account, a file emptied of its entries. Before idea 31
            // it parsed fine and replaced the three channels with none.
            writeFileSync(file, '#EXTM3U\n');
            await refreshFromSources(page, title);
            await expect(snack.filter({ hasText: EMPTIED }).last()).toBeVisible(
                { timeout: 20000 }
            );
            await expect(success).toHaveCount(0);

            // An error page saved in its place has no `#EXTM3U` header: the
            // parser refuses it, the toast says why and the channels stay.
            writeFileSync(
                file,
                '<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>\n'
            );
            await refreshFromSources(page, title);
            await expect(snack.filter({ hasText: NOT_M3U }).last()).toBeVisible(
                { timeout: 20000 }
            );
            await expect(success).toHaveCount(0);

            await openPlaylist(page, title);
            await expect(page.getByTestId('channel-item')).toHaveCount(3);
            await expect(
                page.getByTestId('channel-item').first()
            ).toContainText('Kept One');

            // A refresh that brings channels still replaces the list.
            writeFileSync(file, m3u(['Fresh One', 'Fresh Two']));
            await refreshFromSources(page, title);
            await expectPlaylistUpdatedToast(page);
            await openPlaylist(page, title);
            await expect(page.getByTestId('channel-item')).toHaveCount(2);
            await expect(
                page.getByTestId('channel-item').first()
            ).toContainText('Fresh One');
        } finally {
            await closeElectronApp(app);
        }
    });
});
