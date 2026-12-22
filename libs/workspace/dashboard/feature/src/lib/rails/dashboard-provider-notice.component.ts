import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    DashboardDataService,
    DashboardProviderProblem,
    DashboardProviderStatusService,
} from '@iptvnator/workspace/dashboard/data-access';
import { isXtreamAccountPlaylist } from '@iptvnator/shared/interfaces';

/** Films' strip, state by state (`xtream-cached-offline-notice.component.ts`). */
const PROBLEM_STATES = {
    unavailable: {
        key: 'PORTAL_UNAVAILABLE',
        icon: 'cloud_off',
        tone: 'warning',
    },
    expired: { key: 'ACCOUNT_EXPIRED', icon: 'event_busy', tone: 'error' },
    inactive: { key: 'ACCOUNT_INACTIVE', icon: 'block', tone: 'error' },
} as const;

/** The strips' order: the provider down first, it hides the others. */
const PROBLEM_ORDER: readonly DashboardProviderProblem[] = [
    'unavailable',
    'expired',
    'inactive',
];

export interface DashboardProviderNoticeState {
    readonly problem: DashboardProviderProblem;
    readonly titleKey: string;
    readonly icon: string;
    readonly tone: 'warning' | 'error';
    /** The accounts it speaks of — empty with a single Xtream account. */
    readonly names: string;
}

/**
 * True unless the preload says the provider traffic of the background is off
 * in this run (`xtreamDailyUpdateStartMs` < 0: the Electron e2e runs and the
 * speed benches, as the day's update and the TMDB names): there the launch
 * ratchet counts every IPC call before the first card, and the journeys every
 * request to the mock. The browser — the phone its PC serves — has no
 * preload: on.
 */
export function dashboardProviderCheckAllowed(
    electron:
        | { readonly xtreamDailyUpdateStartMs?: unknown }
        | undefined = window.electron
): boolean {
    const delay = electron?.xtreamDailyUpdateStartMs;
    return !(typeof delay === 'number' && delay < 0);
}

/**
 * 4-2 (C119 3; Hugo, 24 Nov 2026: « 3 oui »; 9 Dec 2026 at 20:17: « le truc
 * reessaye juste a ecrire dans le md comme tache a faire »): the home page
 * says, as Films, Series and Live do, when an Xtream account's provider does
 * not answer — « Portail indisponible », the catalogue shown is the one saved,
 * and « Réessayer » — and when it answers that the subscription is over or
 * the account switched off. Films' strip, one look (`_status-notice.scss`),
 * its texts; under the showcase, above the first row: the showcase runs
 * under the bar, where a strip above it would hide. The old Aurora said it
 * at the foot of the page (`ErrorState`, `HomePage.tsx:981`), under rows
 * that may run past the window.
 */
@Component({
    selector: 'lib-dashboard-provider-notice',
    imports: [MatButtonModule, MatIcon, TranslatePipe],
    template: `
        @for (state of notices(); track state.problem) {
            <div
                class="dashboard-provider-notice"
                [class.dashboard-provider-notice--error]="
                    state.tone === 'error'
                "
                [class.dashboard-provider-notice--checking]="checking()"
                [attr.data-status]="checking() ? 'checking' : state.problem"
                [attr.aria-busy]="checking()"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                data-test-id="dashboard-provider-notice"
            >
                <mat-icon
                    aria-hidden="true"
                    [svgIcon]="checking() ? 'sync' : state.icon"
                />
                <div class="dashboard-provider-notice__copy">
                    <strong
                        >{{
                            (checking()
                                ? 'PORTALS.STATUS_NOTICE.CHECKING'
                                : state.titleKey
                            ) | translate
                        }}
                        @if (state.names && !checking()) {
                            · {{ state.names }}
                        }
                    </strong>
                    <span>{{
                        'PORTALS.STATUS_NOTICE.CACHED_DESCRIPTION' | translate
                    }}</span>
                </div>
                <button
                    mat-flat-button
                    class="dashboard-provider-notice__retry"
                    type="button"
                    data-test-id="dashboard-provider-notice-retry"
                    [disabled]="checking()"
                    (click)="retry()"
                >
                    {{
                        (checking()
                            ? 'PORTALS.STATUS_NOTICE.CHECKING'
                            : 'RETRY'
                        ) | translate
                    }}
                </button>
            </div>
        }
    `,
    styleUrl: './dashboard-provider-notice.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardProviderNoticeComponent {
    private readonly data = inject(DashboardDataService);
    private readonly status = inject(DashboardProviderStatusService);

    readonly checking = this.status.checking;

    readonly notices = computed<DashboardProviderNoticeState[]>(() => {
        const accounts = this.data.playlists().filter(isXtreamAccountPlaylist);
        const verdicts = this.status.verdicts();
        const named = accounts.length > 1;
        const notices: DashboardProviderNoticeState[] = [];
        for (const problem of PROBLEM_ORDER) {
            const hit = accounts.filter(
                (account) => verdicts.get(account._id)?.problem === problem
            );
            if (hit.length === 0) continue;
            const state = PROBLEM_STATES[problem];
            notices.push({
                problem,
                titleKey: `PORTALS.ERROR_VIEW.${state.key}.TITLE`,
                icon: state.icon,
                tone: state.tone,
                names: named
                    ? hit
                          .map(
                              (account) =>
                                  account.title?.trim() ||
                                  account.filename?.trim() ||
                                  ''
                          )
                          .filter(Boolean)
                          .join(', ')
                    : '',
            });
        }
        return notices;
    });

    constructor() {
        if (!dashboardProviderCheckAllowed()) return;
        // Once the page's own reads are done, never before: the rows and the
        // showcase come first. Again when an account is added or edited; a
        // verdict younger than 30 s asks nothing.
        effect(() => {
            if (!this.data.dashboardReady()) return;
            const playlists = this.data.playlists();
            untracked(() => void this.status.check(playlists));
        });
    }

    retry(): void {
        void this.status.retry(this.data.playlists());
    }
}
