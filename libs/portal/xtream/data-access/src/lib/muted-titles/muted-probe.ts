import type {
    StreamProbeHeaders,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import {
    NOTHING_HELD,
    isXtreamAccountStreamUrl,
    xtreamConnectionState,
} from '../account-info/account-connections';
import type { XtreamAccountInfo } from '../account-info/account-info.interface';
import type {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';

/**
 * What one probe says about a title (C72 A): muted when its provider answered
 * 2xx without a byte, 404 or 410; answering when a byte came; nothing for a
 * refusal, a server error or no answer at all — like the old app, which
 * marked neither a 403 nor a 5xx (`ipc/systeme.ts`).
 */
export function mutedVerdict(result: VodSourceProbeResult): boolean | null {
    if (result.httpStatus === 404 || result.httpStatus === 410) return true;
    if (result.status === 'ok' && typeof result.emptyBody === 'boolean') {
        return result.emptyBody;
    }
    return null;
}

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

/**
 * What this app holds on an account, for a 407's count: its players reading
 * there, those it let go less than the provider's grace ago
 * (`RELEASED_STREAM_GRACE_MS`), and its downloads pulling from it — the
 * refused address left out (a 407 opened nothing).
 */
export function ourStreamsOnAccount(
    reads: {
        readonly playingUrls: readonly string[];
        readonly stoppedRecently: readonly string[];
        readonly pulling: number;
    },
    account: { readonly username: string; readonly password: string },
    refusedUrl: string
): number {
    const isOurs = (url: string) =>
        url !== refusedUrl && isXtreamAccountStreamUrl(url, account);
    return (
        reads.playingUrls.filter(isOurs).length +
        reads.stoppedRecently.filter(isOurs).length +
        reads.pulling
    );
}

/**
 * One `player_api.php` request (no stream, no place taken), within the start
 * check's 2 s: what the account's count says of a 407. A failure or a late
 * answer says nothing.
 */
export async function readRefusalVerdict(
    api: Pick<XtreamApiService, 'getAccountInfo'>,
    credentials: XtreamCredentials,
    ours: number
): Promise<RefusalVerdict> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REFUSAL_CHECK_TIMEOUT_MS);
    try {
        const info = await api.getAccountInfo(credentials, {
            signal: abort.signal,
            suppressErrorLog: true,
        });
        return refusalVerdict(info?.user_info, ours);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * C361 a (Hugo, 5 Dec 2026 at 02:48: « C361A »): how long a channel's ⚠
 * probe lets the provider answer — the background round's and the one after
 * a failed playback. On Hugo's, some dead channels answer « 200 » only after
 * 20.5 s, then end without a byte (measured on 5 Dec 2026 at 00:17, 3 of 5
 * « PPV » channels); at the probes' usual 10 s they never got their ⚠. A
 * film's or a series' page keeps 10 s: its probe is not cut by a click, and
 * « Compte plein » would wait it out.
 */
export const LIVE_MUTED_PROBE_WAIT_MS = 25_000;

/** What the ⚠'s probe asks beyond the status line. */
export interface MutedProbeAsk {
    readonly detectEmptyBody: true;
    /** C361 a: a channel's asks {@link LIVE_MUTED_PROBE_WAIT_MS}. */
    readonly waitMs?: number;
}

/** The probe a muted check runs: the provider's first 4 KB of the stream. */
export interface MutedTitleProbe {
    probe(
        url: string,
        method: 'GET',
        headers: StreamProbeHeaders,
        options: MutedProbeAsk,
        signal?: AbortSignal
    ): Promise<VodSourceProbeResult>;
}

/**
 * Asks one title's stream and reads its verdict: muted, answering, or null.
 * A 407 is the title's own only when `confirmRefusal` says nobody else holds
 * the account (S2-1); without it a 407 says nothing. `waitMs`: how long the
 * provider may take (C361 a), 10 s without it.
 */
export async function probeMutedTitle(
    probes: MutedTitleProbe,
    streamUrl: string,
    headers: StreamProbeHeaders,
    confirmRefusal?: () => Promise<boolean>,
    signal?: AbortSignal,
    waitMs?: number
): Promise<boolean | null> {
    const options: MutedProbeAsk =
        waitMs === undefined
            ? { detectEmptyBody: true }
            : { detectEmptyBody: true, waitMs };
    // 3R-T1, add (4): a signal cuts the probe in flight (the main process).
    const result = await (signal
        ? probes.probe(streamUrl, 'GET', headers, options, signal)
        : probes.probe(streamUrl, 'GET', headers, options));
    const muted = mutedVerdict(result);
    if (
        muted === null &&
        result.httpStatus === REFUSED_STREAM_HTTP_STATUS &&
        confirmRefusal
    ) {
        const own = await confirmRefusal().catch(() => false);
        return own ? true : null;
    }
    return muted;
}
