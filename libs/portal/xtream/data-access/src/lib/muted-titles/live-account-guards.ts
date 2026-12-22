import type { XtreamAccountInfo } from '../account-info/account-info.interface';
import type {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import { REFUSAL_CHECK_TIMEOUT_MS } from './muted-probe';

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
 * 3R-SON-1ER-LANCEMENT-NOIR: a page's probe takes a place: it asks only when
 * one more stays free for this app's player — two free places, on a plan that
 * says its size. An account that cannot say how many places are taken, or a
 * plan that does not say its size: no.
 */
export function liveRoomBesidePlayer(
    userInfo: AccountPlaces | null | undefined
): boolean {
    const active = wholeCount(userInfo?.active_cons);
    if (active === null) return false;
    const max = wholeCount(userInfo?.max_connections) ?? 0;
    return active + 2 <= max;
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
 * Nothing of this app reads: every player open plays one of the account's
 * muted channels — left on « Impossible de charger le flux », it holds no
 * place (its provider refused it, or sent nothing). Anything else (a channel
 * that plays, a film, another account) stops the asking, as Direct's minute
 * recheck always did. `playingUrls`: `PlayingStreamsService.playingUrls()`.
 */
export function nothingReadsOnAccount(
    playingUrls: readonly string[],
    account: { readonly username: string; readonly password: string },
    muted: ReadonlySet<number>
): boolean {
    return playingUrls.every((url) => {
        const id = liveChannelIdOfUrl(url, account);
        return id !== null && muted.has(id);
    });
}

/** What one read of the account says before asking its channels. */
export interface LiveAccountRead {
    /** A free place (`liveRecheckHasRoom`). */
    readonly room: boolean;
    /** Two free places: one left for the player (`liveRoomBesidePlayer`). */
    readonly roomBesidePlayer: boolean;
    /**
     * The formats the account plays, as the store keeps them when Direct
     * opens (`with-portal.feature.ts`): the address asked is then the very
     * one Direct plays. Unset: none said.
     */
    readonly allowedOutputFormats: string[] | undefined;
    /** C362 c: a plan of one place (`max_connections` 1). */
    readonly oneSeat: boolean;
}

/**
 * One `player_api.php` request (no stream, no place taken), within 2 s. A
 * failure or a late answer: no place.
 */
export async function readLiveAccount(
    api: Pick<XtreamApiService, 'getAccountInfo'>,
    credentials: XtreamCredentials
): Promise<LiveAccountRead> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REFUSAL_CHECK_TIMEOUT_MS);
    try {
        const info = await api.getAccountInfo(credentials, {
            signal: abort.signal,
            suppressErrorLog: true,
        });
        const formats = (info?.user_info?.allowed_output_formats ?? [])
            .map((format) => String(format).trim())
            .filter(Boolean);
        return {
            room: liveRecheckHasRoom(info?.user_info),
            roomBesidePlayer: liveRoomBesidePlayer(info?.user_info),
            allowedOutputFormats: formats.length ? formats : undefined,
            oneSeat: wholeCount(info?.user_info?.max_connections) === 1,
        };
    } catch {
        return {
            room: false,
            roomBesidePlayer: false,
            allowedOutputFormats: undefined,
            oneSeat: false,
        };
    } finally {
        clearTimeout(timer);
    }
}

/** A free place on the account (`readLiveAccount`). */
export async function readLiveHasRoom(
    api: Pick<XtreamApiService, 'getAccountInfo'>,
    credentials: XtreamCredentials
): Promise<boolean> {
    return (await readLiveAccount(api, credentials)).room;
}
