import {
    ChangeDetectionStrategy,
    Component,
    effect,
    input,
    signal,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { formatPhoneCode } from './phone-code';

/**
 * 3R-TEL-CODE6 (Hugo, 1 Dec 2026: 14:58 « le jeton est trop grand et trop
 * compliqué » ; 14:59 « un code à 6 chiffres, c'est bon » ; 15:00 « un code
 * fixe ») — the PC shows the phone's code, big, as soon as its server runs,
 * without a click: « Code du téléphone : 123 456 ».
 */
@Component({
    selector: 'app-settings-hosted-phone-code',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslateModule],
    template: `
        @if (code(); as shown) {
            <p class="phone-code" data-test-id="hosted-server-phone-code">
                <span class="phone-code__label">{{
                    'HOSTED_SERVER.PHONE_CODE' | translate
                }}</span>
                <span
                    class="phone-code__digits"
                    data-test-id="hosted-server-phone-code-digits"
                    >{{ shown }}</span
                >
                <span class="phone-code__hint">{{
                    'HOSTED_SERVER.PHONE_CODE_HINT' | translate
                }}</span>
            </p>
        }
    `,
    styles: `
        :host {
            display: block;
        }
        .phone-code {
            display: flex;
            flex-wrap: wrap;
            align-items: baseline;
            gap: 4px 16px;
            margin: 12px 0 0;
            padding: 16px 20px;
            border: 1px solid var(--app-widget-border);
            border-radius: 12px;
            color: var(--app-body-color, inherit);
        }
        .phone-code__label {
            font-weight: 600;
            color: var(--app-heading-color, inherit);
        }
        .phone-code__digits {
            font-family: var(--app-font-mono, monospace);
            font-size: 2.25rem;
            font-weight: 700;
            letter-spacing: 0.08em;
            color: var(--app-heading-color, inherit);
            user-select: all;
        }
        .phone-code__hint {
            flex-basis: 100%;
            font-size: 0.875rem;
        }
    `,
})
export class SettingsHostedPhoneCodeComponent {
    /** The PC's server is running: its code is read once, then shown. */
    readonly running = input(false);
    readonly code = signal('');
    private reading = 0;

    constructor() {
        effect(() => {
            const turn = ++this.reading;
            if (this.running()) void this.read(turn);
            else this.code.set('');
        });
    }

    private async read(turn: number): Promise<void> {
        let code = '';
        try {
            const read = await window.electron?.hostedServerAccessCode?.();
            if (typeof read === 'string') code = formatPhoneCode(read);
        } catch {
            // The card already says when the code cannot be read.
        }
        if (turn === this.reading) this.code.set(code);
    }
}
