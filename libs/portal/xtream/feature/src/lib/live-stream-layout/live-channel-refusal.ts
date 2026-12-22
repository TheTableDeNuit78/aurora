import { DestroyRef, Injector, inject } from '@angular/core';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
    isXtreamAccountStreamUrl,
    xtreamConnectionState,
} from '@iptvnator/portal/xtream/data-access';
import {
    REFUSAL_CHECK_TIMEOUT_MS,
    refusalVerdict,
    type RefusalVerdict,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { downloadsPulling } from '../account-full/account-full';

// R4: the 407's count lives in the data-access library, where the home
// page's channels read it too (C179 c, Hugo, 29 Nov 2026 at 02:27: the same
// count, read three ways); named here as before.
export { REFUSAL_CHECK_TIMEOUT_MS, refusalVerdict, type RefusalVerdict };

type RefusalUserInfo = Parameters<typeof refusalVerdict>[0];

/** The account a refused channel plays from (the store's playlist). */
export interface RefusalAccount {
    readonly id: string;
    readonly serverUrl?: string;
    readonly username?: string;
    readonly password?: string;
    readonly userAgent?: string;
}

/**
 * S2-1 (Hugo, 28 Nov 2026 at 20:30: « pour Ciné Plus classique, ils me disent
 * impossible de charger le flux. Donc là, mettre une petite pastille »): his
 * provider refuses some channels with a 407, at once and without a byte, while
 * its other channels play on the same account (measured at 22:47, the account
 * at 0 of 1 place: `notes/fenetre-1-28nov/s2-1/brut-2247.txt`). What it answers
 * when the account is full is not known — and « compte plein / quelqu'un
 * d'autre dessus » is never « chaîne morte » (S2-2, the series' share of
 * 28 Nov 2026). So the refusal is the
 * channel's own only when the provider counts nobody but this app on the
 * account: `ours` is what this app holds or let go less than the provider's
 * grace ago, the refused address left out (a 407 opened nothing). No account
 * info, or an `active_cons` the panel leaves empty: no verdict.
 */
export function refusalIsTheChannels(
    userInfo: RefusalUserInfo,
    ours: number
): boolean {
    return refusalVerdict(userInfo, ours) === 'channel';
}

/**
 * 3R-C361A-EXE-SANS-WARN: `'ours'` — the 407 met only the place this app's
 * own player still holds on the refused address, its server having answered
 * it (`PlayingStreamsService.answered`): neither the channel's refusal nor
 * somebody else on the account (the exe of 5 Dec 2026 said « Quelqu'un est
 * déjà sur ce compte » there, and gave no ⚠).
 */
export type LiveRefusalVerdict = RefusalVerdict | 'ours';

/** One `player_api.php` request, cut past the start check's 2 s. */
async function readAccountInfo(
    injector: Injector,
    account: RefusalAccount & {
        serverUrl: string;
        username: string;
        password: string;
    }
): Promise<RefusalUserInfo> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REFUSAL_CHECK_TIMEOUT_MS);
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
        return info?.user_info;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * The check Direct hands to a probe that met a 407: one `player_api.php`
 * request (no stream, no place taken), within the start check's 2 s. Its
 * services are taken when a 407 comes, never before (as the failover does).
 * C179: `onVerdict` hears each verdict read, with the refused address.
 */
export function injectLiveRefusalCheck(
    onVerdict?: (refusedUrl: string, verdict: LiveRefusalVerdict) => void
): (account: RefusalAccount, refusedUrl: string) => Promise<boolean> {
    const injector = inject(Injector);
    return async (account, refusedUrl) => {
        const { serverUrl, username, password } = account;
        if (!serverUrl || !username || !password) return false;
        const streams = injector.get(PlayingStreamsService);
        const downloads = injector.get(DownloadsService);
        // 3R-C179-M3U8-F4: nor any other address refused — a channel's
        // versions tried one after the other, each met with a 407.
        const refused = new Set(streams.refusedUrls());
        const isOurs = (url: string) =>
            url !== refusedUrl &&
            !refused.has(url) &&
            isXtreamAccountStreamUrl(url, { username, password });
        const nowMs = Date.now();
        const ours =
            streams.playingUrls().filter(isOurs).length +
            streams
                .stoppedWithin(RELEASED_STREAM_GRACE_MS, nowMs)
                .filter(isOurs).length +
            downloadsPulling(downloads.downloads(), account.id).length;
        // The refused address itself counts only when its server answered
        // one of our players: a 407 to the player opened nothing (C179).
        const heldHere = streams
            .answeredWithin(RELEASED_STREAM_GRACE_MS, nowMs)
            .includes(refusedUrl);
        try {
            const info = await readAccountInfo(injector, {
                ...account,
                serverUrl,
                username,
                password,
            });
            let verdict: LiveRefusalVerdict = refusalVerdict(info, ours);
            if (
                verdict === 'others' &&
                heldHere &&
                refusalVerdict(info, ours + 1) === 'channel'
            )
                verdict = 'ours';
            onVerdict?.(refusedUrl, verdict);
            return verdict === 'channel';
        } catch {
            return false;
        }
    };
}

/**
 * 3R-C361A-EXE-SANS-WARN: a stopped channel's fresh ask — and, when its 407
 * met only our own player's place (`metOwnPlace`, read once, after the
 * answer), one more ask once the provider lets that place go
 * (`placeFreed`). Never more than two asks.
 */
export async function askAgainOncePlaceFreed(
    ask: () => Promise<boolean | null>,
    metOwnPlace: () => boolean,
    placeFreed: () => Promise<boolean>
): Promise<boolean | null> {
    const muted = await ask();
    if (muted !== null || !metOwnPlace()) return muted;
    return (await placeFreed()) ? ask() : null;
}

/** How often the account is read while its place is awaited. */
export const LIVE_PLACE_POLL_MS = 10_000;

/**
 * 3R-C361A-EXE-SANS-WARN: after an `'ours'` 407, the moment the provider
 * lets our own place go — read on the account (`player_api.php`, no stream)
 * every {@link LIVE_PLACE_POLL_MS}, up to {@link RELEASED_STREAM_GRACE_MS}.
 * `true` once a place is free; `false` past that time, on an account that
 * gives no count, once a player of ours reads on the account again (a probe
 * then would take its place), or once Direct closes.
 *
 * 3R-C361A-ATTENTE-LECTEUR-ECHOUE (the exe, 5 Dec 2026 at 04:29): the player
 * that failed stays open on the stopped channel's address (« Impossible de
 * charger ») and is still noted as reading — it gave up at its first read, so
 * the ⚠ never came. `stoppedUrl`, that address, is never taken for a player
 * that reads; a newer wait for the same address takes over the older one.
 */
export function injectLivePlaceWait(): (
    account: RefusalAccount,
    stoppedUrl?: string
) => Promise<boolean> {
    const injector = inject(Injector);
    let closed = false;
    inject(DestroyRef).onDestroy(() => (closed = true));
    const newest = new Map<string, number>();
    let waits = 0;
    return async (account, stoppedUrl) => {
        const { serverUrl, username, password } = account;
        if (!serverUrl || !username || !password) return false;
        const streams = injector.get(PlayingStreamsService);
        const until = Date.now() + RELEASED_STREAM_GRACE_MS;
        const wait = ++waits;
        if (stoppedUrl !== undefined) newest.set(stoppedUrl, wait);
        const over = () =>
            closed ||
            (stoppedUrl !== undefined && newest.get(stoppedUrl) !== wait) ||
            streams
                .playingUrls()
                .some(
                    (url) =>
                        url !== stoppedUrl &&
                        isXtreamAccountStreamUrl(url, { username, password })
                );
        try {
            while (!closed && Date.now() < until) {
                await new Promise((wake) =>
                    setTimeout(wake, LIVE_PLACE_POLL_MS)
                );
                if (over()) return false;
                const info = await readAccountInfo(injector, {
                    ...account,
                    serverUrl,
                    username,
                    password,
                }).catch(() => undefined);
                if (over()) return false;
                const state = xtreamConnectionState(info);
                if (state && state.max === 0) return false;
                if (state && state.active < state.max) return true;
            }
            return false;
        } finally {
            if (stoppedUrl !== undefined && newest.get(stoppedUrl) === wait)
                newest.delete(stoppedUrl);
        }
    };
}
