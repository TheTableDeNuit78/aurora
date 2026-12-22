import {
    DestroyRef,
    Injector,
    computed,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamStore,
    mutedTitleIdOf,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import {
    LiveMutedSweep,
    nothingReadsOnAccount,
    readLiveHasRoom,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { downloadsPulling } from '../account-full/account-full';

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
    /** A channel whose picture came: its answer is fresh. */
    answered(playlistId: string, channelId: number): void;
}

/**
 * R4 (C208 b, C210 b, C212 a — Hugo, 29 Nov 2026 at 19:35, 20:15 and 20:24):
 * Direct's share of the background sweep (`LiveMutedSweep`). Asked, one at a
 * time: the tiles on screen, then his recent and favourite channels, then the
 * rest of the category he opened — none for « Tout », its 21 801 channels
 * (C210 b: those he opens) —; each answer stands 30 minutes. Under the
 * minute recheck's guards (`nothingReadsOnAccount`, `readLiveHasRoom`:
 * nothing of the app reads on the account, a free place), the window shown,
 * and nothing this app downloads from the account (the 5th window, 29 Nov
 * 2026 at 21:06: on his provider a new connection cuts the one running, and
 * `active_cons` can lag). The caller's `probe` asks through
 * `XtreamMutedTitlesService.probeTitle`, one ask at a time on the account
 * (`runLiveAsk`), its verdict kept only if `keepIf` — these same guards —
 * still holds once it came. Its services are taken when a round comes, never
 * before (as the minute recheck's).
 */
export function injectLiveMutedBackground({
    ids,
    favourites,
    probe,
}: {
    /** Direct's muted channels, for the account shown. */
    readonly ids: Signal<ReadonlySet<number>>;
    /** The account's favourite channels (`String(xtream_id)`). */
    readonly favourites: () => ReadonlySet<string> | null;
    /** Asks one channel, fresh; settles once its verdict is kept or dropped. */
    readonly probe: (
        account: XtreamPlaylistData,
        channelId: number,
        streamUrl: string,
        keepIf: () => boolean
    ) => Promise<unknown>;
}): LiveMutedBackground {
    const store = inject(XtreamStore);
    const injector = inject(Injector);
    const visible = signal<readonly number[]>([]);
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

    const account = () => {
        const current = untracked(store.currentPlaylist);
        return current?.serverUrl && current.username && current.password
            ? current
            : null;
    };
    const idle = (): boolean => {
        const current = account();
        return (
            !!current &&
            (typeof document === 'undefined' ||
                document.visibilityState !== 'hidden') &&
            nothingReadsOnAccount(
                // A plain method (no signal): read as it is now.
                injector.get(PlayingStreamsService).playingUrls(),
                current,
                untracked(ids)
            ) &&
            downloadsPulling(
                untracked(injector.get(DownloadsService).downloads),
                current.id
            ).length === 0
        );
    };
    const sweep = new LiveMutedSweep({
        playlistId: () => account()?.id ?? null,
        candidates: () => {
            const id = untracked(accountId);
            const recent = untracked(recents);
            return {
                visible: untracked(visible),
                extras: [
                    ...(recent.playlistId === id ? recent.ids : []),
                    ...[...(untracked(favourites) ?? [])].map(Number),
                ],
                rest: untracked(rest),
            };
        },
        muted: () => untracked(ids),
        idle,
        hasRoom: async () => {
            const current = account();
            return (
                !!current &&
                (await readLiveHasRoom(injector.get(XtreamApiService), {
                    serverUrl: current.serverUrl,
                    username: current.username,
                    password: current.password,
                    userAgent: current.userAgent?.trim() || undefined,
                }))
            );
        },
        probe: async (playlistId, channelId) => {
            const current = account();
            if (!current || current.id !== playlistId) return;
            const streamUrl = store.constructStreamUrl(
                { xtream_id: channelId },
                undefined,
                false
            );
            if (streamUrl) await probe(current, channelId, streamUrl, idle);
        },
    });
    inject(DestroyRef).onDestroy(() => sweep.dispose());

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

    // Arrival, a category, the screen, the lists read: a round.
    effect(() => {
        accountId();
        visible();
        rest();
        recents();
        favourites();
        untracked(() => sweep.poke());
    });

    return {
        onVisible(items) {
            visible.set(channelIdsOf(items));
        },
        answered(playlistId, channelId) {
            sweep.answered(playlistId, channelId);
        },
    };
}
