import { parseDurationSeconds } from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

/**
 * A length under this is no title's: « mark watched » saves 1 s where no
 * length is known, and a stream cut at its start saved 2 s of 2 s.
 */
const SHORTEST_KNOWN_SECONDS = 60;

/**
 * The length the relay falls back on when neither the element nor its probe
 * reads one: the one measured at a viewing before (3R-REPRISE-BANDEAU-ABSENT),
 * else the one the provider states. No key when neither is usable. The film
 * and the episode both build it here, so their rule never drifts apart.
 *
 * 3R-REPRENDRE-PC-VERIFIE-F1: at a first viewing there was none, so a relay
 * stream cut after 2 s was believed to be the end — « Wayward Pines » S1E2
 * is saved at 2 s of 2 s, watched, and « Reprendre » steps over it.
 */
export function knownDurationOf(
    savedSeconds: number | undefined,
    info: unknown
): Pick<ResolvedPortalPlayback, 'knownDurationSeconds'> {
    const seconds = [savedSeconds, statedSeconds(info)].find(
        (value): value is number =>
            typeof value === 'number' &&
            Number.isFinite(value) &&
            value >= SHORTEST_KNOWN_SECONDS
    );
    return seconds === undefined ? {} : { knownDurationSeconds: seconds };
}

/**
 * The clock of the provider's own scan (« 00:43:21 »), to the second. Never
 * `duration_secs`: some films send their minutes there (`vodLengthSeconds`),
 * and TMDB's rounded runtime fills an episode's (`mergeEpisodesWithTmdb`).
 */
function statedSeconds(info: unknown): number {
    const clock = (info as { duration?: unknown } | null | undefined)?.duration;
    return typeof clock === 'string' && /\d:\d/.test(clock)
        ? parseDurationSeconds(clock)
        : 0;
}
