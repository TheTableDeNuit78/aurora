import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    input,
    signal,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { formatPhoneCode } from './phone-code';
import { SettingsLastStatus } from './settings-last-status.service';

/**
 * 3R-TEL-CODE6 (Hugo, 1 Dec 2026: 14:58 « le jeton est trop grand et trop
 * compliqué » ; 14:59 « un code à 6 chiffres, c'est bon » ; 15:00 « un code
 * fixe ») — the PC shows the phone's code as soon as its server runs, without
 * a click: « Code du téléphone 123 456 ».
 *
 * 3R-SERVEUR-CODE-TEL-PLACE (Hugo, 6 Dec 2026 at 23:05: « refait les
 * emplacements pour le code pour le tel ») — no second box below the server
 * card: the section projects it into the line of the address the phone opens
 * (`settings-hosted-server.component.html`), right after it, at a setting's
 * size. `display: contents` makes its two parts items of that line: the code
 * beside the address, its hint on a line of its own below the buttons. Its
 * place is set as soon as the server runs, so the line does not move when the
 * digits arrive.
 */
@Component({
    selector: 'app-settings-hosted-phone-code',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslateModule],
    template: `
        @if (code() !== '') {
            <p class="phone-code" data-test-id="hosted-server-phone-code">
                <span class="phone-code__label">{{
                    'HOSTED_SERVER.PHONE_CODE' | translate
                }}</span>
                <span
                    class="phone-code__digits"
                    data-test-id="hosted-server-phone-code-digits"
                    >{{ code() }}</span
                >
            </p>
            <p class="phone-code__hint">
                {{ 'HOSTED_SERVER.PHONE_CODE_HINT' | translate }}
            </p>
        }
    `,
    styles: `
        :host {
            display: contents;
        }
        .phone-code {
            display: inline-flex;
            flex-wrap: wrap;
            align-items: baseline;
            align-self: center;
            gap: 4px 8px;
            min-width: 0;
            margin: 0 8px;
        }
        .phone-code__label {
            color: var(--app-body-color, inherit);
            font-size: 13px;
        }
        .phone-code__digits {
            min-inline-size: 7.5ch;
            font-family: var(--app-font-mono, monospace);
            font-size: 15px;
            font-weight: 600;
            letter-spacing: 0.04em;
            color: var(--app-heading-color, inherit);
            white-space: nowrap;
            user-select: all;
        }
        .phone-code__hint {
            order: 1;
            flex-basis: 100%;
            margin: 0;
            color: var(--app-body-color, inherit);
            font-size: 13px;
            line-height: 1.5;
        }
    `,
})
export class SettingsHostedPhoneCodeComponent {
    /** The PC's server is running: its code is read once, then shown. */
    readonly running = input(false);
    /**
     * The code, as read at the last visit until read again; `null` before any
     * (its place kept), `''` for none.
     */
    readonly code = signal<string | null>('');
    private readonly last = inject(SettingsLastStatus);
    private reading = 0;

    constructor() {
        effect(() => {
            const turn = ++this.reading;
            if (this.running()) {
                this.code.set(this.last.phoneCode);
                void this.read(turn);
            } else this.code.set('');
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
        if (turn !== this.reading) return;
        this.last.phoneCode = code || null;
        this.code.set(code);
    }
}
