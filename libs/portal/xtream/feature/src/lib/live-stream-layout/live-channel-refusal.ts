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

/**
 * The provider's « not for you » on one stream: Hugo's answers it at once,
 * without a byte, on some channels while its others play (S2-1, measured on
 * 28 Nov 2026 from 22:46 to 22:48, `notes/fenetre-1-28nov/s2-1/brut-2246.txt`).
 */
export const REFUSED_STREAM_HTTP_STATUS = 407;

/** As long as the « Compte plein » check waits before a start. */
export const REFUSAL_CHECK_TIMEOUT_MS = 2000;

/** What the provider's count says of a 407 (`refusalVerdict`). */
export type RefusalVerdict = 'channel' | 'others' | null;

type RefusalUserInfo =
    | Pick<XtreamAccountInfo['user_info'], 'active_cons' | 'max_connections'>
    | null
    | undefined;

/**
 * C179 c and Hugo's addition (29 Nov 2026 at 02:27: « s'il y a déjà une
 * personne dessus, mettre du coup le message. Pour dire qu'il y a quelqu'un
 * sur le compte »): the provider's count of a 407, read three ways —
 * `'channel'` when nobody but this app is on the account (`ours`: what this
 * app holds or let go less than the provider's grace ago, the refused address
 * left out), `'others'` when somebody else is, null when nothing is readable
 * (no account info, or an `active_cons` the panel leaves empty).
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

/** The account a refused channel plays from (the store's playlist). */
export interface RefusalAccount {
    readonly id: string;
    readonly serverUrl?: string;
    readonly username?: string;
    readonly password?: string;
    readonly userAgent?: string;
}

/**
 * 3R-C361A-EXE-SANS-WARN: `'ours'` — the 407 met only the place this app's
 * own player still holds on the refused address, its server having answered
 * it (`PlayingStreamsService.answered`): neither the channel's refusal nor
 * somebody else on the account (the exe of 5 Dec 2026 said « Quelqu'un est
 * déjà sur ce compte » there).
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
 * The check Direct makes once its player was refused: one `player_api.php`
 * request (no stream, no place taken), within the start check's 2 s. Its
 * services are taken when a refusal comes, never before (as the failover
 * does). C179: `onVerdict` hears each verdict read, with the refused address.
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
