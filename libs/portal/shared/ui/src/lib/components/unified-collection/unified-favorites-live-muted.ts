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
    LiveChannelChecker,
    readMutedTitleIds,
} from '@iptvnator/portal/xtream/muted-titles';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
// Its own entry, never the barrel: the barrel brings every web player.
import { PlayingAnywhereService } from '@iptvnator/ui/playback/playing-streams';

/** An Xtream channel's account and stream id; null for any other row. */
function xtreamChannelOf(
    item: UnifiedCollectionItem
): { playlistId: string; id: number } | null {
    const id = Number(item.xtreamId);
    return item.sourceType === 'xtream' &&
        item.playlistId &&
        Number.isSafeInteger(id) &&
        id > 0
        ? { playlistId: item.playlistId, id }
        : null;
}

let pages = 0;

/**
 * C229 a (Hugo, 30 Nov 2026 at 17:18: « Pour France 2, je l'ai mis en
 * favori, mais je n'ai pas le triangle dans les favoris »; 17:50: « 229A »):
 * the Favoris page's Xtream channels told to the app's one checker
 * (`LiveChannelChecker`) — the tiles on screen first, then the 50 after
 * them, then the other favourites — and their ⚠ read from the list Direct
 * and the home page read, so a channel muted anywhere shows it here, and the
 * reverse. Its accounts are those the shell gave the checker.
 */
export function injectFavoritesLiveMuted(
    channels: Signal<readonly UnifiedCollectionItem[]>
): {
    /** The uids of the channels known to answer without a byte. */
    readonly muted: Signal<ReadonlySet<string>>;
    /** The grid's tiles on screen (their id is the row's uid). */
    onVisible(uids: readonly string[]): void;
    /** The 50 tiles after them. */
    onAhead(uids: readonly string[]): void;
} {
    const injector = inject(Injector);
    const checker = inject(LiveChannelChecker);
    checker.usePlayback(() => injector.get(PlayingAnywhereService));
    const key = `favorites-${++pages}`;
    const keys = new Set<string>();
    const visible = signal<ReadonlySet<string>>(new Set());
    const ahead = signal<ReadonlySet<string>>(new Set());

    /** Each account's channels, in the page's order, with their uid. */
    const byAccount = computed(() => {
        const grouped = new Map<string, { uid: string; id: number }[]>();
        for (const item of channels()) {
            const channel = xtreamChannelOf(item);
            if (!channel) continue;
            const list = grouped.get(channel.playlistId) ?? [];
            list.push({ uid: item.uid, id: channel.id });
            grouped.set(channel.playlistId, list);
        }
        return grouped;
    });

    const muted = computed<ReadonlySet<string>>(() => {
        checker.version();
        const uids = new Set<string>();
        for (const [playlistId, list] of byAccount()) {
            const known = readMutedTitleIds(playlistId, 'live');
            for (const { uid, id } of list) if (known.has(id)) uids.add(uid);
        }
        return uids;
    });

    // Each account shown told to the checker; gone with its last channel.
    effect(() => {
        const shown = byAccount();
        const onScreen = visible();
        const next = ahead();
        untracked(() => {
            for (const screenKey of keys)
                if (!shown.has(screenKey.slice(key.length + 1))) {
                    checker.hide(screenKey);
                    keys.delete(screenKey);
                }
            for (const [playlistId, list] of shown) {
                const screenKey = `${key}:${playlistId}`;
                keys.add(screenKey);
                const pick = (uids: ReadonlySet<string>) =>
                    list.filter(({ uid }) => uids.has(uid)).map(({ id }) => id);
                checker.showById(screenKey, playlistId, {
                    visible: pick(onScreen),
                    ahead: pick(next),
                    extras: list.map(({ id }) => id),
                });
            }
        });
    });
    inject(DestroyRef).onDestroy(() => {
        for (const screenKey of keys) checker.hide(screenKey);
        keys.clear();
    });

    return {
        muted,
        onVisible: (uids) => visible.set(new Set(uids)),
        onAhead: (uids) => ahead.set(new Set(uids)),
    };
}
