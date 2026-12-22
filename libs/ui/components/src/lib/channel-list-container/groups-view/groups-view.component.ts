import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
import { KeyValue } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OutputEmitterRef,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { OnTouchPipe } from '@iptvnator/pipes';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import { EpgPreferencesService, SettingsStore } from '@iptvnator/services';
import {
    foldSearchText,
    Channel,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from '../channel-context-menu/channel-context-menu.component';
import { buildChannelEpgMetadataMap } from '../epg-enrichment.util';
import {
    PlaylistChannelSortMode,
    getPlaylistChannelSortModeLabelKey,
    sortPlaylistChannelItems,
} from '../channel-list-sort.util';
import { GroupChannelsSortService } from './group-channels-sort.service';
import { resolveChannelLogo } from '../channel-logo-fallback.util';
import { searchChannelsByName } from '../channel-name-search';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../../menu-item-radio/menu-item-radio.directive';
import { DIALOG_CLOSES_AT_ONCE } from '../../dialog-shell/dialog-size';
import { ResizableDirective } from '../../resizable/resizable.directive';
import {
    GroupManagementDialogComponent,
    GroupManagementDialogGroup,
} from './group-management-dialog/group-management-dialog.component';
import { createGroupsRailReveal } from './groups-rail-reveal';

/** Rail width inside the fullscreen channel panel; see the `compact` input. */
const COMPACT_GROUPS_NAV_WIDTH = 148;

interface GroupView {
    readonly channels: Channel[];
    readonly count: number;
    readonly key: string;
}

interface FilteredGroupView {
    readonly channels: readonly Channel[];
    readonly count: number;
    readonly key: string;
    readonly titleMatches: boolean;
}

@Component({
    selector: 'app-groups-view',
    templateUrl: './groups-view.component.html',
    styleUrls: ['./groups-view.component.scss'],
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
        ResizableDirective,
        ScrollingModule,
        OnTouchPipe,
        TranslatePipe,
    ],
})
export class GroupsViewComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly sort = inject(GroupChannelsSortService);
    get supportsEpgMapping(): boolean {
        return (
            this.epgPreferences.enabled() && this.epgBridge.supportsEpgMapping
        );
    }
    private readonly hostEl = inject(ElementRef<HTMLElement>);

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    readonly groupSearchInput =
        viewChild<ElementRef<HTMLInputElement>>('groupSearchInput');

    /** Grouped channels object */
    readonly groupedChannels = input.required<{ [key: string]: Channel[] }>();
    readonly searchTerm = input('');
    /**
     * The selected group's title / sort / collapse header over the channel
     * pane. Off inside the fullscreen channel panel; the groups rail keeps
     * its own header since it carries the group search.
     */
    readonly showHeader = input(true);
    /**
     * Inside the fullscreen channel panel (≤400px wide): the groups rail is
     * pinned to {@link COMPACT_GROUPS_NAV_WIDTH} with no resize handle, and
     * the sidebar's persisted `m3u-groups-nav-width` — up to 320px — is
     * neither read nor written, since it would leave the channel pane a few
     * dozen pixels wide.
     */
    readonly compact = input(false);
    /**
     * The groups alone: while nothing plays, the host shows the selected
     * group's channels as tiles beside them (`app-m3u-live-tiles`).
     */
    readonly railOnly = input(false);
    readonly navMinWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 164
    );
    readonly navMaxWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 320
    );
    readonly navDefaultWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 208
    );
    /** A key of its own, so the pinned width never overwrites the sidebar's. */
    readonly navStorageKey = computed(() =>
        this.compact()
            ? 'm3u-groups-nav-width-fullscreen'
            : 'm3u-groups-nav-width'
    );

    /** EPG map for channel enrichment */
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();

    /** Progress tick to trigger progress recalculation */
    readonly progressTick = input.required<number>();

    /** Whether to show EPG data */
    readonly shouldShowEpg = input.required<boolean>();

    /** Currently active channel URL */
    readonly activeChannelUrl = input<string | undefined>();

    /** Set of favorite channel URLs */
    readonly favoriteIds = input<Set<string>>(new Set());
    readonly hiddenGroupTitles = input<string[]>([]);
    /**
     * The playlist the groups belong to. The management dialog's result is
     * applied only while it is still the open one: the host saves hidden
     * groups under the CURRENT playlist.
     */
    readonly playlistId = input<string | null>(null);
    /** Every group of the playlist with its size, for the management dialog. */
    readonly managementGroups = input<GroupManagementDialogGroup[] | null>(
        null
    );

    /** Current outer sidebar width */
    readonly sidebarWidth = input<number | null>(null);

    /** Emits when a channel is selected */
    readonly channelSelected = output<Channel>();
    readonly channelPlaybackRequested = output<Channel>();

    /** Emits when favorite is toggled */
    readonly favoriteToggled = output<{
        channel: Channel;
        event: MouseEvent;
    }>();

    /** Emits while the groups rail requests a larger total sidebar width */
    readonly sidebarWidthRequested = output<number>();

    /** Emits when the groups rail resize ends */
    readonly sidebarWidthRequestEnded = output<number>();
    readonly hiddenGroupTitlesChanged = output<string[]>();

    /** Emits when the user clicks the inline collapse toggle in the groups header */
    readonly sidebarToggleRequested = output<void>();

    /** The way back to the group's tiles, the player left. */
    readonly tilesRequested = output<void>();

    /**
     * The group currently shown in the channel pane, by title. Emitted for
     * both manual clicks and the auto-selection below, so a host can follow
     * what the user is looking at — the M3U player seeds the programme
     * guide's initial scope from it.
     */
    readonly selectedGroupChange = output<string | null>();

    readonly isGroupSearchOpen = signal(false);
    readonly localGroupSearchTerm = signal('');
    readonly selectedGroupKey = signal<string | null>(null);
    readonly groupChannelSortMode = this.sort.mode;
    readonly groupChannelSortLabelKey = computed(() =>
        getPlaylistChannelSortModeLabelKey(this.groupChannelSortMode())
    );
    readonly hasSearchQuery = computed(
        () =>
            this.searchTerm().trim().length > 0 ||
            this.localGroupSearchTerm().trim().length > 0
    );
    readonly itemSize = computed(() => (this.shouldShowEpg() ? 68 : 52));
    readonly contextMenuChannel = signal<Channel | null>(null);

    /** The rail's width is its host's: no handle, nothing asked or kept. */
    private readonly pinned = computed(() => this.compact() || this.railOnly());
    private previousActiveChannelUrl: string | undefined;
    private preservedContentWidth = 0;

    constructor() {
        this.sort.restore();
        effect(() => {
            const filteredGroups = this.filteredGroups();
            const visibleGroupKeys = new Set(
                filteredGroups.map((group) => group.key)
            );
            const currentSelection = this.selectedGroupKey();
            const activeGroupKey = this.activeChannelGroupKey();
            const activeChannelUrl = this.activeChannelUrl();
            const activeChannelChanged =
                activeChannelUrl !== this.previousActiveChannelUrl;

            this.previousActiveChannelUrl = activeChannelUrl;

            let nextSelection: string | null;

            if (
                activeChannelChanged &&
                activeGroupKey &&
                visibleGroupKeys.has(activeGroupKey)
            ) {
                nextSelection = activeGroupKey;
            } else if (
                currentSelection &&
                visibleGroupKeys.has(currentSelection)
            ) {
                nextSelection = currentSelection;
            } else if (activeGroupKey && visibleGroupKeys.has(activeGroupKey)) {
                nextSelection = activeGroupKey;
            } else {
                nextSelection = filteredGroups[0]?.key ?? null;
            }

            if (nextSelection !== currentSelection) {
                this.selectedGroupKey.set(nextSelection);
            }
        });

        // A signal effect only re-runs when the value actually changes, so
        // this emits once per selection — `selectGroup()` included, since it
        // writes the same signal.
        effect(() => {
            this.selectedGroupChange.emit(this.selectedGroupKey());
        });

        // Reveal lifecycle lives in its own controller: this component
        // only wires its selection and rows to it.
        createGroupsRailReveal({
            host: this.hostEl.nativeElement,
            selectedGroupKey: this.selectedGroupKey,
            rowsChanged: () => this.filteredGroups(),
        });

        effect(() => {
            if (!this.isGroupSearchOpen()) {
                return;
            }

            queueMicrotask(() => {
                this.groupSearchInput()?.nativeElement.focus();
            });
        });
    }

    readonly allGroups = computed<GroupView[]>(() => {
        const grouped = this.groupedChannels();
        const groups = Object.entries(grouped).map(([key, channels]) => ({
            channels,
            count: channels.length,
            key,
        }));

        return groups.sort(this.groupsComparator);
    });

    readonly visibleGroups = computed(() => {
        const hiddenGroupTitles = new Set(this.hiddenGroupTitles());

        return this.allGroups().filter(
            (group) =>
                !hiddenGroupTitles.has(group.key) && group.channels.length > 0
        );
    });

    readonly workspaceFilteredGroups = computed<FilteredGroupView[]>(() => {
        const term = foldSearchText(this.searchTerm().trim());
        const groups = this.visibleGroups();

        if (!term) {
            return groups.map((group) => ({
                channels: group.channels,
                count: group.count,
                key: group.key,
                titleMatches: false,
            }));
        }

        return groups.reduce<FilteredGroupView[]>((acc, group) => {
            const titleMatches = foldSearchText(group.key).includes(term);
            const channels = titleMatches
                ? group.channels
                : searchChannelsByName(group.channels, term);

            if (channels.length === 0) {
                return acc;
            }

            acc.push({
                channels,
                count: channels.length,
                key: group.key,
                titleMatches,
            });
            return acc;
        }, []);
    });

    readonly filteredGroups = computed<FilteredGroupView[]>(() => {
        const term = foldSearchText(this.localGroupSearchTerm().trim());
        const groups = this.workspaceFilteredGroups();

        if (!term) {
            return groups;
        }

        return groups.filter((group) =>
            foldSearchText(group.key).includes(term)
        );
    });

    readonly hasAnyGroups = computed(() => this.allGroups().length > 0);

    readonly selectedGroup = computed(() => {
        const selectedGroupKey = this.selectedGroupKey();
        return (
            this.filteredGroups().find(
                (group) => group.key === selectedGroupKey
            ) ?? null
        );
    });

    /**
     * Channels for the currently selected group, sorted but NOT cloned.
     * Recomputes only when the selected group or sort mode changes — no longer
     * tied to progressTick, so we don't re-sort/re-allocate every 30 s.
     */
    readonly selectedGroupChannels = computed<readonly Channel[]>(() => {
        const group = this.selectedGroup();
        const sortMode = this.groupChannelSortMode();

        if (!group) {
            return [];
        }

        return sortPlaylistChannelItems(
            group.channels,
            sortMode,
            (channel) => channel?.name
        );
    });

    /**
     * Side-car EPG metadata keyed by channel EPG lookup key. Rebuilt every
     * progressTick (~30 s) but only contains entries for channels with EPG
     * data — typically a small fraction of the playlist. Replaces the previous
     * spread-clone-every-channel pattern.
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

    /** Resolves the EPG lookup key the side-car map is keyed by. */
    getChannelEpgKey(channel: Channel): string {
        return resolveChannelEpgLookupKey(channel) ?? '';
    }

    /** Resolves the channel logo. Called per visible row from the template. */
    getLogoForChannel(channel: Channel): string {
        return resolveChannelLogo(channel, this.channelIconMap());
    }

    private readonly groupKeyByChannelUrl = computed(() => {
        const groupKeys = new Map<string, string>();

        for (const [groupKey, channels] of Object.entries(
            this.groupedChannels()
        )) {
            for (const channel of channels) {
                const channelUrl = channel.url;
                if (!groupKeys.has(channelUrl)) {
                    groupKeys.set(channelUrl, groupKey);
                }
            }
        }

        return groupKeys;
    });

    readonly activeChannelGroupKey = computed(() => {
        const activeChannelUrl = this.activeChannelUrl();
        if (!activeChannelUrl) {
            return null;
        }

        return this.groupKeyByChannelUrl().get(activeChannelUrl) ?? null;
    });

    selectGroup(groupKey: string): void {
        this.selectedGroupKey.set(groupKey);
    }

    closeGroupSearch(): void {
        this.localGroupSearchTerm.set('');
        this.isGroupSearchOpen.set(false);
    }

    toggleGroupSearch(): void {
        if (this.isGroupSearchOpen()) {
            this.closeGroupSearch();
            return;
        }

        this.isGroupSearchOpen.set(true);
    }

    updateGroupSearchTerm(value: string): void {
        this.localGroupSearchTerm.set(value);
    }

    openGroupManagement(): void {
        const playlistId = this.playlistId();
        const groups =
            this.managementGroups() ??
            this.allGroups().map<GroupManagementDialogGroup>(
                ({ key, count }) => ({
                    key,
                    count,
                })
            );
        const dialogRef = this.dialog.open(GroupManagementDialogComponent, {
            ...DIALOG_CLOSES_AT_ONCE,
            data: {
                groups,
                hiddenGroupTitles: this.hiddenGroupTitles(),
            },
            // As « Catégories à afficher ».
            width: '480px',
            maxWidth: '92vw',
            maxHeight: '82vh',
            panelClass: 'group-management-panel',
        });

        dialogRef.afterClosed().subscribe((result) => {
            if (result === undefined || this.playlistId() !== playlistId) {
                return;
            }

            this.hiddenGroupTitlesChanged.emit(result.hiddenGroupTitles);
        });
    }

    setGroupChannelSortMode(mode: PlaylistChannelSortMode): void {
        this.sort.set(mode);
    }

    onGroupsNavResizeStart(): void {
        if (this.pinned()) return;
        this.preservedContentWidth = this.measureContentPanelWidth();
    }

    onGroupsNavWidthChange(width: number): void {
        // A pinned rail must never ask the page's sidebar to resize.
        if (this.pinned()) return;
        this.emitSidebarWidthRequest(width, this.sidebarWidthRequested);
    }

    onGroupsNavResizeEnd(width: number): void {
        if (this.pinned()) return;
        this.emitSidebarWidthRequest(width, this.sidebarWidthRequestEnded);
        this.preservedContentWidth = 0;
    }

    trackByChannel(_: number, channel: Channel): string {
        return channel?.id;
    }

    trackByGroupKey(_: number, group: FilteredGroupView): string {
        return group.key;
    }

    onChannelClick(channel: Channel): void {
        this.channelSelected.emit(channel);
    }

    onFavoriteToggle(channel: Channel, event: MouseEvent): void {
        this.favoriteToggled.emit({ channel, event });
    }

    onChannelContextMenu(channel: Channel, event: MouseEvent): void {
        this.contextMenuChannel.set(channel);
        this.channelContextMenu().open(event);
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

    openChannelDetails(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        ChannelDetailsDialogComponent.open(this.dialog, channel);
    }

    /**
     * Comparator for sorting groups - numeric groups first, then alphabetical
     */
    readonly groupsComparator = (
        a: KeyValue<string, Channel[]> | { key: string },
        b: KeyValue<string, Channel[]> | { key: string }
    ): number => {
        const numA = parseInt(a.key.replace(/\D/g, ''), 10);
        const numB = parseInt(b.key.replace(/\D/g, ''), 10);

        if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
            return numA - numB;
        }

        if (!Number.isNaN(numA) && Number.isNaN(numB)) {
            return -1;
        }

        if (Number.isNaN(numA) && !Number.isNaN(numB)) {
            return 1;
        }

        return a.key.localeCompare(b.key);
    };

    private emitSidebarWidthRequest(
        navWidth: number,
        emitter: OutputEmitterRef<number>
    ): void {
        const preservedContentWidth =
            this.preservedContentWidth ||
            this.measureContentPanelWidth(navWidth);
        const requestedWidth = Math.round(navWidth + preservedContentWidth);

        if (requestedWidth > 0) {
            emitter.emit(requestedWidth);
        }
    }

    private measureContentPanelWidth(currentNavWidth?: number): number {
        const contentPanel = this.hostEl.nativeElement.querySelector(
            '.groups-content-panel'
        );
        const measuredContentWidth = this.readWidth(contentPanel);
        if (measuredContentWidth > 0) {
            return measuredContentWidth;
        }

        const hostWidth = this.readWidth(this.hostEl.nativeElement);
        const totalWidth =
            hostWidth > 0 ? hostWidth : Math.max(0, this.sidebarWidth() ?? 0);
        const navPanel =
            this.hostEl.nativeElement.querySelector('.groups-nav-panel');
        const navWidth = currentNavWidth ?? this.readWidth(navPanel);

        if (totalWidth > 0 && navWidth > 0) {
            return Math.max(0, totalWidth - navWidth);
        }

        return 0;
    }

    private readWidth(element: Element | null): number {
        if (!element) {
            return 0;
        }

        const rectWidth = element.getBoundingClientRect().width;
        if (rectWidth > 0) {
            return rectWidth;
        }

        if (!(element instanceof HTMLElement)) {
            return 0;
        }

        if (element.offsetWidth > 0) {
            return element.offsetWidth;
        }

        const inlineWidth = Number.parseFloat(element.style.width);
        if (Number.isFinite(inlineWidth) && inlineWidth > 0) {
            return inlineWidth;
        }

        const computedWidth = Number.parseFloat(
            window.getComputedStyle(element).width
        );
        if (Number.isFinite(computedWidth) && computedWidth > 0) {
            return computedWidth;
        }

        return 0;
    }
}
