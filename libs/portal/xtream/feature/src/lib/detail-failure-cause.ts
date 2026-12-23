import {
    isHostConnectivityFastFailMessage,
    phoneApp,
} from '@iptvnator/shared/interfaces';
import {
    isHostUnreachableMessage,
    isProxyHostUnreachable,
} from '@iptvnator/shared/interfaces/host-unreachable';

/*
 * Here, beside the sheets, and not in `host-unreachable.util.ts`: that module
 * is on the startup path (the toasts use it), and the whole of it goes there —
 * these lines in it cost 505 bytes at the launch, and their call to
 * `isHostConnectivityFastFailMessage` split that one into a 50th file
 * (11 Dec 2026, `perf:initial-bytes:check`). A sheet is never the first screen.
 */

/** Why a sheet's detail did not come — and whether it comes back alone. */
export type DetailFailureCause = 'offline' | 'pc' | 'provider' | 'failed';

/** What the store keeps of a sheet's failure (`xtream-api.service.ts`). */
export interface DetailFailure {
    readonly message: string | null;
    readonly status: number | null;
    readonly code: string | null;
}

/** A provider that let no connection in, or did not answer: its codes. */
const DETAIL_PROVIDER_SILENT =
    /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|ECONNABORTED)\b/;

/**
 * 3R-PC-XTREAM-DELAI-APRES-CONNEXION-F5 (the 5th window, 11 Dec 2026): axios's
 * own words for a provider that let the connection in, then ran out of time —
 * all the desktop's message carries (Electron hands the renderer no code), as
 * the toast reads it (`isPortalTimeout`, `request-failure-toast.ts`).
 */
const DETAIL_PROVIDER_SLOW = /\btimeout of \d+ms exceeded\b/;

/**
 * 3R-FICHE-HORS-LIGNE-F5 (C487 C, Hugo, 10 Dec 2026 at 16:48: « C »; 20:54:
 * « impossible de charger cette fiche. C'est quand je n'ai pas de
 * connexion »): why a sheet's detail did not come, in the toasts' own facts —
 * - `offline`: the device says it has no network (`navigator.onLine` false is
 *   sure; true proves nothing, hence the next ones);
 * - `pc`: on the phone, the PC that serves it did not answer (status 0: no
 *   answer at all, or the watch of `source-proxy.ts`) — or answered its
 *   check, but not as Aurora (`SOURCE_SYNC.OFFLINE`,
 *   3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4) —, as the phone's toast says it
 *   (`request-failure-toast.ts`);
 * - `provider`: the provider let no connection in — the desktop's
 *   `HOST_UNREACHABLE_MESSAGE`, its guard's skip, the phone's proxy
 *   ({@link isProxyHostUnreachable}), or the network code itself; with the
 *   Internet cut but the cable in, the PC fails here (ENOTFOUND), so its
 *   words ask to check the connection too;
 * - `failed`: anything else (a 404, a broken answer) — « Réessayer » only.
 * The phone app has no PC (4.37): an answer that never came is the provider's.
 * The first three come back alone (the `online` event, then a spaced retry).
 */
export function detailFailureCause(
    failure: DetailFailure,
    online: boolean
): DetailFailureCause {
    if (!online) return 'offline';
    if (failure.status === 0 || failure.message === 'SOURCE_SYNC.OFFLINE')
        return phoneApp() ? 'provider' : 'pc';
    const { message, code } = failure;
    if (
        isHostUnreachableMessage(message) ||
        isHostConnectivityFastFailMessage(message) ||
        isProxyHostUnreachable(message) ||
        DETAIL_PROVIDER_SILENT.test(code ?? '') ||
        DETAIL_PROVIDER_SILENT.test(message ?? '') ||
        DETAIL_PROVIDER_SLOW.test(message ?? '')
    )
        return 'provider';
    return 'failed';
}

/** The sheet's line for each cause: the first three end « …revient seul ». */
export const DETAIL_FAILURE_KEY: Readonly<Record<DetailFailureCause, string>> =
    {
        offline: 'PORTALS.DETAIL.FAILED_OFFLINE',
        pc: 'PORTALS.DETAIL.FAILED_PC',
        provider: 'PORTALS.DETAIL.FAILED_PROVIDER',
        failed: 'PORTALS.DETAIL.LOAD_FAILED',
    };
