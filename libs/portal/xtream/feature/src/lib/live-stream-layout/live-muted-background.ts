import {
    DestroyRef,
    Injector,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
    mutedTitleIdOf,
} from '@iptvnator/portal/xtream/data-access';
import {
    LiveChannelChecker,
    type LiveCheckAccount,
} from '@iptvnator/portal/xtream/muted-titles';
import { PlayingStreamsService } from '@iptvnator/ui/playback';

/** A tile as the grid tells it: Direct's ids (`xtream_id`, else `stream_id`). */
type ShownChannel = Record<string, unknown>;

const channelIdsOf = (items: readonly ShownChannel[]): number[] =>
    items.map((item) =>
        mutedTitleIdOf('live', {
            xtream_id: item['xtream_id'] as number | undefined,
            stream_id: item['stream_id'] as number | undefined,
        })
    );

export interface LiveMutedBackground {
    /** The tiles on screen (the grid's `visibleItemsChange`). */
    onVisible(items: readonly ShownChannel[]): void;
    /** The tiles that follow the screen (the grid's `aheadItemsChange`). */
    onAhead(items: readonly ShownChannel[]): void;
    /** A channel whose picture came: its answer is fresh. */
    answered(playlistId: string, channelId: number): void;
}

let screens = 0;

/**
 * R4, then 3R-T1 (C230 a′, C232 a′ — Hugo, 30 Nov 2026 at 17:50 and 18:23):
 * Direct's share of the app's one checker (`LiveChannelChecker`). It tells
 * what Direct shows of the account — the tiles on screen, then the 50 that
 * follow them (« Tout » included, as he scrolls), his recent and favourite
 * channels, then the rest of the category he opened — and the checker asks
 * them in that order, under its guards (nothing of the app reads on the
 * account, the window shown, nothing downloads from it, a free place).
 */
export function injectLiveMutedBackground({
    favourites,
}: {
    /** The account's favourite channels (`String(xtream_id)`). */
    readonly favourites: () => ReadonlySet<string> | null;
}): LiveMutedBackground {
    const store = inject(XtreamStore);
    const injector = inject(Injector);
    const checker = inject(LiveChannelChecker);
    checker.usePlayback(() => injector.get(PlayingStreamsService));
    const key = `direct-${++screens}`;
    const visible = signal<readonly number[]>([]);
    const ahead = signal<readonly number[]>([]);
    const recents = signal<{ playlistId: string; ids: readonly number[] }>({
        playlistId: '',
        ids: [],
    });
    const accountId = computed(() => store.currentPlaylist()?.id ?? null);
    const rest = computed(() =>
        store.selectedCategoryId()
            ? channelIdsOf(
                  store.selectItemsFromSelectedCategory() as unknown as ShownChannel[]
              )
            : []
    );
    const account = computed<LiveCheckAccount | null>(() => {
        const current = store.currentPlaylist();
        return current?.serverUrl && current.username && current.password
            ? {
                  id: current.id,
                  serverUrl: current.serverUrl,
                  username: current.username,
                  password: current.password,
                  userAgent: current.userAgent,
                  referrer: current.referrer,
                  origin: current.origin,
              }
            : null;
    });

    // His recent channels, read once for each account.
    effect((onCleanup) => {
        const playlistId = accountId();
        if (!playlistId) return;
        let current = true;
        onCleanup(() => (current = false));
        untracked(() =>
            injector
                .get(XTREAM_DATA_SOURCE, null)
                ?.getRecentItems(playlistId)
                .then(
                    (items) => {
                        if (!current) return;
                        recents.set({
                            playlistId,
                            ids: items
                                .filter((item) => item.type === 'live')
                                .map((item) => Number(item.xtream_id)),
                        });
                    },
                    // Unread: the screen and the category are asked all the same.
                    () => undefined
                )
        );
    });

    // Arrival, a category, the screen, the lists read: told to the checker.
    effect(() => {
        const shown = account();
        const recent = recents();
        const screen = {
            visible: visible(),
            ahead: ahead(),
            extras: [
                ...(shown && recent.playlistId === shown.id ? recent.ids : []),
                ...[...(favourites() ?? [])].map(Number),
            ],
            rest: rest(),
        };
        untracked(() =>
            shown ? checker.show(key, shown, screen) : checker.hide(key)
        );
    });
    inject(DestroyRef).onDestroy(() => checker.hide(key));

    return {
        onVisible(items) {
            visible.set(channelIdsOf(items));
        },
        onAhead(items) {
            ahead.set(channelIdsOf(items));
        },
        answered(playlistId, channelId) {
            checker.answered(playlistId, channelId);
        },
    };
}
