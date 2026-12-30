import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import {
    computed,
    effect,
    inject,
    signal,
    Signal,
    untracked,
    WritableSignal,
} from '@angular/core';
import { Router } from '@angular/router';
import {
    CATALOG_LIST_SEARCH,
    clearNavigationStateKeys,
    CollectionContentType,
    getOpenCollectionDetailItemState,
    OPEN_COLLECTION_DETAIL_STATE_KEY,
    SeriesResumeTarget,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { CollectionMode } from '@iptvnator/portal/shared/data-access';
import {
    buildCollectionDetailNavigation,
    canRenderCollectionDetailOnRoute,
} from './unified-collection-detail-navigation';
import { UnifiedCollectionDetailContext } from './unified-collection-detail.directive';
import { pushOpenCollectionDetailState } from './unified-collection-history';
import {
    CollectionSheet,
    createCollectionSheets,
} from './unified-collection-sheet-aside';

export interface CollectionDetailState {
    readonly item: WritableSignal<UnifiedCollectionItem | null>;
    readonly seriesResume: WritableSignal<SeriesResumeTarget | null>;
    /** Template context for the host's projected detail template. */
    readonly context: Signal<UnifiedCollectionDetailContext | null>;
    /** The sheets to draw: the open one, and one aside behind its player. */
    readonly sheets: Signal<readonly CollectionSheet[]>;
    /** A navigation handoff is waiting for collection validation. */
    readonly isPending: Signal<boolean>;
    /** Whether this route and host can render the item's detail in place. */
    canOpen(item: UnifiedCollectionItem): boolean;
    open(
        item: UnifiedCollectionItem,
        seriesResume?: SeriesResumeTarget | null
    ): void;
    /** Open a title of the list: one step back is the list, as it was. */
    openOverList(item: UnifiedCollectionItem): void;
    clear(): void;
    /**
     * The page the mini-player kept aside is on screen again. « Agrandir »
     * brings it by its address: the open item stays, even when the rows are
     * read again, though the entry says nothing of it. Any other way (its
     * tab, a link, Back), the entry says what shows, and the item left there
     * goes aside with its player.
     */
    pageBack(): void;
    /** Open, keep, or close the inline detail per the history entry. */
    syncFromHistory(): void;
}

/**
 * The detail a collection renders in place of its list. Only the portal
 * providers have one, and only where the host projected a detail template;
 * an item belonging to a provider this route cannot render is handed over to
 * the matching global collection instead of being dropped.
 *
 * Must run in an injection context (the hosting component's field
 * initializer or constructor).
 */
export function createCollectionDetailState(options: {
    mode: Signal<CollectionMode>;
    items: Signal<UnifiedCollectionItem[]>;
    isLoading: Signal<boolean>;
    portalType: Signal<string | undefined>;
    /** Absent while the host projects no detail template. */
    detailTemplate: Signal<unknown>;
    /** Show the tab the opened item belongs to. */
    onOpen: (contentType: CollectionContentType) => void;
    /** The detail closed: fall back to a tab that still has rows. */
    onClear: () => void;
    /** A title is about to cover the list, its entry still on screen. */
    onCover?: () => void;
    /**
     * The collection's page. Out of the document while the mini-player keeps
     * it aside, alive: the history entry is then another page's, and says
     * nothing of this detail, whose player goes on.
     */
    page?: Element;
}): CollectionDetailState {
    const router = inject(Router);
    const listSearch = inject(CATALOG_LIST_SEARCH);
    const item = signal<UnifiedCollectionItem | null>(null);
    const seriesResume = signal<SeriesResumeTarget | null>(null);
    const pendingItem = signal(
        getOpenCollectionDetailItemState(window.history.state)?.item ?? null
    );

    const canRenderOnCurrentRoute = (
        candidate: UnifiedCollectionItem
    ): boolean =>
        canRenderCollectionDetailOnRoute(
            router.url,
            options.portalType(),
            candidate
        );

    const canOpen = (candidate: UnifiedCollectionItem): boolean =>
        !isCatalogUnavailable(candidate) &&
        Boolean(options.detailTemplate()) &&
        candidate.contentType !== 'live' &&
        (candidate.sourceType === 'xtream' ||
            candidate.sourceType === 'stalker') &&
        canRenderOnCurrentRoute(candidate);

    const show = (
        next: UnifiedCollectionItem,
        nextSeriesResume?: SeriesResumeTarget | null
    ): void => {
        options.onOpen(next.contentType);
        item.set(next);
        seriesResume.set(nextSeriesResume ?? null);
    };

    const open = (
        next: UnifiedCollectionItem,
        nextSeriesResume?: SeriesResumeTarget | null
    ): void => {
        if (isCatalogUnavailable(next)) return;
        sheets.opening(next);
        show(next, nextSeriesResume);
    };

    /**
     * What was typed, and how far down the list was, go into its entry before
     * one covers it.
     */
    const push = (next: UnifiedCollectionItem): void => {
        listSearch?.keep?.();
        options.onCover?.();
        pushOpenCollectionDetailState(next);
    };

    const openOverList = (next: UnifiedCollectionItem): void => {
        push(next);
        open(next);
    };

    const leave = (): void => {
        sheets.closing();
        pendingItem.set(null);
        item.set(null);
        seriesResume.set(null);
        options.onClear();
    };

    const clear = (): void => {
        leave();
        clearNavigationStateKeys([OPEN_COLLECTION_DETAIL_STATE_KEY]);
    };

    const requestClose = (): void => {
        if (getOpenCollectionDetailItemState(window.history.state)) {
            window.history.back();
            return;
        }

        clear();
    };

    const context = computed<UnifiedCollectionDetailContext | null>(() => {
        const current = item();
        if (!current) {
            return null;
        }

        return {
            $implicit: current,
            item: current,
            seriesResume: seriesResume(),
            close: requestClose,
        };
    });
    const sheets = createCollectionSheets({
        context,
        page: options.page,
        show: (left) => {
            // « Agrandir » over the list: one step back is the list again.
            push(left.item);
            show(left.item, left.seriesResume);
        },
    });

    // A detail this route cannot render (a Stalker item inside an Xtream
    // portal's own tabs, say) belongs to the matching global collection.
    effect(() => {
        const current = item();
        if (!current || canRenderOnCurrentRoute(current)) {
            return;
        }

        const navigation = buildCollectionDetailNavigation(
            options.mode(),
            current,
            seriesResume()
        );
        if (!navigation) {
            return;
        }

        untracked(() => {
            item.set(null);
            void router.navigate(navigation.link, {
                state: navigation.state,
            });
        });
    });

    let held = false;
    const syncFromHistory = (): void => {
        if (options.page?.isConnected === false) return;
        held = false;
        const detailState = getOpenCollectionDetailItemState(
            window.history.state
        );
        const savedItem = detailState?.item;
        pendingItem.set(savedItem ?? null);
        if (options.isLoading()) return;
        const currentItem =
            savedItem &&
            options.items().find((row) => row.uid === savedItem.uid);
        // The catalog may have changed since this history entry was written.
        // Unrelated dashboard discoveries need not be a saved favorite.
        const detailItem =
            currentItem ??
            (savedItem?.favoriteId != null && options.mode() === 'favorites'
                ? null
                : savedItem);

        pendingItem.set(null);
        if (detailItem && canOpen(detailItem)) {
            open(detailItem, detailState?.seriesResume);
            return;
        }

        if (item()) {
            clear();
        }
    };

    const pageBack = (): void => {
        held = sheets.pageBack();
        const left = item();
        const entry = getOpenCollectionDetailItemState(window.history.state);
        if (held || (left && left.uid === entry?.item.uid)) return;
        // Now, not once the rows are read; and before another title opens,
        // which would take its very sheet, player included.
        if (left) leave();
        syncFromHistory();
    };

    effect(() => {
        options.items();
        if (options.isLoading()) return;
        untracked(() => {
            const holds =
                held &&
                item() &&
                !getOpenCollectionDetailItemState(window.history.state);
            if (!holds) syncFromHistory();
        });
    });

    return {
        item,
        seriesResume,
        isPending: computed(() => {
            const pending = pendingItem();
            return !!pending && canOpen(pending);
        }),
        context,
        sheets: sheets.all,
        canOpen,
        open,
        openOverList,
        clear,
        pageBack,
        syncFromHistory,
    };
}
