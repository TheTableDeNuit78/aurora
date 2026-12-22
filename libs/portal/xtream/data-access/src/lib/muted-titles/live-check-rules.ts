import { liveVersionName } from '../live-twin-channels.util';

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
/** The account's own channels wait for the app to settle. */
export const LIVE_CHECK_EVERYWHERE_DELAY_MS = 20_000;
/** An account whose channels are not saved yet is read again then. */
export const LIVE_CHECK_EVERYWHERE_RETRY_MS = 5 * 60_000;
/** The muted channels are asked again this often (C235 a: everywhere). */
export const LIVE_RECHECK_EVERY_MS = 60_000;
/** A recheck round asks this many channels at most, one after the other. */
export const LIVE_RECHECK_MAX_PER_ROUND = 10;
/** His channels asked whatever the screen (C230 a′): his country's. */
export const LIVE_CHECK_COUNTRY = 'fr';

/**
 * The muted channels a recheck round asks: those on a screen first — what
 * Hugo looks at —, then the others, each the longest unasked first.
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

/** The channels of a saved list in his country, in its order. */
export function liveCountryChannels(
    rows: readonly { readonly xtream_id?: unknown; readonly title?: unknown }[],
    country = LIVE_CHECK_COUNTRY
): number[] {
    const ids: number[] = [];
    for (const row of rows) {
        const id = Number(row.xtream_id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        if (liveVersionName(String(row.title ?? '')).country === country)
            ids.push(id);
    }
    return ids;
}
