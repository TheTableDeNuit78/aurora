import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationStart, Router } from '@angular/router';
import { LiveChannelPlaybackQueue } from '@iptvnator/portal/shared/data-access';
import {
    CATALOG_LIST_SEARCH,
    injectListSearchTerm,
    LiveLayoutSidebarStateService,
    PortalChannelSortMode,
    sortPortalChannelItems,
} from '@iptvnator/portal/shared/util';
import {
    injectLiveSectionTitlesShown,
    isLiveSectionTitle,
    liveChannelShownName,
    sameLiveLines,
    sinkStreamingPlatformChannels,
    withoutLiveSectionTitles,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    categoryUnderWord,
    prepareLiveChannelSearch,
    searchLiveChannels,
} from './live-channel-search';

export interface XtreamLiveChannelItem {
    readonly id?: string | number;
    readonly added?: string;
    readonly category_id?: string | number;
    readonly last_modified?: string;
    readonly name?: string;
    readonly poster_url?: string;
    readonly stream_icon?: string;
    readonly epg_channel_id?: string | null;
    readonly title?: string;
    readonly tmdb_id?: number | null;
    readonly release_year?: number | null;
    readonly tv_archive?: number | null;
    readonly tv_archive_duration?: number | string | null;
    readonly xtream_id: number;
}

type QueuePolicy = 'on-channel-change' | 'preserve' | 'replace';

export function xtreamCategoryKey(
    id: string | number | null | undefined
): string {
    const raw = String(id ?? '').trim();
    const numeric = Number(raw);
    return raw && Number.isFinite(numeric) ? String(numeric) : raw;
}

export function sameXtreamChannelCopy(
    left: XtreamLiveChannelItem,
    right: XtreamLiveChannelItem
): boolean {
    return (
        left.xtream_id === right.xtream_id &&
        xtreamCategoryKey(left.category_id) ===
            xtreamCategoryKey(right.category_id)
    );
}

function channelCopyKey(item: XtreamLiveChannelItem): string {
    return `${item.xtream_id}:${xtreamCategoryKey(item.category_id)}`;
}

function rowsWithActiveCopy(
    items: readonly XtreamLiveChannelItem[],
    active: XtreamLiveChannelItem
): XtreamLiveChannelItem[] {
    return items.filter(
        (item) =>
            item.xtream_id !== active.xtream_id ||
            sameXtreamChannelCopy(item, active)
    );
}

export function replaceXtreamQueuedCopy(
    queue: readonly XtreamLiveChannelItem[],
    item: XtreamLiveChannelItem
): readonly XtreamLiveChannelItem[] {
    return queue.some((entry) => entry.xtream_id === item.xtream_id)
        ? queue.map((entry) =>
              entry.xtream_id === item.xtream_id ? item : entry
          )
        : [item];
}

export function xtreamRowsByStreamId(
    items: readonly XtreamLiveChannelItem[]
): Map<string, XtreamLiveChannelItem> {
    const rows = new Map<string, XtreamLiveChannelItem>();
    for (const item of items) {
        const id = String(item.xtream_id);
        if (!rows.has(id)) rows.set(id, item);
    }
    return rows;
}

/** Browse state is independent from the ordered list that started playback. */
@Injectable()
export class XtreamLiveChannelNavigationService {
    private readonly store = inject(XtreamStore);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly sidebar = inject(LiveLayoutSidebarStateService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly sectionTitlesShown = injectLiveSectionTitlesShown();
    private readonly queue =
        new LiveChannelPlaybackQueue<XtreamLiveChannelItem>(
            (item) => item.xtream_id
        );
    private readonly playing = signal<{
        owner: string;
        item: XtreamLiveChannelItem;
    } | null>(null);
    readonly sortMode = signal<PortalChannelSortMode>('server');
    private readonly listSearch = inject(CATALOG_LIST_SEARCH);
    // What is typed: the store's list already follows each letter, and the
    // address, written 0.3 s later, held back a word erased or replaced
    // (5-DIRECT-MOT-EFFACE-ATTEND-F3).
    private readonly query = injectListSearchTerm(this.route);
    private readonly owner = computed(() =>
        this.store.selectedContentType() === 'live'
            ? `${this.store.currentPlaylist()?.id ?? ''}:live`
            : ''
    );
    readonly activeItem = computed(() => {
        const playing = this.playing();
        return playing?.owner === this.owner() ? playing.item : null;
    });
    // The list's order, platforms last (C84 A): the zapping follows it.
    // A-Z reads the name as written, frames off (idea 7). Apart from the
    // search, so that the search folds the list once, not at each letter
    // (3R-FILTRES-PLI-LENTEUR-F5). A line stands at its first version's
    // place, whichever it shows, as its tile does (idea 44): the versions are
    // put in order, never the lines — the 4K chosen would go last.
    private readonly orderedChannels = computed(
        (): readonly XtreamLiveChannelItem[] => {
            const { oneLine, linesOf } = this.store.liveLines();
            const channels =
                this.store.selectItemsFromSelectedCategory() as XtreamLiveChannelItem[];
            if (!oneLine()) return this.inOrder(channels);
            return this.sortMode() === 'server'
                ? channels
                : linesOf(this.orderedVersions());
        },
        { equal: sameLiveLines }
    );
    /** Every version of them: « canal 4k » finds the 4K under its line (idea 44). */
    private readonly orderedVersions = computed(() =>
        this.inOrder(this.store.liveVersionRows() as XtreamLiveChannelItem[])
    );
    readonly displayedChannels = computed(() => {
        const term = this.query();
        if (!term.trim()) {
            prepareLiveChannelSearch(this.orderedVersions);
            return this.orderedChannels();
        }
        return this.store
            .liveLines()
            .linesOf(searchLiveChannels(this.orderedVersions(), term), {
                searched: true,
            });
    });
    private readonly accessibleChannels = computed(() => {
        const categories = new Set(
            this.store
                .getCategoriesBySelectedType()
                .filter(
                    (category) => !('hidden' in category && category['hidden'])
                )
                .map((category) => Number(category.category_id ?? category.id))
        );
        return (this.store.liveStreams() as XtreamLiveChannelItem[]).filter(
            (item) => categories.has(Number(item.category_id))
        );
    });
    // Apart from the queue, so that a channel change looks its channels up
    // without indexing the whole account again
    // (5-DIRECT-TABLE-DES-CHAINES-REFAITE-F3).
    private readonly accessibleByCopy = computed(
        () =>
            new Map(
                this.accessibleChannels().map((item) => [
                    channelCopyKey(item),
                    item,
                ])
            )
    );
    /**
     * The section title he chose in the list himself, null for a channel: it
     * keeps its place, so that ⏮ ⏭ go on from it. Apart too: from channel to
     * channel it stays null, and the queue is not walked again.
     */
    private readonly titlePlaying = computed(() => {
        const active = this.activeItem();
        const row =
            active && this.accessibleByCopy().get(channelCopyKey(active));
        return row && isLiveSectionTitle(row) ? row.xtream_id : null;
    });
    /**
     * What ⏮ ⏭ follow: the list as it was on screen, never a section title,
     * even when the settings show them — nothing plays there, and a start
     * that fails leaves the full screen
     * (DEFAUT-SUIVANTE-TOMBE-SUR-FAUX-TITRE).
     */
    readonly remoteChannels = computed(() => {
        const available = this.accessibleByCopy();
        const titlePlaying = this.titlePlaying();
        return this.queue
            .items(this.owner())
            .map((item) => available.get(channelCopyKey(item)))
            .filter(
                (item): item is XtreamLiveChannelItem =>
                    item !== undefined &&
                    (!isLiveSectionTitle(item) ||
                        item.xtream_id === titlePlaying)
            );
    });
    readonly canReveal = computed(() => {
        const active = this.activeItem();
        return (
            !!active &&
            this.accessibleChannels().some((item) =>
                sameXtreamChannelCopy(item, active)
            ) &&
            !this.displayedChannels().some((item) =>
                sameXtreamChannelCopy(item, active)
            )
        );
    });
    private readonly pendingReveal = signal<{
        channelId: number;
        categoryId: number;
        sequence: number;
    } | null>(null);
    readonly revealRequest = computed(() => {
        const request = this.pendingReveal();
        const active = this.activeItem();
        return request &&
            request.channelId === active?.xtream_id &&
            request.categoryId === this.categoryOf(active) &&
            request.categoryId === this.store.selectedCategoryId() &&
            !this.query().trim()
            ? request
            : null;
    });
    private requestSequence = 0;
    private navigationGeneration = 0;

    constructor() {
        effect(() => {
            const owner = this.owner();
            // No owner: Films or Series is open, and the page waits aside with
            // its player. It finds its queue again; meanwhile nobody reads it
            // (`items` asks for its owner). Judged on the account the queue
            // was captured for: one captured just before this runs is kept.
            untracked(() => {
                const queued = this.playing()?.owner;
                if (!owner || !queued || queued === owner) return;
                this.queue.clear();
                this.playing.set(null);
                this.pendingReveal.set(null);
                this.requestSequence++;
            });
        });
        this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
            if (event instanceof NavigationStart) {
                this.navigationGeneration++;
                this.pendingReveal.set(null);
            }
        });
    }

    /**
     * The category `item` opens on the left: its own, or its line's for the
     * version chosen in the menu, often filed elsewhere. « CANAL+ », in HD
     * since, went from « FRANCE CINEMA » to « FRANCE CARRIBEAN » at the next
     * click on its tile (DEFAUT-VERSION-CHOISIE-ROUVRE-AUTRE-CATEGORIE, 25 Dec
     * 2026). Its own, already open, stays.
     */
    categoryOf(item: XtreamLiveChannelItem): number {
        const own = Number(item.category_id);
        return own === this.store.selectedCategoryId()
            ? own
            : Number(this.store.liveLines().homeOf(item).category_id);
    }

    /**
     * The category the list on the left opens for `line` as `version` of it
     * starts: `categoryOf`, but under a word typed one where the word still
     * finds the channel. « 4k » had found a 4K chosen before, the HD picked
     * on that line opened the HD's category, and the list went empty
     * (DEFAUT-VERSION-SOUS-UN-MOT-LISTE-VIDE, 25 Dec 2026). The version chosen
     * shows in its line's category too (`filedIn`). Null when the word finds
     * the channel nowhere: the list he searched stays
     * (DEFAUT-BARRE-VERSION-SOUS-UN-MOT-LISTE-VIDE).
     */
    categoryToOpen(line: XtreamLiveChannelItem, version = line): number | null {
        const rows = this.store.liveLines().rowsOf(line);
        const category = this.categoryOf(line);
        return categoryUnderWord(this.query(), rows, category, line, version);
    }

    /**
     * History handoffs carry an item, not a browsed list or its old filter;
     * the section titles stay out of their zapping, as out of the list
     * (idea 7).
     */
    channelsForAutoOpen(
        item: XtreamLiveChannelItem
    ): readonly XtreamLiveChannelItem[] {
        const category = this.categoryOf(item);
        const channels = sortPortalChannelItems(
            withoutLiveSectionTitles(
                this.accessibleChannels().filter(
                    (channel) => Number(channel.category_id) === category
                ),
                this.sectionTitlesShown()
            ),
            this.sortMode(),
            liveChannelShownName
        );
        // One line per channel here too, this one's being `item` (idea 44).
        const { oneLine, linesOf } = this.store.liveLines();
        return oneLine()
            ? linesOf(channels, { open: item.xtream_id })
            : channels;
    }

    private inOrder(rows: XtreamLiveChannelItem[]): XtreamLiveChannelItem[] {
        return sinkStreamingPlatformChannels(
            sortPortalChannelItems(rows, this.sortMode(), liveChannelShownName),
            this.store.getCategoriesBySelectedType()
        ) as XtreamLiveChannelItem[];
    }

    capture(
        item: XtreamLiveChannelItem,
        items: readonly XtreamLiveChannelItem[] = this.displayedChannels(),
        policy: QueuePolicy = 'on-channel-change'
    ): void {
        this.requestSequence++;
        this.pendingReveal.set(null);
        const owner = this.owner();
        if (this.shouldReplaceQueue(item, policy)) {
            this.queue.capture(
                owner,
                JSON.stringify([
                    this.store.selectedCategoryId(),
                    this.query(),
                    this.sortMode(),
                ]),
                rowsWithActiveCopy(items, item),
                item
            );
        }
        this.playing.set({ owner, item });
    }

    replacePlayingCopy(item: XtreamLiveChannelItem): void {
        const saved = this.queue.items(this.owner());
        this.capture(item, replaceXtreamQueuedCopy(saved, item), 'replace');
    }

    /**
     * What ⏮ ⏭ follow, `row` in the place of `line`: a version picked in
     * the player goes on from there, whatever list is open meanwhile
     * (idea 44). A row already on it keeps its own place.
     */
    queueWithVersion(
        line: XtreamLiveChannelItem,
        row: XtreamLiveChannelItem
    ): readonly XtreamLiveChannelItem[] | undefined {
        const queue = this.remoteChannels();
        const place = [row, line].find(({ xtream_id }) =>
            queue.some((own) => own.xtream_id === xtream_id)
        );
        return (
            place &&
            queue.map((own) => (own.xtream_id === place.xtream_id ? row : own))
        );
    }

    queueFor(
        item: XtreamLiveChannelItem,
        items: readonly XtreamLiveChannelItem[],
        policy: QueuePolicy = 'on-channel-change'
    ): readonly XtreamLiveChannelItem[] {
        if (!this.shouldReplaceQueue(item, policy))
            return this.queue.items(this.owner());
        const rows = xtreamRowsByStreamId(rowsWithActiveCopy(items, item));
        return rows.has(String(item.xtream_id)) ? [...rows.values()] : [item];
    }

    private shouldReplaceQueue(
        item: XtreamLiveChannelItem,
        policy: QueuePolicy
    ): boolean {
        const active = this.activeItem();
        return (
            policy === 'replace' ||
            (policy === 'on-channel-change' &&
                (!active || !sameXtreamChannelCopy(active, item)))
        );
    }

    async reveal(): Promise<void> {
        if (!this.canReveal()) return;
        const active = this.activeItem();
        if (!active) return;
        const target = this.accessibleChannels().find((item) =>
            sameXtreamChannelCopy(item, active)
        );
        if (!target) return;
        const categoryId = this.categoryOf(target);
        const owner = this.owner();
        const sequence = ++this.requestSequence;
        const previousCategory = this.store.selectedCategoryId();
        const generation = this.navigationGeneration;
        const routeCategoryId = this.route.snapshot.params?.['categoryId'];
        const termInAddress = this.route.snapshot.queryParamMap.has('q');
        // Typed a moment ago, the word is not in the address yet: no
        // navigation would take it off.
        if (!termInAddress) this.listSearch?.input('');
        const needsNavigation =
            this.query() ||
            termInAddress ||
            (routeCategoryId && Number(routeCategoryId) !== categoryId);
        // Root category browsing is store-only: Angular reports a same-URL
        // navigation as false, even though there is nothing to cancel.
        const navigation = needsNavigation
            ? this.router.navigate(routeCategoryId ? ['../', categoryId] : [], {
                  relativeTo: this.route,
                  queryParams: { q: null },
                  queryParamsHandling: 'merge',
              })
            : Promise.resolve(true);
        try {
            const navigated = await navigation;
            const current = this.activeItem();
            if (
                navigated === false ||
                this.destroyRef.destroyed ||
                sequence !== this.requestSequence ||
                owner !== this.owner() ||
                this.navigationGeneration > generation + 1 ||
                !current ||
                !sameXtreamChannelCopy(current, target) ||
                !this.accessibleChannels().some((item) =>
                    sameXtreamChannelCopy(item, target)
                ) ||
                (this.store.selectedCategoryId() !== previousCategory &&
                    this.store.selectedCategoryId() !== categoryId)
            )
                return;
            this.store.setCategorySearchTerm('');
            this.store.setSelectedCategory(categoryId);
            this.sidebar.expand('portal');
            this.pendingReveal.set({
                channelId: target.xtream_id,
                categoryId,
                sequence,
            });
        } catch {
            // Cancelled/failed navigation leaves playback and browse state intact.
        }
    }
}
