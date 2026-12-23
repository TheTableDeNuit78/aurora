import { HttpClient } from '@angular/common/http';
import {
    AURORA_RECENT_PATH,
    parseAuroraRecent,
    phoneApp,
    type AuroraRecentLists,
} from '@iptvnator/shared/interfaces';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { firstValueFrom, timeout } from 'rxjs';
import type { ProviderRecentOwner } from './provider-recent-home';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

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

/** What the data source lends. */
export type PhoneRecentOwner = ProviderRecentOwner &
    Pick<PwaXtreamDataSource, 'auroraCatalogKit'>;

/**
 * The newest films and series of the phone's Home: its PC's, when this page
 * has one; else, in the phone app, those drawn from the provider's own lists
 * (3.42, `provider-recent-home`). `null`: a plain web page.
 */
export async function phoneRecentlyAdded(
    owner: PhoneRecentOwner,
    french: boolean
): Promise<AuroraRecentLists | null> {
    const url = pcRecentUrl();
    if (url) {
        const http = owner.injector.get(HttpClient, null);
        return http ? fetchPcRecentlyAdded(http, french, url) : null;
    }
    if (!phoneApp()) return null;
    const [home, { store }] = await Promise.all([
        import('./provider-recent-home'),
        owner.auroraCatalogKit(),
    ]);
    return home.providerRecentlyAdded(owner, store, french);
}
