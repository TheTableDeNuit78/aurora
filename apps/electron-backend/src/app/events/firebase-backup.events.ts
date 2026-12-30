/**
 * Hugo's Firebase backup in the app (3R-FIREBASE): the one service of the
 * app, its IPC commands for Settings → Backup, its status pushed to every
 * window, its start after the first screen and its last send at the quit.
 *
 * Hugo, 30 Nov 2026 19:39: « s'il n'y a pas de connexion, tout se fait, tout
 * se garde sur l'ordinateur, puis après ils sont envoyés à Firebase »; 20:04:
 * « il ne faudrait vraiment pas créer d'erreur et rien oublier ».
 *
 * Outside Electron (the startup's tests), `ipcMain` and `safeStorage` are
 * missing: nothing is registered, nothing starts, nothing throws.
 */
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, net, safeStorage } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    HEARD_FRENCH_CHANGED_EVENT,
    type FirebaseBackupAnswer,
    type FirebaseBackupPasswordChange,
    type FirebaseBackupSignIn,
    type FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    FIREBASE_BACKUP_APP_SETTINGS,
    FIREBASE_BACKUP_APPLIED,
    FIREBASE_BACKUP_CANCEL_SEND,
    FIREBASE_BACKUP_CHANGE_PASSWORD,
    FIREBASE_BACKUP_CONNECT,
    FIREBASE_BACKUP_DISCONNECT,
    FIREBASE_BACKUP_EXPORT_CONNECTION,
    FIREBASE_BACKUP_FORGOT_PASSWORD,
    FIREBASE_BACKUP_IMPORT_CONNECTION,
    FIREBASE_BACKUP_READ_SETTINGS,
    FIREBASE_BACKUP_SEND_NOW,
    FIREBASE_BACKUP_SETTINGS_RESTORED,
    FIREBASE_BACKUP_STATUS,
    FIREBASE_BACKUP_STATUS_CHANGED,
} from '@iptvnator/shared/interfaces/ipc-commands';
import { getDatabase } from '../database/connection';
import {
    onAccountsRemoved,
    onCatalogImported,
    signalCatalogChanged,
} from '../services/catalog-imported-signal';
import { databaseWorkerClient } from '../services/database-worker-client';
import { askAWorkerOfItsOwn } from '../services/database-worker-of-its-own';
import { backupBaseOfDrizzle } from '../services/firebase-backup/backup-base';
import { BackupConfigStore } from '../services/firebase-backup/backup-config';
import { FirebaseBackupServiceWithFile } from '../services/firebase-backup/backup-connection-file';
import {
    keepAppSettingsAtStart,
    keepAppSettingsForBackup,
    readKeptAppSettings,
} from '../services/firebase-backup/backup-settings-mirror';
import { FirebaseRestClient } from '../services/firebase-backup/firebase-rest-client';
import { FirebaseStreamClient } from '../services/firebase-backup/firebase-stream-client';
import { pcLive } from '../services/pc-live';

/** The backup's settings, in the app's own data folder. */
export const FIREBASE_BACKUP_FILE = 'firebase-backup.json';

let service: FirebaseBackupServiceWithFile | null = null;
let registered = false;
/** The signals of an account saved or deleted, listened to once. */
let listening = false;
/** The quit's last send, while it runs (`withFirebaseBackupBeforeQuit`). */
let quitSend: Promise<void> | null = null;
/** The app's teardown began: the backup never starts again. */
let shuttingDown = false;

const OFF: FirebaseBackupStatus = {
    configured: false,
    state: 'off',
    lastSuccessAt: null,
    lastError: null,
    apiKey: null,
    databaseUrl: null,
    email: null,
};

function inElectron(): boolean {
    return Boolean(ipcMain) && Boolean(safeStorage);
}

/** Never a token, a key or a password: the error's name and code only. */
function log(message: string, error?: unknown): void {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
    const name = error instanceof Error ? error.name : '';
    console.warn(`[firebase-backup] ${message}`, name, code);
}

function sendToWindows(channel: string, payload: unknown): void {
    for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.isDestroyed()) continue;
        window.webContents.send(channel, payload);
    }
}

function publishStatus(status: FirebaseBackupStatus): void {
    sendToWindows(FIREBASE_BACKUP_STATUS_CHANGED, status);
}

/**
 * 3R-FIREBASE-TOUT-PETIT: settings a read-back wrote, to every window; one
 * with settings of its own keeps them (T3, `settings-store.service.ts`).
 */
function publishSettings(settings: Record<string, unknown>): void {
    sendToWindows(FIREBASE_BACKUP_SETTINGS_RESTORED, settings);
}

/**
 * 3R-ECOUTE-TOUT: titles heard a read-back wrote (a new PC) — the worker's
 * filter reads them again, then every window its lists, as after a
 * listening batch; also for categories hidden or shown again elsewhere
 * (3R-FIREBASE-CATEGORIES-2-RELANCES, `backup-base.ts`). Never throws: at
 * worst they show at the next start.
 */
function publishHeard(): void {
    databaseWorkerClient
        .request<boolean>('DB_RELOAD_HEARD_FRENCH', {})
        .then(() => sendToWindows(HEARD_FRENCH_CHANGED_EVENT, undefined))
        .catch((error: unknown) =>
            log('the titles heard read back are shown at the next start', error)
        );
}

/**
 * 3R-FIREBASE-PAGE-PREVENUE: the kinds an apply wrote (another PC's change
 * heard live, a read-back), sorted, to every window: each reads again what
 * it shows of them (`firebase-applied-refresh.ts`). Categories hidden or
 * shown again on another PC: the phone's copy follows too, as after a change
 * made here (3R-TEL-CATEGORIES-FIREBASE-VERS-TEL-F5) — only then, the titles
 * heard arrive all the time and would rebuild it each time.
 */
function publishApplied(kinds: ReadonlySet<string>): void {
    sendToWindows(FIREBASE_BACKUP_APPLIED, [...kinds].sort());
    if (kinds.has('category')) signalCatalogChanged();
}

/** The app's one service; `null` outside Electron. */
function backupService(): FirebaseBackupServiceWithFile | null {
    if (service !== null) return service;
    if (!inElectron()) return null;
    service = new FirebaseBackupServiceWithFile({
        store: new BackupConfigStore({
            filePath: join(getIptvnatorDataRoot(), FIREBASE_BACKUP_FILE),
            box: safeStorage,
        }),
        createClient: (project) => new FirebaseRestClient(project),
        base: async () =>
            backupBaseOfDrizzle(
                await getDatabase(),
                publishSettings,
                publishHeard,
                publishApplied,
                // 100,730 titles: no window answered meanwhile (8 s a week).
                (request) => askAWorkerOfItsOwn('DB_READ_BACK_HEARD', request)
            ),
        publish: publishStatus,
        log,
        // 3R-FIREBASE-HORS-LIGNE-ETAT: « Hors ligne » within 5 s of the
        // network lost; back, what waited leaves at once.
        isOnline: () => net.isOnline(),
        // 3R-FIREBASE-ECOUTE-DIRECT: while ready and online, what another PC
        // changes is heard at once (one stream per branch), not at the next
        // start only.
        runner: {
            createListenClient: (project) => new FirebaseStreamClient(project),
            // The mobile app, 5.1: and what each of his devices plays now.
            live: pcLive.port,
        },
    });
    // 3R-FIREBASE-RELIRE-COMPTE-NEUF: an account added has its branches read
    // once its catalog is saved; one deleted is forgotten. Once: they go to
    // the service of the moment.
    if (!listening) {
        listening = true;
        onCatalogImported(() => service?.catalogImported());
        onAccountsRemoved(() => service?.accountsRemoved());
    }
    return service;
}

/**
 * 3R-FIREBASE-PAS-CONNECTE-COINCE (Hugo, 7 Dec 2026: « je ouvre Aura ou je
 * la rouvre. Je vais dans réglages, sauvegarde […] je vois pas connecté […]
 * ça reste pas connecté jusqu'à ce que je relance l'application »; his
 * capture: « Pas connecté » over « Connecté », « Dernier envoi » and no
 * error — the backup stopped by a quit). The quit stops the backup after its
 * last send; Aurora opened again meanwhile goes to this same process (one
 * instance), whose quit then does not end: its window had no backup until
 * the next start. A window opened after that stop, the teardown not begun,
 * starts a new service, once the last send is over. Nothing lost: the
 * queue stays on the disk.
 */
function startAgainAfterUnfinishedQuit(): void {
    if (shuttingDown) return;
    void (quitSend ?? Promise.resolve()).then(() => {
        if (shuttingDown || service === null || !service.isStopped()) return;
        service = null;
        quitSend = null;
        startFirebaseBackup();
    });
}

function offAnswer(): FirebaseBackupAnswer {
    return { ok: false, error: 'not-configured', status: OFF };
}

/** The IPC commands of Settings → Backup; once. */
export function registerFirebaseBackupEvents(): void {
    if (registered || !inElectron()) return;
    registered = true;
    ipcMain.handle(
        FIREBASE_BACKUP_STATUS,
        () => backupService()?.status() ?? OFF
    );
    ipcMain.handle(
        FIREBASE_BACKUP_CONNECT,
        (_event, input: FirebaseBackupSignIn) =>
            backupService()?.connect(input) ?? offAnswer()
    );
    ipcMain.handle(
        FIREBASE_BACKUP_DISCONNECT,
        () => backupService()?.disconnect() ?? offAnswer()
    );
    // No « restore » command any more (3R-FIREBASE-RESTAURER-COMMANDE-
    // RETIREE, Hugo, 8 Dec 2026): the page lost its button (C376 C), the
    // other PCs are heard live and every start reads the backup first.
    ipcMain.handle(
        FIREBASE_BACKUP_SEND_NOW,
        () => backupService()?.sendNow() ?? offAnswer()
    );
    // 3R-FIREBASE-ANNULER-ENVOI-F5 (Hugo, 8 Dec 2026: « impossible
    // d'annuler pendant l'envoie »): « Annuler » stops the send under way,
    // on a command of its own — never a send by mistake.
    ipcMain.handle(
        FIREBASE_BACKUP_CANCEL_SEND,
        () => backupService()?.cancelSend() ?? offAnswer()
    );
    // 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe ».
    ipcMain.handle(
        FIREBASE_BACKUP_CHANGE_PASSWORD,
        (_event, input: FirebaseBackupPasswordChange) =>
            backupService()?.changePassword(input) ?? offAnswer()
    );
    ipcMain.handle(
        FIREBASE_BACKUP_FORGOT_PASSWORD,
        () => backupService()?.forgotPassword() ?? offAnswer()
    );
    // 3R-FIREBASE-TOUT-PETIT: kept even with no backup yet, so one
    // connected later finds them; never an error back to the window. At the
    // window's start (C426 B), the shared settings the base read back from
    // the other PC meanwhile, for the window to take.
    ipcMain.handle(
        FIREBASE_BACKUP_APP_SETTINGS,
        async (_event, settings: unknown, atStart?: unknown) => {
            const deps = { database: getDatabase, log };
            if (atStart === true) return keepAppSettingsAtStart(deps, settings);
            await keepAppSettingsForBackup(deps, settings);
            return undefined;
        }
    );
    ipcMain.handle(FIREBASE_BACKUP_READ_SETTINGS, () =>
        readKeptAppSettings({ database: getDatabase, log })
    );
    // 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b): the connection in the file.
    ipcMain.handle(
        FIREBASE_BACKUP_EXPORT_CONNECTION,
        () => backupService()?.exportConnection() ?? null
    );
    ipcMain.handle(
        FIREBASE_BACKUP_IMPORT_CONNECTION,
        (_event, connection: unknown) =>
            backupService()?.importConnection(connection) ?? 'failed'
    );
    app?.on?.('browser-window-created', startAgainAfterUnfinishedQuit);
}

/**
 * The end of the startup (after the first screen and the base): the engine
 * when a backup is configured; otherwise nothing runs, nothing is asked of
 * the network. Never throws, never waits.
 */
export function startFirebaseBackup(): void {
    try {
        void backupService()
            ?.start()
            .catch((error: unknown) => log('the backup did not start', error));
    } catch (error) {
        log('the backup did not start', error);
    }
}

/**
 * The quit: the other waits (`local`) unchanged, plus the backup's last
 * send after them, 5 s at most from now. `local` itself when no backup
 * runs.
 */
export function withFirebaseBackupBeforeQuit(
    local: Promise<void> | null
): Promise<void> | null {
    let backup: Promise<void> | null = null;
    try {
        backup = service?.flushBeforeQuit(local) ?? null;
    } catch (error) {
        log('the last send could not start', error);
    }
    quitSend = backup;
    if (backup === null) return local;
    // The mobile app, 5.1: his phone knows the film closed with Aurora.
    return Promise.all([local, backup, pcLive.leave()]).then(() => undefined);
}

/** The service stopped for good (the queue stays on the disk). */
export function stopFirebaseBackup(): void {
    shuttingDown = true;
    service?.stop();
}
