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
import {
    takeUntilDestroyed,
    toObservable,
    toSignal,
} from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import {
    delay,
    filter,
    map,
    of,
    scan,
    skip,
    startWith,
    Subject,
    switchMap,
    take,
    tap,
    throttle,
} from 'rxjs';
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
    TILE_PASSING_GAP_MS,
} from '@iptvnator/portal/shared/ui';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    type Channel,
    type EpgChannelMetadata,
    type EpgProgram,
    epgProviderClockMs,
    foldSearchText,
    isForeignLanguageItem,
} from '@iptvnator/shared/interfaces';
import { onWallClock } from '@iptvnator/shared/epg';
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
            (visibleRowsChange)="rest($event)"
            [rowsPassing]="pass"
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
    private readonly visible = linkedSignal<
        readonly Channel[],
        readonly Channel[]
    >({ source: this.channels, computation: () => [] });
    /** Those of the last stop: a logo redraws every tile, it waits for one. */
    private readonly rested = linkedSignal<
        readonly Channel[],
        readonly Channel[]
    >({ source: this.channels, computation: () => [] });
    private readonly passed = new Subject<readonly Channel[]>();
    private readonly stops = new Subject<void>();
    private readonly answered = new Subject<void>();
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
    private readonly scope = computed(() =>
        this.playlistGuides().length > 0
            ? { sourceUrls: this.playlistGuides() }
            : undefined
    );
    private readonly reading = computed(() => ({
        on: this.guide(),
        scope: this.scope(),
        // Read again at each of them: a minute gone, a guide just imported,
        // the display offset changed.
        again: [
            this.tick(),
            this.guidesImported(),
            this.settings.resolvedEpgOffsetMinutes(),
        ],
    }));
    /** The programmes of the tiles on screen, with the tiles they are for. */
    private readonly answers = toSignal(
        toObservable(
            computed(() => ({ ...this.reading(), channels: this.visible() }))
        ).pipe(
            switchMap(({ on, scope, channels }) => {
                const keys = on ? lookupKeys(channels) : [];
                const programs =
                    keys.length > 0
                        ? this.epg.getCurrentProgramsForChannels(keys, scope)
                        : of(NO_PROGRAMS);
                return programs.pipe(
                    map((programs) => ({ channels, programs }))
                );
            }),
            tap(() => this.answered.next())
        ),
        { initialValue: { channels: [], programs: NO_PROGRAMS } }
    );
    private readonly metadata = toSignal(
        toObservable(
            computed(() => ({ ...this.reading(), channels: this.rested() }))
        ).pipe(
            switchMap(({ on, scope, channels }) => {
                const keys = on ? lookupKeys(channels) : [];
                return keys.length > 0
                    ? this.epg.getChannelMetadataForChannels(keys, scope)
                    : of(NO_METADATA);
            })
        ),
        { initialValue: NO_METADATA }
    );
    /**
     * What the guide said last of the tiles on screen, under its answer: the
     * page opened again came without a programme, then filled
     * (5-DIRECT-M3U-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
     */
    private readonly known = computed(() => {
        const channels = this.visible();
        const programs = this.epg.lastProgramsForChannels(
            lookupKeys(channels),
            this.scope()
        );
        return { channels, programs };
    });
    /** By address, as the tiles; a progress is in the guide's own clock. */
    readonly tilePrograms = computed<ReadonlyMap<
        string,
        GridTileProgram
    > | null>(() => {
        if (!this.guide()) return null;
        const now = epgProviderClockMs(
            Date.now(),
            this.settings.resolvedEpgOffsetMinutes()
        );
        const tiles = new Map<string, GridTileProgram>();
        for (const { channels, programs } of [this.known(), this.answers()]) {
            for (const channel of channels) {
                const key = resolveChannelEpgLookupKey(channel);
                const program = programs.get(key);
                if (program) {
                    tiles.set(channel.url, {
                        program,
                        progress: calculateEpgProgress(program, now),
                    });
                } else if (program === null) {
                    // Nothing on, says the answer: it has the last word.
                    tiles.delete(channel.url);
                }
            }
        }
        return tiles;
    });

    /**
     * The logos its guides gave last, for every tile at once: the page opened
     * again came with the channels' letters, then took its logos
     * (5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4).
     */
    private readonly lastLogos = computed(() =>
        this.guide() ? this.epg.lastChannelLogos(this.scope()) : NO_LOGOS
    );
    /** The guide's logos, kept as the tiles scroll: a tile is redrawn for a new one only. */
    private readonly icons = linkedSignal<
        {
            last: ReadonlyMap<string, string>;
            found: ReadonlyMap<string, { iconUrl?: string | null } | null>;
        },
        ReadonlyMap<string, string>
    >({
        source: () => ({ last: this.lastLogos(), found: this.metadata() }),
        computation: ({ last, found }, previous) => {
            // Read once: what the guide answers after it is newer.
            let icons =
                previous?.source.last === last
                    ? previous.value
                    : new Map([...(previous?.value ?? NO_LOGOS), ...last]);
            for (const [key, channel] of found) {
                const icon = channel?.iconUrl?.trim();
                if (icon && icons.get(key) !== icon) {
                    icons = new Map(icons).set(key, icon);
                }
            }
            return icons;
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
            const stopTicks = onWallClock(GUIDE_REFRESH_MS, () =>
                this.tick.update((tick) => tick + 1)
            );
            onCleanup(stopTicks);
        });
        // One read at a time, the last tiles passed over kept for the next: a
        // read thrown away at each row would show nothing before the stop.
        this.stops
            .pipe(
                startWith(undefined),
                switchMap(() =>
                    this.passed.pipe(
                        throttle(
                            () =>
                                this.answered.pipe(
                                    take(1),
                                    delay(TILE_PASSING_GAP_MS)
                                ),
                            { leading: true, trailing: true }
                        )
                    )
                ),
                takeUntilDestroyed()
            )
            .subscribe((channels) => this.visible.set(channels));
    }

    /** The grid is still: the tiles on screen. */
    rest(channels: readonly Channel[]): void {
        this.stops.next();
        this.visible.set(channels);
        this.rested.set(channels);
    }

    /**
     * The tiles a scroll is passing over: their programmes are in this PC's
     * guide, no provider is asked (5-M3U-TUILES-PROGRAMME-300-MS-F2).
     */
    readonly pass = (channels: readonly Channel[]): void =>
        this.passed.next(channels);

    toggleFavorite(channel: Channel): void {
        this.store.dispatch(FavoritesActions.updateFavorites({ channel }));
    }
}

const NO_PROGRAMS: ReadonlyMap<string, EpgProgram | null> = new Map();
const NO_METADATA: ReadonlyMap<string, EpgChannelMetadata | null> = new Map();
const NO_LOGOS: ReadonlyMap<string, string> = new Map();

function lookupKeys(channels: readonly Channel[]): string[] {
    const keys = channels.map((channel) => resolveChannelEpgLookupKey(channel));
    return [...new Set(keys.filter((key): key is string => !!key))];
}
