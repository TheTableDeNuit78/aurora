/**
 * DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6: a provider that refuses (account
 * full, subscription over) can send a clip of a few seconds in the title's
 * place, at its own address and with no error. « 20 s of 20 s » was then
 * written over the 40 min he had reached, the episode was « seen », and the
 * next one started.
 */
import type { ResolvedPortalPlayback } from './portal-playback.interface';

/** A refusal lasts a few seconds; a file this long may be the title. */
const REFUSAL_CLIP_MAX_SECONDS = 60;

/** Under this, a title can really be sent as a file that short. */
const LONG_TITLE_SECONDS = 120;

/**
 * How long the title lasts at least, by what is known before it plays: its
 * length (measured at a viewing before, or stated by the provider), or the
 * place he left it at. 0: nobody knows.
 */
export function leastTitleSeconds(
    playback:
        | Pick<ResolvedPortalPlayback, 'knownDurationSeconds' | 'startTime'>
        | null
        | undefined
): number {
    return Math.max(
        playback?.knownDurationSeconds ?? 0,
        playback?.startTime ?? 0
    );
}

/**
 * Whether the file that plays is such a clip, not the title. A title whose
 * length nobody knows is believed: a short video cannot be told from a
 * refusal.
 */
export function isRefusalClip(
    fileSeconds: number,
    titleSeconds: number
): boolean {
    return (
        fileSeconds > 0 &&
        fileSeconds < REFUSAL_CLIP_MAX_SECONDS &&
        titleSeconds >= LONG_TITLE_SECONDS
    );
}
