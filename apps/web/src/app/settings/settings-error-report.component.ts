import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Réglages ▸ Général ▸ Dépannage, « Copier le rapport » (IDEE-199, Hugo's
 * choice of 22 Dec 2026): the errors kept on this PC, put in the clipboard by
 * the main process. What it did is said under the button, where he looks.
 */
@Component({
    selector: 'app-settings-error-report',
    imports: [MatButtonModule, TranslatePipe],
    template: `
        <button
            mat-stroked-button
            type="button"
            data-test-id="error-report-copy"
            [disabled]="copying()"
            (click)="copy()"
        >
            {{ 'SETTINGS.ERROR_REPORT_COPY' | translate }}
        </button>
        <p
            class="error-report__said"
            role="status"
            data-test-id="error-report-said"
        >
            @if (said(); as key) {
                {{ key | translate }}
            }
        </p>
    `,
    styles: `
        :host {
            display: block;
            min-width: 0;
        }

        .error-report__said {
            margin: 0;
            font-size: 12px;
            color: var(--app-muted-color);
        }

        .error-report__said:not(:empty) {
            margin-top: 8px;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsErrorReportComponent {
    protected readonly copying = signal(false);
    protected readonly said = signal<string | null>(null);

    protected async copy(): Promise<void> {
        this.copying.set(true);
        // Said again at each click: a second copy is heard too.
        this.said.set(null);
        const copied = await window.electron
            ?.copyErrorReport?.()
            .catch(() => undefined);
        this.said.set(
            !copied?.success
                ? 'SETTINGS.ERROR_REPORT_FAILED'
                : copied.errors > 0
                  ? 'SETTINGS.ERROR_REPORT_COPIED'
                  : 'SETTINGS.ERROR_REPORT_COPIED_EMPTY'
        );
        this.copying.set(false);
    }
}
