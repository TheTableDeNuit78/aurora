import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import {
    type GridListItem,
    type GridTileProgram,
    LiveTilesPageComponent,
} from '@iptvnator/portal/shared/ui';
import type {
    CatalogShowcaseCommand,
    PortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import {
    normalizeStalkerEntityId,
    StalkerItvChannel,
    StalkerItvLoadProgress,
} from '@iptvnator/portal/stalker/data-access';
import { EpgProgram } from '@iptvnator/shared/interfaces';

/** A portal's channel as Direct's tile reads an Xtream one. */
export function stalkerLiveTile(channel: StalkerItvChannel): GridListItem {
    // GridListItem forbids null is_series; Stalker payloads may carry it —
    // drop the nullish form (same as toPlayableChannel).
    const { is_series, ...rest } = channel;
    return {
        ...rest,
        ...(is_series == null ? {} : { is_series }),
        xtream_id: normalizeStalkerEntityId(channel.id),
        title: channel.o_name || channel.name || '',
        num: channel.number,
        stream_icon: channel.logo,
    };
}

/**
 * All the channels of a Stalker portal, before a category is chosen: Direct's
 * own page (`app-live-tiles-page`), fed by the full ITV channel list cache.
 * The page above searches and sorts the channels, its player's « suivant »
 * walking them in the same order.
 */
@Component({
    selector: 'app-stalker-itv-all-items',
    imports: [LiveTilesPageComponent, MatProgressSpinnerModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <!-- A portal names no guide channel, and the bar's search filters this
             page: no « avec programme », no second field. Its categories have
             no masks either: no « Catégories ». -->
        <app-live-tiles-page
            [channels]="channels()"
            [rows]="rows()"
            [tileOf]="tileOf"
            [searchTerm]="searchTerm()"
            [searchField]="false"
            [loading]="waiting()"
            [favorites]="favoriteCount()"
            [favoriteIds]="favoriteIds()"
            [tilePrograms]="tilePrograms()"
            [refreshCommand]="refreshCommand"
            [refreshHint]="'PORTALS.REFRESH_CHANNEL_LIST'"
            [categoriesCommand]="null"
            [sortMode]="sortMode()"
            (sortModeChange)="sortModeChange.emit($event)"
            [railFolded]="categoriesFolded()"
            [panelsHidden]="sidebarCollapsed()"
            (channelActivated)="channelActivated.emit($event)"
            (favoriteToggled)="favoriteToggled.emit($event)"
            (drawnRowsChange)="drawnChannelsChanged.emit($event)"
            (visibleRowsChange)="visibleChannelsChanged.emit($event)"
        >
            @if (waiting()) {
                <div liveTilesNotice class="all-items-progress" role="status">
                    <mat-spinner diameter="14" aria-hidden="true" />
                    <span>{{
                        'PORTALS.LOADING_ALL_CHANNELS' | translate
                    }}</span>
                    @if (progress(); as load) {
                        <span class="all-items-progress__count"
                            >{{ load.loaded }}/{{ load.total }}</span
                        >
                    }
                </div>
            }
        </app-live-tiles-page>
    `,
    styleUrl: './stalker-itv-all-items.component.scss',
})
export class StalkerItvAllItemsComponent {
    /** The whole portal, for the header. */
    readonly channels = input<StalkerItvChannel[]>([]);
    /** The channels the grid shows, searched and sorted by the page. */
    readonly rows = input<readonly StalkerItvChannel[]>([]);
    readonly loading = input(false);
    readonly progress = input<StalkerItvLoadProgress | null>(null);
    readonly searchTerm = input('');
    readonly sortMode = input<PortalChannelSortMode>('server');
    readonly favoriteIds = input<ReadonlySet<string>>(new Set<string>());
    readonly sidebarCollapsed = input(false);
    readonly categoriesFolded = input(false);
    readonly showEpg = input(false);
    readonly epgPrograms = input<ReadonlyMap<string | number, EpgProgram>>(
        new Map()
    );
    readonly epgProgress = input<ReadonlyMap<string | number, number>>(
        new Map()
    );

    readonly channelActivated = output<StalkerItvChannel>();
    readonly favoriteToggled = output<StalkerItvChannel>();
    readonly refreshRequested = output<void>();
    readonly sortModeChange = output<PortalChannelSortMode>();
    /** The channels drawn, whose programmes the guide already has. */
    readonly drawnChannelsChanged = output<readonly StalkerItvChannel[]>();
    /** The channels on screen, whose programmes are worth asking for. */
    readonly visibleChannelsChanged = output<readonly StalkerItvChannel[]>();

    protected readonly tileOf = stalkerLiveTile;

    /** The portal's first load; a refresh keeps the channels it had. */
    readonly waiting = computed(
        () => this.loading() && this.channels().length === 0
    );

    readonly refreshCommand: CatalogShowcaseCommand = {
        run: () => this.refreshRequested.emit(),
        enabled: computed(() => !this.loading()),
        busy: this.loading,
    };

    /** The favourites this portal still lists. */
    readonly favoriteCount = computed(() => {
        const favorites = this.favoriteIds();
        if (favorites.size === 0) return 0;
        return this.channels().filter((channel) =>
            favorites.has(normalizeStalkerEntityId(channel.id))
        ).length;
    });

    readonly tilePrograms = computed<ReadonlyMap<
        string,
        GridTileProgram
    > | null>(() => {
        if (!this.showEpg()) return null;
        const progress = this.epgProgress();
        return new Map(
            Array.from(this.epgPrograms(), ([id, program]) => [
                String(id),
                { program, progress: progress.get(id) ?? null },
            ])
        );
    });
}
