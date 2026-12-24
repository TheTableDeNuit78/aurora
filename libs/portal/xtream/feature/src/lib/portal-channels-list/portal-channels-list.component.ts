import {
    ChannelContextMenuComponent,
    ChannelScrollFocusDirective,
} from '@iptvnator/ui/components';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import {
    afterRenderEffect,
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
    openChannelListOnPlaying,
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
    pickAiringOrUpcomingEpgItem,
    pickEpgPreviewItem,
    toSharedEpgProgram,
} from './epg-preview-program';
import { EpgRefillLimiter } from './epg-refill-limiter.service';
import {
    epgQueueEntryFor,
    EpgRefreshContribution,
    EpgRefreshCoordinator,
    xtreamCredentialsOf,
} from './epg-refresh-coordinator.service';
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
import { injectSeenQualityText } from '../live-stream-layout/live-seen-quality';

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

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    readonly contextMenuChannel = signal<XtreamChannelListItem | null>(null);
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
    readonly isSelectedTypeContentLoading =
        this.xtreamStore.selectedTypeContentLoading;
    readonly channels = computed(() => {
        const override = this.channelsOverride();
        if (Array.isArray(override)) {
            return override;
        }

        return this.xtreamStore.selectItemsFromSelectedCategory() as XtreamChannelListItem[];
    });
    /** The store's own lines, which the fullscreen copy is handed too. */
    private readonly showsStoreList = computed(
        () =>
            this.channels() ===
            this.xtreamStore.selectItemsFromSelectedCategory()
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
            this.showsStoreList()
                ? (this.xtreamStore.liveVersionRows() as XtreamChannelListItem[])
                : this.channels()
        )
    );
    readonly filteredChannels = computed(() => {
        const term = this.searchTermInput();
        if (!term.trim()) {
            prepareLiveChannelSearch(this.searchedChannels);
            return this.sortedChannels();
        }
        // The sorted list is folded once, not at each letter (3R-FILTRES-PLI-LENTEUR-F5).
        return this.xtreamStore
            .liveLines()
            .linesOf(searchLiveChannels(this.searchedChannels(), term), {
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
            this.xtreamStore.getCategoriesBySelectedType()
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

        let appliedReveal = -1;
        // A filtered-out viewport is recreated on reveal. CDK attaches its
        // scroll strategy in a microtask after rendering; align on the next
        // frame so scrollToIndex cannot silently run before that attachment.
        afterRenderEffect((onCleanup) => {
            const request = this.revealRequest();
            const viewport = this.viewport();
            const channels = this.filteredChannels();
            if (!request || !viewport || appliedReveal === request.sequence)
                return;
            const index = channels.findIndex(
                (item) => item.xtream_id === request.channelId
            );
            if (index < 0) return;
            const frame = requestAnimationFrame(() => {
                if (
                    this.revealRequest()?.sequence !== request.sequence ||
                    this.viewport() !== viewport
                )
                    return;
                appliedReveal = request.sequence;
                viewport.checkViewportSize();
                viewport.scrollToIndex(index, 'auto');
                viewport.elementRef.nativeElement.focus({
                    preventScroll: true,
                });
            });
            onCleanup(() => cancelAnimationFrame(frame));
        });

        const selectedChannelId = computed(() =>
            Number(
                (
                    this.xtreamStore.selectedItem() as XtreamChannelListItem | null
                )?.xtream_id
            )
        );
        const injector = inject(Injector);
        effect(() => {
            const selectedId = selectedChannelId();
            const viewport = this.viewport();

            if (!viewport || !Number.isFinite(selectedId) || selectedId <= 0) {
                return;
            }

            const filteredChannels = untracked(() => this.filteredChannels());
            const selectedIndex = filteredChannels.findIndex(
                (item) => Number(item.xtream_id) === selectedId
            );
            if (selectedIndex < 0) {
                return;
            }

            // Just born with the channel, the list is not the CDK's yet: a
            // `scrollToIndex` would go nowhere. Asked to show the channel, it
            // opens on that very row, where the reveal above lands next.
            if (viewport.getRenderedRange().end === 0) {
                const reveal = untracked(this.revealRequest);
                const revealing = !!reveal && reveal.sequence !== appliedReveal;
                openChannelListOnPlaying(
                    viewport,
                    {
                        playing: selectedIndex,
                        rows: filteredChannels.length,
                        rowHeight: this.channelItemSize,
                        rowsAbove: revealing ? 0 : undefined,
                    },
                    injector
                );
                return;
            }

            const top = viewport.measureScrollOffset();
            const rowTop = selectedIndex * this.channelItemSize;
            if (
                rowTop >= top &&
                rowTop + this.channelItemSize <=
                    top + viewport.getViewportSize()
            ) {
                // Even a smooth scroll to the current offset can cancel the
                // user's first keyboard scroll after a pointer selection.
                return;
            }
            viewport.scrollToIndex(selectedIndex, 'smooth');
        });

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
            const program = this.pickProgramFor(
                selectedItem.xtream_id,
                epgItems
            );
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
                        // The earliest-item fallback belongs to a row that has
                        // nothing to show yet. Once a row holds a programme,
                        // only one on air or upcoming may replace it: a refill
                        // answered with the same finished window would
                        // otherwise walk the row back to an older programme,
                        // the very thing the refresh exists to prevent (#767).
                        const program = this.pickProgramFor(streamId, items);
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
            const program = this.pickProgramFor(streamId, items);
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

    /**
     * The programme to show for `streamId`. A row with nothing yet may take
     * the earliest known item so it is not blank; a row that already holds one
     * accepts only an airing or upcoming programme, or a guide that has run
     * out would walk it backwards (#767).
     */
    private pickProgramFor(streamId: number, items: EpgItem[]): EpgItem | null {
        const now = this.epgClockMs();
        return this.epgPrograms.has(streamId)
            ? pickAiringOrUpcomingEpgItem(items, now)
            : pickEpgPreviewItem(items, now);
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
                const previewProgram = pickEpgPreviewItem(
                    cached,
                    this.epgClockMs()
                );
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
     * current, and the earliest-item fallback used for a first paint could
     * even move the row backwards. What is on screen stays there until a
     * replacement arrives, so a refreshing row never blanks out.
     *
     * Deciding all this costs nothing but local state, so every mounted list
     * does it for itself; what it cannot do alone is ASK, which is why the
     * rows to fetch are handed back to the coordinator to merge.
     */
    private collectEpgRefresh(): EpgRefreshContribution | null {
        const channels = this.visibleChannelsNow();
        if (!this.supportsProviderEpg || channels.length === 0) return null;

        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) return null;

        const now = this.epgClockMs();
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
