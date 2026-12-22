import {
    LIVE_CHECK_AFTER_PLAYBACK_MS,
    LIVE_CHECK_AFTER_PLAYBACK_RETRY_MS,
    LIVE_RECHECK_EVERY_MS,
    LIVE_RECHECK_MAX_PER_ROUND,
    liveRecheckOrder,
} from './live-check-rules';
import { LIVE_SWEEP_RETRY_MS } from './live-muted-sweep';

/**
 * C362 c (the 5th window's choice of the night, 5 Dec 2026): on an account
 * of one place, the muted channels are asked again every 5 minutes, not every
 * minute — the provider counts the ask of a channel that gives nothing 44 to
 * 66 s after it ends, so the minute recheck kept his one place taken (78 % of
 * the time, Direct open; a channel he clicked waited 30 to 60 s). A channel
 * refused once still has its 2nd ask within the minute (C255 b).
 */
export const LIVE_RECHECK_ONE_SEAT_EVERY_MS = 5 * 60_000;

/** When the next minute recheck of an account comes. */
export function liveRecheckEveryMs(
    oneSeat: boolean | undefined,
    refusedOnce: ReadonlySet<number>
): number {
    return oneSeat === true && refusedOnce.size === 0
        ? LIVE_RECHECK_ONE_SEAT_EVERY_MS
        : LIVE_RECHECK_EVERY_MS;
}

/**
 * C363 b (the 5th window's choice, 5 Dec 2026): on an account of one place,
 * a recheck round asks ONE muted channel, not ten — a dead one holds the ask
 * up to 25 s and the provider counts it 44 to 66 s more, so ten in a row kept
 * his one place ~3 minutes of every 5 (measured after C362 c, 58 % taken over
 * 12 min). Each round asks the longest unasked, so every ⚠ still comes round.
 */
export const LIVE_RECHECK_ONE_SEAT_MAX_PER_ROUND = 1;

/** How many muted channels a recheck round of an account asks at most. */
export function liveRecheckMaxPerRound(oneSeat: boolean | undefined): number {
    return oneSeat === true
        ? LIVE_RECHECK_ONE_SEAT_MAX_PER_ROUND
        : LIVE_RECHECK_MAX_PER_ROUND;
}

/** The muted channels a recheck round of an account asks (C239 b, C363 b). */
export function liveRecheckRound(
    account: {
        readonly oneSeat?: boolean;
        readonly recheckedAt: ReadonlyMap<number, number>;
    },
    muted: ReadonlySet<number>,
    shown: ReadonlySet<number>
): number[] {
    return liveRecheckOrder(
        muted,
        shown,
        account.recheckedAt,
        liveRecheckMaxPerRound(account.oneSeat)
    );
}

/** A round that could not ask: again within seconds after a playback. */
export function liveCheckRetryMs(lastStopAt: number, now = Date.now()): number {
    return now - lastStopAt < LIVE_CHECK_AFTER_PLAYBACK_MS
        ? LIVE_CHECK_AFTER_PLAYBACK_RETRY_MS
        : LIVE_SWEEP_RETRY_MS;
}
