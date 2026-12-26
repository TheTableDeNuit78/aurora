import {
    ChannelContextMenuComponent,
    ChannelScrollFocusDirective,
} from '@iptvnator/ui/components';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    computed,
    effect,
    inject,
    Injector,
    input,
    OnDestroy,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { EMPTY, fromEvent, merge, of, Subject, Subscription } from 'rxjs';
import {
    catchError,
    debounceTime,
    filter,
    switchMap,
    tap,
} from 'rxjs/operators';
import {
    buildXtreamEpgMappingKey,
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
    XtreamItem,
} from '@iptvnator/shared/interfaces';
import {
    ChannelListItemComponent,
    ChannelListSkeletonComponent,
    EpgMappingDialogComponent,
} from '@iptvnator/ui/components';
import {
    ClickedStars,
    createLogger,
    getXtreamCatchupDays,
    isXtreamCatchupAvailable,
    PortalChannelSortMode,
    sortPortalChannelItems,
} from '@iptvnator/portal/shared/util';
import { EpgQueueService } from '@iptvnator/portal/xtream/data-access';
import {
    FavoritesService,
    XtreamFullEpgService,
    XtreamSeenFavorites,
} from '@iptvnator/portal/xtream/data-access';
import {
    liveChannelShownName,
    sameLiveLines,
    sinkStreamingPlatformChannels,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    epgProgramProgressPercent,
    hasEpgProgramEnded,
    isEpgProgramLongOver,
    pickAiringOrUpcomingEpgItem,
    toSharedEpgProgram,
} from './epg-preview-program';
import { EpgRefillLimiter } from './epg-refill-limiter.service';
import {
    epgQueueEntryFor,
    EpgRefreshContribution,
    EpgRefreshCoordinator,
    xtreamCredentialsOf,
} from './epg-refresh-coordinator.service';
import {
    injectListedChannels,
    placeListByChannel,
} from './portal-channels-list-place';
import { onRowAboutToOpen } from './row-about-to-open';
import { ThisPcGuide } from './this-pc-guide';
import { XtreamFavoriteMarksService } from './xtream-favorite-marks.service';
import {
    type LiveVersionChoice,
    LiveVersionMenuComponent,
} from '../live-stream-layout/live-version-menu.component';
import {
    prepareLiveChannelSearch,
    searchLiveChannels,
} from '../live-stream-layout/live-channel-search';
import { injectLiveChannelHiding } from '../live-stream-layout/live-channel-hiding';
import { injectSeenQualityText } from '../live-stream-layout/live-seen-quality';
import { injectHeldAside } from '../live-stream-layout/live-page-return';

export interface XtreamChannelListItem {
    readonly category_id?: string | number;
    readonly id?: string | number;
    readonly name?: string;
    readonly poster_url?: string;
    readonly stream_icon?: string;
    readonly title?: string;
    readonly type?: 'live' | 'movie' | 'series' | 'vod';
    readonly xtream_id: number;
    readonly epg_channel_id?: string | null;
    readonly tv_archive?: number | null;
    readonly tv_archive_duration?: number | string | null;
}

@Component({
    selector: 'app-portal-channels-list',
    templateUrl: './portal-channels-list.component.html',
    styleUrls: ['./portal-channels-list.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        ChannelListSkeletonComponent,
        LiveVersionMenuComponent,
        MatButtonModule,
        MatIcon,
        ScrollingModule,
        TranslatePipe,
    ],
})
export class PortalChannelsListComponent implements OnDestroy {
    readonly playClicked = output<XtreamChannelListItem>();
    readonly playbackRequested = output<XtreamChannelListItem>();
    /** Another version of a channel, from its menu (idea 44). */
    readonly versionChosen = output<LiveVersionChoice>();
    readonly sortMode = input<PortalChannelSortMode>('server');
    readonly channelsOverride = input<XtreamChannelListItem[] | null>(null);
    readonly searchTermInput = input('');
    /**
     * The fullscreen channel panel stamps a second instance of this list
     * beside the sidebar's. Only the sidebar's pane may carry the
     * `live-channels` id the category list's ArrowRight/ArrowLeft hand-off
     * targets (`ChannelScrollFocusDirective`); a duplicate id would be
     * invalid and could point that hand-off at the hidden copy.
     */
    readonly fullscreenPanelCopy = input(false);
    readonly revealRequest = input<{
        channelId: number;
        sequence: number;
    } | null>(null);
    /**
     * 3R-CASE-ROND-SONDE: the channel still starting (`liveStartingIds()`,
     * by `String(xtream_id)`) — its row's logo carries the tile's spinner, since
     * the tile leaves the screen once the player opens. Null: none.
     */
    readonly startingIds = input<ReadonlySet<string> | null>(null);

    readonly xtreamStore = inject(XtreamStore);
    /** Idea 50: what each channel watched here really sent. */
    protected readonly seenQualityText = injectSeenQualityText();
    private readonly favoritesService = inject(FavoritesService);
    private readonly favoriteMarks = inject(XtreamFavoriteMarksService);
    private readonly seenFavorites = inject(XtreamSeenFavorites);
    private readonly epgQueueService = inject(EpgQueueService);
    private readonly route = inject(ActivatedRoute);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly injector = inject(Injector);

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    readonly contextMenuChannel = signal<XtreamChannelListItem | null>(null);
    protected readonly channelHiding = injectLiveChannelHiding();
    get supportsProviderEpg(): boolean {
        return (
            this.epgPreferences.enabled() && this.runtime.supportsProviderEpg
        );
    }
    get supportsEpgMapping(): boolean {
        return this.epgPreferences.enabled() && this.runtime.supportsEpgMapping;
    }
    get channelItemSize(): number {
        return this.supportsProviderEpg ? 68 : 52;
    }
    private readonly listed = injectListedChannels(this.searchTermInput);
    readonly isSelectedTypeContentLoading = computed(
        () => this.listed().loading
    );
    readonly channels = computed(() => {
        const override = this.channelsOverride();
        return Array.isArray(override) ? override : this.listed().items;
    });
    private readonly categories = computed(() => this.listed().categories);
    private readonly term = computed(() => this.listed().term);
    /**
     * The store's own lines, which the fullscreen copy is handed too; held
     * aside, as they are, while Films is open.
     */
    private readonly showsStoreList = computed(
        () => this.channels() === this.listed().items
    );
    private readonly versionRows = injectHeldAside(
        () => this.xtreamStore.liveVersionRows() as XtreamChannelListItem[]
    );
    /** Them all, whatever word the sidebar holds. */
    private readonly rowsBeforeSearch = injectHeldAside(
        () => this.xtreamStore.liveRowsBeforeSearch() as XtreamChannelListItem[]
    );
    /**
     * A line stands at its first version's place, whichever it shows, as its
     * tile does (idea 44): the versions are put in order, never the lines —
     * the 4K chosen would go last.
     */
    readonly sortedChannels = computed(
        () => {
            const { oneLine, linesOf } = this.xtreamStore.liveLines();
            if (!oneLine() || !this.showsStoreList())
                return this.inOrder(this.channels());
            if (this.sortMode() === 'server') return this.channels();
            // Direct's own search may be on while the panel's field is empty.
            const searched = !!this.xtreamStore.categorySearchTerm().trim();
            return linesOf(this.searchedChannels(), {
                searched,
            }) as XtreamChannelListItem[];
        },
        { equal: sameLiveLines }
    );
    /**
     * Idea 44: every version of them, for the search — « canal 4k » finds the
     * 4K under its line.
     */
    private readonly searchedChannels = computed(() =>
        this.inOrder(
            this.showsStoreList() ? this.versionRows() : this.channels()
        )
    );
    /**
     * What a word typed here looks through. The panel's has nothing to do with
     * the sidebar's: « m6 » left there, « tf1 » typed over the picture looked
     * through « m6 » and found nothing (DEFAUT-CHERCHER-SUR-L-IMAGE-MOT-DE-GAUCHE,
     * 25 Dec 2026). Its field empty, the panel shows the sidebar's rows.
     */
    private readonly wordRows = computed(() =>
        this.fullscreenPanelCopy() &&
        this.showsStoreList() &&
        this.rowsBeforeSearch() !== this.versionRows()
            ? this.inOrder(this.rowsBeforeSearch())
            : this.searchedChannels()
    );
    readonly filteredChannels = computed(() => {
        const term = this.term();
        if (!term.trim()) {
            prepareLiveChannelSearch(this.wordRows);
            return this.sortedChannels();
        }
        // The sorted list is folded once, not at each letter (3R-FILTRES-PLI-LENTEUR-F5).
        return this.xtreamStore
            .liveLines()
            .linesOf(searchLiveChannels(this.wordRows(), term), {
                searched: true,
            }) as XtreamChannelListItem[];
    });

    private inOrder(channels: XtreamChannelListItem[]) {
        // A-Z reads the name as the row writes it, frames off (idea 7).
        const sorted = sortPortalChannelItems(
            channels,
            this.sortMode(),
            liveChannelShownName
        );
        // The platforms' channels stay last, as in the grid (C84 A); inside
        // one category nothing moves. The fullscreen copy hands in the same
        // store list, so it keeps the same order.
        return sinkStreamingPlatformChannels(
            sorted,
            this.categories()
        ) as XtreamChannelListItem[];
    }

    favorites = new Map<string, boolean>();
    private readonly clickedStars = new ClickedStars();
    epgPrograms = new Map<number, EpgProgram>();
    currentProgramsProgress = new Map<number, number>();

    /** Leaves the shared refresh tick; called from `ngOnDestroy`. */
    private leaveEpgRefresh?: () => void;

    private readonly epgRefreshCoordinator = inject(EpgRefreshCoordinator);
    private readonly logger = createLogger('XtreamPortalChannelsList');

    /**
     * Shared, not per-instance: a live layout mounts this list more than once
     * (sidebar plus the fullscreen channel panel) over one EPG queue, so a
     * local record would give each copy its own refill allowance.
     */
    private readonly epgRefill = inject(EpgRefillLimiter);

    /** What this PC knows of the rows on screen, before the provider. */
    private readonly thisPcGuide = new ThisPcGuide<XtreamChannelListItem>({
        queue: this.epgQueueService,
        playlistId: () =>
            this.supportsProviderEpg
                ? (this.xtreamStore.currentPlaylist()?.id ?? null)
                : null,
        onScreen: () => this.visibleChannelsNow(),
        entryOf: (channel, playlistId) => this.epgEntryFor(channel, playlistId),
        lacks: (streamId) => this.lacksProgram(streamId),
        show: (programs) => this.showPrograms(programs),
        failed: (error) => this.logger.warn('Guide of this PC not read', error),
    });

    readonly viewport = viewChild(CdkVirtualScrollViewport);
    private readonly pane = viewChild(ChannelScrollFocusDirective);

    private subscriptions = new Subscription();
    private readonly settingsStore = inject(SettingsStore);

    constructor(private cdr: ChangeDetectorRef) {
        const epgSources = inject(EpgSourceSettingsService);
        this.subscriptions.add(
            epgSources.changed$.subscribe(() => {
                this.repickPreviewsForOffsetChange();
            })
        );
        // A source's programmes are in: the rows still empty ask again, as
        // Direct's tiles (`live-tile-epg.ts`).
        this.subscriptions.add(
            epgSources.imported$.subscribe(() => {
                this.loadEpgForVisibleChannels(this.channelsToPreview());
                this.cdr.markForCheck();
            })
        );
        // The panel over the picture has a word of its own; the sidebar's is
        // the page's, which the store follows (idea 44).
        effect(() => {
            if (this.fullscreenPanelCopy())
                this.xtreamStore.liveLines().searchFor(this.searchTermInput());
        });
        // A changed display offset moves "now" in the provider's clock, so
        // the visible previews are re-picked from the cached EPG. The first
        // run only records the initial value.
        let appliedOffsetMinutes: number | null = null;
        effect(() => {
            const offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes();
            if (appliedOffsetMinutes === offsetMinutes) {
                return;
            }
            const isInitial = appliedOffsetMinutes === null;
            appliedOffsetMinutes = offsetMinutes;
            if (isInitial) {
                return;
            }
            untracked(() => this.repickPreviewsForOffsetChange());
        });

        placeListByChannel({
            viewport: this.viewport,
            pane: this.pane,
            channels: this.filteredChannels,
            category: computed(() => this.listed().category),
            term: this.term,
            revealRequest: this.revealRequest,
            rowHeight: () => this.channelItemSize,
        });
        onRowAboutToOpen(this.viewport, this.filteredChannels, (channel) =>
            this.readGuideAhead(channel)
        );

        effect(() => {
            if (!this.supportsProviderEpg) {
                return;
            }

            const selectedItem = this.xtreamStore.selectedItem();
            const epgItems = this.xtreamStore.epgItems();

            if (!selectedItem?.xtream_id || epgItems.length === 0) {
                return;
            }

            // Same rule as a queue result: selecting a row must not walk it
            // back when the provider's guide holds only finished programmes.
            const program = this.pickProgram(epgItems);
            if (!program) return;

            this.applyProgram(selectedItem.xtream_id, program);
        });

        this.followRowsOnScreen();
    }

    trackBy(_index: number, item: XtreamChannelListItem | XtreamItem) {
        return item.xtream_id;
    }

    /** Whether the row's channel is in `startingIds`, by its provider id. */
    protected isStarting(item: XtreamChannelListItem): boolean {
        return this.startingIds()?.has(String(item.xtream_id)) ?? false;
    }

    protected readonly isCatchupAvailable = isXtreamCatchupAvailable;
    protected readonly catchupDays = getXtreamCatchupDays;

    ngOnInit(): void {
        const { categoryId } = this.route.snapshot.params;
        if (categoryId && !this.channelsOverride())
            this.xtreamStore.setSelectedCategory(Number(categoryId));

        const playlist = this.xtreamStore.currentPlaylist();
        if (playlist) {
            // The stars known already, in the list's first image
            // (5-DIRECT-ETOILES-RETOUR-VIDES-F3); the base is read behind.
            this.seenFavorites
                .of(playlist.id, 'live')
                ?.ids.forEach((id) => this.favorites.set(`live:${id}`, true));
            this.subscriptions.add(
                merge(
                    of(null),
                    fromEvent(window, 'iptvnator-favorites-changed'),
                    this.favoriteMarks.changes$.pipe(
                        filter((change) => change.playlistId === playlist.id)
                    )
                )
                    .pipe(
                        switchMap(() => {
                            const stamp = this.seenFavorites.stamp();
                            return this.favoritesService
                                .getFavorites(playlist.id, false)
                                .pipe(
                                    tap((items) =>
                                        this.seenFavorites.keepRead(
                                            playlist.id,
                                            items,
                                            stamp
                                        )
                                    ),
                                    catchError(() => EMPTY)
                                );
                        })
                    )
                    .subscribe((favorites) => {
                        this.favorites.clear();
                        favorites.forEach((fav) => {
                            this.favorites.set(
                                this.getFavoriteKey(fav.xtream_id, fav.type),
                                true
                            );
                        });
                        this.cdr.markForCheck();
                    })
            );
            // A toggle in another list instance (the sidebar and the
            // fullscreen channel panel render this component side by side)
            // must reach this instance's hearts too.
            this.subscriptions.add(
                this.favoriteMarks.changes$.subscribe((change) => {
                    if (change.playlistId !== playlist.id) {
                        return;
                    }
                    if (change.isFavorite) {
                        this.favorites.set(change.key, true);
                    } else {
                        this.favorites.delete(change.key);
                    }
                    this.cdr.markForCheck();
                })
            );
        }

        if (this.runtime.supportsProviderEpg) {
            this.subscriptions.add(
                this.epgQueueService.epgResult$.subscribe(
                    ({ streamId, items }) => {
                        if (!this.supportsProviderEpg) return;
                        // Only a programme on air or upcoming: a refill
                        // answered with the same finished window would
                        // otherwise walk the row back to an older programme,
                        // the very thing the refresh exists to prevent (#767).
                        const program = this.pickProgram(items);
                        if (program) this.applyProgram(streamId, program);
                    }
                )
            );

            // Nothing else re-evaluates the shown "current program" as
            // wall-clock time passes (#767): applyProgram() only runs on
            // scroll-into-view, a new EPG result, or an offset change. The
            // tick is shared with every other mounted list so their requests
            // merge instead of cancelling one another.
            this.leaveEpgRefresh = this.epgRefreshCoordinator.register(() =>
                this.collectEpgRefresh()
            );
        }
    }

    /**
     * The programmes follow the rows as they come on screen: what this PC
     * knows of them shows at once, and the provider, which bans a client that
     * asks too much, is asked once the list has stood still for 300 ms. Both
     * used to wait for that (5-DIRECT-LIGNES-PROGRAMME-300-MS-F6).
     */
    private followRowsOnScreen(): void {
        const moved$ = new Subject<void>();
        const isLive = () => this.xtreamStore.selectedContentType() === 'live';
        this.subscriptions.add(() => this.thisPcGuide.stop());
        this.subscriptions.add(
            moved$.subscribe(() =>
                // The move may come from an effect, which must not track it.
                untracked(() => {
                    if (isLive()) this.thisPcGuide.follow();
                })
            )
        );
        this.subscriptions.add(
            moved$.pipe(debounceTime(300)).subscribe(() => {
                this.thisPcGuide.rested();
                if (isLive()) {
                    this.loadEpgForVisibleChannels(this.visibleChannelsNow());
                }
            })
        );
        effect((onCleanup) => {
            // The viewport only speaks when its index range changes: other
            // channels under the same range, or a viewport born again after a
            // search with no result, are heard here.
            this.filteredChannels();
            const ranges = this.viewport()?.renderedRangeStream.subscribe(() =>
                moved$.next()
            );
            moved$.next();
            onCleanup(() => ranges?.unsubscribe());
        });
    }

    /** All of them in one render, and none over a programme still on. */
    private showPrograms(programs: ReadonlyMap<number, EpgItem[]>): boolean {
        let changed = false;
        for (const [streamId, items] of programs) {
            if (!this.lacksProgram(streamId)) continue;
            const program = this.pickProgram(items);
            if (!program) continue;
            this.setProgram(streamId, program);
            changed = true;
        }
        if (changed) this.cdr.markForCheck();
        return changed;
    }

    /** Nothing under its row yet, or a programme that is over. */
    private lacksProgram(streamId: number): boolean {
        const shown = this.epgPrograms.get(streamId);
        return !shown || hasEpgProgramEnded(shown, this.epgClockMs());
    }

    /**
     * The rows actually on screen now, read from the viewport rather than
     * remembered. `renderedRangeStream` only emits when the index RANGE
     * changes, so a new category, search term or sort order leaves a snapshot
     * holding the previous list's rows; and a search with no results destroys
     * the viewport altogether, where a snapshot would keep naming rows that
     * are gone. Empty means nothing is on screen, which is the honest answer.
     */
    private visibleChannelsNow(): XtreamChannelListItem[] {
        const range = this.viewport()?.getRenderedRange();
        return range
            ? this.filteredChannels().slice(range.start, range.end)
            : [];
    }

    /** Rows on screen, or a head of the list while nothing is rendered. */
    private channelsToPreview(): XtreamChannelListItem[] {
        const visible = this.visibleChannelsNow();
        return visible.length ? visible : this.filteredChannels().slice(0, 50);
    }

    /** The programme on air or the next; never one that is over (#767). */
    private pickProgram(items: EpgItem[]): EpgItem | null {
        return pickAiringOrUpcomingEpgItem(items, this.epgClockMs());
    }

    /** Wall-clock now in the provider's EPG clock (`epg-display-offset.util.ts`). */
    private epgClockMs(): number {
        return epgProviderClockMs(
            Date.now(),
            this.settingsStore.resolvedEpgOffsetMinutes()
        );
    }

    private repickPreviewsForOffsetChange(): void {
        this.epgPrograms.clear();
        this.currentProgramsProgress.clear();
        this.loadEpgForVisibleChannels(this.channelsToPreview());
        this.cdr.markForCheck();
    }

    private loadEpgForVisibleChannels(channels: XtreamChannelListItem[]): void {
        if (!this.supportsProviderEpg) {
            return;
        }

        if (!this.xtreamStore.currentPlaylist()) return;

        const uncachedChannels: XtreamChannelListItem[] = [];

        // Apply cached results immediately
        for (const channel of channels) {
            const cached = this.epgQueueService.getCached(channel.xtream_id);
            if (cached !== null) {
                const previewProgram = this.pickProgram(cached);
                if (
                    previewProgram &&
                    !this.epgPrograms.has(channel.xtream_id)
                ) {
                    this.applyProgram(channel.xtream_id, previewProgram);
                }

                continue;
            }

            if (this.lacksProgram(channel.xtream_id)) {
                uncachedChannels.push(channel);
            }
        }

        this.requestEpgFor(uncachedChannels, channels);
    }

    /**
     * Advances the programme shown under the rows on screen as wall-clock
     * time passes (#767) — nothing else re-evaluates it, so a row stayed
     * pinned to a finished programme until the category was left and
     * re-entered.
     *
     * A programme that is still on air only has its progress bar moved: no
     * cache read, no request. Once it ends the row is re-picked from what
     * the queue heard last, however old, and a cache holding nothing on air
     * or upcoming is dropped so the next fetch can refill it. A finished
     * programme is never re-applied — it would keep presenting itself as
     * current. What is on screen stays there until a replacement arrives, so
     * a refreshing row never blanks out; when none has come after a refill
     * interval, the guide has stopped and the row is emptied.
     *
     * Deciding all this costs nothing but local state, so every mounted list
     * does it for itself; what it cannot do alone is ASK, which is why the
     * rows to fetch are handed back to the coordinator to merge.
     */
    private collectEpgRefresh(): EpgRefreshContribution | null {
        const now = this.epgClockMs();
        if (this.dropProgramsLongOver(now)) this.cdr.markForCheck();

        const channels = this.visibleChannelsNow();
        if (!this.supportsProviderEpg || channels.length === 0) return null;

        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) return null;

        const wallClockNow = Date.now();
        const staleChannels: XtreamChannelListItem[] = [];
        let movedProgress = false;

        for (const channel of channels) {
            const streamId = channel.xtream_id;
            const shown = this.epgPrograms.get(streamId);
            if (shown && !hasEpgProgramEnded(shown, now)) {
                this.updateProgramProgress(streamId, shown);
                movedProgress = true;
                continue;
            }

            const cached = this.epgQueueService.getCached(streamId);
            const replacement = pickAiringOrUpcomingEpgItem(
                cached ?? this.epgQueueService.recall(streamId) ?? [],
                now
            );
            if (replacement) this.applyProgram(streamId, replacement);
            if (cached === null) {
                staleChannels.push(channel);
                continue;
            }
            if (replacement) continue;

            if (cached.length === 0) {
                // The provider has nothing for this channel and said so; that
                // empty answer is cached on purpose, and asking again before
                // it expires would put one request per EPG-less visible row
                // on the wire every minute.
                continue;
            }

            if (!this.epgRefill.claim(playlist.id, streamId, wallClockNow)) {
                continue;
            }

            // Every cached programme has ended. The entry stays valid for
            // minutes and the queue skips a stream that still has one, so it
            // has to go before the refill below can reach the provider.
            this.epgQueueService.invalidate(streamId);
            staleChannels.push(channel);
        }

        this.epgRefill.forgetExpired(wallClockNow);
        // A replaced row already rendered through applyProgram(); this is for
        // the progress bars that advanced without one.
        if (movedProgress) this.cdr.markForCheck();

        if (staleChannels.length === 0) {
            return null;
        }

        return {
            playlistId: playlist.id,
            credentials: xtreamCredentialsOf(playlist),
            // The whole slice, not just what is being fetched: the queue drops
            // anything outside the visible set it was last handed.
            visibleStreamIds: channels.map((channel) => channel.xtream_id),
            staleEntries: staleChannels.map((channel) =>
                this.epgEntryFor(channel, playlist.id)
            ),
        };
    }

    /**
     * Of the rows off the screen too, even with none on it (a search that
     * finds nothing): they come back with what they hold.
     */
    private dropProgramsLongOver(now: number): boolean {
        let dropped = false;
        for (const [streamId, shown] of this.epgPrograms) {
            if (!isEpgProgramLongOver(shown, now)) continue;
            this.epgPrograms.delete(streamId);
            this.currentProgramsProgress.delete(streamId);
            dropped = true;
        }
        return dropped;
    }

    /**
     * Queues EPG for `channels`. `visibleChannels` is the full viewport slice:
     * the queue drops anything outside the visible set it was last handed, so
     * passing only the subset being fetched would strand entries queued for
     * the other rows on screen.
     */
    private requestEpgFor(
        channels: XtreamChannelListItem[],
        visibleChannels: XtreamChannelListItem[]
    ): void {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) return;
        // A row this PC's guide already serves still wants its provider's.
        const wanted =
            channels.length > 0 ||
            visibleChannels.some(({ xtream_id }) =>
                this.epgQueueService.awaitsProvider(xtream_id)
            );
        if (!wanted) return;

        this.epgQueueService
            .enqueue(
                channels.map((channel) =>
                    this.epgEntryFor(channel, playlist.id)
                ),
                new Set(visibleChannels.map((channel) => channel.xtream_id)),
                xtreamCredentialsOf(playlist)
            )
            .catch((error) => {
                // An Xtream failure carries the stream URL, which is built out
                // of the username and password.
                this.logger.warn('EPG enqueue failed', error);
            });
    }

    /** What this PC has of its programmes, for the click that opens it. */
    private readGuideAhead(channel: XtreamChannelListItem): void {
        const { id } = this.xtreamStore.currentPlaylist() ?? {};
        if (!id || !this.supportsProviderEpg) return;
        const { streamId, epgChannelId } = this.epgEntryFor(channel, id);
        void this.injector
            .get(XtreamFullEpgService)
            .readAhead(id, streamId, epgChannelId);
    }

    /** Idea 44: a version without a guide asks for its sister's. */
    private epgEntryFor(channel: XtreamChannelListItem, playlistId: string) {
        return epgQueueEntryFor(
            channel,
            playlistId,
            this.xtreamStore.liveLines().guideLenderOf(channel)
        );
    }

    private updateProgramProgress(streamId: number, program: EpgProgram) {
        const progress = epgProgramProgressPercent(program, this.epgClockMs());
        if (progress === null) {
            this.currentProgramsProgress.delete(streamId);
            return;
        }

        this.currentProgramsProgress.set(streamId, progress);
    }

    /** « FHD », the button of the row's versions; null for a single one. */
    protected versionOf(item: XtreamChannelListItem): string | null {
        return this.xtreamStore.liveLines().qualityOf(item);
    }

    /** A line's star is the one of its version that has it (idea 44). */
    private starredOf(line: XtreamChannelListItem): XtreamChannelListItem {
        return this.xtreamStore.liveLines().starredOf(line);
    }

    toggleFavorite(event: Event, line: XtreamChannelListItem) {
        const item = this.starredOf(line);
        event.stopPropagation();
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (!playlistId) {
            return;
        }

        const favoriteKey = this.favoriteKeyFor(item);
        const contentType = this.getContentTypeForItem(item);
        const starred = !this.isFavorite(item);
        const over = this.clickedStars.click(favoriteKey, starred);

        void this.xtreamStore
            .toggleFavorite(
                item.xtream_id,
                playlistId,
                contentType,
                undefined,
                undefined,
                starred
            )
            .then((result: boolean) => {
                if (result) {
                    this.favorites.set(favoriteKey, true);
                } else {
                    this.favorites.delete(favoriteKey);
                }
                this.cdr.detectChanges();
                this.favoriteMarks.notify({
                    playlistId,
                    key: favoriteKey,
                    isFavorite: result,
                });
            })
            .finally(over)
            // Said by the store already.
            .catch(() => undefined);
    }

    protected isFavoriteShown(line: XtreamChannelListItem): boolean {
        return this.isFavorite(this.starredOf(line));
    }

    private isFavorite(item: XtreamChannelListItem): boolean {
        const key = this.favoriteKeyFor(item);
        return this.clickedStars.shown(key) ?? this.favorites.get(key) ?? false;
    }

    favoriteKeyFor(item: XtreamChannelListItem): string {
        return this.getFavoriteKey(
            item.xtream_id,
            item.type ?? this.xtreamStore.selectedContentType()
        );
    }

    private getFavoriteKey(
        xtreamId: number,
        type?: 'live' | 'movie' | 'series' | 'vod'
    ): string {
        return `${this.normalizeContentType(type)}:${xtreamId}`;
    }

    private getContentTypeForItem(
        item: XtreamChannelListItem
    ): 'live' | 'movie' | 'series' {
        return this.normalizeContentType(
            item.type ?? this.xtreamStore.selectedContentType()
        );
    }

    private normalizeContentType(
        type?: 'live' | 'movie' | 'series' | 'vod'
    ): 'live' | 'movie' | 'series' {
        if (type === 'movie' || type === 'vod') {
            return 'movie';
        }

        if (type === 'series') {
            return 'series';
        }

        return 'live';
    }

    ngOnDestroy(): void {
        this.subscriptions.unsubscribe();
        this.leaveEpgRefresh?.();
    }

    private applyProgram(streamId: number, program: EpgItem): void {
        this.setProgram(streamId, program);
        this.cdr.detectChanges();
    }

    /** The row's programme and progress, without rendering. */
    private setProgram(streamId: number, program: EpgItem): void {
        const shownProgram = toSharedEpgProgram(program);
        this.epgPrograms.set(streamId, shownProgram);
        this.updateProgramProgress(streamId, shownProgram);
        if (!hasEpgProgramEnded(shownProgram, this.epgClockMs())) {
            // A programme that has not run out proves the guide is flowing,
            // so the next gap on this row may be refilled straight away.
            const { id } = this.xtreamStore.currentPlaylist() ?? {};
            this.epgRefill.release(id, streamId);
        }
    }

    // ── Context menu ────────────────────────────────────────────

    onChannelContextMenu(
        channel: XtreamChannelListItem,
        event: MouseEvent
    ): void {
        this.contextMenuChannel.set(channel);
        // Without a zone the view renders a frame later: the menu opens on
        // this row's lines, not on the last one's (a section title hides
        // nothing), as a card's does (`catalog-card-menu`).
        this.cdr.detectChanges();
        this.channelContextMenu().open(event);
    }

    openEpgMapping(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const xtreamId = channel.xtream_id ?? channel.id;
        if (!playlistId || xtreamId == null) {
            return;
        }

        const channelKey = buildXtreamEpgMappingKey(playlistId, xtreamId);
        this.openEpgMappingDialog(channelKey, channel, xtreamId, playlistId);
    }

    private openEpgMappingDialog(
        channelKey: string,
        channel: XtreamChannelListItem,
        streamId: number,
        playlistId: string
    ): void {
        // Awaited once the window is closed: it opens at the click.
        const mappingBefore = this.readEpgMapping(channelKey);

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: channel.title ?? channel.name ?? String(streamId),
            playlistId,
        })
            .afterClosed()
            .subscribe(async () => {
                const mappingAfter = await this.readEpgMapping(channelKey);
                if (mappingAfter === (await mappingBefore)) {
                    return;
                }
                // The mapping changed (saved or removed) — drop the cached
                // preview/resolution and refetch so the row updates now
                // instead of after the 5-minute TTL or the next scroll.
                this.epgQueueService.invalidate(streamId);
                this.epgPrograms.delete(streamId);
                this.currentProgramsProgress.delete(streamId);
                this.cdr.markForCheck();
                this.loadEpgForVisibleChannels(this.channelsToPreview());
            });
    }

    /** Read the current mapped EPG channel id, or null (PWA / no mapping). */
    private async readEpgMapping(channelKey: string): Promise<string | null> {
        if (!this.supportsEpgMapping) {
            return null;
        }
        const bridge = (
            window as unknown as {
                electron?: {
                    getEpgMapping?: (
                        key: string
                    ) => Promise<{ epgChannelId?: string } | null>;
                };
            }
        ).electron;
        try {
            const mapping = await bridge?.getEpgMapping?.(channelKey);
            return mapping?.epgChannelId?.trim() || null;
        } catch {
            return null;
        }
    }
}
