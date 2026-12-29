import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
    FirebaseBackupFileConnection,
    PlaylistBackupManifestV1,
} from '@iptvnator/shared/interfaces';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';

/**
 * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (C549 A, Hugo, 15 Dec 2026 at 10:12:
 * « c549a »; #2322, 14 Dec at 13:28: « pas besoin de mettre la clé sur
 * chaque appareil. Pareil pour le compte Firebase »): on a PC not connected
 * yet, the Firebase card first offers the other PC's backup file. A file
 * without a connection says so in the card; a file with one connects this PC
 * — the offer goes, the account shows, the focus on « Send now ». The whole
 * chain: the card, the section's import, the restore, Electron's check of the
 * connection and its sealed store. Nothing leaves the machine: the database
 * address is a closed local port, the session is fresh (no renewal).
 */

const OFFER =
    'Your other PC is already connected? Import its backup file: the connection and all your settings come with it.';
const NO_CONNECTION =
    'This file has no Firebase connection: export one from your connected PC, or sign in below.';

function backupFile(
    path: string,
    firebase?: FirebaseBackupFileConnection
): string {
    const manifest: PlaylistBackupManifestV1 = {
        kind: 'iptvnator-playlist-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        includeSecrets: false,
        playlists: [],
        ...(firebase ? { firebase } : {}),
    };
    writeFileSync(path, JSON.stringify(manifest));
    return path;
}

test('@settings @electron a PC not connected to Firebase yet: the card offers the backup file, says when it has no connection, and connects with one', async ({
    dataDir,
}, testInfo) => {
    const without = backupFile(join(dataDir, 'sans-connexion.json'));
    const withConnection = backupFile(join(dataDir, 'avec-connexion.json'), {
        apiKey: 'AIza-e2e',
        // A closed local port: the engine's reads fail at once, offline.
        databaseUrl: 'http://127.0.0.1:9',
        email: 'essai@example.test',
        session: {
            uid: 'uid-e2e',
            email: 'essai@example.test',
            idToken: 'id-token-e2e',
            refreshToken: 'refresh-token-e2e',
            expiresAt: Date.now() + 60 * 60 * 1000,
        },
        key: Buffer.alloc(32, 7).toString('base64'),
    });
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'backup');
        const card = page.locator('#firebase-backup');
        const offer = card.locator('[data-test="import-offer"]');
        const offerButton = card.getByRole('button', {
            name: 'Import the backup file',
            exact: true,
        });

        // 0. The card once its status is known, before the offer is awaited:
        //    on the code before this change, the « before » capture (the
        //    offer never comes there).
        await expect(card.locator('[data-test="state"]')).toBeVisible({
            timeout: 15000,
        });
        await card.screenshot({
            path: testInfo.outputPath('firebase-avant-encart.png'),
        });

        // 1. The offer, first in the card, above « Not connected » and the fields.
        await expect(offer).toBeVisible({ timeout: 15000 });
        await expect(offer.getByText(OFFER, { exact: true })).toBeVisible();
        await expect(offerButton).toBeEnabled();
        await expect(card.locator('[data-test="api-key"]')).toBeVisible();
        await card.screenshot({
            path: testInfo.outputPath('firebase-offre.png'),
        });

        // 2. A file without a connection: the card says why.
        let chooser = page.waitForEvent('filechooser');
        await offerButton.click();
        await (await chooser).setFiles(without);
        await expect(
            card.getByText(NO_CONNECTION, { exact: true })
        ).toBeVisible({ timeout: 15000 });
        await expect(offer).toBeVisible();
        await card.screenshot({
            path: testInfo.outputPath('firebase-sans-connexion.png'),
        });

        // 3. A file with one: connected — the offer and its note go, the
        //    account shows, the focus on « Send now ».
        chooser = page.waitForEvent('filechooser');
        await offerButton.click();
        await (await chooser).setFiles(withConnection);
        await expect(offer).toHaveCount(0, { timeout: 15000 });
        await expect(card.getByText(NO_CONNECTION)).toHaveCount(0);
        await expect(card.locator('[data-test="email"]')).toContainText(
            'essai@example.test'
        );
        const sendNow = card.getByRole('button', {
            name: 'Send now',
            exact: true,
        });
        await expect(sendNow).toBeFocused();
        await card.screenshot({
            path: testInfo.outputPath('firebase-branche.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
