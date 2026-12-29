import {
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    parseAuroraElsewhereStops,
    parseAuroraOthersSeen,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';

/**
 * What the PC's main process sets in the page of what Hugo's phone reads
 * (`hosted-playing-relay.ts`), for `PlayingAnywhereService` alone: the
 * addresses kept under `name` — read, or without a place.
 */
export function readElsewhereUrls(name: string): string[] {
    if (typeof window === 'undefined') return [];
    return parseAuroraPlayingUrls(
        (window as unknown as Record<string, unknown>)[name]
    );
}

/** The stops the phone said, on the PC's clock (C407 D). */
export function readElsewhereStops(): AuroraElsewhereStop[] {
    if (typeof window === 'undefined') return [];
    return parseAuroraElsewhereStops(
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_STOPPED_GLOBAL
        ]
    );
}

/** Who the phone saw on an account this evening, on the PC's clock. */
export function readElsewhereSeen(): AuroraOthersSeen[] {
    if (typeof window === 'undefined') return [];
    return parseAuroraOthersSeen(
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_SEEN_GLOBAL
        ]
    );
}
