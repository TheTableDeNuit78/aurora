import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    DownloadItem,
    DownloadsService,
    keptImage,
    NetworkStatusService,
} from '@iptvnator/services';
import { withPlayOnArrival } from '@iptvnator/portal/shared/util';
import { playsOnItsSheet } from '@iptvnator/shared/interfaces';
import {
    DashboardDataService,
    DashboardProviderStatusService,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    DashboardRailActionSelection,
    DashboardRailCard,
    DashboardRailComponent,
} from './dashboard-rail.component';
import { dashboardProviderCheckAllowed } from './dashboard-provider-notice.component';

/** At most this many cards, as the old Aurora's `regardablesSurCePC`. */
export const DASHBOARD_OFFLINE_RAIL_LIMIT = 24;

const CARD_PREFIX = 'download:';

function stamp(value: string | undefined): number {
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? time : 0;
}

/**
 * What can be watched without a network: the finished downloads whose file
 * is still on the disk (the main process checks each file on every list,
 * `library-rescan.ts`), the one finished last first: the newest is what was
 * just fetched for it.
 */
export function dashboardOfflineItems(
    downloads: readonly DownloadItem[],
    limit = DASHBOARD_OFFLINE_RAIL_LIMIT
): DownloadItem[] {
    return downloads
        .filter(
            (item) =>
                item.status === 'completed' &&
                !!item.filePath &&
                item.fileAvailability !== 'missing'
        )
        .sort((a, b) => stamp(b.updatedAt) - stamp(a.updatedAt))
        .slice(0, limit);
}

export function dashboardOfflineCard(
    item: DownloadItem,
    translate: (key: string, params?: Record<string, number>) => string
): DashboardRailCard {
    const episode = item.contentType === 'episode';
    const snapshot = item.metadataSnapshot;
    const seriesTitle =
        episode && snapshot?.mediaKind === 'series'
            ? snapshot.title?.trim()
            : '';
    const posterUrl = item.posterUrl || snapshot?.posterUrl || undefined;
    return {
        id: `${CARD_PREFIX}${item.id}`,
        title: seriesTitle || item.title,
        subtitle: seriesTitle && seriesTitle !== item.title ? item.title : '',
        // Kept on this PC (idea 138): this row is for when Internet is gone.
        imageUrl: keptImage([item], posterUrl) ?? posterUrl,
        icon: episode ? 'tv' : 'movie',
        link: ['/workspace/downloads', String(item.id)],
        episodeBadge:
            episode && item.seasonNumber != null && item.episodeNumber != null
                ? translate('WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE', {
                      season: item.seasonNumber,
                      episode: item.episodeNumber,
                  })
                : null,
        actions: [
            {
                id: 'open-detail',
                labelKey: 'DOWNLOADS.OPEN_DETAILS',
                icon: 'info',
            },
        ],
    };
}

/**
 * 4-26 (idea 6; Hugo, 9 Dec 2026 at 20:50: « Sans internet (ou fournisseur
 * en panne), une rangée en tête de l'Accueil montre ce qui est téléchargé, et
 * le catalogue se recharge seul quand internet revient. »): the old Aurora's
 * « À regarder sans internet » (`HomePage.tsx`, `sur-ce-pc.ts`) — what is on
 * the disk, read in one click; better: in the app's own player, where it was
 * left (idea 130), ⋮ opens its offline sheet (its summary, its episodes), and a file
 * gone from the disk is dropped at once with a word, as Downloads does.
 * Shown without any network, or while a provider does not answer if there is
 * something to watch; the desktop app only, where downloads exist. Offline,
 * a line says the rest comes back by itself; going offline reads the list
 * again (each file checked), and the network back asks the providers again
 * at once (the day's update runs by itself on the same edge).
 */
@Component({
    selector: 'lib-dashboard-offline-rail',
    imports: [DashboardRailComponent, TranslatePipe],
    template: `
        @if (shown()) {
            <section class="dashboard-offline" data-test-id="dashboard-offline">
                @if (cards().length > 0) {
                    <lib-dashboard-rail
                        [label]="'WORKSPACE.DASHBOARD.OFFLINE_RAIL' | translate"
                        [items]="cards()"
                        [totalCount]="items().length"
                        [seeAllLink]="['/workspace/downloads']"
                        [testId]="'dashboard-offline-rail'"
                        [cardsPlay]="true"
                        (cardPlayed)="play($event)"
                        (actionSelected)="onAction($event)"
                    />
                } @else {
                    <p
                        class="dashboard-offline__empty"
                        role="status"
                        data-test-id="dashboard-offline-empty"
                    >
                        {{ 'WORKSPACE.DASHBOARD.OFFLINE_EMPTY' | translate }}
                    </p>
                }
                @if (offline()) {
                    <p
                        class="dashboard-offline__note"
                        data-test-id="dashboard-offline-note"
                    >
                        {{ 'WORKSPACE.DASHBOARD.OFFLINE_NOTE' | translate }}
                    </p>
                }
            </section>
        }
    `,
    styleUrl: './dashboard-offline-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardOfflineRailComponent {
    private readonly network = inject(NetworkStatusService);
    private readonly downloads = inject(DownloadsService);
    private readonly status = inject(DashboardProviderStatusService);
    private readonly data = inject(DashboardDataService);
    private readonly router = inject(Router);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);

    readonly offline = computed(() => !this.network.online());

    /** An Xtream account's provider that does not answer (4-2's verdict). */
    private readonly providerDown = computed(() =>
        [...this.status.verdicts().values()].some(
            (verdict) => verdict.problem === 'unavailable'
        )
    );

    readonly items = computed(() =>
        dashboardOfflineItems(this.downloads.downloads())
    );

    readonly cards = computed(() =>
        this.items().map((item) =>
            dashboardOfflineCard(item, (key, params) =>
                this.translate.instant(key, params)
            )
        )
    );

    readonly shown = computed(
        () =>
            this.downloads.isAvailable() &&
            (this.offline() || (this.providerDown() && this.items().length > 0))
    );

    constructor() {
        // Offline: the list read again once, each file checked on the disk
        // (`downloadsGetList`), so a file deleted meanwhile is not offered.
        effect(() => {
            if (!this.offline() || !this.downloads.isAvailable()) return;
            untracked(() => void this.downloads.loadDownloads());
        });

        // The network back: the providers asked again at once, not after
        // their 30 s, so the page and its strip say what is true now.
        let wasOffline = false;
        effect(() => {
            if (this.offline()) {
                wasOffline = true;
                return;
            }
            if (!wasOffline) return;
            wasOffline = false;
            if (!dashboardProviderCheckAllowed()) return;
            untracked(
                () =>
                    void this.status.check(this.data.playlists(), {
                        fresh: true,
                    })
            );
        });
    }

    async play(card: DashboardRailCard): Promise<void> {
        const item = this.itemOf(card);
        if (!item?.filePath) return;
        // Idea 130: its offline sheet has the app's own player.
        if (playsOnItsSheet(item)) {
            await this.router.navigate(card.link, {
                state: withPlayOnArrival({ returnUrl: this.router.url }),
            });
            return;
        }
        const result = await this.downloads.playDownload(item.filePath);
        if (result.success) return;
        const missing = result.error === 'File not found';
        if (missing) await this.downloads.loadDownloads();
        this.snackBar.open(
            this.translate.instant(
                missing
                    ? 'DOWNLOADS.FILE_NOT_FOUND'
                    : 'DOWNLOADS.FILE_ACTION_ERROR'
            ),
            undefined,
            { duration: 3000 }
        );
    }

    onAction({ action, card }: DashboardRailActionSelection): void {
        if (action.id !== 'open-detail') return;
        void this.router.navigate(card.link);
    }

    private itemOf(card: DashboardRailCard): DownloadItem | undefined {
        if (!card.id.startsWith(CARD_PREFIX)) return undefined;
        const id = Number(card.id.slice(CARD_PREFIX.length));
        return this.items().find((item) => item.id === id);
    }
}
