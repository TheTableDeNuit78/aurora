import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { DataService, resetHostConnectivityGuard } from '@iptvnator/services';

const NOTICE_STATES = {
    unavailable: {
        key: 'PORTAL_UNAVAILABLE',
        icon: 'cloud_off',
        tone: 'warning',
    },
    expired: { key: 'ACCOUNT_EXPIRED', icon: 'event_busy', tone: 'error' },
    inactive: { key: 'ACCOUNT_INACTIVE', icon: 'block', tone: 'error' },
} as const;

@Component({
    selector: 'app-xtream-cached-offline-notice',
    imports: [MatButtonModule, MatIconModule, TranslatePipe],
    template: `
        @if (notice(); as state) {
            <div
                #band
                class="xtream-cached-offline-notice"
                [class.xtream-cached-offline-notice--error]="
                    state.tone === 'error'
                "
                [class.xtream-cached-offline-notice--checking]="isChecking()"
                [attr.data-status]="isChecking() ? 'checking' : state.status"
                [attr.aria-busy]="isChecking()"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                data-test-id="xtream-offline-warning"
                data-testid="xtream-offline-warning"
            >
                <mat-icon
                    aria-hidden="true"
                    [svgIcon]="isChecking() ? 'sync' : state.icon"
                />
                <div class="xtream-cached-offline-notice__copy">
                    <strong>{{
                        (isChecking()
                            ? 'PORTALS.STATUS_NOTICE.CHECKING'
                            : state.titleKey
                        ) | translate
                    }}</strong>
                    <span>{{
                        'PORTALS.STATUS_NOTICE.CACHED_DESCRIPTION' | translate
                    }}</span>
                </div>
                <button
                    mat-flat-button
                    class="xtream-cached-offline-notice__retry"
                    type="button"
                    [disabled]="isChecking()"
                    (click)="checkAgain()"
                >
                    {{
                        (isChecking()
                            ? 'PORTALS.STATUS_NOTICE.CHECKING'
                            : 'SOURCE_HEALTH.RECHECK'
                        ) | translate
                    }}
                </button>
            </div>
        }
    `,
    styleUrl: './xtream-cached-offline-notice.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamCachedOfflineNoticeComponent {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly dataService = inject(DataService);

    readonly isChecking = signal(false);
    readonly notice = computed(() => {
        const status = this.xtreamStore.portalStatus();
        if (
            status === 'active' ||
            !this.xtreamStore.isContentInitialized() ||
            this.xtreamStore.contentInitBlockReason()
        ) {
            return null;
        }
        const state = NOTICE_STATES[status];
        return {
            ...state,
            status,
            titleKey: `PORTALS.ERROR_VIEW.${state.key}.TITLE`,
        };
    });

    private readonly band = viewChild<ElementRef<HTMLElement>>('band');

    constructor() {
        // Films, Series and Direct run under the bar, where this strip would
        // hide: they start below the bar while it shows, their categories
        // column below the strip.
        const layout = inject(CatalogShowcaseLayoutService);
        effect(() => {
            const shown = this.notice() !== null;
            untracked(() => layout.showNotice(this, shown));
        });
        effect((onCleanup) => {
            const band = this.band()?.nativeElement;
            if (band) {
                onCleanup(untracked(() => layout.watchNotice(this, band)));
            }
        });
        inject(DestroyRef).onDestroy(() => layout.showNotice(this, false));
    }

    async checkAgain(): Promise<void> {
        if (this.isChecking()) return;
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) return;

        this.isChecking.set(true);
        try {
            await resetHostConnectivityGuard(
                this.dataService,
                playlist.serverUrl
            );
            // A source switch/edit during the reset must not check a new account.
            if (this.xtreamStore.currentPlaylist() !== playlist) return;
            const status = await this.xtreamStore.checkPortalStatus();
            // The sections the outage left without their lists load now, the
            // page on screen first of all; nothing when each has its own.
            if (
                status === 'active' &&
                this.xtreamStore.currentPlaylist()?.id === playlist.id
            ) {
                void this.xtreamStore.initializeContent();
            }
        } finally {
            this.isChecking.set(false);
        }
    }
}
