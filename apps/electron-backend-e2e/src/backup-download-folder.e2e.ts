import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import type { PlaylistBackupManifestV1 } from '@iptvnator/shared/interfaces';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    type LaunchedElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';

/**
 * 3R-SAUVEGARDE-DOSSIER-CHOISIR (Hugo, 7 Dec 2026 at 03:14, « 6. Oui »): a
 * restored backup file offers its download folder; « Choose this folder »
 * opens the native dialog on it, and the folder validated there is where
 * downloads go — the whole chain, bridge and IPC included. A cancelled dialog
 * changes nothing (the button is disabled and busy while it is open); another
 * folder picked there is the one said and kept; the Downloads screen shows the
 * folder downloads go to.
 */

/** Where the fake native dialog keeps the options it was opened with. */
const DIALOG_OPTIONS_KEY = '__auroraBackupFolderDialogOptions';
/** Where the held fake dialog keeps the function that answers it. */
const DIALOG_RELEASE_KEY = '__auroraBackupFolderDialogRelease';

/**
 * Replaces the main's folder dialog: it first forgets the options and the
 * release of the previous fake (a dialog that does not open leaves
 * `dialogOptions` undefined), notes its options, waits for
 * `releaseFolderDialog` when `held`, then answers `chosen` (null: cancelled).
 */
async function fakeFolderDialog(
    app: LaunchedElectronApp,
    chosen: string | null,
    held = false
): Promise<void> {
    await app.electronApp.evaluate(
        ({ dialog }, { key, releaseKey, chosen, held }) => {
            const store = globalThis as Record<string, unknown>;
            delete store[key];
            delete store[releaseKey];
            dialog.showOpenDialog = async (options: unknown) => {
                store[key] = options;
                if (held) {
                    await new Promise<void>((release) => {
                        store[releaseKey] = release;
                    });
                }
                return chosen === null
                    ? { canceled: true, filePaths: [] }
                    : { canceled: false, filePaths: [chosen] };
            };
        },
        {
            key: DIALOG_OPTIONS_KEY,
            releaseKey: DIALOG_RELEASE_KEY,
            chosen,
            held,
        }
    );
}

/** Answers the held dialog, once the main has opened it (after its probe). */
async function releaseFolderDialog(app: LaunchedElectronApp): Promise<void> {
    await expect
        .poll(() =>
            app.electronApp.evaluate(
                (_electron, releaseKey) =>
                    typeof (globalThis as Record<string, unknown>)[
                        releaseKey
                    ] === 'function',
                DIALOG_RELEASE_KEY
            )
        )
        .toBe(true);
    await app.electronApp.evaluate((_electron, releaseKey) => {
        const store = globalThis as Record<string, unknown>;
        const release = store[releaseKey] as () => void;
        delete store[releaseKey];
        release();
    }, DIALOG_RELEASE_KEY);
}

async function dialogOptions(app: LaunchedElectronApp): Promise<unknown> {
    return app.electronApp.evaluate(
        (_electron, key) => (globalThis as Record<string, unknown>)[key],
        DIALOG_OPTIONS_KEY
    );
}

async function mainDownloadFolder(app: LaunchedElectronApp): Promise<string> {
    return app.mainWindow.evaluate(() =>
        window.electron.downloadsGetDefaultFolder()
    );
}

async function importBackup(
    app: LaunchedElectronApp,
    backupSection: Locator,
    file: string
): Promise<void> {
    const chooser = app.mainWindow.waitForEvent('filechooser');
    await backupSection
        .getByRole('button', { name: 'Import', exact: true })
        .click();
    await (await chooser).setFiles(file);
}

test('@downloads @settings @electron a restored backup offers its download folder, the dialog opens on it, and downloads go to the folder picked there', async ({
    dataDir,
}) => {
    const folder = join(dataDir, 'Films');
    mkdirSync(folder, { recursive: true });
    const other = join(dataDir, 'Autre');
    mkdirSync(other, { recursive: true });
    const backupPath = join(dataDir, 'download-folder-backup.json');
    const backup: PlaylistBackupManifestV1 = {
        kind: 'iptvnator-playlist-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        includeSecrets: false,
        // `epgUrls` is required: without it the restore skips the settings.
        settings: { epgUrls: [], values: { downloadFolder: folder } },
        playlists: [],
    };
    writeFileSync(backupPath, JSON.stringify(backup));
    const app = await launchElectronApp(dataDir);
    try {
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'backup');
        const backupSection = app.mainWindow.locator('#backup');
        const choose = backupSection.getByRole('button', {
            name: 'Choose this folder',
            exact: true,
        });
        const offer = backupSection.getByText(
            'In your backup, downloads went to ' + folder + '.',
            { exact: true }
        );

        // 1. The dialog held open, then cancelled (m05-2, m06-11): the button
        //    is disabled and busy, then the offer stays and the main keeps
        //    its folder.
        await fakeFolderDialog(app, null, true);
        await importBackup(app, backupSection, backupPath);
        await expect(offer).toBeVisible({ timeout: 15000 });
        const before = await mainDownloadFolder(app);
        expect(before).not.toBe(folder);
        await choose.click();
        await expect(choose).toBeDisabled();
        await expect(choose).toHaveAttribute('aria-busy', 'true');
        await releaseFolderDialog(app);
        await expect(choose).toBeEnabled();
        await expect(offer).toBeVisible();
        expect(await dialogOptions(app)).toMatchObject({ defaultPath: folder });
        expect(await mainDownloadFolder(app)).toBe(before);

        // 2. Another folder picked in the dialog (m06-10): that one is said and kept.
        await fakeFolderDialog(app, other);
        await choose.click();
        await expect(
            backupSection.getByText('Downloads will go to ' + other + '.', {
                exact: true,
            })
        ).toBeVisible();
        expect(await dialogOptions(app)).toMatchObject({ defaultPath: folder });
        expect(await mainDownloadFolder(app)).toBe(other);
        await expect(choose).toHaveCount(0);

        // 3. The same backup restored again: the confirmation goes, the offer comes back
        //    (folder ≠ other); the acceptance of P11, each getByText exact (m06-9).
        await fakeFolderDialog(app, folder);
        await importBackup(app, backupSection, backupPath);
        await expect(
            backupSection.getByText('Downloads will go to ' + other + '.', {
                exact: true,
            })
        ).toHaveCount(0);
        await expect(offer).toBeVisible({ timeout: 15000 });
        await choose.click();
        await expect(
            backupSection.getByText('Downloads will go to ' + folder + '.', {
                exact: true,
            })
        ).toBeVisible();
        expect(await dialogOptions(app)).toMatchObject({ defaultPath: folder });
        expect(await mainDownloadFolder(app)).toBe(folder);
        await expect(choose).toHaveCount(0);

        // 4. What Hugo sees on the Downloads screen (m06-12).
        await openDownloads(app.mainWindow);
        await expect(
            app.mainWindow.getByTestId('downloads-folder')
        ).toHaveAttribute('title', folder);
        await expect(
            app.mainWindow.getByTestId('downloads-folder')
        ).toContainText('Films');
    } finally {
        await closeElectronApp(app);
    }
});
