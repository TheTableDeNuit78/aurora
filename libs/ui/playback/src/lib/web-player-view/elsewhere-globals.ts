import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_PLAYING_DEVICE_KEY,
    AURORA_PLAYING_DEVICE_PATTERN,
    AURORA_PLAYING_EXCEPT_QUERY,
    AURORA_PLAYING_PATH,
    parseAuroraElsewhereStops,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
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

/**
 * Where the phone asks its PC's server for the others' stops, this phone's
 * name left out (`aurora-playing-report.ts` made it, letters, digits, `_`
 * and `-` only: nothing to escape); `null`: no PC's server.
 */
export function pcStopsUrl(): string | null {
    const connection = sourceConnection();
    if (!connection) return null;
    let device: string | null = null;
    try {
        device = localStorage.getItem(AURORA_PLAYING_DEVICE_KEY);
    } catch {
        // No storage: no name, so none of this phone's stops on the server.
    }
    return `${connection.apiUrl}${AURORA_PLAYING_PATH}${
        device && AURORA_PLAYING_DEVICE_PATTERN.test(device)
            ? `?${AURORA_PLAYING_EXCEPT_QUERY}=${device}`
            : ''
    }`;
}
