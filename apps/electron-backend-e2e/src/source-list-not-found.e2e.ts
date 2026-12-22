import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14: « C »):
 * a list by address that cannot be fetched, said in plain words in the add
 * dialog — through the real main process, its real resolver and its real
 * connection: a name that never resolves (`.invalid`, RFC 6761) and a closed
 * port. Before, the PC said « Failed to fetch the playlist » for both.
 */
for (const [label, url, sentence] of [
    [
        'a name that does not resolve',
        'http://liste-introuvable.invalid/liste.m3u',
        'Your list’s address can’t be found: check it, and your Internet connection.',
    ],
    [
        'a provider that lets no connection in',
        'http://127.0.0.1:1/liste.m3u',
        'Your provider is not answering right now (check your Internet connection too). Try again in a moment.',
    ],
] as const) {
    test(`the add dialog says ${label} in plain words`, async ({
        dataDir,
    }, testInfo) => {
        const launched = await launchElectronApp(dataDir);
        const { mainWindow: page } = launched;
        try {
            await openAddPlaylist(page);
            const dialog = page.getByRole('dialog').filter({
                has: page.getByRole('textbox', { name: /Playlist URL/ }),
            });
            await dialog
                .getByRole('textbox', { name: /Playlist URL/ })
                .fill(url);
            await dialog
                .getByRole('button', { name: 'Add playlist', exact: true })
                .click();
            const alert = dialog.getByRole('alert');
            await expect(alert).toHaveText(sentence, { timeout: 40_000 });
            await expect(alert).not.toContainText(
                /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|Failed to fetch/
            );
            await expect(page.locator('mat-snack-bar-container')).toHaveCount(
                0
            );
            await expect(
                dialog.getByRole('textbox', { name: /Playlist URL/ })
            ).toHaveValue(url);
            await page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath('list-not-found.png'),
            });
        } finally {
            await closeElectronApp(launched);
        }
    });
}
