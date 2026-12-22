import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { AppMaintenanceService } from './services/app-maintenance.service';

/**
 * Loaded only on failure; maintenance must not inflate the normal launch path.
 * No build line under the buttons: Aurora shows no app version (Hugo, 17 Nov
 * 2026 at 03:51), and IPTVnator's line also carried its name.
 */
@Component({
    selector: 'app-startup-recovery',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButton, TranslatePipe],
    template: `
        <button
            mat-flat-button
            class="startup-primary"
            type="button"
            (click)="retry()"
        >
            {{ 'RETRY' | translate }}
        </button>
        <div class="startup-recovery-actions">
            <button
                mat-flat-button
                type="button"
                class="startup-secondary"
                data-test-id="startup-open-settings"
                (click)="maintenance.openSettings()"
            >
                {{ 'WORKSPACE.SHELL.OPEN_SETTINGS' | translate }}
            </button>
            @if (runtime.offersAppMenuUnderMore) {
                <button
                    mat-flat-button
                    type="button"
                    class="startup-secondary"
                    data-test-id="startup-open-menu"
                    aria-haspopup="menu"
                    (click)="runtime.openApplicationMenu()"
                >
                    {{ 'MENU.OPEN' | translate }}
                </button>
            }
            @if (maintenance.canCheckForUpdates) {
                <button
                    mat-flat-button
                    type="button"
                    class="startup-secondary"
                    data-test-id="startup-check-updates"
                    (click)="maintenance.checkForUpdates()"
                >
                    {{ 'STARTUP.CHECK_UPDATES' | translate }}
                </button>
            }
        </div>
    `,
    styleUrl: './app-startup-recovery.component.scss',
})
export class AppStartupRecoveryComponent {
    readonly maintenance = inject(AppMaintenanceService);
    /**
     * Under Windows' own title bar (choice C50 A, 17 Nov 2026) the app menu
     * lives under « ⋯ » in Aurora's bar, which this screen does not have: it
     * offers the menu itself, as IPTVnator's « ≡ » did above it.
     */
    readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly store = inject(Store);

    retry(): void {
        this.store.dispatch(PlaylistActions.loadPlaylists());
    }
}
