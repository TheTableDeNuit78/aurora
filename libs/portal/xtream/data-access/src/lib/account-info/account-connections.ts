import type { XtreamAccountInfo } from './account-info.interface';

/**
 * **Is the Xtream account full before a title starts?** (Hugo, 17 Nov 2026,
 * point 15 of the night: « Prévenir avant de lancer une vidéo quand le compte
 * est plein », like the old Aurora — D747, « il faut pas que ça coupe
 * personne », 4 Oct 2026.) Only the check: the window that tells it waits for
 * Hugo's pick among its mock-ups (`notes/maquettes-nuit/compte-plein`), so
 * nothing calls this yet and nothing visible changes.
 *
 * Before a start, the provider says how many streams it counts on the account
 * now (`active_cons`) and how many the plan allows (`max_connections`). It does
 * not say **who** holds them: what this app holds itself — its player, an
 * external player it opened, its downloads, its recordings — is taken out, and
 * what remains belongs to **someone else** (another app or device). A panel
 * over its limit either refuses the new stream or drops an older one, hence a
 * check on our side, before.
 */

/**
 * How long a stream this app just stopped may still be counted by the
 * provider. Measured on Hugo's provider by the old Aurora (28 Oct 2026, its
 * `PERF.md` O98): a stopped stream stays counted 305 to 307 s whether it ran
 * 2 s or 70 s. Six minutes: that measure plus one reading of margin. Without
 * it, the film just closed passed for another device's and blocked the next.
 */
export const RELEASED_STREAM_GRACE_MS = 6 * 60_000;

/** What this app holds of an account's connections, or has just let go. */
export interface AccountConnectionsHeld {
    /** The built-in player reads from this account: the new title takes its place. */
    readonly player: boolean;
    /** External players (MPV, VLC) this app opened and that are still open. */
    readonly externalPlayers: number;
    /** Downloads pulling a stream of this account. */
    readonly downloads: number;
    /** Recordings running on this account. */
    readonly recordings: number;
    /** Streams of this account stopped less than `RELEASED_STREAM_GRACE_MS` ago. */
    readonly recentlyReleased: number;
}

export const NOTHING_HELD: AccountConnectionsHeld = {
    player: false,
    externalPlayers: 0,
    downloads: 0,
    recordings: 0,
    recentlyReleased: 0,
};

export interface XtreamConnectionState {
    /** What the provider counts (`active_cons`). */
    readonly active: number;
    /** What the plan allows (`max_connections`); 0 when it does not say. */
    readonly max: number;
    /** What the provider counts and this app does not hold. */
    readonly others: number;
    readonly held: AccountConnectionsHeld;
    /** Starting here would go over the plan, and someone else holds a part. */
    readonly full: boolean;
}

/** `"2"` → 2; empty, missing, negative or not a number → 0. */
function count(value: unknown): number {
    const parsed =
        typeof value === 'number'
            ? value
            : Number.parseInt(typeof value === 'string' ? value : '', 10);
    return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

function heldCount(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/**
 * Does one more title fit in the plan? It does not when what stays taken —
 * the others, and what this app keeps (its player gives its place to the new
 * title) — plus the new title goes over `max`, **and** someone other than this
 * app holds a part: when the app alone is involved nothing changes, it already
 * shares its own connections. `null` when the provider gave no account info.
 */
export function xtreamConnectionState(
    userInfo:
        | Pick<XtreamAccountInfo['user_info'], 'active_cons' | 'max_connections'>
        | null
        | undefined,
    held: AccountConnectionsHeld = NOTHING_HELD
): XtreamConnectionState | null {
    if (!userInfo) return null;
    const active = count(userInfo.active_cons);
    const max = count(userInfo.max_connections);
    const kept =
        heldCount(held.externalPlayers) +
        heldCount(held.downloads) +
        heldCount(held.recordings);
    const holding = (held.player ? 1 : 0) + kept;
    const others = Math.max(
        0,
        active - holding - heldCount(held.recentlyReleased)
    );
    const full = max > 0 && others > 0 && others + kept + 1 > max;
    return { active, max, others, held, full };
}

/**
 * Is this stream address one of this account's? Xtream addresses carry the
 * user name then the password, one after the other, in their path
 * (`/live/<user>/<password>/…`, `/movie/…`, `/series/…`, `/timeshift/…`, or
 * `/<user>/<password>/<stream>`), whatever server serves them.
 */
export function isXtreamAccountStreamUrl(
    url: string,
    account: { readonly username: string; readonly password: string }
): boolean {
    if (!account.username || !account.password) return false;
    let segments: string[];
    try {
        segments = new URL(url).pathname
            .split('/')
            .filter(Boolean)
            .map((segment) => decodeURIComponent(segment));
    } catch {
        return false;
    }
    for (let i = 0; i + 1 < segments.length; i++) {
        if (
            segments[i] === account.username &&
            segments[i + 1] === account.password
        ) {
            return true;
        }
    }
    return false;
}

/**
 * The streams this app stopped, per account, kept `RELEASED_STREAM_GRACE_MS`
 * so the check does not count them as someone else's. Times come from the
 * caller (`Date.now()` in the app), so a test drives the clock.
 */
export class ReleasedStreamLedger {
    private readonly stops = new Map<string, number[]>();

    release(accountKey: string, atMs: number): void {
        const list = this.stops.get(accountKey) ?? [];
        list.push(atMs);
        this.stops.set(accountKey, list);
    }

    recentlyReleased(accountKey: string, nowMs: number): number {
        const list = this.stops.get(accountKey);
        if (!list) return 0;
        const kept = list.filter(
            (at) => nowMs - at < RELEASED_STREAM_GRACE_MS
        );
        if (kept.length) this.stops.set(accountKey, kept);
        else this.stops.delete(accountKey);
        return kept.length;
    }
}
