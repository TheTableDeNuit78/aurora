import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    linkedSignal,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule } from '@ngx-translate/core';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { PhoneFirebaseService } from '../phone-firebase/phone-firebase.service';
import { pastedProject } from '../phone-firebase/phone-project';
import { KNOWN_ERRORS } from './settings-firebase-backup.words';

/** The PC card's words for these speak of the PC, or it has none. */
const PHONE_ERRORS = ['offline', 'timeout', 'no-backup', 'vault-lost'];

/**
 * Settings → Backup, in the phone app only (the mobile app, 4.2): Hugo's
 * Firebase backup, read by the app itself (23 Dec 2026 at 03:22: « Tout doit
 * se gérer directement dans l'application. Donc Firebase, les clés TMDB,
 * etc. »). The look of the PC's card (`settings-firebase-backup.component`),
 * which sends; this one only reads, so it has no « Créer le compte », no
 * « Envoyer », no « Changer le mot de passe ».
 */
@Component({
    selector: 'app-settings-firebase-phone',
    templateUrl: './settings-firebase-phone.component.html',
    providers: [provideFormFieldDefaults()],
    styles: `
        .firebase-phone__message {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-top: 8px;
            font-size: 13px;
            overflow-wrap: anywhere;
        }
        .firebase-phone__message mat-icon {
            flex: none;
            width: 16px;
            height: 16px;
            font-size: 16px;
        }
        .firebase-phone__message--error {
            color: var(--mat-sys-error);
        }
        .firebase-phone__message--done {
            color: var(--app-success-color);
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
        TranslateModule,
    ],
})
export class SettingsFirebasePhoneComponent {
    readonly firebase = inject(PhoneFirebaseService);

    /** Filled by a backup file too, taken back on this same page. */
    readonly apiKey = linkedSignal(() => this.firebase.project().apiKey);
    readonly databaseUrl = linkedSignal(
        () => this.firebase.project().databaseUrl
    );
    readonly email = linkedSignal(() => this.firebase.project().email);
    readonly password = signal('');

    readonly errorKey = computed(() => {
        const code = this.firebase.error();
        if (code === null) return null;
        const own = PHONE_ERRORS.includes(code);
        const name = own || KNOWN_ERRORS.includes(code) ? code : 'unknown';
        return `SETTINGS.${own ? 'PHONE_FIREBASE' : 'FIREBASE_BACKUP'}.ERROR_${name
            .toUpperCase()
            .replace(/-/g, '_')}`;
    });

    readonly doneKey = computed(() => {
        const outcome = this.firebase.outcome();
        return outcome === null
            ? null
            : `SETTINGS.PHONE_FIREBASE.${outcome.toUpperCase()}`;
    });

    typed(
        field: 'apiKey' | 'databaseUrl' | 'email' | 'password',
        event: Event
    ): void {
        const input = event.target as HTMLInputElement;
        const pasted = field === 'apiKey' ? pastedProject(input.value) : null;
        if (pasted === null) {
            this[field].set(input.value);
            return;
        }
        // Written here too: the same block pasted twice moves no signal.
        input.value = pasted.apiKey;
        this.apiKey.set(pasted.apiKey);
        if (pasted.databaseUrl) this.databaseUrl.set(pasted.databaseUrl);
    }

    async connect(): Promise<void> {
        await this.firebase.connect({
            apiKey: this.apiKey().trim(),
            databaseUrl: this.databaseUrl().trim(),
            email: this.email().trim(),
            password: this.password(),
        });
        // Read: the password leaves the page too.
        if (this.firebase.connected()) this.password.set('');
    }

    async disconnect(): Promise<void> {
        await this.firebase.disconnect();
        this.apiKey.set('');
        this.databaseUrl.set('');
        this.email.set('');
    }
}
