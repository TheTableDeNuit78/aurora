import {
    DestroyRef,
    Injector,
    computed,
    effect,
    inject,
    untracked,
    type Signal,
} from '@angular/core';
import {
    LiveChannelChecker,
    readMutedTitleIds,
    type LiveCheckAccount,
} from '@iptvnator/portal/xtream/muted-titles';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
// Its own entry, never the barrel: the barrel brings the HTML5 player and its
// libraries (hls.js and mpegts.js; shaka only on the first .mpd, by import())
// into the home page's load — on 30 Nov 2026, with Video.js, ArtPlayer and the
// embedded MPV still in (all three removed since by C318 c): 2.6 MB, ~110 ms
// more to its first content.
import { PlayingAnywhereService } from '@iptvnator/ui/playback/playing-streams';

/** A live channel a home rail shows: its account and its stream id. */
export interface DashboardLiveChannel {
    readonly playlist_id: string;
    /** Unset (an M3U or Stalker channel): left out. */
    readonly xtream_id?: string | number | null;
}

type XtreamAccount = PlaylistMeta & {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
};

const isXtreamAccount = (
    playlist: PlaylistMeta | undefined
): playlist is XtreamAccount =>
    !!playlist?.serverUrl &&
    !!playlist.username &&
    !!playlist.password &&
    !playlist.macAddress;

/** An app playlist as the checker asks it. */
export const liveCheckAccountOf = (
    playlist: PlaylistMeta | undefined
): LiveCheckAccount | null =>
    isXtreamAccount(playlist)
        ? {
              id: playlist._id,
              serverUrl: playlist.serverUrl,
              username: playlist.username,
              password: playlist.password,
              userAgent: playlist.userAgent,
              referrer: playlist.referrer,
              origin: playlist.origin,
          }
        : null;

const channelId = (channel: DashboardLiveChannel): number => {
    const id = Number(channel.xtream_id);
    return Number.isSafeInteger(id) && id > 0 ? id : 0;
};

let screens = 0;

/**
 * R4 (C208 b, Hugo, 29 Nov 2026 at 20:15: « l'accueil aussi »), then 3R-T1
 * (C230 a′: « 1 seul verifie »): the home page's Xtream channels — his recent
 * and favourite ones — told to the app's one checker (`LiveChannelChecker`),
 * on screen first, so a dead one has its ⚠ before he clicks it. They share
 * Direct's list (kind `live`): a ⚠ seen here is the one Direct shows, and
 * the reverse — a verdict kept anywhere comes here at once.
 */
export function injectDashboardLiveMuted(
    channels: () => readonly DashboardLiveChannel[],
    playlists: () => readonly PlaylistMeta[]
): {
    /** `${playlist_id}::${xtream_id}` of each muted channel shown. */
    readonly muted: Signal<ReadonlySet<string>>;
} {
    const injector = inject(Injector);
    const checker = inject(LiveChannelChecker);
    checker.usePlayback(() => injector.get(PlayingAnywhereService));
    const key = `home-${++screens}`;
    const keys = new Set<string>();

    const accounts = computed(() => {
        const byId = new Map<string, LiveCheckAccount>();
        for (const playlist of playlists()) {
            const account = liveCheckAccountOf(playlist);
            if (account) byId.set(account.id, account);
        }
        return byId;
    });
    /** Each account's channels on the rails, in their order. */
    const byAccount = computed(() => {
        const known = accounts();
        const grouped = new Map<string, number[]>();
        for (const channel of channels()) {
            const id = channelId(channel);
            if (!id || !known.has(channel.playlist_id)) continue;
            const list = grouped.get(channel.playlist_id) ?? [];
            if (!list.includes(id)) list.push(id);
            grouped.set(channel.playlist_id, list);
        }
        return grouped;
    });

    const muted = computed<ReadonlySet<string>>(() => {
        checker.version();
        const keys = new Set<string>();
        for (const [playlistId, ids] of byAccount()) {
            const list = readMutedTitleIds(playlistId, 'live');
            for (const id of ids)
                if (list.has(id)) keys.add(`${playlistId}::${id}`);
        }
        return keys;
    });

    // Each account shown told to the checker; gone with its last channel.
    effect(() => {
        const shown = byAccount();
        const known = accounts();
        untracked(() => {
            for (const screenKey of keys)
                if (!shown.has(screenKey.slice(key.length + 1))) {
                    checker.hide(screenKey);
                    keys.delete(screenKey);
                }
            for (const [playlistId, ids] of shown) {
                const account = known.get(playlistId);
                if (!account) continue;
                const screenKey = `${key}:${playlistId}`;
                keys.add(screenKey);
                checker.show(screenKey, account, { visible: ids });
            }
        });
    });
    inject(DestroyRef).onDestroy(() => {
        for (const screenKey of keys) checker.hide(screenKey);
        keys.clear();
    });

    return { muted };
}
