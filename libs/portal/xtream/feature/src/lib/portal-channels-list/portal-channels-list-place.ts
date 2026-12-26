import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import {
    afterNextRender,
    afterRenderEffect,
    computed,
    effect,
    inject,
    Injector,
    Signal,
    untracked,
} from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    type ChannelScrollFocusDirective,
    openChannelListOnPlaying,
    ROWS_ABOVE_PLAYING,
} from '@iptvnator/ui/components';
import { injectHeldAside } from '../live-stream-layout/live-page-return';
import type { XtreamChannelListItem } from './portal-channels-list.component';

type Store = InstanceType<typeof XtreamStore>;

interface ListedChannels {
    readonly loading: boolean;
    readonly items: XtreamChannelListItem[];
    readonly categories: ReturnType<Store['getCategoriesBySelectedType']>;
    /** The category chosen; null: all of them. */
    readonly category: unknown;
    readonly term: string;
}

/** What the store lists for Direct and what is typed over it, held aside. */
export function injectListedChannels(
    term: Signal<string>
): Signal<ListedChannels> {
    const store = inject(XtreamStore);
    return injectHeldAside(() => ({
        loading: store.selectedTypeContentLoading(),
        items: store.selectItemsFromSelectedCategory() as XtreamChannelListItem[],
        categories: store.getCategoriesBySelectedType(),
        category: store.selectedCategoryId(),
        term: term(),
    }));
}

/**
 * Keeps the list by the channel that plays: asked to show it, chosen
 * elsewhere, or changed from the mini while the page is aside. Another
 * category opens at its top, or beside that channel; a search, at its top.
 *
 * Must run in an injection context.
 */
export function placeListByChannel(list: {
    readonly viewport: Signal<CdkVirtualScrollViewport | undefined>;
    readonly pane: Signal<ChannelScrollFocusDirective | undefined>;
    readonly channels: Signal<readonly XtreamChannelListItem[]>;
    readonly category: Signal<unknown>;
    readonly term: Signal<string>;
    readonly revealRequest: Signal<{
        readonly channelId: number;
        readonly sequence: number;
    } | null>;
    readonly rowHeight: () => number;
}): void {
    const store = inject(XtreamStore);
    const injector = inject(Injector);
    let appliedReveal = -1;
    // A filtered-out viewport is recreated on reveal. CDK attaches its
    // scroll strategy in a microtask after rendering; align on the next
    // frame so scrollToIndex cannot silently run before that attachment.
    afterRenderEffect((onCleanup) => {
        const request = list.revealRequest();
        const viewport = list.viewport();
        const channels = list.channels();
        if (!request || !viewport || appliedReveal === request.sequence) return;
        const index = channels.findIndex(
            (item) => item.xtream_id === request.channelId
        );
        if (index < 0) return;
        const frame = requestAnimationFrame(() => {
            if (
                list.revealRequest()?.sequence !== request.sequence ||
                list.viewport() !== viewport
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

    // In Films or Series, the selection is a title of theirs: this page is
    // aside, and a number of theirs may be a channel's too.
    const selectedChannelId = computed(() =>
        store.selectedContentType() === 'live'
            ? Number(
                  (store.selectedItem() as XtreamChannelListItem | null)
                      ?.xtream_id
              )
            : NaN
    );
    /** The channel the list last stood by, and the list it was. */
    let stoodBy: { id: number; viewport: CdkVirtualScrollViewport } | null =
        null;
    effect(() => {
        const selectedId = selectedChannelId();
        const viewport = list.viewport();

        if (!viewport || !Number.isFinite(selectedId) || selectedId <= 0) {
            return;
        }

        const channels = untracked(list.channels);
        const selectedIndex = channels.findIndex(
            (item) => Number(item.xtream_id) === selectedId
        );
        if (selectedIndex < 0) {
            return;
        }

        const rowHeight = list.rowHeight();
        const detour = untracked(list.pane)?.detour;
        const asideTop = detour?.asideTop() ?? null;
        const stood =
            stoodBy?.id === selectedId && stoodBy.viewport === viewport;
        stoodBy = { id: selectedId, viewport };
        // Back from its page's detour, still on the same channel: the place
        // he left the list at is his, the channel in it or not.
        if (asideTop !== null && stood) return;

        // Just born with the channel, the list is not the CDK's yet: a
        // `scrollToIndex` would go nowhere. Asked to show the channel, it
        // opens on that very row, where the reveal above lands next.
        if (asideTop === null && viewport.getRenderedRange().end === 0) {
            const reveal = untracked(list.revealRequest);
            const revealing = !!reveal && reveal.sequence !== appliedReveal;
            openChannelListOnPlaying(
                viewport,
                {
                    playing: selectedIndex,
                    rows: channels.length,
                    rowHeight,
                    rowsAbove: revealing ? 0 : undefined,
                },
                injector
            );
            return;
        }

        const top = asideTop ?? viewport.measureScrollOffset();
        const rowTop = selectedIndex * rowHeight;
        if (
            rowTop >= top &&
            rowTop + rowHeight <= top + viewport.getViewportSize()
        ) {
            // Even a smooth scroll to the current offset can cancel the
            // user's first keyboard scroll after a pointer selection.
            return;
        }
        if (asideTop !== null) {
            // The next channel, asked of the mini: the list comes back
            // beside it, as it opens.
            detour?.comeBackAt(rowTop - ROWS_ABOVE_PLAYING * rowHeight);
            return;
        }
        viewport.scrollToIndex(selectedIndex, 'smooth');
    });

    // Another category hands its channels to the same viewport, and the CDK
    // keeps its scroll: they opened in their middle, or at their end
    // (DEFAUT-LISTE-AUTRE-CATEGORIE-AU-MILIEU, 24 Dec 2026). They open as a
    // list just born does. At the top first, before they are drawn: the rows
    // of the middle never are, nor their programmes asked for.
    // What a search finds came the same way, its first channels hidden above
    // (DEFAUT-RECHERCHE-CHAINES-AU-MILIEU, 25 Dec 2026): it opens at its top,
    // at each letter; the word gone, beside the channel that plays.
    let listedIn: {
        category: unknown;
        term: string;
        viewport: CdkVirtualScrollViewport;
    } | null = null;
    effect(() => {
        const category = list.category();
        const term = list.term().trim();
        const viewport = list.viewport();
        if (!viewport) return;
        const before = listedIn;
        listedIn = { category, term, viewport };
        // Just born, it opens beside the channel above.
        if (before?.viewport !== viewport) return;
        const searched = before.term !== term;
        if (before.category === category && !searched) return;
        untracked(() => {
            const channels = list.channels();
            const rowHeight = list.rowHeight();
            const playing = selectedChannelId();
            const index =
                searched && term
                    ? 0
                    : channels.findIndex(
                          (item) => Number(item.xtream_id) === playing
                      );
            const first = Math.max(0, index - ROWS_ABOVE_PLAYING);
            const detour = list.pane()?.detour;
            if (detour && detour.asideTop() !== null) {
                detour.comeBackAt(first * rowHeight);
                return;
            }
            const standAt = (row: number): void => {
                viewport.scrollToOffset(row * rowHeight);
                // As many rows as before: the CDK would wait for the scroll
                // to be told, an empty list meanwhile.
                viewport.checkViewportSize();
            };
            standAt(0);
            if (first === 0) return;
            viewport.setTotalContentSize(channels.length * rowHeight);
            afterNextRender(() => standAt(first), { injector });
        });
    });
}
