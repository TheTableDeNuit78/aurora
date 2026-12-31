import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    EpgProgram,
    epgProviderClockMs,
    foldSearchText,
    isCatalogUnavailable,
    phoneApp,
} from '@iptvnator/shared/interfaces';
import { onWallClock } from '@iptvnator/shared/epg';
import {
    collectionEpgKey,
    FavoritesChannelSortMode,
    PORTAL_SHEET_PREFETCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { ContentCardComponent } from '../content-card/content-card.component';
import {
    GridListComponent,
    GridListItem,
    GridTileProgram,
} from '../grid-list/grid-list.component';
import { GRID_PAGE_SCROLLER } from '../grid-list/grid-visible-items';
import { prefetchCollectionSheet } from './unified-collection-prefetch';
import { collectionItemHolds } from './unified-collection-search';
import { createUnifiedLiveChannelRows } from './unified-live-channel-rows';
import {
    createUnifiedLiveEpgMap,
    createUnifiedLiveEpgVisibility,
} from './unified-live-epg-map';
import { createOnScreenLiveEpgMap } from './unified-live-epg-on-screen';

/**
 * How far a programme has run at `nowMs`, in whole percent, or null when it
 * is not on air — the rail's formula (`calculateEpgProgress`), measured in
 * the provider's clock as the rail measures it.
 */
export function favoriteTileProgress(
    program: EpgProgram,
    nowMs: number
): number | null {
    const start = new Date(program.start).getTime();
    const stop = new Date(program.stop).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) {
        return null;
    }
    if (nowMs < start || nowMs >= stop) return null;
    return Math.round(((nowMs - start) / (stop - start)) * 100);
}

/** A favourite channel as Direct's tile reads it: the row's uid is its id. */
function toTile(item: UnifiedCollectionItem): GridListItem {
    return {
        xtream_id: item.uid,
        name: item.name,
        stream_icon: item.logo ?? undefined,
        tv_archive: item.tvArchive ?? null,
        tv_archive_duration: item.tvArchiveDuration ?? null,
    };
}

/**
 * Favourites' « Tout » (T14 F4; `notes/ecrans-ancien/favoris.md` § 1 point
 * 7, § 2): the family « Chaînes » — its count and « ce qui passe en ce
 * moment » — on Direct's tiles (the programme on air, its bar), then
 * « Films et séries » on the old jaquettes. A tile plays its channel in
 * IPTVnator's list and player; a jaquette opens its title; the star takes
 * the favourite away. The kinds' own pills keep IPTVnator's tabs.
 */
@Component({
    selector: 'app-unified-favorites-families',
    templateUrl: './unified-favorites-families.component.html',
    styleUrls: [
        './unified-favorites-families.component.scss',
        // « Tout » on a phone held upright (T-TEL-FAVORIS), last.
        './unified-favorites-families-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ContentCardComponent, GridListComponent, TranslatePipe],
    providers: [
        {
            // The page scrolls, not its grid: the rows on screen are read there.
            provide: GRID_PAGE_SCROLLER,
            useFactory: (): HTMLElement | null =>
                phoneApp() ? inject(ElementRef).nativeElement : null,
        },
    ],
})
export class UnifiedFavoritesFamiliesComponent {
    /** The rows on screen, in IPTVnator's order (every kind). */
    readonly items = input.required<readonly UnifiedCollectionItem[]>();
    readonly searchTerm = input('');
    /** IPTVnator's favourites sort: the tiles follow it, as the rail does. */
    readonly sortMode = input<FavoritesChannelSortMode>('custom');

    readonly channelOpened = output<UnifiedCollectionItem>();
    readonly itemSelected = output<UnifiedCollectionItem>();
    readonly removeItem = output<UnifiedCollectionItem>();

    private readonly settings = inject(SettingsStore);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });
    private readonly epgVisibility = createUnifiedLiveEpgVisibility();

    private readonly liveItems = computed(() =>
        this.items().filter((item) => item.contentType === 'live')
    );
    private readonly channelRows = createUnifiedLiveChannelRows({
        items: this.liveItems,
        searchTerm: this.searchTerm,
        mode: signal<'favorites' | 'recent'>('favorites'),
        sortMode: this.sortMode,
    });
    /** The channels in the rail's order, search applied. */
    readonly channels = computed(() => {
        const byUid = new Map(
            this.liveItems().map((item) => [item.uid, item] as const)
        );
        return this.channelRows
            .visible()
            .map((channel) => byUid.get(channel.uid))
            .filter((item): item is UnifiedCollectionItem => !!item);
    });
    readonly tiles = computed(() => this.channels().map(toTile));
    readonly tileIds = computed(
        () => new Set(this.channels().map((item) => item.uid))
    );
    /** The channels gone from the catalog, each with the words that say so. */
    readonly unavailableTiles = computed(
        () =>
            new Map(
                this.channels()
                    .filter((item) => isCatalogUnavailable(item))
                    .map(
                        (item) =>
                            [
                                item.uid,
                                item.catalogStatus === 'missing'
                                    ? 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
                                    : 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN',
                            ] as const
                    )
            )
    );

    /** Films and series together, in IPTVnator's order (never a channel). */
    readonly media = computed(() => {
        const term = foldSearchText(this.searchTerm().trim());
        return this.items().filter(
            (item) =>
                item.contentType !== 'live' &&
                (!term || collectionItemHolds(item, term))
        );
    });
    readonly hasActiveSearch = computed(
        () => this.searchTerm().trim().length > 0
    );
    readonly isUnavailable = isCatalogUnavailable;

    /** The channels on screen: the phone app asks for their programmes alone. */
    private readonly onScreen = signal<readonly UnifiedCollectionItem[]>([]);
    private readonly isPhoneApp = phoneApp() !== null;
    private readonly epg = this.isPhoneApp
        ? createOnScreenLiveEpgMap({
              onScreen: this.onScreen,
              offsetMinutes: this.settings.resolvedEpgOffsetMinutes,
          })
        : createUnifiedLiveEpgMap({
              supportsEpg:
                  this.runtime.supportsEpg || this.runtime.supportsProviderEpg,
              items: this.liveItems,
              offsetMinutes: this.settings.resolvedEpgOffsetMinutes,
          });
    private readonly tick = signal(0);
    /** The programme on air per tile, its bar moved every 30 s. */
    readonly tilePrograms = computed(() => {
        this.tick();
        const now = epgProviderClockMs(
            Date.now(),
            this.settings.resolvedEpgOffsetMinutes()
        );
        const programs = this.epg.programs();
        const shown = new Map<string, GridTileProgram>();
        for (const item of this.channels()) {
            const key = collectionEpgKey(item);
            const program = key ? programs.get(key) : null;
            if (program) {
                shown.set(item.uid, {
                    program,
                    progress: favoriteTileProgress(program, now),
                });
            }
        }
        return shown;
    });

    constructor() {
        effect(() => {
            const items = this.liveItems();
            if (this.epgVisibility.any && items.length > 0) {
                this.epg.load(items);
            } else {
                this.epg.clear();
            }
        });
        inject(DestroyRef).onDestroy(
            onWallClock(30_000, () => {
                this.tick.update((value) => value + 1);
                this.epg.refreshEnded();
            })
        );
    }

    private channelOf(tile: GridListItem): UnifiedCollectionItem | undefined {
        return this.channels().find((item) => item.uid === tile.xtream_id);
    }

    onTilesOnScreen(tiles: readonly GridListItem[]): void {
        if (!this.isPhoneApp) return;
        this.onScreen.set(
            tiles
                .map((tile) => this.channelOf(tile))
                .filter((item): item is UnifiedCollectionItem => !!item)
        );
    }

    onTileClicked(tile: GridListItem): void {
        const item = this.channelOf(tile);
        if (item && !isCatalogUnavailable(item)) this.channelOpened.emit(item);
    }

    onTileStar(tile: GridListItem): void {
        const item = this.channelOf(tile);
        if (item) this.removeItem.emit(item);
    }

    onCardClick(item: UnifiedCollectionItem): void {
        if (!isCatalogUnavailable(item)) this.itemSelected.emit(item);
    }

    /** C145 d2: a saved title rested on, or pressed, asks for its sheet. */
    onCardPrefetch(item: UnifiedCollectionItem, urgent: boolean): void {
        prefetchCollectionSheet(this.sheetPrefetch, item, urgent);
    }
}
