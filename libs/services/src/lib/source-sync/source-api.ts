import {
    sourceAuthorization,
    assertSourceRequestAllowed,
    rejectSourceInstance,
    sourceVerificationRefusal,
} from './source-authorization';
import type {
    SourceServerRequest,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    sourceConnection,
    invalidateSourceVerification,
} from './source-connection';

export function sourceRequestRoute(request: SourceServerRequest): {
    path: string;
    method: string;
} {
    const id = encodeURIComponent(request.id ?? '');
    switch (request.operation) {
        case 'instance':
            return { path: '/v1/instance', method: 'GET' };
        case 'list':
            return { path: '/v1/sources', method: 'GET' };
        case 'get':
            return { path: `/v1/sources/${id}`, method: 'GET' };
        case 'create':
            return { path: `/v1/sources/${id}`, method: 'PUT' };
        case 'update':
            return { path: `/v1/sources/${id}`, method: 'PATCH' };
        case 'delete':
            return { path: `/v1/sources/${id}`, method: 'DELETE' };
        case 'clear':
            return { path: '/v1/sources', method: 'DELETE' };
        case 'history-read':
            return { path: `/v1/history/sources/${id}`, method: 'GET' };
        case 'history-apply':
            return { path: '/v1/history/operations', method: 'POST' };
        case 'favorites-context':
            return { path: `/v1/favorites/sources/${id}`, method: 'GET' };
        case 'favorites-list':
            return {
                path: `/v1/favorites/sources/${id}/items${request.cursor ? '?cursor=' + encodeURIComponent(request.cursor) : ''}`,
                method: 'GET',
            };
        case 'favorites-read':
            return { path: '/v1/favorites/read', method: 'POST' };
        case 'favorites-apply':
            return { path: '/v1/favorites/operations', method: 'POST' };
        case 'activity-context':
            return { path: `/v1/activity/sources/${id}`, method: 'GET' };
        case 'activity-list':
            return {
                path: `/v1/activity/sources/${id}/items${request.cursor ? '?cursor=' + encodeURIComponent(request.cursor) : ''}`,
                method: 'GET',
            };
        case 'activity-read':
            return { path: '/v1/activity/read', method: 'POST' };
        case 'activity-apply':
            return { path: '/v1/activity/operations', method: 'POST' };
        // C277 b1: « Retirer de ton accueil », shared with the PC.
        case 'home-hidden-read':
            return {
                path: `/v1/aurora/home-hidden?since=${encodeURIComponent(request.cursor ?? '0')}`,
                method: 'GET',
            };
        case 'home-hidden-apply':
            return { path: '/v1/aurora/home-hidden', method: 'POST' };
        // Idea 122: his lists of titles, shared with the PC.
        case 'title-lists-read':
            return {
                path: `/v1/aurora/title-lists?since=${encodeURIComponent(request.cursor ?? '0')}`,
                method: 'GET',
            };
        case 'title-lists-apply':
            return { path: '/v1/aurora/title-lists', method: 'POST' };
        case 'playing-report':
            return { path: '/v1/aurora/playing', method: 'PUT' };
        case 'playing-read':
            return { path: '/v1/aurora/playing', method: 'GET' };
        case 'film-wait':
            return {
                path: `/v1/aurora/playing/take?device=${id}`,
                method: 'GET',
            };
        case 'film-give':
            return { path: '/v1/aurora/playing/take', method: 'PUT' };
        case 'cut-report':
            return { path: '/v1/aurora/cuts', method: 'POST' };
        case 'tv-request':
            return { path: '/v1/aurora/tv/requests', method: 'POST' };
        case 'tv-answer':
            return { path: `/v1/aurora/tv/requests/${id}`, method: 'GET' };
        case 'tv-status':
            return { path: '/v1/aurora/tv/status', method: 'GET' };
    }
}

export async function requestSourceServer(
    request: SourceServerRequest
): Promise<SourceServerResponse> {
    const refusal = sourceVerificationRefusal();
    if (request.operation !== 'instance' && refusal)
        return {
            status: refusal,
            body: {
                code: refusal === 409 ? 'instance_changed' : 'access_required',
            },
        };
    const connection = sourceConnection();
    if (!connection) throw new Error('SOURCE_SYNC.OFFLINE');
    const route = sourceRequestRoute(request);
    const url = `${connection.apiUrl}${route.path}`;
    if (request.operation !== 'instance') assertSourceRequestAllowed(url);
    let discoveryRefusal: number | undefined;
    const payload =
        request.history ??
        request.homeHidden ??
        request.titleLists ??
        request.playing ??
        request.film ??
        request.cut ??
        request.tv ??
        request.favorite ??
        request.activity ??
        request.source;
    try {
        const response = await fetch(url, {
            method: route.method,
            redirect: 'error',
            signal: AbortSignal.timeout(
                ['get', 'create', 'update'].includes(request.operation)
                    ? 120000
                    : 15000
            ),
            headers: {
                ...(request.operation === 'instance'
                    ? {}
                    : sourceAuthorization(url)),
                'Content-Type': 'application/json',
                'X-IPTVnator-Instance-Id': connection.instanceId,
                ...(request.operation === 'create'
                    ? { 'If-None-Match': '*' }
                    : {}),
                ...(request.revision
                    ? {
                          [request.operation === 'list'
                              ? 'If-None-Match'
                              : 'If-Match']: request.revision,
                      }
                    : {}),
            },
            ...(payload ? { body: JSON.stringify(payload) } : {}),
        });
        // These routes are server-owned; JSON 5xx responses are outages too.
        if (response.status >= 500) throw new Error('SOURCE_SYNC.OFFLINE');
        if (response.status === 401 || response.status === 403)
            rejectSourceInstance(response.status, connection);
        else if (request.operation === 'instance' && response.status >= 400)
            rejectSourceInstance(409, connection);
        const body =
            response.status === 304 ||
            (response.status === 404 && request.operation === 'instance')
                ? undefined
                : await response.json().catch((error) => {
                      if (request.operation === 'instance') {
                          const { status } = response;
                          discoveryRefusal =
                              status === 401 || status === 403 ? status : 409;
                          if (status < 400)
                              rejectSourceInstance(
                                  discoveryRefusal,
                                  connection
                              );
                      }
                      throw error;
                  });
        if (
            request.operation !== 'instance' &&
            response.status === 409 &&
            body?.code === 'instance_changed'
        )
            rejectSourceInstance(409, connection);
        return {
            status: response.status,
            etag: response.headers.get('etag') ?? undefined,
            ...(response.status === 304 ? {} : { body }),
        };
    } catch {
        // An anonymous probe reports only a refusal from its own response.
        const refusal =
            request.operation === 'instance'
                ? discoveryRefusal
                : sourceVerificationRefusal();
        if (refusal && sourceConnection() === connection)
            return { status: refusal };
        // Covers direct import callers as well as SourceSyncService mutations.
        // Not the request a phone keeps open while its film does (idea 174):
        // it fails each time the phone sleeps, and would undo the check the
        // page makes as it wakes — « offline » for 15 s. The next request
        // says whether the server is there, as before.
        if (request.operation !== 'film-wait') invalidateSourceVerification();
        throw new Error('SOURCE_SYNC.OFFLINE');
    }
}
