import {
    AURORA_PLAYING_MAX_STOPPED,
    parseAuroraElsewhereStops,
    parseAuroraOthersSeen,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';

export interface ParentPcStops {
    /** True when `data` was the PC's stops (taken), false for anything else. */
    receive(data: unknown): boolean;
    /** The PC's stops now, oldest first; for `createWebBackendApp({ pcStops })`. */
    stops(): readonly AuroraElsewhereStop[];
    /** What the PC's players read now; for `createWebBackendApp({ pcPlaying })`. */
    playing(): readonly string[];
    /** The places lost a moment ago; for `createWebBackendApp({ pcLost })`. */
    lost(): readonly AuroraElsewhereStop[];
    /** Who the PC saw this evening; for `createWebBackendApp({ pcSeen })`. */
    seen(): readonly AuroraOthersSeen[];
}

/**
 * C407 D, the other way (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): the
 * PC's own stops — its players' and the streams its probes opened —, the
 * whole list as its page gave it, each new one in place of the last; in this
 * process's memory only. The phone counts them as Hugo's own: the provider
 * keeps their places ~5 min, never someone else's.
 * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2): and what the PC reads
 * now, in the same message (absent: nothing) — the phone's « Compte plein »
 * says « ton PC » when those are the places someone else holds.
 */
export function createParentPcStops(): ParentPcStops {
    let current: readonly AuroraElsewhereStop[] = [];
    let playing: readonly string[] = [];
    let lost: readonly AuroraElsewhereStop[] = [];
    let seen: readonly AuroraOthersSeen[] = [];
    return {
        receive(data) {
            if (!data || typeof data !== 'object' || !('pcStops' in data))
                return false;
            current = parseAuroraElsewhereStops(
                (data as { pcStops: unknown }).pcStops
            );
            playing = parseAuroraPlayingUrls(
                (data as { pcPlaying?: unknown }).pcPlaying
            ).slice(0, AURORA_PLAYING_MAX_STOPPED);
            lost = parseAuroraElsewhereStops(
                (data as { pcLost?: unknown }).pcLost
            );
            seen = parseAuroraOthersSeen((data as { pcSeen?: unknown }).pcSeen);
            return true;
        },
        stops: () => current,
        playing: () => playing,
        lost: () => lost,
        seen: () => seen,
    };
}
