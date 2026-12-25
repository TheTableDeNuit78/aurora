import type { HttpClient } from '@angular/common/http';
import {
    AURORA_RECENT_PATH,
    parseAuroraRecent,
    type AuroraRecentLists,
} from '@iptvnator/shared/interfaces';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { firstValueFrom, timeout } from 'rxjs';

/**
 * 3R-TEL-ACCUEIL-NOUVEAUTES-F5, the phone's side: the newest films and series
 * its PC's Home reads (`hosted-recent-push.ts` puts them on the PC's server).
 * Loaded with the Home, never on the app's start.
 */

/** 46 KB on the home network (Hugo's base, 10 Dec 2026): past this, the rows stay empty. */
export const PC_RECENT_TIMEOUT_MS = 10_000;

/** Where they are asked for, or `null` when this page has no PC's server. */
export function pcRecentUrl(
    connection: typeof sourceConnection = sourceConnection
): string | null {
    try {
        const server = connection();
        if (!server) return null;
        const url = `${server.apiUrl}${AURORA_RECENT_PATH}`;
        return isSourceBackendRequest(url) ? url : null;
    } catch {
        return null;
    }
}

/**
 * One `GET` by the app's `HttpClient` (the source server's interceptor checks
 * the instance and signs it, as every request to the PC), then the pair the
 * phone's box says: `french`, as the PC with « French only » ticked; else
 * all. `null` without a PC to ask, nothing put yet (`404`), an outage, a
 * timeout or a body that is not the document — never a throw.
 */
export async function fetchPcRecentlyAdded(
    http: Pick<HttpClient, 'get'>,
    french: boolean,
    url: string | null = pcRecentUrl()
): Promise<AuroraRecentLists | null> {
    if (!url) return null;
    try {
        const recent = parseAuroraRecent(
            await firstValueFrom(
                http.get<unknown>(url).pipe(timeout(PC_RECENT_TIMEOUT_MS))
            )
        );
        return recent ? (french ? recent.french : recent.all) : null;
    } catch {
        return null;
    }
}
