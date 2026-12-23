import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    AURORA_PLAYING_DEVICE_KEY,
    AURORA_PLAYING_DEVICE_PATTERN,
    AURORA_PLAYING_EXCEPT_QUERY,
    AURORA_PLAYING_PATH,
} from '@iptvnator/shared/interfaces';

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
