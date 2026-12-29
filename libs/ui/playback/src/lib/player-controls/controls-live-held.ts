import type { LiveProgrammeView } from './controls-live-programme';

/** Idea 43: what the bar shows of a live channel, in whole seconds. */
export interface LiveHeldView {
    /** How far the picture is behind the broadcast. */
    readonly behind: number;
    /** How much further back one can go. */
    readonly back: number;
}

/** The live bar, each place from 0 to 100. */
export interface LiveBarView {
    /** The filled part: from here to the picture. */
    readonly from: number;
    /** Where the picture is. */
    readonly place: number;
    /** Where the broadcast is. */
    readonly live: number;
    /** As far back as one can go; null when nowhere. */
    readonly back: number | null;
}

/** The whole bar of a channel without a programme: what is held at most. */
export const LIVE_BAR_SECONDS = 180;

/**
 * The programme on air as before, and in it, or in the last three minutes
 * without one, where the picture is and how far back one can go. Null when
 * there is neither.
 */
export function liveBarOf(
    programme: Pick<LiveProgrammeView, 'percent' | 'seconds'> | null,
    held: LiveHeldView | null
): LiveBarView | null {
    if (!programme && !held) return null;
    const live = programme?.percent ?? 100;
    const seconds = programme?.seconds ?? LIVE_BAR_SECONDS;
    const at = (behind: number) => Math.max(0, live - (behind / seconds) * 100);
    const behind = held?.behind ?? 0;
    const place = at(behind);
    const back = held && held.back > 0 ? at(behind + held.back) : null;
    return { from: programme ? 0 : (back ?? place), place, live, back };
}
