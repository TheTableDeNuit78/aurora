import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    FIREBASE_BACKUP_STATUS,
    FIREBASE_BACKUP_STATUS_CHANGED,
    HOSTED_SERVER_CONTROL,
    type FirebaseBackupFileConnection,
    type FirebaseBackupStatus,
    type PlaylistBackupManifestV1,
} from '@iptvnator/shared/interfaces';
import {
    closeElectronApp,
    expect,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
} from './electron-test-fixtures';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';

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
 *
 * Idea 166 (Hugo, 22 Dec 2026 at 17:40): the account asks for its password
 * again, and the backup stops. Another page says it: a dot on Settings, which
 * leads to the card, and one message. jest holds its rules
 * (`firebase-restore-reload.spec.ts`); here, the real bridge and the screen.
 *
 * 5-REGLAGES-SAUVEGARDE-ET-TELEPHONE-VIDES-D-ABORD-F3: left and opened again,
 * the backup's page and the phone's are on what they said last before the
 * main process has answered: no sign-in field once connected, no empty page.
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
    test.setTimeout(120_000);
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
    const app = await launchElectronWithChannelHolds(dataDir, [
        FIREBASE_BACKUP_STATUS,
        HOSTED_SERVER_CONTROL,
    ]);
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

        // 4. Idea 166, in French and on another page: the state the engine
        //    pushes when its password is asked for again.
        await openSettingsSection(page, 'general');
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await saveSettings(page);
        // The « saved » toast goes first: the stop's message takes its place.
        const toast = page.locator('mat-snack-bar-container');
        await expect(toast).toHaveCount(0, { timeout: 10_000 });

        // 4a. Both pages opened again, the main process not heard yet. Both
        //     pictures first: the code before them shows the fields, then
        //     nothing.
        await expect(card).toHaveCount(0);
        const backupAsked = await holdIpcChannel(app, FIREBASE_BACKUP_STATUS);
        const serverAsked = await holdIpcChannel(app, HOSTED_SERVER_CONTROL);
        await openSettingsSection(page, 'backup');
        await backupAsked.waitUntilHeld();
        await page.screenshot({
            path: testInfo.outputPath('sauvegarde-avant-la-reponse.png'),
        });
        const account = await card.locator('[data-test="email"]').count();
        const fields = await card.locator('[data-test="password"]').count();
        await openSettingsSection(page, 'server');
        await serverAsked.waitUntilHeld();
        await page.screenshot({
            path: testInfo.outputPath('telephone-avant-la-reponse.png'),
        });
        const server = await page.getByTestId('hosted-server-status').count();
        await backupAsked.release();
        await serverAsked.release();
        expect({ account, fields, server }).toEqual({
            account: 1,
            fields: 0,
            server: 1,
        });

        await page.getByTestId('bar-tab-downloads').click();
        await page.waitForURL(/\/workspace\/downloads/);
        await page.mouse.move(1, 1);
        const wheel = page.getByTestId('bar-settings');
        const dot = page.getByTestId('bar-settings-dot');
        const stopped: FirebaseBackupStatus = {
            configured: true,
            state: 'needs-sign-in',
            lastSuccessAt: null,
            lastError: null,
            apiKey: 'AIza-e2e',
            databaseUrl: 'http://127.0.0.1:9',
            email: 'essai@example.test',
        };
        // Pushed again until the page listens, 10 s after its launch.
        const said = await expect
            .poll(
                async () => {
                    await app.electronApp.evaluate(
                        ({ BrowserWindow }, { channel, status }) => {
                            for (const window of BrowserWindow.getAllWindows())
                                window.webContents.send(channel, status);
                        },
                        {
                            channel: FIREBASE_BACKUP_STATUS_CHANGED,
                            status: stopped,
                        }
                    );
                    return (await dot.count()) + (await toast.count());
                },
                { timeout: 20_000 }
            )
            .toBe(2)
            .then(
                () => true,
                () => false
            );
        // The picture first: the code before it shows a plain wheel here.
        const pictures = process.env['CAPTURE_DIR'];
        if (pictures) {
            const tag = process.env['CAPTURE_TAG'] ?? 'apres';
            await page.screenshot({
                path: join(pictures, `IDEE-166-sauvegarde-arretee-${tag}.png`),
            });
        }
        expect(said, 'the stopped backup is said').toBe(true);
        await expect(toast).toContainText(
            "Ta sauvegarde Firebase s'est arrêtée : elle attend ton mot de passe."
        );
        await expect(wheel).toHaveAccessibleName(
            'Réglages : ta sauvegarde Firebase est arrêtée'
        );

        // The wheel leads to the card, which ends the message, not the dot.
        await wheel.click();
        await page.waitForURL(/\/workspace\/settings\/backup$/);
        await expect(card).toBeVisible();
        await expect(toast).toHaveCount(0);
        await expect(dot).toBeVisible();

        // 5. « Téléphone perdu ? » (the mobile app, 5.3), under that card,
        //    opened. The picture first, at the page's end: the code before it
        //    goes from the card straight to « Réinitialiser ».
        const show = page.getByRole('button', {
            name: 'Voir quoi faire',
            exact: true,
        });
        const offered = (await show.count()) === 1;
        if (offered) {
            await show.click();
            // The whole card: its title and its four steps, the last one
            // drawn before the card is brought up.
            await expect(
                page.getByRole('link', { name: 'Ouvrir Comptes' })
            ).toBeVisible();
            await page
                .locator('#lost-phone')
                .evaluate((card) => card.scrollIntoView({ block: 'end' }));
        } else {
            await page
                .locator('[data-setting-id="remove-all-playlists"]')
                .scrollIntoViewIfNeeded();
        }
        if (pictures) {
            const tag = process.env['CAPTURE_TAG'] ?? 'apres';
            await page.screenshot({
                path: join(pictures, `5-3-telephone-perdu-${tag}.png`),
            });
        }
        expect(offered, 'what to do once the phone is lost').toBe(true);
        await page.getByRole('link', { name: 'Ouvrir Comptes' }).click();
        await page.waitForURL(/\/workspace\/sources/);
    } finally {
        await closeElectronApp(app);
    }
});
