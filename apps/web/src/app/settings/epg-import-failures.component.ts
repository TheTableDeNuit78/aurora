import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    EpgImportProgress,
    EpgProgressService,
} from '@iptvnator/epg/data-access';
import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components/confirm-dialog';
import { formatEpgImportDisplayUrl } from './epg-import-display-url';
import { epgImportErrorText } from './epg-import-error';

/**
 * The guides that could not be loaded, in Réglages ▸ EPG. Hugo, 19 Dec 2026
 * at 01:13: IPTVnator's « EPG IMPORT » panel no longer shows — an import that
 * goes well says nothing. A failed one is written here, above the sources,
 * and stays until it is settled: its cause, « Réessayer », and the question
 * that allows a private source or an invalid certificate. A playlist's own
 * guide, which has no row among the sources, is listed too.
 */
@Component({
    selector: 'app-epg-import-failures',
    imports: [MatButtonModule, MatIconModule, TranslatePipe],
    templateUrl: './epg-import-failures.component.html',
    styleUrl: './epg-import-failures.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgImportFailuresComponent {
    private readonly epgProgress = inject(EpgProgressService);
    private readonly dialogs = inject(DialogService);
    private readonly translate = inject(TranslateService);

    readonly failures = this.epgProgress.failures;
    /** A failed source's cause in the app's words (`epg-import-error.ts`). */
    readonly errorText = epgImportErrorText;
    readonly displayUrl = formatEpgImportDisplayUrl;

    retry(url: string): void {
        void this.epgProgress.retry(url);
    }

    dismiss(url: string): void {
        this.epgProgress.dismiss(url);
    }

    /** The label of the button that allows this source, or none to allow. */
    trustLabel(item: EpgImportProgress): string | null {
        switch (item.errorCode) {
            case ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked:
                return 'EPG.ALLOW_PRIVATE_SOURCE';
            case ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate:
                return 'EPG.TRUST_TLS_HOST';
            default:
                return null;
        }
    }

    confirmTrust(item: EpgImportProgress): void {
        const label = this.trustLabel(item);
        if (!label) return;
        void this.dialogs.openConfirmDialog({
            title: this.translate.instant(`${label}_TITLE`),
            message: this.translate.instant(`${label}_WARNING`),
            confirmLabel: this.translate.instant(label),
            onConfirm: () => this.trust(item),
        });
    }

    private trust(item: EpgImportProgress): void {
        if (
            item.errorCode ===
            ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked
        ) {
            void this.epgProgress.trustPrivateNetworkSourceAndRetry(item.url);
            return;
        }
        void this.epgProgress.trustInsecureTlsHostAndRetry(
            item.url,
            item.errorHost
        );
    }
}
