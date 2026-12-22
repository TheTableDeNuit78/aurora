import {
    parseAuroraElsewhereStops,
    type AuroraElsewhereStop,
} from '@iptvnator/shared/interfaces';

export interface ParentPcStops {
    /** True when `data` was the PC's stops (taken), false for anything else. */
    receive(data: unknown): boolean;
    /** The PC's stops now, oldest first; for `createWebBackendApp({ pcStops })`. */
    stops(): readonly AuroraElsewhereStop[];
}

/**
 * C407 D, the other way (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): the
 * PC's own stops — its players' and the streams its probes opened —, the
 * whole list as its page gave it, each new one in place of the last; in this
 * process's memory only. The phone counts them as Hugo's own: the provider
 * keeps their places ~5 min, never someone else's.
 */
export function createParentPcStops(): ParentPcStops {
    let current: readonly AuroraElsewhereStop[] = [];
    return {
        receive(data) {
            if (!data || typeof data !== 'object' || !('pcStops' in data))
                return false;
            current = parseAuroraElsewhereStops(
                (data as { pcStops: unknown }).pcStops
            );
            return true;
        },
        stops: () => current,
    };
}
