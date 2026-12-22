import type { LiveSweepCandidates } from './live-muted-sweep';

/**
 * 3R-T1, add (1) (Hugo's provider, measured on 30 Nov 2026 at 18:32 —
 * `notes/fenetre-5-outils/t1/place-fantome.json`): a playback stopped, the
 * account still counts its place a few seconds (0 again within 10 s), and a
 * 4 KB probe right after it passes. The place is read again this often once a
 * playback of ours ended, never taken for ours: somebody who starts in those
 * seconds is never cut.
 */
export const LIVE_CHECK_AFTER_PLAYBACK_RETRY_MS = 3_000;
/** For this long after a playback of ours ended. */
export const LIVE_CHECK_AFTER_PLAYBACK_MS = 60_000;
/** The muted channels on a screen are asked again this often. */
export const LIVE_RECHECK_EVERY_MS = 60_000;
/** A recheck round asks this many channels at most, one after the other. */
export const LIVE_RECHECK_MAX_PER_ROUND = 10;

/**
 * The muted channels a recheck round asks: only those on a screen — C239 b
 * (Hugo, 30 Nov 2026 at 19:32: « les autres qu'on voit pas […] ne le faire
 * pas »; 19:43: « BRG ») —, each the longest unasked first.
 */
export function liveRecheckOrder(
    muted: ReadonlySet<number>,
    shown: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    max = LIVE_RECHECK_MAX_PER_ROUND
): number[] {
    const when = (id: number) => askedAt.get(id) ?? Number.NEGATIVE_INFINITY;
    return [...muted]
        .filter((id) => shown.has(id))
        .sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? -1 : 1))
        .slice(0, max);
}

/**
 * What the screens open on one account show, merged for its one sweep: each
 * list in the screens' order — nothing they do not show (C239 b).
 */
export function liveScreensCandidates(
    screens: readonly Partial<LiveSweepCandidates>[]
): LiveSweepCandidates {
    const all = (key: keyof LiveSweepCandidates): number[] => {
        const ids: number[] = [];
        // One by one: « Tout » can hold tens of thousands (no spread).
        for (const screen of screens)
            for (const id of screen[key] ?? []) ids.push(id);
        return ids;
    };
    return {
        visible: all('visible'),
        ahead: all('ahead'),
        extras: all('extras'),
    };
}

/** An account's credentials, as the Xtream calls take them. */
export function liveCheckCredentials(account: {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
}) {
    return {
        serverUrl: account.serverUrl,
        username: account.username,
        password: account.password,
        userAgent: account.userAgent?.trim() || undefined,
    };
}
