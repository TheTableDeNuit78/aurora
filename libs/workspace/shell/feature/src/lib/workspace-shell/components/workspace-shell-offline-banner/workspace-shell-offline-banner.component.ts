import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    NetworkStatusService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';

/**
 * 4-29 (idea 65; Hugo, 9 Dec 2026 at 20:50: « un bandeau « Hors ligne »
 * quand internet tombe, qui dit que ce qui est gardé reste accessible »): the
 * device has no network. The old Aurora's `.offlineBar` (App.tsx) said « le
 * contenu en cache reste accessible »; this one names what stays — the
 * downloads, where the app has them, and what is already loaded — and opens
 * the downloads in one click. It leaves by itself when the network is back.
 * Styled by the workspace shell's stylesheet (see there why).
 */
@Component({
    selector: 'app-workspace-shell-offline-banner',
    imports: [MatButtonModule, MatIcon, RouterLink, TranslatePipe],
    template: `
        @if (!network.online()) {
            <div
                class="server-banner"
                role="status"
                data-test-id="network-offline-banner"
            >
                <mat-icon aria-hidden="true" svgIcon="wifi_off" />
                <span class="server-banner__text">{{
                    (network.signIn()
                        ? 'WORKSPACE.SHELL.OFFLINE_BANNER.SIGN_IN'
                        : downloads
                          ? 'WORKSPACE.SHELL.OFFLINE_BANNER.WITH_DOWNLOADS'
                          : 'WORKSPACE.SHELL.OFFLINE_BANNER.TEXT'
                    ) | translate
                }}</span>
                @if (network.signIn()) {
                    <button
                        mat-stroked-button
                        type="button"
                        data-test-id="network-open-wifi"
                        (click)="openWifi()"
                    >
                        {{
                            'WORKSPACE.SHELL.OFFLINE_BANNER.OPEN_WIFI'
                                | translate
                        }}
                    </button>
                } @else if (downloads) {
                    <a
                        mat-stroked-button
                        routerLink="/workspace/downloads"
                        data-test-id="network-offline-downloads"
                        >{{
                            'WORKSPACE.SHELL.OFFLINE_BANNER.DOWNLOADS'
                                | translate
                        }}</a
                    >
                }
            </div>
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellOfflineBannerComponent {
    readonly network = inject(NetworkStatusService);
    /** The downloads live in the desktop app only (the bar's tab too). */
    readonly downloads = inject(RuntimeCapabilitiesService).supportsDownloads;

    /** Android's list of Wi-Fi: its hotel opens its own page there. */
    openWifi(): void {
        phoneApp()?.tell('openWifi');
    }
}
