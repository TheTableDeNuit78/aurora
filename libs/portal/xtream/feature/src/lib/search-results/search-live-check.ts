import {
    DestroyRef,
    Injector,
    computed,
    effect,
    inject,
    untracked,
    type Signal,
} from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    LiveChannelChecker,
    readMutedTitleIds,
    type LiveCheckAccount,
} from '@iptvnator/portal/xtream/muted-titles';
// Its own entry, never the barrel (every web player, 2.6 MB: see the home
// page's `dashboard-live-muted.ts`).
import { PlayingAnywhereService } from '@iptvnator/ui/playback/playing-streams';
import type { SearchCard } from './search-card';

/** A channel's mark on a search card: its ⚠, or not checked yet (C232 a′). */
export type SearchChannelMark = 'muted' | 'unchecked' | null;

/** The catalog's channels among the cards, by their stream id, in order. */
export function searchChannelIds(cards: readonly SearchCard[]): number[] {
    const ids: number[] = [];
    for (const card of cards) {
        // A group's card (`open`, C200) is not the catalog's.
        if (card.type !== 'live' || 'open' in card) continue;
        const id = Number(card.xtream_id);
        if (Number.isSafeInteger(id) && id > 0) ids.push(id);
    }
    return ids;
}

const sameIds = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((id, index) => id === b[index]);

let pages = 0;

/**
 * C239 g (Hugo, 30 Nov 2026 at 19:32: « quand on recherche une chaine il
 * vérifie eux en premier et si on fait direct une autre recherche î arrête
 * et fait la nouvelle »; 19:43: « le plan BRG »): the loupe's page tells the
 * app's one checker (`LiveChannelChecker`) the channels it draws — its
 * rendered window, which grows as he scrolls —, and its cards wear their ⚠ or
 * hourglass as Direct's do. A new search cuts the channel being asked unless
 * it is among the new results, and asks them at once (`searched`, C239 r).
 * Nothing it does not draw is asked (C239 b).
 */
export function injectSearchLiveCheck(
    cards: Signal<readonly SearchCard[]>,
    term: Signal<string>
): { mark(card: SearchCard): SearchChannelMark } {
    const store = inject(XtreamStore);
    const injector = inject(Injector);
    const checker = inject(LiveChannelChecker);
    checker.usePlayback(() => injector.get(PlayingAnywhereService));
    const key = `search-${++pages}`;
    // Some of this page's test stores have no account: nothing asked there.
    const currentPlaylist = store.currentPlaylist as
        typeof store.currentPlaylist | undefined;
    // As Direct (`live-muted-background.ts`): an Xtream account, or none.
    const account = computed<LiveCheckAccount | null>(() => {
        const playlist = currentPlaylist?.() ?? null;
        return playlist?.serverUrl && playlist.username && playlist.password
            ? {
                  id: playlist.id,
                  serverUrl: playlist.serverUrl,
                  username: playlist.username,
                  password: playlist.password,
                  userAgent: playlist.userAgent,
                  referrer: playlist.referrer,
                  origin: playlist.origin,
              }
            : null;
    });
    const ids = computed(() => searchChannelIds(cards()), { equal: sameIds });

    // A new term, the page's first one too: the first channels drawn after
    // it are its results, asked before anything else.
    let termSeen = '';
    let searchPending = false;
    effect(() => {
        const typed = term().trim();
        if (typed && typed !== termSeen) searchPending = true;
        termSeen = typed;
    });

    effect(() => {
        const shown = account();
        const channels = ids();
        untracked(() => {
            if (!shown || channels.length === 0) {
                checker.hide(key);
                return;
            }
            checker.show(key, shown, { visible: channels });
            if (!searchPending) return;
            searchPending = false;
            checker.searched(key, channels);
        });
    });
    inject(DestroyRef).onDestroy(() => checker.hide(key));

    const marks = computed(() => {
        checker.version();
        const playlistId = account()?.id;
        const byId = new Map<number, SearchChannelMark>();
        if (!playlistId) return byId;
        const muted = readMutedTitleIds(playlistId, 'live');
        for (const id of ids()) {
            if (muted.has(id)) byId.set(id, 'muted');
            else if (checker.unchecked(playlistId, id))
                byId.set(id, 'unchecked');
        }
        return byId;
    });

    return {
        mark: (card) =>
            card.type === 'live' && !('open' in card)
                ? (marks().get(Number(card.xtream_id)) ?? null)
                : null,
    };
}
