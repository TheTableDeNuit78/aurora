import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import {
    AURORA_CATALOG_PATH,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

/**
 * Where this page asks the PC for the account's counts; `null`: not an Xtream
 * account (the PC puts catalogs of those only), or no PC's server to ask (the
 * PC itself, a plain web page) — found as `PwaXtreamDataSource` finds its
 * catalogs, so the same interceptor signs it.
 */
export function pcCatalogueUrl(
    account: Pick<PlaylistMeta, '_id' | 'serverUrl'>
): string | null {
    if (!account.serverUrl) return null;
    try {
        const connection = sourceConnection();
        if (!connection) return null;
        const url = `${connection.apiUrl}${AURORA_CATALOG_PATH}/${encodeURIComponent(account._id)}`;
        return isSourceBackendRequest(url) ? url : null;
    } catch {
        return null;
    }
}
