import { sourceRequestRoute } from '@iptvnator/services/source-sync';
import { verifySourceInstance } from '@iptvnator/services/source-sync/authorization';
import {
    SOURCE_SYNC_CAPABILITY,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';

type Operation = SourceServerRequest['operation'];
type Answer = (request: SourceServerRequest) => Promise<SourceServerResponse>;

/** The field of the request each operation's body was written from. */
const BODY_FIELDS: Record<Operation, keyof SourceServerRequest | null> = {
    instance: null,
    list: null,
    get: null,
    create: 'source',
    update: 'source',
    delete: null,
    clear: null,
    'activity-context': null,
    'activity-list': null,
    'activity-read': 'activity',
    'activity-apply': 'activity',
    'history-read': null,
    'history-apply': 'history',
    'favorites-context': null,
    'favorites-list': null,
    'favorites-read': 'favorite',
    'favorites-apply': 'favorite',
    'home-hidden-read': null,
    'home-hidden-apply': 'homeHidden',
    'title-lists-read': null,
    'title-lists-apply': 'titleLists',
    'playing-report': 'playing',
    'playing-read': null,
    'film-wait': null,
    'film-give': 'film',
    'cut-report': 'cut',
    'tv-request': 'tv',
    'tv-answer': null,
    'tv-status': null,
};
const ID = 'ID';

/** The id in `path`, '' when the route has none, null when it is another route. */
function idIn(path: string, route: string): string | null {
    const [before, after] = route.split(ID);
    if (after === undefined) return path === route ? '' : null;
    if (!path.startsWith(before) || !path.endsWith(after)) return null;
    const id = path.slice(before.length, path.length - after.length);
    return id && !id.includes('/') ? decodeURIComponent(id) : null;
}

/** The request a call to the server was made from: `sourceRequestRoute` undone. */
function toRequest(url: string, init: RequestInit = {}): SourceServerRequest {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.slice(pathname.indexOf('/v1/'));
    for (const operation of Object.keys(BODY_FIELDS) as Operation[]) {
        const route = sourceRequestRoute({ operation, id: ID });
        const id = idIn(path, route.path.split('?')[0]);
        if (route.method !== (init.method ?? 'GET') || id === null) continue;
        const field = BODY_FIELDS[operation];
        const body = init.body ? JSON.parse(String(init.body)) : undefined;
        const headers = new Headers(init.headers);
        const cursor = searchParams.get('cursor') ?? searchParams.get('since');
        const revision =
            headers.get('if-match') ??
            (operation === 'list' ? headers.get('if-none-match') : null);
        return {
            operation,
            ...(id ? { id } : {}),
            ...(cursor ? { cursor } : {}),
            ...(revision ? { revision } : {}),
            ...(field && body ? { [field]: body } : {}),
        };
    }
    throw new Error(`No server route for ${init.method ?? 'GET'} ${url}`);
}

/**
 * The server a phone talks to, for the tests: `fetch` hands each call to
 * `answer` as the request it was made from, and its answer goes back as JSON.
 * A refused promise is a server that cannot be reached. The test gives the
 * real `fetch` back itself.
 */
export function answerSourceServer(answer: Answer): void {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
        const { status, etag, body } = await answer(toRequest(url, init));
        return {
            ok: status >= 200 && status < 300,
            status,
            headers: new Headers(etag ? { etag } : {}),
            json: async () => JSON.parse(JSON.stringify(body ?? {})),
        };
    }) as unknown as typeof fetch;
}

/**
 * The server is checked, as the source refresh does it: nothing else is asked
 * of it before, nor after an outage until the next check.
 */
export function checkSourceServer(instanceId: string): void {
    verifySourceInstance({
        service: 'iptvnator',
        apiVersion: 1,
        storage: 'server',
        instanceId,
        capabilities: [SOURCE_SYNC_CAPABILITY],
    });
}
