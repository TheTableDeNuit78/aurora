import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { CodeFieldRedirect } from './code-field-redirect';

/** Available even when a first inventory read prevents workspace startup. */
@Component({
    selector: 'app-source-sync-status-view',
    imports: [MatButtonModule, MatIcon, TranslateModule, RouterLink],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (sync.connectionReadFailed) {
            <section
                role="alert"
                class="server-status"
                data-test-id="source-connection-recovery"
            >
                <span class="server-status__message">{{
                    'SOURCE_SYNC.CONNECTION_RECOVERY' | translate
                }}</span>
                <a
                    mat-flat-button
                    class="server-status__primary"
                    routerLink="/workspace/settings/server"
                    >{{ 'SOURCE_SYNC.TITLE' | translate }}</a
                >
            </section>
        }
        @if (
            sync.connection &&
            sync.state() !== 'local' &&
            sync.state() !== 'connected' &&
            !(sync.state() === 'connecting' && sync.hasCachedLibrary) &&
            !(canDismiss() && dismissed())
        ) {
            <section class="server-status" data-test-id="source-sync-status">
                <span class="server-status__message" role="status">
                    {{ messageKey() | translate }}
                </span>
                <div class="server-status__actions">
                    @if (sync.state() === 'locked') {
                        <a
                            mat-flat-button
                            class="server-status__primary"
                            routerLink="/workspace/settings/server"
                            >{{ 'SOURCE_SYNC.OPEN_SETTINGS' | translate }}</a
                        >
                    } @else {
                        @if (!canDismiss()) {
                            <a
                                mat-flat-button
                                class="server-status__secondary"
                                routerLink="/workspace/settings/server"
                                >{{ 'SOURCE_SYNC.TITLE' | translate }}</a
                            >
                        }
                        <button
                            mat-flat-button
                            type="button"
                            [class.server-status__primary]="!canDismiss()"
                            [class.server-status__secondary]="canDismiss()"
                            [disabled]="busy() || sync.state() === 'connecting'"
                            [attr.aria-busy]="busy()"
                            (click)="retry()"
                        >
                            {{
                                (sync.state() === 'conflict'
                                    ? 'SOURCE_SYNC.REFRESH'
                                    : 'SOURCE_SYNC.RETRY_CONNECTION'
                                ) | translate
                            }}
                        </button>
                    }
                    @if (canDismiss()) {
                        <button
                            mat-icon-button
                            type="button"
                            class="server-status__dismiss"
                            [attr.aria-label]="
                                'SOURCE_SYNC.DISMISS_OFFLINE' | translate
                            "
                            [attr.title]="
                                'SOURCE_SYNC.DISMISS_OFFLINE' | translate
                            "
                            (click)="dismiss()"
                        >
                            <mat-icon aria-hidden="true" svgIcon="close" />
                        </button>
                    }
                </div>
            </section>
        }
    `,
    styleUrl: './source-sync-status-view.component.scss',
})
export class SourceSyncStatusViewComponent {
    private readonly document = inject(DOCUMENT);
    readonly sync = inject(SourceSyncService);
    readonly busy = signal(false);
    readonly dismissed = signal(false);
    readonly canDismiss = computed(
        () =>
            this.sync.state() === 'offline' &&
            this.sync.hasCachedLibrary &&
            this.sync.errorKey() === 'SOURCE_SYNC.OFFLINE'
    );
    /**
     * 3R-TEL-AVIS-HAUT-SERVEUR-MOT-F5: on a page the PC's own server serves
     * (the phone; `hosted-web-app.ts` marks it), that server is the PC. Its
     * outage is said « Ton PC ne répond pas », as the toast below says it
     * (`PORTALS.REQUEST_ERRORS.PC_UNREACHABLE`), not « Serveur indisponible »:
     * two words for one outage. The desktop and the dev server keep theirs
     * (Docker is gone: C315 a).
     */
    private readonly servedByPc =
        !window.electron && window.__IPTVNATOR_CONFIG__?.SERVED_BY_PC === true;
    /**
     * A phone the PC refuses is told to scan the PC's QR, not to type a token
     * (Hugo, 1 Dec. 2026 at 13:18, « Sur mon tel toujours le même problème »;
     * the QR joins on its own since C237 a). The desktop keeps the old text.
     */
    readonly messageKey = computed(() => {
        if (this.canDismiss())
            return this.servedByPc
                ? 'SOURCE_SYNC.CACHED_OFFLINE_PC'
                : 'SOURCE_SYNC.CACHED_OFFLINE';
        const state = this.sync.state();
        if (state === 'connecting') return this.sync.stateKey();
        if (state === 'locked' && !window.electron)
            return 'SOURCE_SYNC.LOCKED_SCAN_QR';
        const key = this.sync.errorKey() || this.sync.stateKey();
        return this.servedByPc && key === 'SOURCE_SYNC.OFFLINE'
            ? 'SOURCE_SYNC.OFFLINE_PC'
            : key;
    });

    constructor() {
        // 3R-TEL-CODE6: the server's first answer; a phone it refuses goes
        // straight to the code field (`code-field-redirect.ts`).
        const codeField = inject(CodeFieldRedirect);
        effect(() => {
            const state = this.sync.state();
            if (state !== 'local' && state !== 'connecting')
                untracked(() =>
                    codeField.settled(state === 'locked' && !window.electron)
                );
        });
    }

    dismiss(): void {
        this.dismissed.set(true);
        this.document
            .querySelector<HTMLElement>('main.workspace-content')
            ?.focus({ preventScroll: true });
    }

    async retry(): Promise<void> {
        this.busy.set(true);
        try {
            await this.sync.refresh();
        } catch {
            this.sync.errorKey.set('SOURCE_SYNC.REQUEST_FAILED');
            this.sync.state.set('offline');
        } finally {
            this.busy.set(false);
        }
    }
}
