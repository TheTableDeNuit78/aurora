import { DatePipe } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    Injector,
    OnInit,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type {
    ElectronBridgeApi,
    FirebaseBackupAnswer,
    FirebaseBackupPasswordChange,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import {
    asChangeAnswer,
    SettingsFirebasePasswordComponent,
} from './settings-firebase-password.component';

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
    'restoring',
    'needs-sign-in',
    'needs-backup-key',
    // « Changer le mot de passe » (the box and asChangeAnswer).
    'same-password',
    'password-mismatch',
    'password-half',
    'password-wrong-credentials',
    'password-unreadable',
    'password-offline',
    'password-timeout',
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
    // Optional: an older main has no « Changer le mot de passe ».
    Pick<
        ElectronBridgeApi,
        'onFirebaseBackupStatus' | 'firebaseBackupChangePassword'
    >;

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
 * maintenant », « Restaurer depuis Firebase » (confirmed in the card), « Se
 * déconnecter » (red, confirmed in the app dialog). The password
 * only travels for the sign-in; the main process never gives it back.
 */
@Component({
    selector: 'app-settings-firebase-backup',
    templateUrl: './settings-firebase-backup.component.html',
    // C375 B (Hugo, 6 Dec 2026 at 23:34): one compact card, 760px at most
    // like mock-up B, so its buttons sit at the card's right, never at the
    // page's edge; they stay level with « À jour » and wrap under the whole
    // left column when the card is too narrow; the message wraps inside the
    // text.
    styles: `
        .setting-item.firebase-backup__card {
            grid-column: 1 / -1;
            max-width: 760px;
        }
        .firebase-backup__head {
            display: flex;
            flex-wrap: wrap;
            align-items: flex-start;
            gap: 12px 16px;
        }
        .firebase-backup__meta {
            flex: 1 1 12rem;
        }
        .firebase-backup__actions {
            flex: 0 1 auto;
            margin-left: auto;
        }
        .firebase-backup__message {
            margin-top: 8px;
            font-size: 13px;
            overflow-wrap: anywhere;
        }
        .firebase-backup__error {
            color: var(--mat-sys-error);
            scroll-margin: 96px 0 120px;
        }
        .firebase-backup__done {
            display: flex;
            align-items: center;
            gap: 6px;
            color: var(--app-success-color);
        }
        .firebase-backup__done mat-icon {
            flex: none;
            width: 16px;
            height: 16px;
            font-size: 16px;
        }
        .firebase-backup__fields {
            display: grid;
            gap: 12px;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DatePipe,
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        SettingsFirebasePasswordComponent,
        TranslateModule,
    ],
})
export class SettingsFirebaseBackupComponent implements OnInit {
    private readonly destroyRef = inject(DestroyRef);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly injector = inject(Injector);
    private readonly dialogs = inject(DialogService);
    private readonly translate = inject(TranslateService);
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
    /** The « Changer le mot de passe » box is open (closed: it forgets). */
    readonly changingPassword = signal(false);
    /**
     * The sign-out dialog is loading (its chunk loads on demand): « Se
     * déconnecter », « Envoyer maintenant » and « Restaurer depuis Firebase »
     * wait, a second click is dropped.
     */
    readonly askingSignOut = signal(false);
    /**
     * The element that takes the focus once the command ends (greyed
     * meanwhile): « Restaurer depuis Firebase » after « Annuler » or Échap
     * (the password if a status brings the fields meanwhile), the password
     * after a status closed the question; only if the focus fell on the
     * page meanwhile.
     */
    private focusWhenFree: 'restore' | 'password' | null = null;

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

    /**
     * « Changer le mot de passe »: a main that has it, a backup set on this
     * PC — « Mot de passe à retaper » too: it finishes a cut change.
     */
    readonly canChangePassword = computed(
        () =>
            this.bridge?.firebaseBackupChangePassword !== undefined &&
            this.status()?.configured === true
    );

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
        // The app's base did not open: the backup is set, not signed out.
        if (
            status.state === 'off' &&
            status.configured === true &&
            status.lastError === 'local'
        )
            return `${base}STATE_LOCAL`;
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

    /**
     * « Se déconnecter » wipes this PC's key: the app's dialog asks first,
     * its button red; « Annuler » does nothing. A second click before the
     * dialog shows, or while a command runs, is dropped; once shown, it
     * covers the page. Opening it closes the « Restaurer ? » question: one
     * question at a time.
     */
    async askSignOut(): Promise<void> {
        if (this.busy() || this.askingSignOut()) return;
        this.confirmingRestore.set(false);
        this.askingSignOut.set(true);
        const prefix = 'SETTINGS.FIREBASE_BACKUP.';
        try {
            await this.dialogs.openConfirmDialog({
                title: this.translate.instant(
                    `${prefix}SIGN_OUT_CONFIRM_TITLE`
                ),
                message: this.translate.instant(`${prefix}SIGN_OUT_CONFIRM`),
                confirmLabel: this.translate.instant(`${prefix}SIGN_OUT`),
                tone: 'destructive',
                onConfirm: () => void this.disconnect(),
            });
        } finally {
            this.askingSignOut.set(false);
        }
    }

    disconnect(): Promise<void> {
        return this.run(
            (bridge) => bridge.firebaseBackupDisconnect(),
            'SETTINGS.FIREBASE_BACKUP.SIGNED_OUT'
        );
    }

    /**
     * Dropped while the sign-out dialog loads (its button is greyed then
     * too): a send started then would still run once the dialog opens,
     * and run() would drop the confirmed sign-out. run() drops it during
     * a command.
     */
    sendNow(): Promise<void> {
        if (this.askingSignOut()) return Promise.resolve();
        return this.run(
            (bridge) => bridge.firebaseBackupSendNow(),
            'SETTINGS.FIREBASE_BACKUP.SENT'
        );
    }

    /**
     * The question opens with the focus on « Annuler »: a reflex Entrée
     * restores nothing. Dropped while a command runs or the sign-out dialog
     * loads (its button is greyed then too): one question at a time.
     */
    askRestore(): void {
        if (this.busy() || this.askingSignOut()) return;
        this.done.set(null);
        this.error.set(null);
        this.changingPassword.set(false);
        this.confirmingRestore.set(true);
        this.afterNextRenderOn('restore-no', (button) => button.focus());
    }

    /**
     * « Annuler » or Échap: the focus goes back to « Restaurer depuis
     * Firebase »; greyed during a command, it takes it once the command
     * ends, unless the focus went elsewhere meanwhile. A status that
     * brings the fields back (pushed, or the command's answer) hides
     * « Restaurer depuis Firebase »: that focus goes to the password, if
     * it fell on the page (see show()).
     */
    cancelRestore(): void {
        this.confirmingRestore.set(false);
        if (this.busy()) this.focusWhenFree = 'restore';
        else this.afterNextRenderOn('restore', (button) => button.focus());
    }

    confirmRestore(): Promise<void> {
        // A command runs (a send): the click is dropped, the question stays
        // open; « Restaurer » works again once it ends.
        if (this.busy()) return Promise.resolve();
        this.confirmingRestore.set(false);
        return this.run(
            (bridge) => bridge.firebaseBackupRestore(),
            'SETTINGS.FIREBASE_BACKUP.RESTORED'
        );
    }

    /**
     * « Changer le mot de passe » opens its box in the card (the cursor in
     * « Mot de passe actuel »), never with the « Restaurer ? » question;
     * dropped while a command runs or the sign-out dialog loads.
     */
    askChangePassword(): void {
        if (this.busy() || this.askingSignOut()) return;
        this.done.set(null);
        this.error.set(null);
        this.confirmingRestore.set(false);
        this.changingPassword.set(true);
    }

    /**
     * Closed by « Annuler », Échap (both greyed during a command) or a change
     * done: the focus back on « Changer le mot de passe », unless elsewhere.
     */
    cancelChangePassword(): void {
        this.changingPassword.set(false);
        this.focusUnlessElsewhere('change-password');
    }

    /**
     * The box's two passwords, straight to the main (never kept here);
     * changed, the box closes and forgets them; refused, it stays filled.
     */
    changePassword(input: FirebaseBackupPasswordChange): Promise<void> {
        const change = this.bridge?.firebaseBackupChangePassword;
        if (change === undefined) return Promise.resolve();
        return this.run(
            () => change(input).then(asChangeAnswer),
            'SETTINGS.FIREBASE_BACKUP.PASSWORD_CHANGED',
            () => this.cancelChangePassword()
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
            const focusTarget = this.focusWhenFree;
            this.focusWhenFree = null;
            // The focus first, the error last: the error stays in view.
            if (focusTarget !== null) this.focusUnlessElsewhere(focusTarget);
            if (this.error() !== null) this.revealError();
        }
    }

    /**
     * The fields open, the error sits at the card's top, far above « Se
     * connecter »: the page scrolls just enough to show it (nothing if it
     * shows). Signed in, it is by the button clicked: nothing.
     */
    private revealError(): void {
        if (!this.showFields()) return;
        this.afterNextRenderOn('error', (message) =>
            message.scrollIntoView({ block: 'nearest' })
        );
    }

    /**
     * After the next render, focus this component's `[data-test]` element
     * (in the card or the fields under it), only if the focus fell on the
     * page: never taken from elsewhere.
     */
    private focusUnlessElsewhere(dataTest: string): void {
        this.afterNextRenderOn(dataTest, (element) => {
            const active = element.ownerDocument.activeElement;
            if (active === null || active === element.ownerDocument.body)
                element.focus();
        });
    }

    /**
     * After the next render, `act` on this component's `[data-test]`
     * element (in the card or the fields under it), if it is there.
     */
    private afterNextRenderOn(
        dataTest: string,
        act: (element: HTMLElement) => void
    ): void {
        // The card gone (the page left during a command): nothing to show,
        // and Angular refuses a hook on a destroyed view.
        if (this.destroyRef.destroyed) return;
        afterNextRender(
            () => {
                const element =
                    this.host.nativeElement.querySelector<HTMLElement>(
                        `[data-test="${dataTest}"]`
                    );
                if (element !== null) act(element);
            },
            { injector: this.injector }
        );
    }

    /** The status; the empty fields filled from it (never the password). */
    private show(status: FirebaseBackupStatus): void {
        const questionWasOpen = this.confirmingRestore();
        this.status.set(status);
        // Signed out meanwhile: the box goes with its button.
        if (!this.canChangePassword()) this.changingPassword.set(false);
        // The fields back (signed out, or to sign in again): the question
        // goes, and never comes back by itself after the sign-in (the
        // template hides it with the fields too). Its focus goes to the
        // password, only if it fell on the page; greyed during a command,
        // the password takes it once the command ends.
        if (this.showFields()) {
            // « Restaurer depuis Firebase » waiting for the focus goes
            // with the fields too: the password takes its place.
            const focusOwed =
                questionWasOpen || this.focusWhenFree === 'restore';
            this.confirmingRestore.set(false);
            if (focusOwed) {
                if (this.busy()) this.focusWhenFree = 'password';
                else this.focusUnlessElsewhere('password');
            }
        }
        if (!this.apiKey() && status.apiKey) this.apiKey.set(status.apiKey);
        if (!this.databaseUrl() && status.databaseUrl)
            this.databaseUrl.set(status.databaseUrl);
        if (!this.email() && status.email) this.email.set(status.email);
    }
}
