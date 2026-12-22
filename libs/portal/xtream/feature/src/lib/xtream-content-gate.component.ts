import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { PlaylistErrorViewComponent } from '@iptvnator/portal/shared/ui';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { XtreamCachedOfflineNoticeComponent } from './xtream-cached-offline-notice.component';

@Component({
    selector: 'app-xtream-content-gate',
    standalone: true,
    imports: [
        MatButtonModule,
        MatIconModule,
        PlaylistErrorViewComponent,
        RouterOutlet,
        TranslatePipe,
        XtreamCachedOfflineNoticeComponent,
    ],
    template: `
        @if (waitsForParkedImport()) {
            <div
                class="xtream-content-gate"
                data-test-id="xtream-content-gate-waiting"
                aria-busy="true"
            ></div>
        } @else if (effectiveBlockReason(); as blockReason) {
            <div class="xtream-content-gate">
                <app-playlist-error-view
                    [title]="titleKey() | translate"
                    [description]="descriptionKey() | translate"
                />

                <div class="xtream-content-gate__actions">
                    <button
                        mat-flat-button
                        color="primary"
                        type="button"
                        (click)="retryContentInitialization()"
                    >
                        <mat-icon svgIcon="refresh" />
                        {{ 'DOWNLOADS.RETRY' | translate }}
                    </button>
                </div>
            </div>
        } @else {
            <app-xtream-cached-offline-notice />
            <div
                class="xtream-route-content"
                [attr.data-xtream-catalog-ready]="catalogReady()"
            >
                <router-outlet />
            </div>
        }
    `,
    styleUrls: [
        './xtream-status-layout.scss',
        './xtream-content-gate.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamContentGateComponent {
    private readonly xtreamStore = inject(XtreamStore);

    readonly contentInitBlockReason = this.xtreamStore.contentInitBlockReason;
    protected readonly catalogReady = computed(
        () =>
            this.xtreamStore.isContentInitialized() &&
            !this.xtreamStore.activeImportSessionId()
    );
    /**
     * 3R-HORS-LIGNE-PENDANT-LE-CHARGEMENT-F1 (fenêtre 1, 14 Dec 2026): the
     * first load reads the channels, then the films, then the series; when the
     * network dropped between two, the failure of the later type set the
     * generic 'error' for the whole account and hid the films already shown
     * (« Une erreur s'est produite » over Films). A generic error now blocks
     * only a section whose own type did not load. The provider's verdicts
     * (expired, inactive, unavailable, too large) and a cancelled import still
     * block every section, and so does a parked restore.
     */
    private readonly selectedTypeReady = computed(
        () =>
            this.xtreamStore.contentLoadStateByType()[
                this.xtreamStore.selectedContentType()
            ] === 'ready'
    );
    readonly effectiveBlockReason = computed(() => {
        if (!this.xtreamStore.isContentBlocked()) return null;
        const reason = this.contentInitBlockReason() ?? 'error';
        return reason === 'error' &&
            !this.xtreamStore.isPendingRestoreBlocked() &&
            this.selectedTypeReady()
            ? null
            : reason;
    });

    // The network back, a failed load asks again by itself: the store listens
    // (`withContent`, 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1), from every page —
    // here it heard it only while this error view showed.
    /**
     * S2-preparer-erreur-retour (fenêtre 1, 29 Nov 2026 at 07:39): after
     * « Préparer », the route parks the user data restore
     * (`reconcilePendingRestoreBlock`, whose block reads 'error'), marks its
     * section loading, then asks the provider twice before the import starts
     * (`xtream-workspace-route-session.service.ts:290-323`): « Erreur
     * inconnue » showed for 1 to 5 s although nothing failed. While a parked
     * restore waits and a section is still loading, the gate waits quietly —
     * the import's own loading screen follows. A section that failed sets its
     * load state to 'error' and a provider verdict sets its own reason: both
     * keep the error view and its « Réessayer ».
     */
    readonly waitsForParkedImport = computed(() => {
        if (!this.xtreamStore.isPendingRestoreBlocked()) return false;
        const reason = this.contentInitBlockReason();
        if (reason !== null && reason !== 'error') return false;
        const states = Object.values(this.xtreamStore.contentLoadStateByType());
        return states.includes('loading') && !states.includes('error');
    });
    private readonly errorViewKey = computed(() => {
        switch (this.effectiveBlockReason()) {
            case 'cancelled':
                return 'IMPORT_CANCELLED';
            case 'expired':
                return 'ACCOUNT_EXPIRED';
            case 'inactive':
                return 'ACCOUNT_INACTIVE';
            case 'unavailable':
                return 'PORTAL_UNAVAILABLE';
            case 'response-too-large':
                return 'PROVIDER_RESPONSE_TOO_LARGE';
            case 'error':
            default:
                return 'UNKNOWN_ERROR';
        }
    });
    readonly titleKey = computed(
        () => `PORTALS.ERROR_VIEW.${this.errorViewKey()}.TITLE`
    );
    readonly descriptionKey = computed(
        () => `PORTALS.ERROR_VIEW.${this.errorViewKey()}.DESCRIPTION`
    );

    retryContentInitialization(): void {
        void this.xtreamStore.retryContentInitialization();
    }
}
