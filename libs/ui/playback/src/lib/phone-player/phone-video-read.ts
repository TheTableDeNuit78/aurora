import { type PhoneVideoReport, timeRanges } from './phone-video.model';

/**
 * What the page reads of a film Android plays (`PhoneVideo`), worked out from
 * its last report alone. `null`: the film is not read yet.
 */
type Read = PhoneVideoReport | null;

/** `HTMLMediaElement.readyState`. */
const HAVE_NOTHING = 0;
const HAVE_METADATA = 1;
const HAVE_CURRENT_DATA = 2;
export const HAVE_FUTURE_DATA = 3;
const HAVE_ENOUGH_DATA = 4;

/** `HTMLMediaElement.networkState`. */
const NETWORK_EMPTY = 0;
const NETWORK_IDLE = 1;
const NETWORK_LOADING = 2;
const NETWORK_NO_SOURCE = 3;

/** `shown`: its picture is there, and no jump waits; `cut`: see `letGo`. */
export function readyStateOf(read: Read, shown: boolean, cut: boolean): number {
    if (!read) return HAVE_NOTHING;
    if (!shown) return HAVE_METADATA;
    if (cut) return HAVE_CURRENT_DATA;
    return read.state === 'ready' || read.state === 'ended'
        ? HAVE_ENOUGH_DATA
        : HAVE_CURRENT_DATA;
}

/** `film`: its number, 0 for none. */
export function networkStateOf(
    film: number,
    failed: boolean,
    read: Read
): number {
    if (!film) return NETWORK_EMPTY;
    if (!failed) return NETWORK_LOADING;
    return read ? NETWORK_IDLE : NETWORK_NO_SOURCE;
}

/** Megabits a second it asks of the line; null: nobody says. */
export function neededOf(read: Read, channel: boolean): number | null {
    // A channel has no end: what came of it, for what is held of it.
    const seconds = channel ? read?.heldTo : read?.duration;
    if (!read?.bytes || !seconds) return null;
    return (read.bytes * 8) / 1_000_000 / seconds;
}

export function bufferedOf(read: Read): TimeRanges {
    return read && read.heldTo > read.heldFrom
        ? timeRanges(read.heldFrom, read.heldTo)
        : timeRanges(0, null);
}

/**
 * Android's, or `known`: a programme watched again comes as it plays, and its
 * server says no length (6.5). Ended, it is what really played. A channel, 0
 * known, has no end.
 */
export function durationOf(read: Read, known: number): number {
    if (!read) return NaN;
    if (read.duration !== null) return read.duration;
    if (!known) return Infinity;
    return read.state === 'ended' ? read.at : Math.max(known, read.at);
}

/** [0, 0] is Chromium's own word for « nowhere » (`canJumpNowhere`). */
export function seekableOf(read: Read, known: number): TimeRanges {
    const length = durationOf(read, known);
    if (!read || !Number.isFinite(length)) return timeRanges(0, null);
    return timeRanges(0, read.seekable ? length : 0);
}
