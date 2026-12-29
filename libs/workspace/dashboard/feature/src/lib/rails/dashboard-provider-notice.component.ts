import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import {
    DashboardDataService,
    DashboardProviderProblem,
    DashboardProviderStatusService,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    ACCOUNT_WARNING_DAYS,
    accountDate,
    accountDaysLeft,
    isXtreamAccountPlaylist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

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

/** A subscription in its last week: « Ton abonnement se termine le 22 décembre ». */
export interface DashboardAccountEnd {
    /** The account, its end and the days left: hidden today, back tomorrow. */
    readonly key: string;
    readonly title: string;
    readonly left: string;
}

function accountName(account: PlaylistMeta): string {
    return account.title?.trim() || account.filename?.trim() || '';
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
 *
 * C575 2 B (Hugo, 18 Dec 2026 at 23:29: « 2 fait ton avis »): the Comptes page
 * says « Aurora te prévient · 7 jours avant » and nothing ever did. The end
 * date comes in the answer read above, so the warning asks nothing more: a
 * strip for each account in its last week, its date and the days left. The old
 * Aurora's `ExpiryBanner` spoke of the open account alone and kept the day it
 * was first drawn; here every account, the days counted again when the window
 * is back in front, and « Masquer » holds until the next day. A subscription
 * renewed meanwhile is read then, and its strip leaves.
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
        @for (end of ends(); track end.key) {
            <div
                class="dashboard-provider-notice"
                role="status"
                data-test-id="dashboard-account-end"
            >
                <mat-icon aria-hidden="true" svgIcon="schedule" />
                <div class="dashboard-provider-notice__copy">
                    <strong>{{ end.title }}</strong>
                    <span>{{ end.left }}</span>
                </div>
                <button
                    mat-flat-button
                    class="dashboard-provider-notice__retry"
                    type="button"
                    data-test-id="dashboard-account-end-hide"
                    (click)="status.hideEnd(end.key)"
                >
                    {{ 'PORTALS.STATUS_NOTICE.HIDE' | translate }}
                </button>
            </div>
        }
    `,
    styleUrl: './dashboard-provider-notice.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '(window:focus)': 'recount()' },
})
export class DashboardProviderNoticeComponent {
    private readonly data = inject(DashboardDataService);
    protected readonly status = inject(DashboardProviderStatusService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly now = signal(Date.now());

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
                    ? hit.map(accountName).filter(Boolean).join(', ')
                    : '',
            });
        }
        return notices;
    });

    /**
     * The accounts that serve and whose end is less than a week away, before
     * or after: a date the provider left as it is does not come back daily.
     */
    private readonly ending = computed(() => {
        const verdicts = this.status.verdicts();
        const ending: { account: PlaylistMeta; at: number; days: number }[] =
            [];
        for (const account of this.data.playlists()) {
            const verdict = verdicts.get(account._id);
            if (!verdict || verdict.problem) continue;
            const at = verdict.expiresAtSeconds;
            if (at === null) continue;
            const days = accountDaysLeft(at, Math.max(this.now(), verdict.at));
            if (days <= ACCOUNT_WARNING_DAYS && days > -ACCOUNT_WARNING_DAYS)
                ending.push({ account, at, days });
        }
        return ending.sort((a, b) => a.at - b.at);
    });

    readonly ends = computed<DashboardAccountEnd[]>(() => {
        this.languageTick();
        const hidden = this.status.hiddenEnds();
        const language =
            this.translate.currentLang || this.translate.defaultLang || 'fr';
        const named =
            this.data.playlists().filter(isXtreamAccountPlaylist).length > 1;
        return this.ending()
            .map(({ account, at, days }) => {
                const title: string = this.translate.instant(
                    // Past its date, and the provider still accepts it.
                    days > 0
                        ? 'PORTALS.STATUS_NOTICE.ENDS'
                        : 'PORTALS.STATUS_NOTICE.ENDED',
                    {
                        date: accountDate(new Date(at * 1000), language, false),
                    }
                );
                const name = named ? accountName(account) : '';
                return {
                    key: `${account._id}|${at}|${days}`,
                    title: name ? `${title} · ${name}` : title,
                    left: this.translate.instant(
                        days <= 0
                            ? 'PORTALS.STATUS_NOTICE.ENDED_LEFT'
                            : days === 1
                              ? 'PORTALS.STATUS_NOTICE.ENDS_LEFT_ONE'
                              : 'PORTALS.STATUS_NOTICE.ENDS_LEFT_OTHER',
                        { count: days }
                    ) as string,
                };
            })
            .filter(({ key }) => !hidden.has(key));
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

    /**
     * The window is back in front: the days are counted again, and an account
     * in its last week is read again (30 s at most old), in case it was
     * renewed. With none, nothing is asked.
     */
    protected recount(): void {
        this.now.set(Date.now());
        if (this.ending().length > 0) {
            void this.status.check(this.data.playlists());
        }
    }

    retry(): void {
        void this.status.retry(this.data.playlists());
    }
}
