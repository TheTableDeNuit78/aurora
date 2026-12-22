import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';

import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    Injector,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import { take } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { EpgPreferencesService, SettingsStore } from '@iptvnator/services';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import {
    Channel,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from '../channel-context-menu/channel-context-menu.component';
import { AllChannelsSortService } from './all-channels-sort.service';
import {
    PlaylistChannelSortMode,
    getPlaylistChannelSortModeLabelKey,
    sortPlaylistChannelItems,
} from '../channel-list-sort.util';
import { resolveChannelLogo } from '../channel-logo-fallback.util';
import {
    prepareChannelNameSearch,
    searchChannelsByName,
} from '../channel-name-search';
import { buildChannelEpgMetadataMap } from '../epg-enrichment.util';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../../menu-item-radio/menu-item-radio.directive';

/** The rows kept above the playing one as the list opens on it. */
const ROWS_ABOVE_PLAYING = 3;

@Component({
    selector: 'app-all-channels-view',
    templateUrl: './all-channels-view.component.html',
    styleUrls: ['./all-channels-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        ScrollingModule,
        OnTouchPipe,
        TranslatePipe,
    ],
})
export class AllChannelsViewComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    get supportsEpgMapping(): boolean {
        return (
            this.epgPreferences.enabled() && this.epgBridge.supportsEpgMapping
        );
    }

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );

    /** All channels (will be filtered by search) */
    readonly channels = input.required<Channel[]>();
    readonly searchTerm = input('');
    /**
     * The title / sort / collapse header. Off inside the fullscreen channel
     * panel, whose own chrome names the view; the persisted sort still
     * applies.
     */
    readonly showHeader = input(true);

    /** EPG map for channel enrichment */
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();

    /** Progress tick to trigger progress recalculation */
    readonly progressTick = input.required<number>();

    /** Whether to show EPG data */
    readonly shouldShowEpg = input.required<boolean>();

    /** Item size for virtual scroll */
    readonly itemSize = input.required<number>();

    /** Currently active channel URL */
    readonly activeChannelUrl = input<string | undefined>();

    /** Set of favorite channel URLs */
    readonly favoriteIds = input<Set<string>>(new Set());

    /** Emits when a channel is selected */
    readonly channelSelected = output<Channel>();
    readonly channelPlaybackRequested = output<Channel>();

    /** Emits when favorite is toggled */
    readonly favoriteToggled = output<{
        channel: Channel;
        event: MouseEvent;
    }>();

    /** Emits when the user clicks the inline collapse toggle in the list header */
    readonly sidebarToggleRequested = output<void>();

    /** The way back to the tiles while a channel plays (they leave for it). */
    readonly tilesRequested = output<void>();
    private readonly viewport = viewChild(CdkVirtualScrollViewport);

    readonly contextMenuChannel = signal<Channel | null>(null);
    private readonly sort = inject(AllChannelsSortService);
    readonly allChannelsSortMode = this.sort.mode;
    readonly allChannelsSortLabelKey = computed(() =>
        getPlaylistChannelSortModeLabelKey(this.allChannelsSortMode())
    );

    /**
     * The whole list in its order; playlist order keeps the original input
     * reference, so large lists avoid cloning. Apart from the search, which
     * then folds it once, not at each letter.
     */
    private readonly sortedChannels = computed(() =>
        sortPlaylistChannelItems(
            this.channels(),
            this.allChannelsSortMode(),
            (channel) => channel?.name
        )
    );

    /** Sorted channels the search keeps; all of them for a blank one. */
    readonly filteredChannels = computed(() => {
        const term = this.searchTerm();
        const channels = this.sortedChannels();
        if (!term.trim()) {
            prepareChannelNameSearch(channels);
            return channels;
        }
        return searchChannelsByName(channels, term);
    });

    /**
     * Side-car EPG metadata keyed by channel EPG lookup key.
     * Rebuilt every progressTick (~30 s) but only contains entries for channels
     * that actually have EPG data — typically a small fraction of the playlist.
     * Replaces the previous spread-clone-every-channel pattern that allocated
     * ~90K objects per tick on large M3U playlists.
     */
    readonly epgMetadataMap = computed(() => {
        // Read progressTick to create a dependency for the ~30s progress refresh.
        this.progressTick();
        // Progress is measured in the provider's EPG clock: the map keeps the
        // raw programme rows and the item shifts their times for display.
        return buildChannelEpgMetadataMap(
            this.channelEpgMap(),
            epgProviderClockMs(
                Date.now(),
                this.settingsStore.resolvedEpgOffsetMinutes()
            )
        );
    });

    constructor() {
        this.sort.restore();
        // The list opens on the channel that plays: chosen among the tiles,
        // it may stand thousands of rows down.
        const injector = inject(Injector);
        const destroyRef = inject(DestroyRef);
        afterNextRender(() => {
            const viewport = this.viewport();
            const first = this.playingIndex() - ROWS_ABOVE_PLAYING;
            if (!viewport || first <= 0) return;
            // The CDK measures the list a microtask after this render, and its
            // whole height is drawn by the next one: a scroll asked for
            // earlier goes nowhere.
            viewport.renderedRangeStream
                .pipe(take(1), takeUntilDestroyed(destroyRef))
                .subscribe(() =>
                    afterNextRender(() => viewport.scrollToIndex(first), {
                        injector,
                    })
                );
        });
    }

    private playingIndex(): number {
        const url = this.activeChannelUrl();
        return url
            ? this.filteredChannels().findIndex(
                  (channel) => channel.url === url
              )
            : -1;
    }

    /** Resolves the EPG lookup key the side-car map is keyed by. */
    getChannelEpgKey(channel: Channel): string {
        return resolveChannelEpgLookupKey(channel) ?? '';
    }

    /**
     * Resolves the channel logo. Called per visible row from the template; under
     * OnPush + virtual scroll only ~50 rows check at a time so direct calls are
     * cheaper than rebuilding a separate logo map per channels/iconMap change.
     */
    getLogoForChannel(channel: Channel): string {
        return resolveChannelLogo(channel, this.channelIconMap());
    }

    trackByFn(_: number, channel: Channel): string {
        return channel?.id;
    }

    onChannelClick(channel: Channel): void {
        this.channelSelected.emit(channel);
    }

    onFavoriteToggle(channel: Channel, event: MouseEvent): void {
        this.favoriteToggled.emit({ channel, event });
    }

    setAllChannelsSortMode(mode: PlaylistChannelSortMode): void {
        this.sort.set(mode);
    }

    onChannelContextMenu(channel: Channel, event: MouseEvent): void {
        this.contextMenuChannel.set(channel);
        this.channelContextMenu().open(event);
    }

    openChannelDetails(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        ChannelDetailsDialogComponent.open(this.dialog, channel);
    }

    openEpgMapping(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        const channelKey = resolveChannelEpgLookupKey(channel);
        if (!channelKey) {
            return;
        }

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: channel.name ?? channelKey,
        });
    }
}
