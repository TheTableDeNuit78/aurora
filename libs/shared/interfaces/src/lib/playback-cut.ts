/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B, Hugo, 22 Dec 2026 at 21:35:
 * « B. »): a film his provider cut twice, and nothing anywhere said why. Each
 * cut is now kept on the PC: when, at which second, what the account
 * answered, and how it ended. Never an address, a title or an account: the
 * type has no place for them, and {@link parsePlaybackCut} copies nothing
 * else.
 */
/** The route a phone tells its PC's server by. */
export const PLAYBACK_CUTS_PATH = '/v1/aurora/cuts';

const PLACES = ['free', 'full', 'unreachable', 'unknown'] as const;
/**
 * - `restarted`: the film went on by itself;
 * - `full`: somebody holds the account's place, nothing was started;
 * - `failed`: the tries are spent, « Réessayer » is left to him;
 * - `offline`: the device said it had no network;
 * - `paused`: he had paused it, nothing is started;
 * - `left`: he closed it, or started something, before the end.
 */
const ENDS = [
    'restarted',
    'full',
    'failed',
    'offline',
    'paused',
    'left',
] as const;

export interface PlaybackCut {
    /** When, on the clock of the device that played (ms). */
    readonly at: number;
    readonly positionSeconds: number | null;
    readonly durationSeconds: number | null;
    /** What the account answered last; null: it was not asked. */
    readonly place: (typeof PLACES)[number] | null;
    readonly attempts: number;
    readonly end: (typeof ENDS)[number];
}

/** A week: no film or recording is longer. */
const MAX_SECONDS = 7 * 24 * 3600;
/** The last instant a `Date` can hold. */
const MAX_AT = 8.64e15;
const MAX_ATTEMPTS = 3;

function whole(value: unknown, max: number): number | null {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= max
        ? value
        : null;
}

/** The cut read field by field, each from its closed set; null: not one. */
export function parsePlaybackCut(value: unknown): PlaybackCut | null {
    if (!value || typeof value !== 'object') return null;
    const told = value as Record<string, unknown>;
    const at = whole(told['at'], MAX_AT);
    const attempts = whole(told['attempts'], MAX_ATTEMPTS);
    const end = ENDS.find((known) => known === told['end']);
    if (at === null || attempts === null || !end) return null;
    return {
        at,
        positionSeconds: whole(told['positionSeconds'], MAX_SECONDS),
        durationSeconds: whole(told['durationSeconds'], MAX_SECONDS),
        place: PLACES.find((known) => known === told['place']) ?? null,
        attempts,
        end,
    };
}
