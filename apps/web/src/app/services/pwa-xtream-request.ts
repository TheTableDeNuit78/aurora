import type { HttpClient } from '@angular/common/http';
import type { TranslateService } from '@ngx-translate/core';
import type { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { firstValueFrom, fromEvent, type Observable, takeUntil } from 'rxjs';
import { isWholeList, listAsItComes } from './phone-xtream-list';
import type { ProviderTargetClient } from './provider-target-client';
import {
    dismissPassingFailureToast,
    isProviderAnswerError,
    isProviderNotAnswering,
    openPortalFailureToast,
} from './request-failure-toast';
import {
    ERROR,
    phoneApp,
    XTREAM_RESPONSE,
    XtreamCodeActions,
} from '@iptvnator/shared/interfaces';
import {
    createLogger,
    createPortalDebugErrorEvent,
    createPortalDebugRequestContext,
    createPortalDebugSuccessEvent,
    logPortalDebugEvent,
    logPortalDebugRequest,
} from '@iptvnator/portal/shared/util/logger';

export interface PwaXtreamRequest {
    userAgent?: string;
    connectionTest?: boolean;
    url: string;
    params: Record<string, string>;
    macAddress?: string;
    requestId?: string;
    sessionId?: string;
    suppressErrorLog?: boolean;
}

interface PwaXtreamResponse {
    readonly code?: string;
    readonly payload?: unknown;
    readonly status?: number;
}

interface PwaXtreamResult {
    readonly action: string;
    readonly payload: unknown;
    readonly type: typeof XTREAM_RESPONSE;
}

interface PwaErrorResult {
    readonly code?: string;
    readonly message: string;
    readonly status: number;
    readonly type: typeof ERROR;
}

interface XtreamTransport {
    http: HttpClient;
    /** `fetch` to the backend: an answer read as it comes. */
    send: (url: string, init: RequestInit) => Promise<Response>;
    proxyUrl: string;
    providerTargets: ProviderTargetClient;
    logger: ReturnType<typeof createLogger>;
    translate: Pick<TranslateService, 'instant'>;
    snackBar: Pick<LazySnackBar, 'open'>;
    errorStatus: (error: unknown) => number | undefined;
}

const silentXtreamActions = new Set<string>([
    XtreamCodeActions.GetAccountInfo,
    XtreamCodeActions.GetLiveCategories,
    XtreamCodeActions.GetVodCategories,
    XtreamCodeActions.GetSeriesCategories,
    XtreamCodeActions.GetShortEpg,
    XtreamCodeActions.GetSimpleDataTable,
    XtreamCodeActions.GetSimpleDateTable,
]);

/** Browser-only transport loads on demand, outside the Electron startup payload. */
export async function forwardPwaXtreamRequest(
    transport: XtreamTransport,
    payload: PwaXtreamRequest,
    signal?: AbortSignal
): Promise<PwaXtreamResponse | PwaXtreamResult | PwaErrorResult> {
    signal?.throwIfAborted();
    const headers = payload.macAddress
        ? { headers: { Cookie: `mac=${payload.macAddress}` } }
        : {};
    let context = createPortalDebugRequestContext({
        provider: 'xtream',
        operation: payload.params?.action ?? 'unknown',
        transport: 'pwa-http',
        request: {
            method: 'GET',
            params: payload.params,
            url: `${transport.proxyUrl}/xtream`,
        },
    });

    try {
        // Registration is shared; unsubscribing cancels this caller's wait and
        // its own GET, without aborting another reader's registration.
        const request = transport.providerTargets.request(
            payload.url,
            (targetId) => {
                signal?.throwIfAborted();
                const params = {
                    targetId,
                    ...payload.params,
                    ...(payload.userAgent?.trim()
                        ? { userAgent: payload.userAgent.trim() }
                        : {}),
                    ...(payload.connectionTest
                        ? { connectionTest: 'true' }
                        : {}),
                };
                context = createPortalDebugRequestContext({
                    provider: 'xtream',
                    operation: payload.params?.action ?? 'unknown',
                    transport: 'pwa-http',
                    request: {
                        method: 'GET',
                        params,
                        url: `${transport.proxyUrl}/xtream`,
                        ...headers,
                    },
                });
                logPortalDebugRequest(context);
                if (
                    phoneApp() &&
                    isWholeList(payload.params?.action) &&
                    !payload.macAddress &&
                    !payload.connectionTest
                )
                    return listAsItComes(
                        `${transport.proxyUrl}/xtream`,
                        params,
                        transport.send
                    ) as Observable<PwaXtreamResponse>;
                return transport.http.get<PwaXtreamResponse>(
                    `${transport.proxyUrl}/xtream`,
                    {
                        params,
                        ...headers,
                    }
                );
            }
        );
        const response = await firstValueFrom(
            signal
                ? request.pipe(takeUntil(fromEvent(signal, 'abort')))
                : request
        );
        signal?.throwIfAborted();
        if (payload.connectionTest) return response;

        let result: PwaErrorResult | PwaXtreamResult;
        if (!response.payload) {
            const action = payload.params.action;
            const normalizedMessage = getReadableXtreamErrorMessage(
                response,
                transport.translate.instant(
                    'PORTALS.REQUEST_ERRORS.XTREAM_CONNECTION'
                )
            );
            logPortalDebugEvent(createPortalDebugErrorEvent(context, response));
            result = {
                type: ERROR,
                status: response.status ?? 500,
                message: normalizedMessage,
                ...(typeof response.code === 'string'
                    ? { code: response.code }
                    : {}),
            };
            if (
                payload.suppressErrorLog === true ||
                silentXtreamActions.has(action)
            ) {
                transport.logger.debug(
                    `Background Xtream action failed (${action ?? 'unknown'}):`,
                    normalizedMessage
                );
                return result;
            }
            // 3R-TEL-BANDEAU-XTREAM-FOURNISSEUR-COUPE-F4: the PC answers a
            // provider's failure in HTTP 200, its error body as the response
            // (`web-backend-app.ts`, `normalizeProviderError`). A provider
            // that let no connection in, whose name the PC could not
            // resolve, or that ran out of time said nothing here, where the
            // desktop says « Ton fournisseur ne répond pas » — now said the
            // same. 3R-TEL-XTREAM-ERREUR-FOURNISSEUR-MUETTE-F5: a provider that
            // answered with an error status (`xtreamProviderErrorBody`) too,
            // as the desktop says it. Any other error body stays as it was
            // (no toast): the PC's refusal of an address, a 401/403.
            if (
                isProviderNotAnswering(response) ||
                isProviderAnswerError(response)
            )
                openXtreamFailureToast(transport, response, normalizedMessage);
            window.postMessage(result);
        } else {
            result = {
                type: XTREAM_RESPONSE,
                payload: response.payload,
                action: payload.params.action,
            };
            logPortalDebugEvent(
                createPortalDebugSuccessEvent(context, response)
            );
            // 3R-TEL-BANDEAU-RESTE-APRES-RETOUR-F5: the PC and its provider
            // answered — a toast that said otherwise goes now.
            dismissPassingFailureToast(transport.snackBar);
            // Its caller alone has it: posted to the window too, a whole
            // catalogue was copied at one go, for nobody.
        }
        return result;
    } catch (error: unknown) {
        // takeUntil completes without a value; retain the caller's AbortError.
        signal?.throwIfAborted();
        logPortalDebugEvent(createPortalDebugErrorEvent(context, error));
        const action = payload.params.action;
        const normalizedMessage = getReadableXtreamErrorMessage(
            error,
            transport.translate.instant(
                'PORTALS.REQUEST_ERRORS.XTREAM_CONNECTION'
            )
        );
        const result: PwaErrorResult = {
            type: ERROR,
            status: transport.errorStatus(error) ?? 500,
            message: normalizedMessage,
        };
        if (
            payload.suppressErrorLog === true ||
            silentXtreamActions.has(action)
        ) {
            transport.logger.debug(
                `Background Xtream action failed (${action ?? 'unknown'}):`,
                normalizedMessage
            );
            return result;
        }
        transport.logger.error('Xtream request error:', normalizedMessage);
        openXtreamFailureToast(transport, error, normalizedMessage);
        return result;
    }
}

/**
 * A user-triggered Xtream request's failure toast, once while the same
 * sentence shows: two of a film card's requests fail together when the PC is
 * down (request-failure-toast.ts). The sentence is the Stalker one
 * (`openPortalFailureToast`):
 * - 3R-TEL-BANDEAU-PC-INJOIGNABLE-F4: no answer at all (status 0) — the PC
 *   serving the app did not answer. Angular's « Http failure response for
 *   <its address>: 0 Unknown Error » told nothing the user can act on;
 * - 3R-TEL-BANDEAU-XTREAM-NOM-INTROUVABLE-F4: the provider did not answer,
 *   as the PC says it — also when it refuses to register an address whose
 *   name it cannot resolve, which showed « Échec de la requête Xtream : Http
 *   failure response for <the PC's address>/provider-targets: 400 Bad
 *   Request »;
 * - anything else keeps its detailed sentence. The result keeps the message
 *   for the logs and the callers.
 */
function openXtreamFailureToast(
    transport: Pick<XtreamTransport, 'snackBar' | 'translate'>,
    failure: unknown,
    normalizedMessage: string
): void {
    openPortalFailureToast(
        transport.snackBar,
        transport.translate,
        failure,
        () =>
            transport.translate.instant('PORTALS.REQUEST_ERRORS.XTREAM', {
                message: normalizedMessage,
            })
    );
}

/**
 * Says a quiet request's failure, as the request itself would have
 * (DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3): here, not in the service, which
 * the first load carries.
 */
export function sayPwaXtreamFailure(
    snackBar: XtreamTransport['snackBar'],
    translate: XtreamTransport['translate'],
    failure: unknown
): void {
    openXtreamFailureToast(
        { snackBar, translate },
        failure,
        getReadableXtreamErrorMessage(
            failure,
            translate.instant('PORTALS.REQUEST_ERRORS.XTREAM_CONNECTION')
        )
    );
}

function getReadableXtreamErrorMessage(
    error: unknown,
    fallback: string
): string {
    if (!error) {
        return fallback;
    }

    const maybeError = error as {
        message?: unknown;
        statusText?: unknown;
        error?: unknown;
    };

    if (typeof maybeError.message === 'string') {
        if (maybeError.message.includes('[object Object]')) {
            if (typeof maybeError.error === 'string') {
                return maybeError.error;
            }
            if (
                maybeError.error &&
                typeof maybeError.error === 'object' &&
                'message' in (maybeError.error as Record<string, unknown>) &&
                typeof (maybeError.error as Record<string, unknown>).message ===
                    'string'
            ) {
                return (maybeError.error as Record<string, string>).message;
            }
            return fallback;
        }
        return maybeError.message;
    }

    if (typeof maybeError.statusText === 'string') {
        return maybeError.statusText;
    }

    if (typeof error === 'string') {
        return error;
    }

    return fallback;
}
