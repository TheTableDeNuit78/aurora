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
    input,
    OnInit,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { PlaylistBackupImportSummary } from '@iptvnator/services/playlist-backup';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupPasswordChange,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    asChangeAnswer,
    SettingsFirebasePasswordComponent,
} from './settings-firebase-password.component';
import {
    type FirebaseForgottenStep,
    SettingsFirebaseForgottenComponent,
} from './settings-firebase-forgotten.component';
import {
    type FirebaseCardBridge,
    firebaseCardBridge,
} from './settings-firebase-backup.bridge';
import {
    CANCELLED_KEY,
    errorKeyOf,
    failedReasonKeyOf,
    importNoteKeyOf,
    stateKeyOf,
} from './settings-firebase-backup.words';
import { SettingsLastStatus } from './settings-last-status.service';

/**
 * Settings → Backup: Hugo's Firebase backup (3R-FIREBASE), on the PC only.
 * Hugo, 30 Nov 2026 19:39: « Firebase, ça serait comme une backup ». Not
 * signed in: the project's web key, the database address, the e-mail and
 * the password. Signed in: the state in words, the last good send, « Envoyer
 * maintenant », « Changer le mot de passe », « Se déconnecter » (red,
 * confirmed in the app dialog). No « Restaurer depuis Firebase » (C376 C,
 * Hugo, 6 Dec 2026 at 23:40): the main process reads Firebase back by itself.
 * The password only travels for the sign-in; the main process never gives
 * it back.
 * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (C549 A, Hugo, 15 Dec 2026 at 10:12;
 * #2322, 14 Dec at 13:28: « pas besoin de mettre la clé sur chaque
 * appareil. Pareil pour le compte Firebase »): on a PC not connected yet,
 * the card first offers the backup file of the other PC — its connection
 * and every setting come with it, nothing to type — and says why this PC is
 * still not connected after a file that could not do it.
 */
@Component({
    selector: 'app-settings-firebase-backup',
    templateUrl: './settings-firebase-backup.component.html',
    // C446 (a), Hugo, 9 Dec 2026 at 18:51: the app's form-field defaults,
    // per component like every other field (`ui:form-field-defaults`).
    providers: [provideFormFieldDefaults()],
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
        MatProgressSpinnerModule,
        SettingsFirebaseForgottenComponent,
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
    private readonly bridge = firebaseCardBridge();
    private readonly last = inject(SettingsLastStatus);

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
    /**
     * The box open in the card, « Changer le mot de passe » or « Mot de passe
     * oublié ? » (closed: it forgets what was typed).
     */
    readonly passwordBox = signal<'change' | 'forgotten' | null>(null);
    /**
     * The sign-out dialog is loading (its chunk loads on demand): the
     * card's buttons wait, a second click is dropped.
     */
    readonly askingSignOut = signal(false);
    /** « Envoyer maintenant » waits for its answer. */
    readonly sendingNow = signal(false);
    /** « Annuler » asked, its answer not back: a 2nd click is dropped. */
    readonly cancelling = signal(false);
    /**
     * The error shown is « Envoyer maintenant »'s: the next send that goes
     * through takes it away. « Pas de connexion » stayed in red under
     * « À jour » once the app had sent everything by itself.
     */
    private sendRefused = false;

    /**
     * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1: the file import of the section above
     * — greyed as its « Importer » (library not ready, a reset or another
     * backup command under way), busy while a file is restored, and the
     * summary of the last restore.
     */
    readonly importDisabled = input(false);
    readonly importing = input(false);
    readonly importSummary = input<PlaylistBackupImportSummary | null>(null);
    /** « Importer le fichier de sauvegarde »: the section's own import. */
    readonly importBackup = output<void>();
    /**
     * The summary whose note is over: the one known when this PC got
     * connected (by the file or the fields) — its note never comes back.
     */
    private readonly importNoteGone =
        signal<PlaylistBackupImportSummary | null>(null);
    /** The import was asked from this card: connected, the focus follows. */
    private importAsked = false;

    /**
     * A PC not connected yet — no Firebase setting at all, so `off` (one
     * waiting for its password is connected, its fields say what is
     * missing) — on a main that takes the file's connection.
     */
    readonly showImportOffer = computed(() => {
        const status = this.status();
        return (
            this.bridge?.firebaseBackupImportConnection !== undefined &&
            status !== null &&
            !status.configured &&
            status.state === 'off'
        );
    });

    /**
     * Why this PC is still not connected after the last restore: its file
     * had no connection, a broken one, or it could not be written here.
     * `restored` says nothing here: the status pushed shows the account.
     */
    readonly importNoteKey = computed(() => {
        const summary = this.importSummary();
        if (
            !this.showImportOffer() ||
            summary === null ||
            summary === this.importNoteGone()
        )
            return null;
        return importNoteKeyOf(summary.firebase);
    });

    /**
     * 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler » shows while a send goes
     * on — the click's, or the one the status says — on a main that has it.
     */
    readonly canCancelSend = computed(
        () =>
            this.bridge?.firebaseBackupCancelSend !== undefined &&
            (this.sendingNow() || this.status()?.state === 'sending')
    );

    /**
     * The fields: not signed in, or the sign-in to do again; not known yet,
     * none, unless it could not be read.
     */
    readonly showFields = computed(() => {
        const status = this.status();
        if (status === null) return this.error() !== null;
        return (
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

    readonly stateKey = computed(() => stateKeyOf(this.status()));

    /** Why the last automatic send failed, under the state that says so. */
    readonly failedReasonKey = computed(() => failedReasonKeyOf(this.status()));

    readonly errorKey = computed(() => errorKeyOf(this.error()));

    ngOnInit(): void {
        const bridge = this.bridge;
        if (bridge === null) return;
        const stop = bridge.onFirebaseBackupStatus?.((status) => {
            const lastSuccessAt = this.status()?.lastSuccessAt;
            this.show(status);
            // The app tried again by itself and it went through.
            if (this.sendRefused && status.lastSuccessAt !== lastSuccessAt)
                this.forgetAnswer();
        });
        if (stop) this.destroyRef.onDestroy(stop);
        if (this.last.backup) this.show(this.last.backup);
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
     * covers the page.
     */
    async askSignOut(): Promise<void> {
        if (this.busy() || this.askingSignOut()) return;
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
    async sendNow(): Promise<void> {
        if (this.askingSignOut() || this.busy()) return;
        this.sendingNow.set(true);
        try {
            await this.run(
                (bridge) => bridge.firebaseBackupSendNow(),
                'SETTINGS.FIREBASE_BACKUP.SENT'
            );
            this.sendRefused = this.error() !== null;
        } finally {
            this.sendingNow.set(false);
        }
        // 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: the send clicked found the
        // password changed on another PC: the cursor in « Mot de passe »,
        // for this click only (a status pushed never takes the focus).
        if (this.status()?.state === 'needs-backup-key')
            this.focusUnlessElsewhere('password');
    }

    /**
     * « Annuler » during the send (3R-FIREBASE-ANNULER-ENVOI-F5): asked
     * once; stopped, the card says « Envoi annulé » and the focus goes back
     * on « Envoyer maintenant » (unless elsewhere). Nothing was under way
     * any more: the send's own answer says how it ended.
     */
    async cancelSend(): Promise<void> {
        const cancel = this.bridge?.firebaseBackupCancelSend;
        if (cancel === undefined || this.cancelling()) return;
        this.cancelling.set(true);
        try {
            const answer = await cancel();
            if (!answer.ok) return;
            this.show(answer.status);
            this.error.set(null);
            this.done.set(CANCELLED_KEY);
            this.focusUnlessElsewhere('send-now');
        } catch {
            this.error.set('unknown');
        } finally {
            this.cancelling.set(false);
        }
    }

    /**
     * « Changer le mot de passe » (the cursor in « Mot de passe actuel ») or
     * « Mot de passe oublié ? » opens its box in the card, one at a time;
     * dropped while a command runs or the sign-out dialog loads.
     */
    askPassword(box: 'change' | 'forgotten'): void {
        if (this.busy() || this.askingSignOut()) return;
        this.forgetAnswer();
        this.passwordBox.set(box);
    }

    /**
     * « Changer le mot de passe » asked under this card (« Téléphone perdu ? »):
     * the cursor in the box, already open or not, which brings it into view.
     */
    leadToPassword(): void {
        this.askPassword('change');
        this.afterNextRenderOn('old-password', (field) => field.focus());
    }

    /**
     * Closed by « Annuler », Échap (both greyed during a command) or a change
     * done: the focus back on « Changer le mot de passe » — « Mot de passe
     * oublié ? » when the fields are back —, unless elsewhere.
     */
    closePasswordBox(): void {
        const forgotten = this.passwordBox() === 'forgotten';
        this.passwordBox.set(null);
        this.focusUnlessElsewhere(
            forgotten && this.showFields()
                ? 'forgot-password'
                : 'change-password'
        );
    }

    /** A step of « Mot de passe oublié ? »; its last one closes the box. */
    forgottenStep(step: FirebaseForgottenStep): Promise<void> {
        return this.run(step.command, step.done, () =>
            step.last
                ? this.closePasswordBox()
                : this.focusUnlessElsewhere('forgotten-password')
        );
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
            () => this.closePasswordBox()
        );
    }

    /**
     * « Importer le fichier de sauvegarde »: the section's import (its
     * file picker); dropped while greyed or a command of the card runs.
     */
    askImport(): void {
        if (this.importDisabled() || this.importing() || this.busy()) return;
        this.importAsked = true;
        this.importBackup.emit();
    }

    typed(
        field: 'apiKey' | 'databaseUrl' | 'email' | 'password',
        event: Event
    ): void {
        const value = (event.target as HTMLInputElement | null)?.value ?? '';
        this[field].set(value);
    }

    private async run(
        command: (bridge: FirebaseCardBridge) => Promise<FirebaseBackupAnswer>,
        doneKey: string,
        onSuccess?: () => void
    ): Promise<void> {
        const bridge = this.bridge;
        if (bridge === null || this.busy()) return;
        this.busy.set(true);
        this.forgetAnswer();
        try {
            const answer = await command(bridge);
            this.show(answer.status);
            if (answer.ok) {
                onSuccess?.();
                this.done.set(doneKey);
            } else if (answer.error === 'cancelled') {
                // « Annuler » stopped it: said, never as an error.
                this.done.set(CANCELLED_KEY);
            } else {
                this.error.set(answer.error ?? 'unknown');
            }
        } catch {
            this.error.set('unknown');
        } finally {
            this.busy.set(false);
            if (this.error() !== null) this.revealError();
        }
    }

    /** The last command's answer, good or bad, is over. */
    private forgetAnswer(): void {
        this.done.set(null);
        this.error.set(null);
        this.sendRefused = false;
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
     * page — or stayed on a button gone with the render: never taken from
     * elsewhere.
     */
    private focusUnlessElsewhere(dataTest: string): void {
        this.afterNextRenderOn(dataTest, (element) => {
            const active = element.ownerDocument.activeElement;
            if (
                active === null ||
                active === element.ownerDocument.body ||
                !active.isConnected
            )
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
        this.status.set(status);
        this.last.backup = status;
        if (status.configured) {
            // Connected: the last restore's note is over for good.
            this.importNoteGone.set(this.importSummary());
            // Connected by the file asked here: its button left with the
            // offer; the focus, if it fell on the page, on « Envoyer
            // maintenant ». A status pushed alone never takes it.
            if (this.importAsked) {
                this.importAsked = false;
                this.focusUnlessElsewhere('send-now');
            }
        }
        // Signed out meanwhile: the box goes with its button.
        if (!this.canChangePassword()) this.passwordBox.set(null);
        if (!this.apiKey() && status.apiKey) this.apiKey.set(status.apiKey);
        if (!this.databaseUrl() && status.databaseUrl)
            this.databaseUrl.set(status.databaseUrl);
        if (!this.email() && status.email) this.email.set(status.email);
    }
}
