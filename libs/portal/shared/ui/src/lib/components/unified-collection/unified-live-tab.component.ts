import { onWallClock } from '@iptvnator/shared/epg';
import {
    isCatalogUnavailable,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    forwardRef,
    inject,
    input,
    output,
    signal,
    TemplateRef,
    viewChild,
} from '@angular/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    DEFAULT_FAVORITES_CHANNEL_SORT_MODE,
    FavoritesChannelSortMode,
    getLiveCollectionPlaylistNavigation,
    matchesOpenLiveCollectionItem,
    OpenLiveCollectionItemState,
    UnifiedCollectionItem,
    UnifiedFavoriteChannel,
} from '@iptvnator/portal/shared/util';
import { ResolvedLiveCollectionDetail } from '@iptvnator/portal/shared/data-access';
import {
    EpgListViewComponent,
    EpgProgramActivationEvent,
    EpgTimelineComponent,
} from '@iptvnator/ui/epg';
import { GlobalFavoritesListComponent } from '../global-favorites-list/global-favorites-list.component';
import { OpenInPlaylistChipComponent } from '../open-in-playlist-chip/open-in-playlist-chip.component';
import { ChannelListHiddenStateComponent } from '../channel-list-hidden-state/channel-list-hidden-state.component';
import { PortalEmptyStateComponent } from '../portal-empty-state/portal-empty-state.component';
import {
    FULLSCREEN_CHANNEL_PANEL,
    type FullscreenChannelPanelContext,
    type FullscreenChannelPanelHost,
    LivePlayerPhoneChromeComponent,
    LivePlayerPhoneDirective,
    PLAYER_CHANNEL_ZAP,
    type PlayerChannelZapHost,
    playerPhoneMedia,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { ResizableDirective } from '@iptvnator/ui/components';
import {
    RuntimeCapabilitiesService,
    SettingsStore,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    createUnifiedLiveCatchup,
    UnifiedLiveTimeshift,
} from './unified-live-catchup';
import { createUnifiedLiveChannelRows } from './unified-live-channel-rows';
import { createUnifiedLiveChannelZap } from './unified-live-channel-zap';
import {
    createUnifiedLiveEpgMap,
    createUnifiedLiveEpgVisibility,
} from './unified-live-epg-map';
import { createUnifiedLiveEpgView } from './unified-live-epg-view';
import { createUnifiedLiveSelection } from './unified-live-selection';
import { createUnifiedLiveSelectionGeneration } from './unified-live-selection-generation';
import { createUnifiedLiveSelectionView } from './unified-live-selection-view';

@Component({
    selector: 'app-unified-live-tab',
    templateUrl: './unified-live-tab.component.html',
    styleUrl: './unified-live-tab.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.live-layout--phone-player]': 'phonePlayer()',
    },
    imports: [
        EpgListViewComponent,
        EpgTimelineComponent,
        GlobalFavoritesListComponent,
        LivePlayerPhoneChromeComponent,
        LivePlayerPhoneDirective,
        MatProgressSpinnerModule,
        ChannelListHiddenStateComponent,
        OpenInPlaylistChipComponent,
        PortalEmptyStateComponent,
        ResizableDirective,
        TranslatePipe,
        WebPlayerViewComponent,
    ],
    providers: [
        // The fullscreen channel panel inside the player renders this
        // collection's list (see the `fullscreenChannelPanel` template).
        {
            provide: FULLSCREEN_CHANNEL_PANEL,
            useExisting: forwardRef(() => UnifiedLiveTabComponent),
        },
        // The phone player's two channel buttons and the media keys walk
        // this collection's list.
        {
            provide: PLAYER_CHANNEL_ZAP,
            useExisting: forwardRef(() => UnifiedLiveTabComponent),
        },
    ],
})
export class UnifiedLiveTabComponent
    implements FullscreenChannelPanelHost, PlayerChannelZapHost
{
    readonly items = input.required<UnifiedCollectionItem[]>();
    readonly mode = input<'favorites' | 'recent'>('favorites');
    readonly searchTerm = input('');
    readonly autoOpenItem = input<OpenLiveCollectionItemState | null>(null);
    /** `null`: not read yet. */
    readonly favoriteUids = input<ReadonlySet<string> | null>(
        new Set<string>()
    );
    readonly sortMode = input<FavoritesChannelSortMode>(
        DEFAULT_FAVORITES_CHANNEL_SORT_MODE
    );

    readonly removeItem = output<UnifiedCollectionItem>();
    readonly favoriteToggled = output<UnifiedCollectionItem>();
    readonly reorderItems = output<UnifiedCollectionItem[]>();
    readonly itemPlayed = output<UnifiedCollectionItem>();
    readonly autoOpenHandled = output<void>();
    readonly isSidebarCollapsed = input(false);
    /** The page is reloading the list; dim the rail but never the player. */
    readonly reloading = input(false);
    /** The rail is owned by the page header toggle; ask it to expand. */
    readonly restoreSidebarRequested = output<void>();

    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly destroyRef = inject(DestroyRef);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly router = inject(Router);

    readonly epgVisibility = createUnifiedLiveEpgVisibility();

    private readonly fullscreenChannelPanelTemplate = viewChild<
        TemplateRef<FullscreenChannelPanelContext>
    >('fullscreenChannelPanel');
    /** FULLSCREEN_CHANNEL_PANEL: this collection's channels, unless opted out. */
    readonly panelTemplate = computed(() =>
        this.settingsStore.fullscreenChannelPanel?.() === false
            ? null
            : (this.fullscreenChannelPanelTemplate() ?? null)
    );
    /** Worded per language: the tick re-runs this after a switch. */
    readonly panelTitle = computed(() => {
        this.languageTick();
        return this.translate.instant(
            this.mode() === 'favorites'
                ? 'HOME.PLAYLISTS.GLOBAL_FAVORITES'
                : 'PORTALS.SIDEBAR.RECENT'
        );
    });

    readonly activeDetail = signal<ResolvedLiveCollectionDetail | null>(null);
    readonly activeUid = signal<string | null>(null);
    /** Full collection item for the active selection — used to read
     *  portal archive fields (tvArchive/tvArchiveDuration) and to
     *  supply credentials for Xtream catch-up URL resolution. */
    readonly activeItem = signal<UnifiedCollectionItem | null>(null);
    readonly isSelecting = signal(false);
    /** Catch-up override for the active channel; null = live playback. */
    readonly activeTimeshift = signal<UnifiedLiveTimeshift | null>(null);
    readonly progressTick = signal(0);
    private readonly generation = createUnifiedLiveSelectionGeneration();

    private readonly view = createUnifiedLiveSelectionView({
        activeItem: this.activeItem,
        activeDetail: this.activeDetail,
        activeTimeshift: this.activeTimeshift,
    });
    readonly inlinePlayback = this.view.inlinePlayback;
    readonly currentStreamUrl = this.view.currentStreamUrl;
    readonly archiveContextKey = this.view.archiveContextKey;
    readonly openInPlaylistTarget = this.view.openInPlaylistTarget;
    readonly openInPlaylistName = this.view.openInPlaylistName;
    readonly playbackSessionKey = this.view.playbackSessionKey;
    private readonly playerPhoneMedia = playerPhoneMedia();
    /**
     * 3R-TEL-LECTEUR-DIRECT-FAVORIS-F5: a channel plays on a phone, on the
     * whole screen or in the mini — out of the page's flow, the list under it
     * (mini-lecteur.html) and no guide (lecteur.html's « Direct » view).
     */
    readonly phonePlayer = computed(
        () => this.playerPhoneMedia() && !!this.currentStreamUrl()
    );
    /** M3U selections need XMLTV; Xtream and Stalker ones read the portal guide. */
    readonly showsEpgPanel = computed(() =>
        this.view.isM3uSelection()
            ? this.epgVisibility.xmltv
            : this.epgVisibility.provider
    );

    private readonly player = viewChild(WebPlayerViewComponent);
    private readonly playerElement = viewChild(WebPlayerViewComponent, {
        read: ElementRef<HTMLElement>,
    });
    private readonly catchup = createUnifiedLiveCatchup({
        activeTimeshift: this.activeTimeshift,
        activeItem: this.activeItem,
        isM3uSelection: this.view.isM3uSelection,
        currentM3uChannel: this.view.currentM3uChannel,
        generation: this.generation,
        player: () => this.playerElement()?.nativeElement,
        playerWaits: () =>
            !!this.player()?.pausedByAurora() || !!this.player()?.accountFull(),
    });
    readonly activeTimeshiftProgram = this.catchup.activeProgram;

    private readonly epgView = createUnifiedLiveEpgView({
        activeDetail: this.activeDetail,
        activeItem: this.activeItem,
        activeTimeshift: this.activeTimeshift,
        isM3uSelection: this.view.isM3uSelection,
        currentM3uChannel: this.view.currentM3uChannel,
        currentM3uPrograms: this.view.currentM3uPrograms,
        currentPortalEpgItems: this.view.currentPortalEpgItems,
        progressTick: this.progressTick,
    });
    readonly epgViewMode = this.epgView.viewMode;
    readonly epgOffsetMinutes = this.epgView.offsetMinutes;
    readonly selectedLiveEpgDate = this.epgView.selectedDate;
    readonly isLiveEpgPanelCollapsed = this.epgView.isPanelCollapsed;
    readonly liveEpgPanelSummary = this.epgView.panelSummary;
    readonly liveEpgPanelSummaryLabelKey = this.epgView.panelSummaryLabelKey;
    readonly timelinePrograms = this.epgView.timelinePrograms;
    readonly timelineChannelName = this.epgView.timelineChannelName;
    readonly timelineChannelLogo = this.epgView.timelineChannelLogo;
    readonly timelineArchiveAvailable = this.epgView.timelineArchiveAvailable;
    readonly timelineArchiveDays = this.epgView.timelineArchiveDays;
    readonly catchupTimelineSegments = this.epgView.catchupTimelineSegments;

    private readonly epgPrograms = createUnifiedLiveEpgMap({
        supportsEpg:
            this.runtime.supportsEpg || this.runtime.supportsProviderEpg,
        items: this.items,
        offsetMinutes: this.epgView.offsetMinutes,
    });
    readonly epgMap = this.epgPrograms.programs;

    private readonly selection = createUnifiedLiveSelection({
        activeUid: this.activeUid,
        activeItem: this.activeItem,
        activeDetail: this.activeDetail,
        activeTimeshift: this.activeTimeshift,
        isSelecting: this.isSelecting,
        generation: this.generation,
        supportsEpg: this.runtime.supportsEpg,
        supportsProviderEpg: this.runtime.supportsProviderEpg,
        onItemPlayed: (item) => this.itemPlayed.emit(item),
        onAutoOpenHandled: () => this.autoOpenHandled.emit(),
    });

    private readonly channelRows = createUnifiedLiveChannelRows({
        items: this.items,
        searchTerm: this.searchTerm,
        mode: this.mode,
        sortMode: this.sortMode,
    });
    readonly channelsForList = this.channelRows.all;
    readonly fullscreenPanelChannels = this.channelRows.fullscreenPanel;
    /** PLAYER_CHANNEL_ZAP: the channel after or before, in the list on screen. */
    private readonly channelZap = createUnifiedLiveChannelZap({
        rows: this.channelRows.visible,
        activeUid: this.activeUid,
        mode: this.mode,
        isReplay: () => this.activeTimeshift() !== null,
        generation: this.generation,
        onAir: this.epgMap,
        offsetMinutes: this.epgOffsetMinutes,
        play: (row) => void this.onChannelSelected(row),
    });
    readonly zapChannel = this.channelZap.zapChannel;
    readonly zapTarget = this.channelZap.zapTarget;

    constructor() {
        effect(() => {
            const items = this.items();
            if (this.epgVisibility.any) {
                this.epgPrograms.load(items);
            } else {
                this.epgPrograms.clear();
            }

            const activeUid = this.activeUid();
            const selected = items.find((item) => item.uid === activeUid);
            // During a switch the highlight belongs to the pending selection,
            // while the mounted detail still belongs to the previous item.
            const retainedUid = this.activeItem()?.uid;
            const retained = items.find((item) => item.uid === retainedUid);
            if (
                (activeUid && (!selected || isCatalogUnavailable(selected))) ||
                (retainedUid && (!retained || isCatalogUnavailable(retained)))
            ) {
                this.onClose();
            }
        });

        effect(() => {
            const target = this.autoOpenItem();
            const items = this.items();
            if (!target || items.length === 0) {
                return;
            }

            const matchedItem = items.find((item) =>
                matchesOpenLiveCollectionItem(item, target)
            );
            if (!matchedItem) {
                return;
            }

            // Handled only once the row is on screen: while it is merely the
            // pending highlight, `activeDetail` still belongs to the retained
            // stream, and `activate` folds this intent into the request in
            // flight instead of restarting it.
            if (
                this.activeUid() === matchedItem.uid &&
                this.activeItem()?.uid === matchedItem.uid &&
                this.activeDetail()
            ) {
                this.autoOpenHandled.emit();
                return;
            }

            void this.selection.activate(matchedItem, true);
        });

        const stopTicks = onWallClock(30_000, () => {
            this.progressTick.update((tick) => tick + 1);
            this.epgPrograms.refreshEnded();
        });
        this.destroyRef.onDestroy(() => {
            stopTicks();
            this.selection.dispose();
        });
    }

    async onChannelSelected(channel: UnifiedFavoriteChannel): Promise<void> {
        const item = this.itemFor(channel);
        if (item && !isCatalogUnavailable(item)) {
            await this.selection.activate(item);
        }
    }

    /** A double-click or the remote plays the row like a click: in the app. */
    onChannelPlaybackRequested(channel: UnifiedFavoriteChannel): Promise<void> {
        return this.onChannelSelected(channel);
    }

    onFavoriteToggled(channel: UnifiedFavoriteChannel): void {
        const item = this.itemFor(channel);
        if (!item) {
            return;
        }

        if (this.mode() === 'favorites') {
            this.removeItem.emit(item);
        } else {
            this.favoriteToggled.emit(item);
        }
    }

    openActiveItemInPlaylist(): void {
        const item = this.activeItem();
        if (item) {
            this.openInPlaylist(item);
        }
    }

    onOpenInPlaylistRequested(channel: UnifiedFavoriteChannel): void {
        const item = this.itemFor(channel);
        if (item) {
            this.openInPlaylist(item);
        }
    }

    onRemoveRequested(channel: UnifiedFavoriteChannel): void {
        const item = this.itemFor(channel);
        if (item) {
            this.removeItem.emit(item);
        }
    }

    onReorder(channels: UnifiedFavoriteChannel[]): void {
        const reordered = channels
            .map((channel) =>
                this.items().find((candidate) => candidate.uid === channel.uid)
            )
            .filter(Boolean) as UnifiedCollectionItem[];
        this.reorderItems.emit(reordered);
    }

    onLiveEpgPanelCollapsedChange(collapsed: boolean): void {
        this.epgView.setPanelCollapsed(collapsed);
    }

    onLiveEpgSelectedDateChange(selectedDate: string): void {
        this.epgView.selectDate(selectedDate);
    }

    onTimelineProgramActivated(event: EpgProgramActivationEvent): void {
        this.catchup.handleProgramActivation(event);
    }

    onPlaybackStarted(playback: ResolvedPortalPlayback): void {
        this.catchup.playbackStarted(playback.streamUrl);
    }

    onPlaybackFailed(code: string): void {
        this.catchup.playbackFailed(code);
    }

    returnToLivePlayback(): void {
        this.catchup.returnToLive();
    }

    onClose(): void {
        this.selection.close();
    }

    onEpgMappingChanged(): void {
        this.epgPrograms.load(this.items());
    }

    private openInPlaylist(item: UnifiedCollectionItem): void {
        const current = this.items().find((row) => row.uid === item.uid);
        if (!current || isCatalogUnavailable(current)) return;
        const target = getLiveCollectionPlaylistNavigation(current);
        if (target) {
            void this.router.navigate(target.link, { state: target.state });
        }
    }

    /** The collection row the rendered channel row stands for. */
    private itemFor(
        channel: UnifiedFavoriteChannel
    ): UnifiedCollectionItem | undefined {
        return this.items().find((candidate) => candidate.uid === channel.uid);
    }
}
