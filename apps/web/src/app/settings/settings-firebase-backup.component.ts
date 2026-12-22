import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    OnInit,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslateModule } from '@ngx-translate/core';
import type {
    ElectronBridgeApi,
    FirebaseBackupAnswer,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';

/** The error codes the card names; any other reads as « unknown ». */
const KNOWN_ERRORS = [
    'missing-fields',
    'wrong-credentials',
    'email-exists',
    'weak-password',
    'too-many-attempts',
    'not-configured',
    'sign-in-disabled',
    'offline',
    'timeout',
    'unreadable',
    'bad-params',
    'no-secure-storage',
    'busy',
    'denied',
    'quota',
    'server',
    'signed-out',
    'not-ready',
    'sending',
    'needs-sign-in',
    'needs-backup-key',
];

type Bridge = Required<
    Pick<
        ElectronBridgeApi,
        | 'firebaseBackupStatus'
        | 'firebaseBackupConnect'
        | 'firebaseBackupDisconnect'
        | 'firebaseBackupRestore'
        | 'firebaseBackupSendNow'
    >
> &
    Pick<ElectronBridgeApi, 'onFirebaseBackupStatus'>;

/** The PC app's bridge; `null` on the phone (no `window.electron`). */
function bridgeOf(): Bridge | null {
    const electron =
        typeof window === 'undefined' ? undefined : window.electron;
    if (
        !electron?.firebaseBackupStatus ||
        !electron.firebaseBackupConnect ||
        !electron.firebaseBackupDisconnect ||
        !electron.firebaseBackupRestore ||
        !electron.firebaseBackupSendNow
    )
        return null;
    return electron as Bridge;
}

/**
 * Settings → Backup: Hugo's Firebase backup (3R-FIREBASE), on the PC only.
 * Hugo, 30 Nov 2026 19:39: « Firebase, ça serait comme une backup ». Not
 * signed in: the project's web key, the database address, the e-mail and
 * the password. Signed in: the state in words, the last good send, « Envoyer
 * maintenant », « Restaurer » (confirmed), « Se déconnecter ». The password
 * only travels for the sign-in; the main process never gives it back.
 */
@Component({
    selector: 'app-settings-firebase-backup',
    templateUrl: './settings-firebase-backup.component.html',
    styles: `
        .firebase-backup__fields {
            display: grid;
            gap: 12px;
        }
        .firebase-backup__error {
            color: var(--mat-sys-error);
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DatePipe,
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        TranslateModule,
    ],
})
export class SettingsFirebaseBackupComponent implements OnInit {
    private readonly destroyRef = inject(DestroyRef);
    private readonly bridge = bridgeOf();

    readonly available = this.bridge !== null;
    readonly status = signal<FirebaseBackupStatus | null>(null);
    readonly apiKey = signal('');
    readonly databaseUrl = signal('');
    readonly email = signal('');
    readonly password = signal('');
    readonly busy = signal(false);
    /** The last command's error code; `null`: none. */
    readonly error = signal<string | null>(null);
    /** The last command's success, a translation key; `null`: none. */
    readonly done = signal<string | null>(null);
    readonly confirmingRestore = signal(false);

    /** The fields: not signed in, or the sign-in to do again. */
    readonly showFields = computed(() => {
        const status = this.status();
        return (
            status === null ||
            !status.configured ||
            status.state === 'needs-sign-in' ||
            status.state === 'needs-backup-key'
        );
    });

    /** A backup is set on this PC, even one to sign in again: it can go. */
    readonly canSignOut = computed(() => {
        const status = this.status();
        return status !== null && (status.configured || status.state !== 'off');
    });

    readonly stateKey = computed(() => {
        const status = this.status();
        if (status === null) return null;
        const base = 'SETTINGS.FIREBASE_BACKUP.';
        if (status.state === 'needs-sign-in')
            return `${base}STATE_NEEDS_SIGN_IN`;
        if (status.state === 'needs-backup-key')
            return `${base}STATE_NEEDS_KEY`;
        if (status.lastError === 'offline' || status.lastError === 'timeout')
            return `${base}STATE_OFFLINE`;
        if (status.state === 'sending') return `${base}STATE_SENDING`;
        if (status.state === 'restoring') return `${base}STATE_RESTORING`;
        if (status.state === 'ready') return `${base}STATE_READY`;
        return `${base}STATE_OFF`;
    });

    readonly errorKey = computed(() => {
        const code = this.error();
        if (code === null) return null;
        const name = KNOWN_ERRORS.indexOf(code) >= 0 ? code : 'unknown';
        return `SETTINGS.FIREBASE_BACKUP.ERROR_${name
            .toUpperCase()
            .replace(/-/g, '_')}`;
    });

    ngOnInit(): void {
        const bridge = this.bridge;
        if (bridge === null) return;
        const stop = bridge.onFirebaseBackupStatus?.((status) =>
            this.show(status)
        );
        if (stop) this.destroyRef.onDestroy(stop);
        void bridge.firebaseBackupStatus().then(
            (status) => this.show(status),
            () => this.error.set('unknown')
        );
    }

    connect(create: boolean): Promise<void> {
        return this.run(
            (bridge) =>
                bridge.firebaseBackupConnect({
                    apiKey: this.apiKey(),
                    databaseUrl: this.databaseUrl(),
                    email: this.email(),
                    password: this.password(),
                    create,
                }),
            'SETTINGS.FIREBASE_BACKUP.CONNECTED',
            // Signed in: the password leaves the page too.
            () => this.password.set('')
        );
    }

    disconnect(): Promise<void> {
        return this.run(
            (bridge) => bridge.firebaseBackupDisconnect(),
            'SETTINGS.FIREBASE_BACKUP.SIGNED_OUT'
        );
    }

    sendNow(): Promise<void> {
        return this.run(
            (bridge) => bridge.firebaseBackupSendNow(),
            'SETTINGS.FIREBASE_BACKUP.SENT'
        );
    }

    askRestore(): void {
        this.done.set(null);
        this.error.set(null);
        this.confirmingRestore.set(true);
    }

    cancelRestore(): void {
        this.confirmingRestore.set(false);
    }

    confirmRestore(): Promise<void> {
        this.confirmingRestore.set(false);
        return this.run(
            (bridge) => bridge.firebaseBackupRestore(),
            'SETTINGS.FIREBASE_BACKUP.RESTORED'
        );
    }

    typed(
        field: 'apiKey' | 'databaseUrl' | 'email' | 'password',
        event: Event
    ): void {
        const value = (event.target as HTMLInputElement | null)?.value ?? '';
        this[field].set(value);
    }

    private async run(
        command: (bridge: Bridge) => Promise<FirebaseBackupAnswer>,
        doneKey: string,
        onSuccess?: () => void
    ): Promise<void> {
        const bridge = this.bridge;
        if (bridge === null || this.busy()) return;
        this.busy.set(true);
        this.done.set(null);
        this.error.set(null);
        try {
            const answer = await command(bridge);
            this.show(answer.status);
            if (answer.ok) {
                onSuccess?.();
                this.done.set(doneKey);
            } else {
                this.error.set(answer.error ?? 'unknown');
            }
        } catch {
            this.error.set('unknown');
        } finally {
            this.busy.set(false);
        }
    }

    /** The status; the empty fields filled from it (never the password). */
    private show(status: FirebaseBackupStatus): void {
        this.status.set(status);
        if (!this.apiKey() && status.apiKey) this.apiKey.set(status.apiKey);
        if (!this.databaseUrl() && status.databaseUrl)
            this.databaseUrl.set(status.databaseUrl);
        if (!this.email() && status.email) this.email.set(status.email);
    }
}
