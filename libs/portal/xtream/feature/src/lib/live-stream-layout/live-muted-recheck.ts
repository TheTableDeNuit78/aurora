import {
    DestroyRef,
    Injector,
    effect,
    inject,
    untracked,
    type Signal,
} from '@angular/core';
import {
    XtreamApiService,
    XtreamStore,
    mutedTitleIdOf,
    type XtreamAccountInfo,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { REFUSAL_CHECK_TIMEOUT_MS } from './live-channel-refusal';

/** The first round, a minute after Direct shows a channel newly muted. */
export const LIVE_RECHECK_FIRST_MS = 60_000;
/**
 * Then a round every minute, while Direct stays open (C200 Qd b, Hugo, 29 Nov
 * 2026 at 18:09; before, every 5 minutes — his words at 17:47: « on peut pas
 * savoir au bout de combien de temps elle va remarcher, c'est ça le
 * problème »).
 */
export const LIVE_RECHECK_EVERY_MS = 60_000;
/** A round asks this many channels at most, one after the other. */
export const LIVE_RECHECK_MAX_PER_ROUND = 10;

type AccountPlaces = Pick<
    XtreamAccountInfo['user_info'],
    'active_cons' | 'max_connections'
>;

const wholeCount = (value: unknown): number | null => {
    const text = String(value ?? '').trim();
    return /^\d+$/.test(text) ? Number(text) : null;
};

/**
 * A round asks only while the account has a free place: a channel that came
 * back opens a stream for a moment, and Hugo's plan has one place — taking it
 * from someone (Hugo on another screen) is never done. An account that cannot
 * say how many places are taken gets no round; a plan that does not say its
 * size, only while nobody is on it.
 */
export function liveRecheckHasRoom(
    userInfo: AccountPlaces | null | undefined
): boolean {
    const active = wholeCount(userInfo?.active_cons);
    if (active === null) return false;
    const max = wholeCount(userInfo?.max_connections) ?? 0;
    return max > 0 ? active < max : active === 0;
}

/**
 * The channel one of the account's live addresses plays
 * (`/live/<user>/<password>/<id>.<ext>`, or `/<user>/<password>/<id>`); null
 * for another account, a film, an episode or a catch-up.
 */
export function liveChannelIdOfUrl(
    url: string,
    account: { readonly username: string; readonly password: string }
): number | null {
    let segments: string[];
    try {
        segments = new URL(url).pathname
            .split('/')
            .filter(Boolean)
            .map((segment) => decodeURIComponent(segment));
    } catch {
        return null;
    }
    const at = segments[0] === 'live' ? 1 : 0;
    if (
        segments.length !== at + 3 ||
        segments[at] !== account.username ||
        segments[at + 1] !== account.password
    )
        return null;
    const id = /^(\d+)(?:\.[a-z0-9]+)?$/iu.exec(segments[at + 2])?.[1];
    return id ? Number(id) : null;
}

/**
 * The channels a round asks: those of the category shown first — what Hugo
 * is looking at —, then the others, each the longest unasked first, a few a
 * round.
 */
export function liveRecheckOrder(
    muted: ReadonlySet<number>,
    shown: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    max = LIVE_RECHECK_MAX_PER_ROUND
): number[] {
    const when = (id: number) => askedAt.get(id) ?? Number.NEGATIVE_INFINITY;
    const rank = (a: number, b: number) =>
        Number(shown.has(b)) - Number(shown.has(a)) ||
        (when(a) === when(b) ? 0 : when(a) < when(b) ? -1 : 1);
    return [...muted].sort(rank).slice(0, max);
}

export interface LiveMutedRecheck {
    /** Direct's muted channels, for the account shown. */
    readonly ids: Signal<ReadonlySet<number>>;
    /** Asks one channel again, fresh; settles once its verdict is kept. */
    readonly probe: (
        account: XtreamPlaylistData,
        channelId: number,
        streamUrl: string
    ) => Promise<unknown>;
}

/**
 * S2-2 (Hugo, 28 Nov 2026 at 20:30: « il faudrait que la pastille se mette à
 * jour dès que la chaîne remarche. Genre automatiquement sans changer
 * d'écran »; at 21:35: « Peut-être qu'ils vont revenir d'un coup »): while
 * Direct is open, its muted channels are asked again — a minute after one is
 * marked, then every minute (Qd b, 29 Nov 2026 at 18:09) —, one at a time,
 * at most `LIVE_RECHECK_MAX_PER_ROUND` a round, and one that answers leaves
 * the list, its ⚠ with it. Never while a player of this app reads (the
 * account's one place is Hugo's) — one left on a muted channel's error reads
 * nothing —, nor while the window is hidden, nor when
 * the account has no free place (`liveRecheckHasRoom`); a round stops as soon
 * as a playback starts. A 4 KB probe of a channel that plays took no place
 * on Hugo's account (measured on 28 Nov 2026 at 23:24: 0 of 1 at each of its
 * 21 readings, every 20 s for 7 min from 20 s after the probe; the first 20 s
 * were not read — `notes/fenetre-1-28nov/s2-2/place-sonde-2324.txt`). Its
 * services are taken when a round comes, never before.
 */
export function injectLiveMutedRecheck({ ids, probe }: LiveMutedRecheck): void {
    const store = inject(XtreamStore);
    const injector = inject(Injector);
    const askedAt = new Map<number, number>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dueAt = Number.POSITIVE_INFINITY;
    let known: ReadonlySet<number> = new Set();
    let accountId: string | undefined;
    let running = false;
    let closed = false;

    const cancel = () => {
        clearTimeout(timer);
        timer = undefined;
        dueAt = Number.POSITIVE_INFINITY;
    };
    // The sooner of two rounds wins: a channel marked between two rounds is
    // asked a minute later at most.
    const schedule = (delayMs: number) => {
        const at = Date.now() + delayMs;
        if (timer !== undefined && dueAt <= at) return;
        cancel();
        dueAt = at;
        timer = setTimeout(() => {
            timer = undefined;
            dueAt = Number.POSITIVE_INFINITY;
            void round();
        }, delayMs);
    };
    inject(DestroyRef).onDestroy(() => {
        closed = true;
        cancel();
    });

    effect(() => {
        const muted = ids();
        const id = store.currentPlaylist()?.id;
        untracked(() => {
            if (id !== accountId) {
                accountId = id;
                known = new Set();
                askedAt.clear();
                cancel();
            }
            const added = [...muted].some((channel) => !known.has(channel));
            known = muted;
            if (muted.size === 0) cancel();
            else if (added) schedule(LIVE_RECHECK_FIRST_MS);
        });
    });

    // A player left on a muted channel — « Impossible de charger le flux » on
    // screen — holds no place: its provider refused it, or sent nothing.
    const nothingPlays = (account: XtreamPlaylistData) => {
        const muted = ids();
        return injector
            .get(PlayingStreamsService)
            .playingUrls()
            .every((url) => {
                const id = liveChannelIdOfUrl(url, account);
                return id !== null && muted.has(id);
            });
    };

    async function hasRoom(account: XtreamPlaylistData): Promise<boolean> {
        const abort = new AbortController();
        const timeout = setTimeout(
            () => abort.abort(),
            REFUSAL_CHECK_TIMEOUT_MS
        );
        try {
            const info = await injector.get(XtreamApiService).getAccountInfo(
                {
                    serverUrl: account.serverUrl,
                    username: account.username,
                    password: account.password,
                    userAgent: account.userAgent?.trim() || undefined,
                },
                { signal: abort.signal, suppressErrorLog: true }
            );
            return liveRecheckHasRoom(info?.user_info);
        } catch {
            return false;
        } finally {
            clearTimeout(timeout);
        }
    }

    async function round(): Promise<void> {
        if (running || closed) return;
        running = true;
        try {
            const account = store.currentPlaylist();
            if (!account?.serverUrl || !account.username || !account.password)
                return;
            if (
                typeof document !== 'undefined' &&
                document.visibilityState === 'hidden'
            )
                return;
            if (!nothingPlays(account) || !(await hasRoom(account))) return;
            const shown = new Set(
                store
                    .selectItemsFromSelectedCategory()
                    .map((item) => mutedTitleIdOf('live', item))
            );
            for (const channelId of liveRecheckOrder(ids(), shown, askedAt)) {
                if (
                    closed ||
                    store.currentPlaylist()?.id !== account.id ||
                    !nothingPlays(account)
                )
                    break;
                // A channel whose picture came meanwhile left the list.
                if (!ids().has(channelId)) continue;
                const streamUrl = store.constructStreamUrl(
                    { xtream_id: channelId },
                    undefined,
                    false
                );
                if (!streamUrl) break;
                askedAt.set(channelId, Date.now());
                await probe(account, channelId, streamUrl).catch(
                    () => undefined
                );
            }
        } finally {
            running = false;
            if (!closed && ids().size > 0) schedule(LIVE_RECHECK_EVERY_MS);
        }
    }
}
