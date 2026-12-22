import { Injector, inject } from '@angular/core';
import {
    NOTHING_HELD,
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
    isXtreamAccountStreamUrl,
    xtreamConnectionState,
    type XtreamAccountInfo,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { downloadsPulling } from '../account-full/account-full';

/** As long as the « Compte plein » check waits before a start. */
export const REFUSAL_CHECK_TIMEOUT_MS = 2000;

/** What the provider's count says of a 407 (`refusalVerdict`). */
export type RefusalVerdict = 'channel' | 'others' | null;

type RefusalUserInfo =
    | Pick<XtreamAccountInfo['user_info'], 'active_cons' | 'max_connections'>
    | null
    | undefined;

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
 * C179 c and Hugo's addition (29 Nov 2026 at 02:27: « s'il y a déjà une
 * personne dessus, mettre du coup le message. Pour dire qu'il y a quelqu'un
 * sur le compte »): the same count, read three ways — `'channel'` when nobody
 * but this app is on the account, `'others'` when somebody else is (what
 * Direct's player then says), null when nothing is readable.
 */
export function refusalVerdict(
    userInfo: RefusalUserInfo,
    ours: number
): RefusalVerdict {
    if (!userInfo || String(userInfo.active_cons ?? '').trim() === '')
        return null;
    const state = xtreamConnectionState(userInfo, {
        ...NOTHING_HELD,
        recentlyReleased: ours,
    });
    if (state === null) return null;
    return state.others === 0 ? 'channel' : 'others';
}

/**
 * The check Direct hands to a probe that met a 407: one `player_api.php`
 * request (no stream, no place taken), within the start check's 2 s. Its
 * services are taken when a 407 comes, never before (as the failover does).
 * C179: `onVerdict` hears each verdict read, with the refused address.
 */
export function injectLiveRefusalCheck(
    onVerdict?: (refusedUrl: string, verdict: RefusalVerdict) => void
): (account: RefusalAccount, refusedUrl: string) => Promise<boolean> {
    const injector = inject(Injector);
    return async (account, refusedUrl) => {
        const { serverUrl, username, password } = account;
        if (!serverUrl || !username || !password) return false;
        const streams = injector.get(PlayingStreamsService);
        const downloads = injector.get(DownloadsService);
        const isOurs = (url: string) =>
            url !== refusedUrl &&
            isXtreamAccountStreamUrl(url, { username, password });
        const ours =
            streams.playingUrls().filter(isOurs).length +
            streams
                .stoppedWithin(RELEASED_STREAM_GRACE_MS, Date.now())
                .filter(isOurs).length +
            downloadsPulling(downloads.downloads(), account.id).length;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), REFUSAL_CHECK_TIMEOUT_MS);
        try {
            const info = await injector.get(XtreamApiService).getAccountInfo(
                {
                    serverUrl,
                    username,
                    password,
                    userAgent: account.userAgent?.trim() || undefined,
                },
                { signal: abort.signal, suppressErrorLog: true }
            );
            const verdict = refusalVerdict(info?.user_info, ours);
            onVerdict?.(refusedUrl, verdict);
            return verdict === 'channel';
        } catch {
            return false;
        } finally {
            clearTimeout(timer);
        }
    };
}
