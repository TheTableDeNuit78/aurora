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
    FirebaseBackupPasswordChange,
} from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';

/** What the box refuses itself, before anything is sent. */
export type FirebasePasswordRefusal =
    'missing-fields' | 'weak-password' | 'password-mismatch' | 'same-password';

/** The main's refusals that come before any write: nothing changed. */
const BEFORE_ANY_WRITE = [
    'wrong-credentials',
    'unreadable',
    'offline',
    'timeout',
];

/**
 * The main's answer to « Changer le mot de passe », in the card's words: a
 * refusal that came before any write reads `password-<code>` (its text says
 * « rien n'a changé »); any other code, `ok` and the status stay as they are.
 */
export function asChangeAnswer(
    answer: FirebaseBackupAnswer
): FirebaseBackupAnswer {
    const code = answer.error;
    if (code === null || BEFORE_ANY_WRITE.indexOf(code) < 0) return answer;
    return { ...answer, error: `password-${code}` };
}

/**
 * « Changer le mot de passe » of the Firebase backup
 * (3R-FIREBASE-CHANGER-MDP, Hugo, 6 Dec 2026 at 23:31, C373 C): the current
 * password, the new one twice. It refuses what the main would refuse (and
 * two new ones that differ) without sending anything, and hands only the
 * current and the new password to the card, which calls the main. The
 * passwords live here only: the card removes the box once closed, they go
 * with it. Its look: the card's `.firebase-backup__fields` grid reaches this
 * host, which sits in the card's template.
 */
@Component({
    selector: 'app-settings-firebase-password',
    templateUrl: './settings-firebase-password.component.html',
    // C446 (a), Hugo, 9 Dec 2026 at 18:51: the app's form-field defaults,
    // per component like every other field (`ui:form-field-defaults`).
    providers: [provideFormFieldDefaults()],
    styles: `
        .firebase-password__help {
            margin: 0;
            color: var(--settings-muted);
            font-size: 13px;
            line-height: 1.5;
        }
    `,
    host: {
        class: 'setting-item__sub firebase-backup__fields',
        role: 'group',
        'aria-labelledby': 'firebase-password-help',
        'data-test': 'password-change',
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
export class SettingsFirebasePasswordComponent {
    /** The card runs a command: the fields and « Changer » wait. */
    readonly busy = input(false);
    /** The two passwords to send; never the one typed again. */
    readonly submitted = output<FirebaseBackupPasswordChange>();
    /** Refused here, nothing sent: the card says why. */
    readonly refused = output<FirebasePasswordRefusal>();
    readonly cancelled = output<void>();
    /** « Mot de passe oublié ? »: its own box takes this one's place. */
    readonly forgotten = output<void>();

    readonly oldPassword = signal('');
    readonly newPassword = signal('');
    readonly newPasswordAgain = signal('');

    private readonly firstField =
        viewChild.required<ElementRef<HTMLInputElement>>('firstField');

    constructor() {
        // Opened: the cursor in « Mot de passe actuel ».
        afterNextRender(() => this.firstField().nativeElement.focus());
    }

    typed(
        field: 'oldPassword' | 'newPassword' | 'newPasswordAgain',
        event: Event
    ): void {
        this[field].set((event.target as HTMLInputElement | null)?.value ?? '');
    }

    /** « Changer »: refused here, or handed to the card. */
    change(): void {
        const oldPassword = this.oldPassword();
        const newPassword = this.newPassword();
        const refusal = this.refusalOf(oldPassword, newPassword);
        if (refusal !== null) this.refused.emit(refusal);
        else this.submitted.emit({ oldPassword, newPassword });
    }

    /**
     * Échap = « Annuler », greyed too while the main changes the password:
     * that change cannot be called back, closing would only hide it.
     */
    escape(event: Event): void {
        event.preventDefault();
        if (!this.busy()) this.cancelled.emit();
    }

    /** The main's own rules (same order), and the two new ones alike. */
    private refusalOf(
        oldPassword: string,
        newPassword: string
    ): FirebasePasswordRefusal | null {
        if (!oldPassword || !newPassword || !this.newPasswordAgain())
            return 'missing-fields';
        if (newPassword.length < 6) return 'weak-password';
        if (newPassword !== this.newPasswordAgain()) return 'password-mismatch';
        if (newPassword === oldPassword) return 'same-password';
        return null;
    }
}
