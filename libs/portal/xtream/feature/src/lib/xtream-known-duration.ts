import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

/**
 * The length measured at a viewing before, as a playback carries it
 * (3R-REPRISE-BANDEAU-ABSENT): the key only when the length is a finite
 * number of seconds above 0, else no key at all. The film and the episode
 * both build it here, so their rule never drifts apart.
 */
export function knownDurationOf(
    seconds: number | undefined
): Pick<ResolvedPortalPlayback, 'knownDurationSeconds'> {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return {};
    return seconds > 0 ? { knownDurationSeconds: seconds } : {};
}
