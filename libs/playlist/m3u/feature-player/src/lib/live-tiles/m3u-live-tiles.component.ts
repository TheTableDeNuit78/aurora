import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    linkedSignal,
    output,
    signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { filter, forkJoin, of, scan, skip, switchMap } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import {
    FavoritesActions,
    resolveChannelEpgLookupKey,
    selectFavorites,
} from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    type GridListItem,
    type GridTileProgram,
    LiveTilesPageComponent,
} from '@iptvnator/portal/shared/ui';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    type Channel,
    epgProviderClockMs,
    foldSearchText,
    isForeignLanguageItem,
} from '@iptvnator/shared/interfaces';
import { normalizeEpgUrls } from '@iptvnator/shared/m3u-utils';
import {
    AllChannelsSortService,
    calculateEpgProgress,
    GroupChannelsSortService,
    prepareChannelNameSearch,
    resolveChannelLogo,
    searchChannelsByName,
    sortPlaylistChannelItems,
} from '@iptvnator/ui/components';

/** The programmes on air are asked for again as often as the list's are. */
const GUIDE_REFRESH_MS = 60_000;

/**
 * « Toutes les chaînes » of an M3U playlist, or the selected one of its
 * groups, while nothing plays: Direct's own page (Hugo, 19 Dec 2026 at 01:12 :
 * « Poir tout les écrans que IPTVnator a soit fait les supprimer, ou e les
 * refaire ect »), in the place of « select a channel » beside the list. The
 * same channels as the list, in its order: one that plays brings the list
 * back, where the player's « suivant » is read.
 */
@Component({
    selector: 'app-m3u-live-tiles',
    imports: [LiveTilesPageComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <!-- The bar's search filters this page, as it does the list: no second
             field. « Gérer les groupes » masks groups in their own view, not
             here: no « Catégories ». No categories column either: the groups
             stand in the player's own, so the page keeps its width. -->
        <app-live-tiles-page
            [channels]="shown()"
            [rows]="rows()"
            [tileOf]="tileOf()"
            [searchTerm]="searchTerm()"
            [searchField]="false"
            [loading]="waiting()"
            [guideCount]="guideCount()"
            [favorites]="favoriteCount()"
            [favoriteIds]="favoriteIds()"
            [tilePrograms]="tilePrograms()"
            [refreshHint]="'PORTALS.REFRESH_CHANNEL_LIST'"
            [categoriesCommand]="null"
            [sortMode]="sort().mode()"
            (sortModeChange)="sort().set($event)"
            [columnless]="true"
            [panelsHidden]="besideRestore()"
            (channelActivated)="channelActivated.emit($event)"
            (favoriteToggled)="toggleFavorite($event)"
            (visibleRowsChange)="visible.set($event)"
        />
    `,
    styles: `
        :host {
            display: flex;
            flex: 1;
            flex-direction: column;
            width: 100%;
            min-height: 0;
        }
    `,
})
export class M3uLiveTilesComponent {
    private readonly store = inject(Store);
    private readonly epg = inject(EpgService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);
    private readonly playlist = inject(PlaylistContextFacade).activePlaylist;
    private readonly allSort = inject(AllChannelsSortService);
    private readonly groupSort = inject(GroupChannelsSortService);
    /** The list's own sort: the tiles and the list never disagree. */
    readonly sort = computed(() =>
        this.group() === undefined ? this.allSort : this.groupSort
    );

    readonly channels = input<readonly Channel[]>([]);
    readonly loading = input(false);
    /** The bar's search, as typed. */
    readonly searchTerm = input('');
    /** The group shown, by title; null: none is; undefined: every channel. */
    readonly group = input<string | null | undefined>(undefined);
    /** The groups are hidden: the button that brings them back floats here. */
    readonly besideRestore = input(false);
    readonly channelActivated = output<Channel>();

    /** The list's channels: without the other languages while Hugo hides them. */
    readonly shown = computed(() => {
        const group = this.group();
        const channels =
            group === undefined
                ? this.channels()
                : this.channels().filter(
                      (channel) => (channel.group?.title ?? '') === group
                  );
        return this.settings.showFrenchContentOnly?.() === false
            ? channels
            : channels.filter(
                  (channel) =>
                      !isForeignLanguageItem(channel.group?.title, channel.name)
              );
    });
    /** In the list's order, apart from the search: folded once by it. */
    private readonly sorted = computed(() =>
        sortPlaylistChannelItems(
            this.shown(),
            this.sort().mode(),
            (channel) => channel.name
        )
    );
    readonly rows = computed(() => {
        const term = foldSearchText(this.searchTerm().trim());
        const sorted = this.sorted();
        if (!term) {
            prepareChannelNameSearch(sorted);
            return sorted;
        }
        // A group found by its own name keeps all its channels, as in the list.
        return foldSearchText(this.group() ?? '').includes(term)
            ? sorted
            : searchChannelsByName(sorted, term);
    });
    readonly waiting = computed(
        () => this.loading() && this.shown().length === 0
    );

    /** The favourites are kept by their address: so is a tile. */
    private readonly favorites = this.store.selectSignal(selectFavorites);
    readonly favoriteIds = computed<ReadonlySet<string>>(
        () => new Set(this.favorites())
    );
    readonly favoriteCount = computed(() => {
        const favorites = this.favoriteIds();
        if (favorites.size === 0) return 0;
        const found = new Set<string>();
        for (const { url } of this.shown()) {
            if (favorites.has(url)) found.add(url);
        }
        return found.size;
    });

    private readonly playlistGuides = computed(
        () => normalizeEpgUrls(this.playlist()?.epgUrls ?? []),
        { equal: (a, b) => a.join('\n') === b.join('\n') }
    );
    /** A guide to read: the list's own rule (`shouldShowEpg`). */
    readonly guide = computed(
        () =>
            this.epgPreferences.enabled() &&
            this.runtime.supportsEpg &&
            (normalizeEpgUrls(this.settings.epgUrl()).length > 0 ||
                this.playlistGuides().length > 0)
    );
    /** The channels naming a guide channel; null without any guide to read. */
    readonly guideCount = computed(() =>
        this.guide()
            ? this.shown().filter((channel) => channel.tvg?.id?.trim()).length
            : null
    );

    /** The tiles on screen: the only ones whose programmes are asked for. */
    readonly visible = linkedSignal<readonly Channel[], readonly Channel[]>({
        source: this.channels,
        computation: () => [],
    });
    private readonly tick = signal(0);
    /**
     * The guides imported since the page opened, counted: the service says
     * « available » again after each, and a signal of that word alone would
     * not change (the programmes then waited for the next minute).
     */
    private readonly guidesImported = toSignal(
        this.epg.epgAvailable$.pipe(
            skip(1),
            filter(Boolean),
            scan((count) => count + 1, 0)
        ),
        { initialValue: 0 }
    );
    private readonly asked = computed(() => ({
        keys: this.guide() ? lookupKeys(this.visible()) : [],
        // Read again at each of them: a minute gone, a guide just imported,
        // the display offset changed.
        again: [
            this.tick(),
            this.guidesImported(),
            this.settings.resolvedEpgOffsetMinutes(),
        ],
        sourceUrls: this.playlistGuides(),
    }));
    private readonly answers = toSignal(
        toObservable(this.asked).pipe(
            switchMap(({ keys, sourceUrls }) => {
                if (keys.length === 0) return of(NO_ANSWER);
                const scope =
                    sourceUrls.length > 0 ? { sourceUrls } : undefined;
                return forkJoin({
                    programs: this.epg.getCurrentProgramsForChannels(
                        keys,
                        scope
                    ),
                    metadata: this.epg.getChannelMetadataForChannels(
                        keys,
                        scope
                    ),
                });
            })
        ),
        { initialValue: NO_ANSWER }
    );
    /** By address, as the tiles; a progress is in the guide's own clock. */
    readonly tilePrograms = computed<ReadonlyMap<
        string,
        GridTileProgram
    > | null>(() => {
        if (!this.guide()) return null;
        const { programs } = this.answers();
        const now = epgProviderClockMs(
            Date.now(),
            this.settings.resolvedEpgOffsetMinutes()
        );
        const tiles = new Map<string, GridTileProgram>();
        for (const channel of this.visible()) {
            const key = resolveChannelEpgLookupKey(channel);
            const program = key ? programs.get(key) : null;
            if (program) {
                tiles.set(channel.url, {
                    program,
                    progress: calculateEpgProgress(program, now),
                });
            }
        }
        return tiles;
    });

    /** The guide's logos, kept as the tiles scroll: a tile is redrawn for a new one only. */
    private readonly icons = linkedSignal<
        ReadonlyMap<string, { iconUrl?: string | null } | null>,
        ReadonlyMap<string, string>
    >({
        source: () => this.answers().metadata,
        computation: (metadata, previous) => {
            const kept = previous?.value ?? new Map<string, string>();
            const next = new Map(kept);
            let changed = false;
            for (const [key, channel] of metadata) {
                const icon = channel?.iconUrl?.trim();
                if (icon && kept.get(key) !== icon) {
                    next.set(key, icon);
                    changed = true;
                }
            }
            return changed ? next : kept;
        },
    });
    readonly tileOf = computed(() => {
        const icons = this.icons();
        return (channel: Channel): GridListItem => ({
            xtream_id: channel.url,
            title: channel.name ?? '',
            stream_icon: resolveChannelLogo(channel, icons),
        });
    });

    constructor() {
        this.allSort.restore();
        this.groupSort.restore();
        effect((onCleanup) => {
            const timer = setInterval(
                () => this.tick.update((tick) => tick + 1),
                GUIDE_REFRESH_MS
            );
            onCleanup(() => clearInterval(timer));
        });
    }

    toggleFavorite(channel: Channel): void {
        this.store.dispatch(FavoritesActions.updateFavorites({ channel }));
    }
}

const NO_ANSWER = {
    programs: new Map(),
    metadata: new Map(),
} as const;

function lookupKeys(channels: readonly Channel[]): string[] {
    const keys = channels.map((channel) => resolveChannelEpgLookupKey(channel));
    return [...new Set(keys.filter((key): key is string => !!key))];
}
