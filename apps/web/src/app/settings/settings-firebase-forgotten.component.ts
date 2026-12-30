import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslateModule } from '@ngx-translate/core';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import type { FirebaseCardBridge } from './settings-firebase-backup.bridge';

/** What the card runs for the box, as any of its commands. */
export interface FirebaseForgottenStep {
    readonly command: (
        bridge: FirebaseCardBridge
    ) => Promise<FirebaseBackupAnswer>;
    /** What it says once done, a translation key. */
    readonly done: string;
    /** The backup is open again: the box closes. */
    readonly last: boolean;
}

type Words = Readonly<Record<string, string>>;

/** The main's refusals of the e-mail, in this box's words. */
const MAIL_WORDS: Words = {
    'needs-backup-key': 'forgot-no-key',
    unreadable: 'forgot-no-key',
    'wrong-credentials': 'forgot-email',
    offline: 'forgot-no-answer',
    timeout: 'forgot-no-answer',
};

/** The main's refusals of the new password. */
const PASSWORD_WORDS: Words = {
    unreadable: 'forgot-no-key',
    'wrong-credentials': 'forgot-not-yet',
};

/** An answer whose code has words here takes them; the rest stays. */
function said(
    answer: FirebaseBackupAnswer,
    words: Words
): FirebaseBackupAnswer {
    const word = answer.error === null ? undefined : words[answer.error];
    return word === undefined ? answer : { ...answer, error: word };
}

/**
 * « Mot de passe oublié ? » of the Firebase backup (Hugo, 29 Dec 2026 at
 * 15:47: « ajoute un bouton mdp oublie »): (1) Firebase's e-mail, whose link
 * opens the page where the new password is chosen; (2) that password, typed
 * here: a sign-in, after which the main seals everything again with the key
 * this PC kept (`backup-password-forgotten.ts`). Both steps always show: the
 * box closed or the app restarted between the two, the second one still
 * works. The password lives here only and goes with the box.
 */
@Component({
    selector: 'app-settings-firebase-forgotten',
    templateUrl: './settings-firebase-forgotten.component.html',
    // C446 (a), Hugo, 9 Dec 2026 at 18:51: the app's form-field defaults,
    // per component like every other field (`ui:form-field-defaults`).
    providers: [provideFormFieldDefaults()],
    styles: `
        .firebase-forgotten__text {
            margin: 0;
            color: var(--settings-muted);
            font-size: 13px;
            line-height: 1.5;
            overflow-wrap: anywhere;
        }
    `,
    host: {
        class: 'setting-item__sub firebase-backup__fields',
        role: 'group',
        'aria-labelledby': 'firebase-forgotten-help',
        'data-test': 'password-forgotten',
        '(keydown.escape)': 'escape($event)',
    },
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButtonModule,
        MatFormFieldModule,
        MatInputModule,
        TranslateModule,
    ],
})
export class SettingsFirebaseForgottenComponent {
    /** The backup set on this PC: its project and its address. */
    readonly status = input.required<FirebaseBackupStatus>();
    /** The card runs a command: the field and the buttons wait. */
    readonly busy = input(false);
    readonly step = output<FirebaseForgottenStep>();
    /** Refused here, nothing sent: the card says why. */
    readonly refused = output<'missing-fields' | 'weak-password'>();
    readonly cancelled = output<void>();

    readonly password = signal('');

    private readonly sendButton = viewChild.required('sendButton', {
        read: ElementRef<HTMLButtonElement>,
    });

    constructor() {
        // Opened: the focus on the first step.
        afterNextRender(() => this.sendButton().nativeElement.focus());
    }

    typed(event: Event): void {
        this.password.set(
            (event.target as HTMLInputElement | null)?.value ?? ''
        );
    }

    /** (1) « Recevoir l'e-mail ». */
    askMail(): void {
        this.step.emit({
            command: async (bridge) => {
                const ask = bridge.firebaseBackupForgotPassword;
                if (ask === undefined) throw new Error('no such command');
                return said(await ask(), MAIL_WORDS);
            },
            done: 'SETTINGS.FIREBASE_BACKUP.FORGOT_MAIL_SENT',
            last: false,
        });
    }

    /** (2) « Valider »: signed in again with the password chosen there. */
    confirm(): void {
        const password = this.password();
        if (!password) return this.refused.emit('missing-fields');
        // Firebase's own minimum, as « Changer le mot de passe ».
        if (password.length < 6) return this.refused.emit('weak-password');
        const { apiKey, databaseUrl, email } = this.status();
        this.step.emit({
            command: async (bridge) =>
                said(
                    await bridge.firebaseBackupConnect({
                        apiKey: apiKey ?? '',
                        databaseUrl: databaseUrl ?? '',
                        email: email ?? '',
                        password,
                        create: false,
                    }),
                    PASSWORD_WORDS
                ),
            done: 'SETTINGS.FIREBASE_BACKUP.FORGOT_DONE',
            last: true,
        });
    }

    /** Échap = « Annuler », greyed too while the main works. */
    escape(event: Event): void {
        event.preventDefault();
        if (!this.busy()) this.cancelled.emit();
    }
}
