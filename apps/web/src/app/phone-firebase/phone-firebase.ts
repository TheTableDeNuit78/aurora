/**
 * Hugo's Firebase backup read by the phone app itself (the mobile app, 4.2;
 * Hugo, 23 Dec 2026 at 03:22: « Je ne veux plus du tout que l'application
 * mobile passe par le PC. »): signed in, read whole, joined with what the
 * phone already holds, then taken back by the import a backup file goes
 * through. The phone writes nothing in Firebase.
 *
 * Loaded on demand by its card in Settings (`settings-firebase-phone`), and a
 * few seconds after each opening (4.65, `phone-heard-start`): scrypt and the
 * client never weigh on the launch.
 */
import { EnvironmentInjector, Injector } from '@angular/core';
import {
    PWA_CATALOG_RELOAD_GATE,
    untouched,
} from '@iptvnator/portal/xtream/data-access';
import { SettingsStore } from '@iptvnator/services';
import {
    BackupCryptoError,
    FirebaseBackupError,
    FirebaseRestClient,
    type FirebaseSession,
} from '@iptvnator/shared/firebase-backup';
import {
    phoneKeyFrom,
    phoneKeyText,
    readPhoneBackup,
    type PhoneBackup,
} from '@iptvnator/shared/firebase-backup/phone';
import {
    PLAYLIST_BACKUP_KIND,
    PLAYLIST_BACKUP_VERSION,
    type PlaylistBackupManifestV1,
} from '@iptvnator/shared/interfaces';
import { takeBackupLists } from '../backup-lists';
import { announceHostedMirrorWatched } from '../services/hosted-mirror-incoming.service';
import { exportAppBackup } from '../settings/backup-file-export';
import { restoreBackupText } from '../settings/backup-file-import';
import {
    forgetPhoneMemory,
    keepPhoneMemory,
    readPhoneMemory,
} from './phone-backup-memory';
import { phoneAccountsAndPins } from './phone-backup-pins';
import { phoneSettings } from './phone-backup-settings';
import { forgetHeardPlaces, rememberHeardPlaces } from './phone-heard-places';

/** A whole branch in one answer, on a slow mobile network. */
const READ_TIMEOUT_MS = 60_000;

/** Where the backup is. */
export interface PhoneFirebaseAddress {
    readonly apiKey: string;
    readonly databaseUrl: string;
}

export interface PhoneFirebaseSignIn extends PhoneFirebaseAddress {
    readonly email: string;
    readonly password: string;
}

/** All « Relire » needs, and nothing but texts: the vault keeps it (4.3). */
export interface PhoneFirebaseConnection {
    readonly session: FirebaseSession;
    /** The backup's key (`phoneKeyText`). */
    readonly key: string;
}

export type PhoneFirebaseOutcome =
    /** Something new is in the app. */
    | 'taken'
    /** The app already held it all. */
    | 'same'
    /** Read, but an account, or a damaged place, stayed behind. */
    | 'partly';

export type PhoneFirebaseAnswer =
    | {
          readonly ok: true;
          readonly outcome: PhoneFirebaseOutcome;
          readonly connection: PhoneFirebaseConnection;
      }
    /**
     * A code the Firebase cards name (`KNOWN_ERRORS`), or `no-backup`; or
     * `not-taken`: read, then `mayTake` said no.
     */
    | { readonly ok: false; readonly error: string };

/** Asked once the backup is here, right before the app takes it. */
export type MayTake = () => Promise<boolean>;

/**
 * Nothing plays, and no finger on the page: what the app holds is replaced by
 * what it takes, so a favourite added at that very moment would be lost.
 */
export const quietMoment = (injector: Injector): Promise<void> =>
    untouched(injector.get(PWA_CATALOG_RELOAD_GATE));

/** The first reading: the password opens the account, then the backup. */
export function connectPhoneFirebase(
    injector: Injector,
    { email, password, ...project }: PhoneFirebaseSignIn
): Promise<PhoneFirebaseAnswer> {
    return answered(async () => {
        const client = clientOf(project);
        const session = await client.signIn(email, password);
        return readInto(injector, client, session, password);
    });
}

export function rereadPhoneFirebase(
    injector: Injector,
    project: PhoneFirebaseAddress,
    { session, key }: PhoneFirebaseConnection,
    mayTake?: MayTake
): Promise<PhoneFirebaseAnswer> {
    return answered(async () => {
        const client = clientOf(project);
        return readInto(
            injector,
            client,
            await client.fresh(session),
            await phoneKeyFrom(key),
            mayTake
        );
    });
}

const clientOf = ({
    apiKey,
    databaseUrl,
}: PhoneFirebaseAddress): FirebaseRestClient =>
    new FirebaseRestClient(
        { apiKey, databaseUrl },
        { timeoutMs: READ_TIMEOUT_MS }
    );

/** « Se déconnecter »: what the app took from the backup stays in it. */
export function forgetPhoneFirebase({
    session,
}: PhoneFirebaseConnection): void {
    forgetPhoneMemory(localStorage, session.uid);
    forgetHeardPlaces(session.uid);
}

async function readInto(
    injector: Injector,
    client: FirebaseRestClient,
    session: FirebaseSession,
    opener: string | CryptoKey,
    mayTake?: MayTake
): Promise<PhoneFirebaseAnswer> {
    const backup = await readPhoneBackup(client, session, opener);
    if (backup === null) return { ok: false, error: 'no-backup' };
    if (mayTake && !(await mayTake())) return { ok: false, error: 'not-taken' };
    const outcome = await takeBackup(injector, backup, session.uid);
    return {
        ok: true,
        outcome,
        connection: { session, key: await phoneKeyText(backup.key) },
    };
}

async function takeBackup(
    injector: Injector,
    backup: PhoneBackup,
    uid: string
): Promise<PhoneFirebaseOutcome> {
    const before = readPhoneMemory(localStorage, uid);
    const here = await exportAppBackup(injector.get(EnvironmentInjector));
    const accounts = await phoneAccountsAndPins(
        backup,
        here.manifest.playlists,
        before.accounts
    );
    const settings = phoneSettings(
        backup.settings,
        injector.get(SettingsStore).getSettings(),
        before.settings
    );
    const changes = accounts.entries.length > 0 || settings.settings !== null;
    let failed = 0;
    if (changes) {
        const manifest: PlaylistBackupManifestV1 = {
            kind: PLAYLIST_BACKUP_KIND,
            version: PLAYLIST_BACKUP_VERSION,
            exportedAt: new Date().toISOString(),
            includeSecrets: true,
            ...(settings.settings === null
                ? {}
                : { settings: settings.settings }),
            playlists: accounts.entries,
        };
        const { summary } = await restoreBackupText(
            injector,
            JSON.stringify(manifest),
            { inPlace: true }
        );
        failed = summary.failed;
        // The open pages show it at once, as on the PC when the other PC's
        // changes come (`firebase-applied-refresh`).
        announceHostedMirrorWatched({
            favorites: true,
            history: true,
            positions: true,
        });
    }
    takeBackupLists({ storage: localStorage, window }, settings.lists);
    // One account refused: the next reading starts again from the memory of
    // before, or it would take what is missing for a title taken off here.
    if (failed === 0) {
        keepPhoneMemory(localStorage, uid, {
            accounts: accounts.seen,
            settings: settings.seen,
        });
        await rememberHeardPlaces(uid, backup.accounts);
    }
    if (failed > 0 || backup.damaged > 0) return 'partly';
    return changes ? 'taken' : 'same';
}

/** Every failure by its code: never an address, a key or a password. */
async function answered(
    run: () => Promise<PhoneFirebaseAnswer>
): Promise<PhoneFirebaseAnswer> {
    try {
        return await run();
    } catch (error) {
        const known =
            error instanceof FirebaseBackupError ||
            error instanceof BackupCryptoError;
        return { ok: false, error: known ? error.code : 'unknown' };
    }
}
