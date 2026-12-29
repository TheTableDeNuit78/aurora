import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    linkedSignal,
    signal,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    PortalCategorySortStateService,
    sortPortalChannelItems,
} from '@iptvnator/portal/shared/util';
import {
    isLiveSectionTitle,
    liveChannelShownName,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgSourceSettingsService,
    injectTranslationTick,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { epgProviderClockMs, EpgProgram } from '@iptvnator/shared/interfaces';
import type {
    EpgGuideChannel,
    EpgGuideScope,
    EpgGuideSearchHit,
    EpgGuideSearchUpdate,
    EpgGuideSource,
} from '@iptvnator/ui/epg';
import { guideChannelNamer } from './xtream-guide-channel-names';
import { injectXtreamGuideFavorites } from './xtream-guide-favorites';
import { xtreamGuideScopes } from './xtream-guide-scopes';
import {
    createXtreamGuideCatchUp,
    type XtreamReplayAhead,
} from './xtream-live-archive-actions';
import { createXtreamGuideNowPlaying } from './xtream-guide-now-playing';
import {
    searchXtreamGuide,
    type XtreamGuideSearch,
} from './xtream-guide-programme-search';
import {
    injectXtreamGuideListed,
    xtreamGuideRows,
} from './xtream-guide-scope-rows';
import {
    injectXtreamGuideSchedules,
    scheduleKey,
} from './xtream-guide-schedules';
import {
    xtreamCategoryKey as categoryKey,
    sameXtreamChannelCopy,
    XtreamLiveChannelItem,
    XtreamLiveChannelNavigationService,
} from './xtream-live-channel-navigation.service';

const ALL = 'all';

function channelEpgKey(item: XtreamLiveChannelItem): string {
    return `${categoryKey(item.category_id)}:${scheduleKey(item)}`;
}

@Injectable()
export class XtreamEpgGuideSourceService implements EpgGuideSource {
    private readonly store = inject(XtreamStore);
    private readonly settings = inject(SettingsStore);
    private readonly sources = inject(EpgSourceSettingsService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly navigation = inject(XtreamLiveChannelNavigationService);
    private readonly categorySort = inject(PortalCategorySortStateService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly session = signal<AbortController | null>(null);
    /** One search at a time in the guide on this PC. */
    private readonly programmeTurn: XtreamGuideSearch['turn'] = {
        reading: null,
    };

    constructor() {
        inject(DestroyRef).onDestroy(() => this.schedules.leave());
    }

    readonly deferredCoverage = true;
    readonly searchAcrossScopes = true;
    readonly numberByDisplayedOrder = true;
    readonly programBatchSize = 1;
    readonly playlist = this.store.currentPlaylist;
    /** Direct is the page shown, not one kept behind the mini player. */
    readonly isLive = computed(
        () => this.store.selectedContentType() === 'live'
    );
    private readonly categories = computed(() => {
        const playlistId = this.playlist()?.id;
        if (!playlistId || this.store.selectedContentType() !== 'live')
            return [];
        return this.store
            .getCategoriesBySelectedType()
            .filter((category) => !('hidden' in category && category.hidden));
    });

    private readonly availableItems = computed(() => {
        const playlist = this.playlist();
        if (!playlist || this.store.selectedContentType() !== 'live') return [];
        const streams =
            this.store.liveStreams() as unknown as XtreamLiveChannelItem[];
        const categories = new Set(
            this.categories().map((category) =>
                categoryKey(category.category_id ?? category.id)
            )
        );
        const sqlite = this.runtime.supportsXtreamSqliteDataSource;
        // Idea 7, C104 B: Direct's section titles, out of its guide too.
        const sectionsShown = this.settings.showLiveSectionTitles?.() === true;
        return streams.filter(
            (item) =>
                (!sqlite || categories.has(categoryKey(item.category_id))) &&
                (sectionsShown || !isLiveSectionTitle(item))
        );
    });
    private readonly items = computed(() =>
        sortPortalChannelItems(
            this.availableItems(),
            this.navigation.sortMode(),
            liveChannelShownName
        )
    );
    /**
     * What the guide lists and searches: not the channels he hid (C704 A).
     * `items` keeps them, for the one that plays and for his favorites.
     */
    private readonly listedItems = injectXtreamGuideListed(this.items);

    private readonly favorites = injectXtreamGuideFavorites(
        this.session,
        () => this.playlist()?.id,
        this.items,
        () => this.runtime.supportsXtreamSqliteDataSource
    );
    /** Not `availableItems`: made anew with the screen, from the same rows. */
    private readonly origin = computed(() => [
        this.playlist(),
        this.sources.revision(),
        this.settings.preferUploadedEpgOverXtream?.(),
        this.store.liveStreams(),
        // Idea 44: turned off, no guide is lent any more.
        this.store.liveLines().oneLine(),
    ]);
    readonly revision = computed(() => ({
        playlist: this.playlist(),
        origin: this.origin(),
        catalog: this.availableItems(),
    }));

    readonly scopes = computed<EpgGuideScope[]>(() => {
        this.languageTick();
        return xtreamGuideScopes(
            this.translate,
            this.categories(),
            this.categorySort.mode()
        );
    });

    readonly scopeId = linkedSignal({
        source: () => ({
            id: this.playlist()?.id,
            scopes: this.scopes(),
        }),
        computation: ({ id, scopes }, previous): string =>
            previous &&
            previous.source.id === id &&
            scopes.some((scope) => scope.id === previous.value)
                ? previous.value
                : ALL,
    });

    private readonly liveRows = xtreamGuideRows(
        this.scopeId,
        this.listedItems,
        this.items,
        this.favorites,
        this.store
    );
    /**
     * 5-GUIDE-ROUVRIR-PLEIN-F5: once closed, those it opens on next (`close`).
     * A guide kept built reads them, and would have them all worked out again
     * at each channel opened in Direct.
     */
    private readonly scopedRows = linkedSignal<
        ReadonlyMap<string, XtreamLiveChannelItem> | null,
        ReadonlyMap<string, XtreamLiveChannelItem>
    >({
        source: () => (this.session() ? this.liveRows() : null),
        computation: (rows, previous) =>
            rows ?? previous?.value ?? new Map<string, XtreamLiveChannelItem>(),
    });

    /** A closed guide has other rows to wait with (`holdRows`). */
    readonly held = signal(0);

    private readonly scopedItems = computed(() => [
        ...this.scopedRows().values(),
    ]);

    readonly channels = computed<EpgGuideChannel[]>(() =>
        this.scopedItems().map((item, index) => ({
            id: String(item.xtream_id),
            number: index + 1,
            name: this.channelName()(item),
            logoUrl: item.poster_url || item.stream_icon || null,
            epgKey: channelEpgKey(item),
        }))
    );

    private readonly playback = signal({
        item: null as XtreamLiveChannelItem | null,
        live: true,
    });
    readonly activeChannelId = computed(() => {
        const item = this.playback().item;
        if (!item) return null;
        const id = String(item.xtream_id);
        const row = this.scopedRows().get(id);
        return row && sameXtreamChannelCopy(row, item) ? id : null;
    });
    isChannelVisible = (epgKey: string) =>
        this.items().some((item) => channelEpgKey(item) === epgKey);
    readonly livePlayback = computed(() => this.playback().live);
    /** What a closed guide would open on: another, and it reads ahead again. */
    readonly opensOn = computed(() => {
        const { item } = this.playback();
        const category = categoryKey(this.store.selectedCategoryId());
        return `${category}|${item ? channelEpgKey(item) : ''}`;
    });
    readonly closeOnPlaybackConfirmation = true;
    readonly playingItem = computed(() => {
        const item = this.playback().item;
        return item
            ? this.availableItems().find((row) =>
                  sameXtreamChannelCopy(row, item)
              )
            : undefined;
    });
    private readonly schedules = injectXtreamGuideSchedules(
        this.revision,
        this.session,
        this.scopedRows,
        (key, revision, schedule) => this.dock.publish(key, revision, schedule),
        (item) => this.store.liveLines().guideLenderOf(item)
    );
    private readonly dock = createXtreamGuideNowPlaying(
        computed(() => {
            const item = this.playingItem();
            return item ? scheduleKey(item) : null;
        }),
        this.revision,
        this.session,
        () =>
            this.session() && this.livePlayback()
                ? this.playingItem()
                : undefined,
        (item, signal) => this.schedules.reader(signal).read(item),
        this.schedules.expiresAt
    );
    readonly playingSchedule = this.dock.programs;
    readonly playingScheduleItems = this.dock.items;
    readonly activePlayingScheduleItems = this.dock.activeItems;
    readonly recoveredPrograms = this.dock.recoveredPrograms;
    readonly playbackSchedule = this.schedules.forPlayback;
    readonly knownPrograms = this.schedules.knownWindow;
    readonly readKnownPrograms = this.schedules.readKnown;
    readonly loadPrograms = this.schedules.loadWindow;
    readonly orderPrograms = this.schedules.orderRows;
    readonly loadCoverage = this.schedules.loadCoverage;
    readonly programsExpireAt = this.schedules.rowExpiresAt;
    private play?: (
        item: XtreamLiveChannelItem,
        scope: readonly XtreamLiveChannelItem[],
        onConfirmed?: () => void
    ) => void;
    canRetuneActive?: (watchLive?: boolean) => boolean;
    private playArchive?: (
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        scope: readonly XtreamLiveChannelItem[]
    ) => void;
    private replayAhead?: XtreamReplayAhead;

    readonly catchUp = this.runtime.supportsProviderCatchUp
        ? createXtreamGuideCatchUp(
              this.settings.resolvedEpgOffsetMinutes,
              (channel) => this.scopedItem(channel),
              (program, item, displayed) => {
                  if (!this.session()) return;
                  this.playArchive?.(
                      program,
                      item,
                      this.visibleItems(displayed)
                  );
              },
              (event, program, item) => this.replayAhead?.(event, program, item)
          )
        : undefined;

    private scopedItem(channel: EpgGuideChannel) {
        const item = this.scopedRows().get(channel.id);
        return item && channelEpgKey(item) === channel.epgKey
            ? item
            : undefined;
    }

    // Idea 7, C104 A: the name without its frames, as its tile; its country
    // prefix stripped while the setting is on, save where it tells two
    // channels of the rows the guide is given apart (the first window, 23
    // Nov 2026 at 19:09: « FR - TF1 HD » and « BE - TF1 HD », two « TF1 HD »).
    private readonly channelName = computed(() =>
        guideChannelNamer(
            this.availableItems(),
            this.settings.stripCountryPrefix?.()
        )
    );

    bind(
        play: NonNullable<XtreamEpgGuideSourceService['play']>,
        canRetuneActive?: (watchLive?: boolean) => boolean,
        playArchive?: XtreamEpgGuideSourceService['playArchive'],
        replayAhead?: XtreamReplayAhead
    ): void {
        this.play = play;
        this.canRetuneActive = canRetuneActive;
        this.playArchive = playArchive;
        this.replayAhead = replayAhead;
    }

    setPlayback(item: XtreamLiveChannelItem | null, live: boolean): void {
        this.playback.set({ item, live });
    }

    open(): void {
        this.close();
        this.schedules.open();
        this.session.set(new AbortController());
        this.showDirectScope();
    }

    /** The rows it opens on worked out, and what this PC has of them read. */
    async readAhead(): Promise<void> {
        const { item } = this.playback();
        if (!item || this.session() || !this.runtime.supportsEpgGuide) return;
        this.showDirectScope();
        await this.schedules.readAhead(
            // Not `scopedRows`: a closed guide keeps those it had.
            [...this.liveRows().values()],
            item,
            this.settings.resolvedEpgOffsetMinutes()
        );
    }

    /**
     * The rows a closed guide waits with, those it would open on. Called at
     * rest: at each channel opened, they would all be worked out at its click.
     */
    holdRows(): void {
        if (this.session()) return;
        this.scopedRows.set(this.liveRows());
        this.held.update((times) => times + 1);
    }

    close(): void {
        this.session()?.abort();
        this.schedules.stop();
        this.favorites.set(new Map());
        this.showDirectScope();
        // Read before the session ends: they stay.
        this.scopedRows();
        this.session.set(null);
    }

    /** Where the guide opens: on Direct's category. */
    private showDirectScope(): void {
        const id = categoryKey(this.store.selectedCategoryId());
        const isListed = this.scopes().some((scope) => scope.id === id);
        // Written once: the same scope works out no row again.
        this.scopeId.set(isListed ? id : ALL);
    }

    setScope(id: string): void {
        if (this.scopes().some((scope) => scope.id === id))
            this.scopeId.set(id);
    }

    activate(
        id: string,
        epgKey?: string | null,
        displayed?: readonly EpgGuideChannel[],
        onConfirmed?: () => void
    ): void {
        if (!this.session()) return;
        const scoped = this.scopedRows().get(id);
        const exact =
            !epgKey || (scoped && channelEpgKey(scoped) === epgKey)
                ? scoped
                : this.items().find(
                      (item) =>
                          String(item.xtream_id) === id &&
                          channelEpgKey(item) === epgKey
                  );
        if (!exact) return;
        const queue = exact === scoped ? this.visibleItems(displayed) : [exact];
        if (onConfirmed) this.play?.(exact, queue, onConfirmed);
        else this.play?.(exact, queue);
    }

    private visibleItems(displayed?: readonly EpgGuideChannel[]) {
        if (!displayed) return this.scopedItems();
        const scope = this.scopedRows();
        return displayed.reduce<XtreamLiveChannelItem[]>((items, row) => {
            const item = scope.get(row.id);
            if (item && channelEpgKey(item) === row.epgKey) items.push(item);
            return items;
        }, []);
    }

    async searchPrograms(
        query: string,
        signal?: AbortSignal,
        report?: (update: EpgGuideSearchUpdate) => void,
        typed?: Promise<void>
    ): Promise<EpgGuideSearchHit[]> {
        return searchXtreamGuide({
            playlistId: this.playlist()?.id,
            query,
            nowMs: epgProviderClockMs(
                Date.now(),
                this.settings.resolvedEpgOffsetMinutes()
            ),
            scoped: this.scopedItems(),
            looksAtAll: this.scopeId() === ALL,
            items: this.listedItems(),
            lines: this.store.liveLines(),
            reader: this.schedules.reader(signal),
            hitOf: (channel, program) => ({
                channelId: String(channel.xtream_id),
                channelEpgKey: channelEpgKey(channel),
                channelName: this.channelName()(channel),
                program,
            }),
            report,
            typed,
            turn: this.programmeTurn,
        });
    }
}
