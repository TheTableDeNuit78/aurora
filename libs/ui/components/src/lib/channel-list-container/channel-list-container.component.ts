import { CommonModule } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    Input,
    input,
    OnDestroy,
    OnInit,
    output,
    signal,
    untracked,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { injectListSearchTerm } from '@iptvnator/portal/shared/util';
import {
    ChannelActions,
    FavoritesActions,
    PlaylistActions,
    resolveChannelEpgLookupKey,
    selectActive,
    selectFavorites,
} from '@iptvnator/m3u-state';
import {
    BehaviorSubject,
    combineLatest,
    debounceTime,
    filter,
    firstValueFrom,
    map,
    Subscription,
} from 'rxjs';
import {
    EpgPreferencesService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    foldSearchText,
    Channel,
    EpgProgram,
    isForeignLanguageItem,
    isM3uRecentlyViewedItem,
    normalizeStalkerDate,
    PlaylistMeta,
    PlaylistRecentlyViewedItem,
} from '@iptvnator/shared/interfaces';
import { onWallClock } from '@iptvnator/shared/epg';
import { normalizeEpgUrls } from '@iptvnator/shared/m3u-utils';
import { AllChannelsViewComponent } from './all-channels-view/all-channels-view.component';
import { FavoritesViewComponent } from './favorites-view/favorites-view.component';
import { GroupsViewComponent } from './groups-view/groups-view.component';
import type { GroupManagementDialogGroup } from './groups-view/group-management-dialog/group-management-dialog.component';
import {
    RecentViewComponent,
    RecentViewItem,
} from './recent-view/recent-view.component';
import { ChannelListLoadingStateComponent } from '../channel-list-loading-state/channel-list-loading-state.component';

function groupChannelsByTitle(channels: Channel[]): Record<string, Channel[]> {
    return channels.reduce<Record<string, Channel[]>>((groups, channel) => {
        const key = channel.group?.title ?? '';
        if (!groups[key]) {
            groups[key] = [];
        }
        groups[key].push(channel);
        return groups;
    }, {});
}

function mapChannelsByFirstUrl(channels: Channel[]): Map<string, Channel> {
    const channelsByUrl = new Map<string, Channel>();

    for (const channel of channels) {
        const channelUrl = channel.url;
        if (!channelsByUrl.has(channelUrl)) {
            channelsByUrl.set(channelUrl, channel);
        }
    }

    return channelsByUrl;
}

const EPG_AVAILABILITY_REFRESH_DEBOUNCE_MS = 2000;

@Component({
    selector: 'app-channel-list-container',
    templateUrl: './channel-list-container.component.html',
    styleUrls: ['./channel-list-container.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AllChannelsViewComponent,
        ChannelListLoadingStateComponent,
        CommonModule,
        FavoritesViewComponent,
        GroupsViewComponent,
        MatIconModule,
        RecentViewComponent,
        TranslatePipe,
    ],
})
export class ChannelListContainerComponent implements OnInit, OnDestroy {
    private readonly epgService = inject(EpgService);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly store = inject(Store);
    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly settingsStore = inject(SettingsStore);
    /** Route-aware playlist ID for recent-item mutations */
    private readonly resolvedPlaylistId =
        this.playlistContext.resolvedPlaylistId;
    protected readonly activePlaylist = this.playlistContext.activePlaylist;

    /** Map of channel ID to current EPG program */
    readonly channelEpgMap = signal(new Map<string, EpgProgram | null>());
    readonly channelIconMap = signal(new Map<string, string>());

    /** What stops the EPG refresh and the progress updates. */
    private readonly stopClocks: Array<() => void> = [];
    /** The EPG fetch in flight; a newer fetch cancels it so a stale map never lands. */
    private epgFetchSubscription?: Subscription;

    /** Global progress tick signal - triggers re-computation of progress percentages */
    readonly progressTick = signal(0);

    private epgAvailabilitySubscription?: Subscription;

    /** Whether to show EPG data in channel items */
    private readonly globalEpgUrls = computed(() =>
        normalizeEpgUrls(this.settingsStore.epgUrl())
    );
    readonly playlistEpgUrls = computed(() => {
        const playlist = this.activePlaylist();
        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return [];
        }

        return normalizeEpgUrls(playlist.epgUrls ?? []);
    });
    readonly shouldShowEpg = computed(
        () =>
            this.epgPreferences.enabled() &&
            this.runtime.supportsEpg &&
            (this.globalEpgUrls().length > 0 ||
                this.playlistEpgUrls().length > 0)
    );
    private readonly epgSourceRefreshKey = computed(() => {
        if (!this.epgPreferences.enabled() || !this.runtime.supportsEpg) {
            return '';
        }

        const globalUrls = this.globalEpgUrls();
        const playlistUrls = this.playlistEpgUrls();
        if (globalUrls.length === 0 && playlistUrls.length === 0) {
            return '';
        }

        return JSON.stringify({
            globalUrls: Array.from(new Set(globalUrls)).sort(),
            playlistUrls: Array.from(new Set(playlistUrls)).sort(),
        });
    });

    /** Item size for virtual scroll - compact when no EPG */
    readonly itemSize = computed(() => (this.shouldShowEpg() ? 68 : 52));

    /** Active view (all, groups, favorites, recent) */
    readonly activeView = input<string>('all');
    readonly channelsLoading = input(false);
    readonly recentItems = input<PlaylistRecentlyViewedItem[]>([]);
    readonly sidebarWidth = input<number | null>(null);
    /**
     * Search term supplied by the host instead of the workspace header's
     * `?q=` query parameter — the fullscreen channel panel has its own field
     * because the header is not reachable in fullscreen. `null` keeps the
     * route-driven term.
     */
    readonly searchTerm = input<string | null>(null);
    /**
     * Drops the per-view chrome (the favorites/recent context header and the
     * all-channels/groups title, sort and collapse headers). The fullscreen
     * channel panel picks the view with its own switcher and owns the search
     * row, so those headers would only stack under it. Sorting still follows
     * the sidebar's persisted choice.
     */
    readonly compact = input(false);
    /**
     * A second list instance beside the sidebar (the fullscreen channel
     * panel) must not stop playback when it unmounts; only the page's own
     * list owns the active channel.
     */
    readonly resetActiveChannelOnDestroy = input(true);
    /** Groups view only: the groups without their channels, shown as tiles. */
    readonly railOnly = input(false);
    readonly sidebarWidthRequested = output<number>();
    readonly sidebarWidthRequestEnded = output<number>();
    readonly sidebarToggleRequested = output<void>();
    /** Groups view only: the group whose channels are currently listed. */
    readonly selectedGroupChange = output<string | null>();
    private readonly barSearchTerm = injectListSearchTerm(this.route);
    /** The host's own field, else the bar's, each letter as it is typed. */
    readonly workspaceSearchTerm = computed(() =>
        foldSearchText((this.searchTerm() ?? this.barSearchTerm()).trim())
    );

    readonly currentUrl = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd),
            map((event) => (event as NavigationEnd).urlAfterRedirects)
        ),
        { initialValue: this.router.url }
    );

    readonly viewTitle = computed(() => {
        const view = this.activeView();
        const url = this.currentUrl();
        if (view === 'all') return 'CHANNELS.ALL_CHANNELS';
        if (view === 'groups') return 'CHANNELS.GROUPS';
        if (view === 'recent') return 'PORTALS.SIDEBAR.RECENT';
        if (view === 'favorites') {
            return url.includes('/workspace/global-favorites')
                ? 'HOME.PLAYLISTS.GLOBAL_FAVORITES'
                : 'CHANNELS.FAVORITES';
        }
        return '';
    });

    /** Channels array */
    _channelList: Channel[] = [];
    private readonly channelListSignal = signal<Channel[]>([]);
    private channelList$ = new BehaviorSubject<Channel[]>([]);
    private lastEpgSourceRefreshKey = '';
    private readonly epgSourceRefreshEffect = effect(() => {
        const refreshKey = this.epgSourceRefreshKey();
        if (refreshKey === this.lastEpgSourceRefreshKey) {
            return;
        }

        this.lastEpgSourceRefreshKey = refreshKey;
        if (!refreshKey || this._channelList.length === 0) {
            return;
        }

        untracked(() => {
            this.fetchEpgForChannels(this._channelList, true);
        });
    });
    private appliedEpgOffsetMinutes: number | null = null;
    /**
     * A changed display offset moves "now" in the provider's clock, so the
     * current-programme map is fetched again (`EpgService` tags its cache
     * with the offset, so this is a real refetch rather than a cache hit).
     * The first run only records the initial value.
     */
    private readonly epgOffsetRefreshEffect = effect(() => {
        const offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes();
        if (this.appliedEpgOffsetMinutes === offsetMinutes) {
            return;
        }
        const isInitial = this.appliedEpgOffsetMinutes === null;
        this.appliedEpgOffsetMinutes = offsetMinutes;
        if (isInitial || this._channelList.length === 0) {
            return;
        }

        untracked(() => {
            this.fetchEpgForChannels(this._channelList);
        });
    });

    get channelList(): Channel[] {
        return this._channelList;
    }

    @Input()
    set channelList(value: Channel[]) {
        const safeValue = value ?? [];
        this._channelList = safeValue;
        this.channelListSignal.set(safeValue);
        this.channelList$.next(safeValue);
        this.fetchEpgForChannels(safeValue, true);
    }

    readonly hiddenGroupTitles = computed(() => {
        const playlist = this.activePlaylist();

        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return [];
        }

        return playlist.hiddenGroupTitles ?? [];
    });

    /** Whether the channel views render instead of the generic empty state. */
    readonly showChannelViews = computed(
        () => this.displayedChannels().length > 0
    );
    /**
     * The channels of the playlist shown to Hugo. All views, the fullscreen
     * panel and numeric zapping derive from this list. Aurora has no parental
     * lock (Hugo, 17 Nov 2026 at 03:19); with "Show French content only" (on
     * by default, Hugo at 03:51) a channel whose group or name is of another
     * language leaves it — the group management dialog still lists them all.
     */
    private readonly visibleChannelList = computed(() => {
        const channels = this.channelListSignal();
        if (this.settingsStore.showFrenchContentOnly?.() === false) {
            return channels;
        }
        return channels.filter(
            (channel) =>
                !isForeignLanguageItem(channel.group?.title, channel.name)
        );
    });
    private readonly visibleChannelList$ = toObservable(
        this.visibleChannelList
    );
    /** Every group with its size, for the management dialog. */
    readonly managementGroups = computed<GroupManagementDialogGroup[]>(() =>
        Object.entries(groupChannelsByTitle(this.channelListSignal())).map(
            ([key, channels]) => ({ key, count: channels.length })
        )
    );

    /** Displayed channels - the whole playlist */
    readonly displayedChannels = computed(() => {
        return this.visibleChannelList();
    });

    /** Object with channels sorted by groups */
    readonly groupedChannels = computed(() =>
        groupChannelsByTitle(this.displayedChannels())
    );

    readonly recentChannelItems = computed<RecentViewItem[]>(() => {
        const channels = this.visibleChannelList();
        const recentItems = this.recentItems();
        const channelsByUrl = new Map(
            channels.map((channel) => [channel.url, channel] as const)
        );
        const channelsById = new Map(
            channels.map((channel) => [channel.id, channel] as const)
        );
        const seenUrls = new Set<string>();

        return [...recentItems]
            .filter(isM3uRecentlyViewedItem)
            .sort(
                (a, b) =>
                    new Date(normalizeStalkerDate(b.added_at)).getTime() -
                    new Date(normalizeStalkerDate(a.added_at)).getTime()
            )
            .reduce<RecentViewItem[]>((acc, item) => {
                const channelUrl = item.url?.trim();
                if (!channelUrl || seenUrls.has(channelUrl)) {
                    return acc;
                }

                const channel =
                    channelsByUrl.get(channelUrl) ||
                    (item.channel_id
                        ? channelsById.get(item.channel_id)
                        : undefined);

                if (!channel) {
                    return acc;
                }

                seenUrls.add(channel.url);
                acc.push({
                    channel,
                    viewedAt: normalizeStalkerDate(item.added_at),
                });
                return acc;
            }, []);
    });

    /** Selected channel */
    readonly activeChannel = this.store.selectSignal(selectActive);

    /** Active channel URL for highlighting */
    readonly activeChannelUrl = computed(() => this.activeChannel()?.url);

    /** Set of favorite channel URLs for quick lookup */
    private readonly _favorites = this.store.selectSignal(selectFavorites);
    readonly favoriteIds = computed(() => new Set(this._favorites()));

    /** List with favorites */
    favorites$ = combineLatest([
        this.store.select(selectFavorites),
        this.visibleChannelList$,
    ]).pipe(
        map(([favoriteChannelIds, channelList]) => {
            const channelsByUrl = mapChannelsByFirstUrl(channelList);

            return favoriteChannelIds
                .map((favoriteChannelId) =>
                    channelsByUrl.get(favoriteChannelId)
                )
                .filter((channel): channel is Channel => channel !== undefined);
        })
    );

    ngOnInit(): void {
        this.epgAvailabilitySubscription = this.epgService.epgAvailable$
            .pipe(
                filter((available) => available),
                debounceTime(EPG_AVAILABILITY_REFRESH_DEBOUNCE_MS)
            )
            .subscribe(() => {
                this.fetchEpgForChannels(this._channelList);
            });

        // The EPG on each whole minute, the progress bars twice as often.
        this.stopClocks.push(
            onWallClock(60_000, () =>
                this.fetchEpgForChannels(this._channelList)
            ),
            onWallClock(30_000, () => this.progressTick.update((v) => v + 1))
        );
    }

    ngOnDestroy(): void {
        if (this.resetActiveChannelOnDestroy()) {
            this.store.dispatch(ChannelActions.resetActiveChannel());
        }

        this.stopClocks.forEach((stop) => stop());
        this.epgAvailabilitySubscription?.unsubscribe();
        this.epgFetchSubscription?.unsubscribe();
        this.channelList$.complete();
    }

    /**
     * Fetches EPG data for all channels. A list just opened, or read in
     * another guide, shows meanwhile what that guide said last: its rows came
     * without their programme nor their logo, then filled
     * (5-DIRECT-M3U-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4, 5-DIRECT-M3U-REVENU-
     * LOGOS-DU-GUIDE-F4).
     */
    private fetchEpgForChannels(channels: Channel[], opening = false): void {
        // A fetch started for a previous channel list, EPG scope or display
        // offset must not install its map after this one: cancel it first.
        this.epgFetchSubscription?.unsubscribe();
        if (!channels || channels.length === 0) {
            this.channelEpgMap.set(new Map());
            this.channelIconMap.set(new Map());
            return;
        }

        const channelIds = Array.from(
            new Set(
                channels
                    .map((channel) => resolveChannelEpgLookupKey(channel))
                    .filter((id) => !!id)
            )
        );

        const epgLookupOptions = this.getPlaylistEpgLookupOptions();

        if (opening) {
            const last = this.epgService.lastProgramsForChannels(
                channelIds,
                epgLookupOptions
            );
            this.channelEpgMap.update((shown) => new Map([...shown, ...last]));
            const logos = this.epgService.lastChannelLogos(epgLookupOptions);
            this.channelIconMap.update(
                (shown) => new Map([...shown, ...logos])
            );
        }

        // Each as it comes: the programmes never wait for the logos, nor end
        // their request. Added to the programmes' own subscription, it was
        // dropped as soon as they had answered
        // (5-DIRECT-M3U-LOGOS-PERDUS-F3).
        const asked = new Subscription();
        this.epgFetchSubscription = asked;
        asked.add(
            this.epgService
                .getCurrentProgramsForChannels(channelIds, epgLookupOptions)
                .subscribe((epgMap) => this.channelEpgMap.set(epgMap))
        );
        asked.add(
            this.epgService
                .getChannelMetadataForChannels(channelIds, epgLookupOptions)
                .subscribe((metadataMap) =>
                    this.channelIconMap.set(
                        new Map(
                            Array.from(
                                metadataMap.entries(),
                                ([channelId, metadata]) => [
                                    channelId,
                                    metadata?.iconUrl?.trim() || '',
                                ]
                            )
                        )
                    )
                )
        );
    }

    private getPlaylistEpgLookupOptions():
        { sourceUrls: string[] } | undefined {
        const sourceUrls = this.playlistEpgUrls();
        return sourceUrls.length > 0 ? { sourceUrls } : undefined;
    }

    /**
     * Handles channel selection from any tab
     */
    onChannelSelected(channel: Channel): void {
        this.store.dispatch(ChannelActions.setActiveChannel({ channel }));
    }

    /** Nothing plays any more: the page shows its tiles again. */
    leaveChannel(): void {
        this.store.dispatch(ChannelActions.resetActiveChannel());
    }

    onChannelPlaybackRequested(channel: Channel): void {
        this.store.dispatch(
            ChannelActions.setActiveChannel({
                channel,
                startPlayback: true,
            })
        );
    }

    /**
     * Handles favorite toggle from favorites tab
     */
    onFavoriteToggled(event: { channel: Channel; event: MouseEvent }): void {
        event.event.stopPropagation();
        this.store.dispatch(
            FavoritesActions.updateFavorites({ channel: event.channel })
        );
    }

    onHiddenGroupTitlesChanged(hiddenGroupTitles: string[]): void {
        const playlist = this.activePlaylist();

        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return;
        }

        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    _id: playlist._id,
                    hiddenGroupTitles,
                } as PlaylistMeta,
            })
        );
    }

    /**
     * Handles favorites reorder from drag-drop
     */
    onFavoritesReordered(channelIds: string[]): void {
        this.store.dispatch(FavoritesActions.setFavorites({ channelIds }));
    }

    async removeRecentChannel(channelUrl: string): Promise<void> {
        const playlistId = this.resolvedPlaylistId();
        if (!playlistId) {
            return;
        }

        const updatedPlaylist = await firstValueFrom(
            this.playlistsService.removeFromM3uRecentlyViewed(
                playlistId,
                channelUrl
            )
        );

        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({
                persist: false,
                playlist: {
                    _id: playlistId,
                    recentlyViewed: updatedPlaylist?.recentlyViewed ?? [],
                } as PlaylistMeta,
            }) as any
        );
    }

    onSidebarWidthRequested(width: number): void {
        this.sidebarWidthRequested.emit(width);
    }

    onSidebarWidthRequestEnded(width: number): void {
        this.sidebarWidthRequestEnded.emit(width);
    }
}
