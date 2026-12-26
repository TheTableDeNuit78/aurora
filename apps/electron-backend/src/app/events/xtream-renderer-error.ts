import type { AxiosError } from 'axios';
import { classifyHostRequestFailure } from '@iptvnator/shared/host-health';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import { providerHttpErrorMessage } from '@iptvnator/shared/interfaces/provider-http-error';

/**
 * A request out of time: axios's own budget (`ECONNABORTED`, « timeout of
 * 30000ms exceeded ») or the system's (`ETIMEDOUT`).
 */
const XTREAM_TIMEOUT_CODES: ReadonlySet<string | undefined> = new Set([
    'ECONNABORTED',
    'ETIMEDOUT',
]);

/** A connection the other side cut before answering. */
const XTREAM_CUT_CODES: ReadonlySet<string | undefined> = new Set([
    'ECONNRESET',
    'EPIPE',
]);

/** What a failed Xtream request rejects with, across IPC. */
export interface XtreamErrorResponse {
    type: 'ERROR';
    message: string;
    status: number;
}

/**
 * What Electron reads of the rejection, as a `toString()` that is not
 * enumerable: its own fields stay exactly the plain envelope's, compared
 * whole (a 401's panel message, its status).
 */
function readAs(
    errorResponse: XtreamErrorResponse,
    text: () => string
): XtreamErrorResponse {
    return Object.defineProperty(errorResponse, 'toString', { value: text });
}

/**
 * The rejection an Xtream request that failed in axios hands the renderer.
 * Electron passes the renderer only the rejection's `toString()`, so the
 * fields stay as they were and only what it reads changes:
 * - 3R-BANDEAU-XTREAM-TECHNIQUE-F4: the portal let no connection in (what
 *   the guard counts) → the host-unreachable message, where the default said
 *   `[object Object]`;
 * - 3R-PC-XTREAM-DELAI-APRES-CONNEXION-F5 (the 5th window, 11 Dec 2026,
 *   proved by the e2e panel that lets the connection in, then drags): one
 *   that ran out of time after the handshake read `[object Object]` too, and
 *   its toast blamed the connection (« Failed to connect to Xtream server »).
 *   It says axios's own words now, which the toast turns into its plain
 *   sentence, as a Stalker portal that drags (isPortalTimeout,
 *   request-failure-toast.ts);
 * - 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5 (the 5th window, 11 Dec 2026): a
 *   panel that answered with an error status (a 503, a 404; a 401/403 is
 *   resolved as an envelope before this) read `[object Object]` too, and its
 *   toast blamed the connection, which had worked. It says the provider
 *   answered with an error, and its status (`providerHttpErrorMessage`);
 * - DEFAUT-FICHE-COUPURE-FRANCHE-PC-F1 (the 1st window, 26 Dec 2026): a
 *   connection cut before its whole answer came (a box that restarts, the
 *   Internet lost meanwhile) read `[object Object]`, or « answered with an
 *   error (200) » once the headers were here: the sheet took it for a failure
 *   that does not come back alone and stopped asking
 *   (`detail-failure-cause.ts`), where the phone went on. Nothing answered:
 *   the host-unreachable message. The guard still does not count it — live
 *   hosts cut too;
 * - anything else keeps the default `toString()`.
 */
export function toXtreamRendererError(
    error: AxiosError<{ message?: string } | undefined>,
    connected: boolean
): XtreamErrorResponse {
    const errorResponse: XtreamErrorResponse = {
        type: 'ERROR',
        message:
            error.response?.data?.message ||
            error.message ||
            'Failed to fetch data from Xtream server',
        status: error.response?.status || 500,
    };
    if (classifyHostRequestFailure(error, { connected }) === 'host-level') {
        return readAs(errorResponse, () => HOST_UNREACHABLE_MESSAGE);
    }
    const answered = error.response?.status;
    if (typeof answered === 'number' && answered >= 400) {
        return readAs(errorResponse, () => providerHttpErrorMessage(answered));
    }
    // A status that is no error, and yet a failure: its body was cut.
    if (answered !== undefined || XTREAM_CUT_CODES.has(error.code)) {
        return readAs(errorResponse, () => HOST_UNREACHABLE_MESSAGE);
    }
    return XTREAM_TIMEOUT_CODES.has(error.code)
        ? readAs(errorResponse, () => errorResponse.message)
        : errorResponse;
}
