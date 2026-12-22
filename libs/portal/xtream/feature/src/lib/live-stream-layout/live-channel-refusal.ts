import { Injector, inject } from '@angular/core';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
    isXtreamAccountStreamUrl,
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
