import {
    computed,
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
import { EpgProgram, foldSearchText } from '@iptvnator/shared/interfaces';
import type {
    EpgGuideChannel,
    EpgGuideScope,
    EpgGuideSearchHit,
    EpgGuideSearchUpdate,
    EpgGuideSource,
} from '@iptvnator/ui/epg';
import { withoutMutedChannels } from './live-muted-channels';
import { guideChannelNamer } from './xtream-guide-channel-names';
import { injectXtreamGuideFavorites } from './xtream-guide-favorites';
import { xtreamGuideGroupScopes } from './xtream-guide-scopes';
import { createXtreamGuideCatchUp } from './xtream-live-archive-actions';
import { createXtreamGuideNowPlaying } from './xtream-guide-now-playing';
import { injectXtreamGuideRecording } from './xtream-guide-recording';
import { xtreamGuideScopeRows } from './xtream-guide-scope-rows';
import {
    injectXtreamGuideSchedules,
    scheduleKey,
    isNewGuideSearchMatch,
} from './xtream-guide-schedules';
import {
    xtreamCategoryKey as categoryKey,
    sameXtreamChannelCopy,
    xtreamRowsByStreamId,
    XtreamLiveChannelItem,
    XtreamLiveChannelNavigationService,
} from './xtream-live-channel-navigation.service';

const ALL = 'all';
const FAVORITES = 'favorites';
const SEARCH_LIMIT = 20;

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

    readonly deferredCoverage = true;
    readonly searchAcrossScopes = true;
    readonly numberByDisplayedOrder = true;
    readonly programBatchSize = 1;
    readonly playlist = this.store.currentPlaylist;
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
    // C108 A (Hugo, 23 Nov 2026 at 19:00: « C108A »): what Direct's tiles
    // show — without the channels that do not answer while its switch is on,
    // before the twins are grouped, so a twin that answers stands in for a
    // muted one. The revision stays: switching reloads no schedule.
    private readonly shownItems = computed(() =>
        withoutMutedChannels(this.store, this.items())
    );

    private readonly favorites = injectXtreamGuideFavorites(
        this.session,
        () => this.playlist()?.id,
        this.items,
        () => this.runtime.supportsXtreamSqliteDataSource
    );
    readonly revision = computed(() => ({
        playlist: this.playlist(),
        sources: this.sources.revision(),
        preferUploaded: this.settings.preferUploadedEpgOverXtream?.(),
        catalog: this.availableItems(),
    }));

    readonly scopes = computed<EpgGuideScope[]>(() => {
        this.languageTick();
        return [
            {
                id: ALL,
                label: this.translate.instant('CHANNELS.ALL_CHANNELS'),
                kind: 'all',
            },
            {
                id: FAVORITES,
                label: this.translate.instant('CHANNELS.FAVORITES'),
                kind: 'favorites',
            },
            ...xtreamGuideGroupScopes(
                this.categories(),
                this.categorySort.mode()
            ),
        ];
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

    private readonly scopedRows = computed(() => {
        const scope = this.scopeId();
        const items = this.items();
        if (scope === FAVORITES) {
            const favorites = this.favorites();
            return xtreamRowsByStreamId(
                items.filter((item) => favorites.get(item.xtream_id) === item)
            );
        }
        // As Direct's tiles (C87 A, idea 3, C108 A). The favorites, above,
        // stay as they are, as the Favorites screen keeps them.
        return xtreamGuideScopeRows(
            scope,
            this.shownItems(),
            this.store.getCategoriesBySelectedType()
        );
    });

    private readonly scopedItems = computed(() => [
        ...this.scopedRows().values(),
    ]);

    readonly channels = computed<EpgGuideChannel[]>(() =>
        this.scopedItems().map((item, index) => ({
            id: String(item.xtream_id),
            number: index + 1,
            name: this.displayChannelName(item),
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
        (key, revision, schedule) => this.dock.publish(key, revision, schedule)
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
    readonly loadPrograms = this.schedules.loadWindow;
    readonly loadCoverage = this.schedules.loadCoverage;
    readonly programsExpireAt = this.schedules.rowExpiresAt;
    private play?: (
        item: XtreamLiveChannelItem,
        scope: readonly XtreamLiveChannelItem[],
        retry?: boolean,
        onConfirmed?: () => void
    ) => void;
    private canRetryUnverified?: () => boolean;
    canRetuneActive?: (watchLive?: boolean) => boolean;
    private playArchive?: (
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        scope: readonly XtreamLiveChannelItem[]
    ) => void;

    readonly catchUp = this.runtime.supportsProviderCatchUp
        ? createXtreamGuideCatchUp(
              this.settings.resolvedEpgOffsetMinutes,
              (channel) => this.scopedItem(channel),
              (program, item, displayed) =>
                  this.playArchive?.(
                      program,
                      item,
                      this.visibleItems(displayed)
                  )
          )
        : undefined;

    // « Programmer l'enregistrement »: the row's live stream, for the account.
    readonly recordingTarget = injectXtreamGuideRecording(
        (channel) => this.scopedItem(channel),
        () => this.playlist(),
        (item) => this.displayChannelName(item)
    );

    private scopedItem(channel: EpgGuideChannel) {
        const item = this.scopedRows().get(channel.id);
        return this.session() && item && channelEpgKey(item) === channel.epgKey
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

    private displayChannelName(item: XtreamLiveChannelItem): string {
        return this.channelName()(item);
    }

    bind(
        play: NonNullable<XtreamEpgGuideSourceService['play']>,
        canRetryUnverified?: () => boolean,
        canRetuneActive?: (watchLive?: boolean) => boolean,
        playArchive?: XtreamEpgGuideSourceService['playArchive']
    ): void {
        this.play = play;
        this.canRetryUnverified = canRetryUnverified;
        this.canRetuneActive = canRetuneActive;
        this.playArchive = playArchive;
    }

    setPlayback(item: XtreamLiveChannelItem | null, live: boolean): void {
        this.playback.set({ item, live });
    }

    open(): void {
        this.close();
        this.session.set(new AbortController());
        this.setScope(categoryKey(this.store.selectedCategoryId()) || ALL);
    }

    close(): void {
        this.session()?.abort();
        this.session.set(null);
        this.schedules.clear();
        this.favorites.set(new Map());
        this.scopeId.set(ALL);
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
        if (onConfirmed) this.play?.(exact, queue, false, onConfirmed);
        else this.play?.(exact, queue);
    }

    retryActive(
        channel: EpgGuideChannel,
        displayed?: readonly EpgGuideChannel[],
        onConfirmed?: () => void
    ): boolean {
        if (
            !this.session() ||
            !this.livePlayback() ||
            channel.id !== this.activeChannelId() ||
            !this.canRetryUnverified?.() ||
            !this.play
        )
            return false;
        const item = this.scopedItem(channel);
        if (!item) return false;
        const queue = this.visibleItems(displayed);
        if (onConfirmed) this.play(item, queue, true, onConfirmed);
        else this.play(item, queue, true);
        return true;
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
        report?: (update: EpgGuideSearchUpdate) => void
    ): Promise<EpgGuideSearchHit[]> {
        const { read, checkCurrent } = this.schedules.reader(signal);
        const term = foldSearchText(query);
        const catalog = new Map<string, XtreamLiveChannelItem>();
        for (const rows of [this.scopedItems(), this.shownItems()]) {
            for (const item of rows) {
                const key = scheduleKey(item);
                if (!catalog.has(key)) catalog.set(key, item);
            }
        }
        const hits: EpgGuideSearchHit[] = [];
        let checked = 0;
        let failed = false;
        for (const channel of catalog.values()) {
            const programs = await read(channel).catch(() => {
                checkCurrent();
                failed = true;
                return [];
            });
            const channelId = String(channel.xtream_id);
            for (const program of programs) {
                if (!isNewGuideSearchMatch(channelId, program, term, hits))
                    continue;
                hits.push({
                    channelId,
                    channelEpgKey: channelEpgKey(channel),
                    channelName: this.displayChannelName(channel),
                    program,
                });
                if (hits.length === SEARCH_LIMIT) break;
            }
            checked++;
            report?.({ matches: hits.slice(), checked, total: catalog.size });
            if (hits.length === SEARCH_LIMIT) break;
        }
        if (failed && !hits.length)
            throw new Error('Programme search could not check the catalogue');
        return hits;
    }
}
