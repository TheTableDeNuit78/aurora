import { isTmdbTransferKey } from '@iptvnator/shared/interfaces';
import {
    Router,
    type Express,
    type RequestHandler,
    type Response,
} from 'express';
import { TMDB_UPSTREAM, isTmdbProxyPath } from './tmdb-proxy-paths';

/** TMDB answers in well under a second; past 8 s the phone hears 502. */
export const TMDB_PROXY_TIMEOUT_MS = 8_000;
/** A whole filmography stays under 1 MB. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_QUERY_LENGTH = 2048;

type TmdbFetch = (url: string, init: RequestInit) => ReturnType<typeof fetch>;
type TmdbResponse = Awaited<ReturnType<typeof fetch>>;

export interface TmdbProxyOptions {
    /** The PC's TMDB key while it has one and TMDB is on there, else null. */
    readonly tmdbKey: () => string | null;
    /** The outgoing call; a fake in tests. */
    readonly fetch?: TmdbFetch;
    readonly timeoutMs?: number;
}

/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 Dec 2026 at 02:50 and 02:59: « au
 * téléphone, la fiche acteur passe par le TMDB du PC, la clé reste au PC »).
 * The phone asks its PC's server; the server adds the PC's key and asks
 * TMDB. Only GET, only the paths the app uses, TMDB's host fixed; the key
 * never reaches an answer, a log or an error.
 */
export function createTmdbProxyRouter(options: TmdbProxyOptions): Router {
    const router = Router();
    const outgoing: TmdbFetch =
        options.fetch ?? ((url, init) => fetch(url, init));
    const timeoutMs = options.timeoutMs ?? TMDB_PROXY_TIMEOUT_MS;
    const currentKey = () => {
        const key = options.tmdbKey();
        return isTmdbTransferKey(key) ? key : null;
    };

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.method === 'GET') return next();
        res.set('Allow', 'GET');
        fail(res, 405, 'method_not_allowed');
    });
    router.get('/status', (_req, res) => {
        res.json({ available: currentKey() !== null });
    });
    router.use('/3', async (req, res) => {
        if (!isTmdbProxyPath(req.path)) return fail(res, 404, 'not_found');
        const key = currentKey();
        if (!key) return fail(res, 503, 'tmdb_unavailable');
        const url = upstreamUrl(req.path, req.url, key);
        if (!url) return fail(res, 414, 'query_too_long');
        // v4 read access tokens are JWTs sent as a Bearer header; v3 keys
        // travel as the api_key query param (as `TmdbApiClient` does).
        const bearer = key.startsWith('eyJ');
        let response: TmdbResponse;
        let body: string | null;
        try {
            response = await outgoing(url, {
                headers: {
                    accept: 'application/json',
                    ...(bearer ? { authorization: `Bearer ${key}` } : {}),
                },
                redirect: 'error',
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (!response.ok) {
                void response.body?.cancel().catch(() => undefined);
                const retryAfter = response.headers.get('retry-after');
                if (retryAfter && /^\d{1,6}$/.test(retryAfter))
                    res.set('Retry-After', retryAfter);
                return fail(res, response.status, 'tmdb_error');
            }
            body = await readBounded(response);
        } catch {
            return fail(res, 502, 'tmdb_unreachable');
        }
        if (body === null || body.includes(key))
            return fail(res, 502, 'tmdb_error');
        res.status(response.status).type('application/json').send(body);
    });
    router.use((_req, res) => fail(res, 404, 'not_found'));
    return router;
}

/** Under the access guard when the server has one (mounted after it). */
export function mountTmdbProxy(
    app: Express,
    corsMiddleware: RequestHandler,
    options: TmdbProxyOptions
): void {
    app.use('/tmdb', corsMiddleware, createTmdbProxyRouter(options));
}

/**
 * The fixed host, the checked path, then the request's own parameters as
 * plain values (its `api_key` dropped), then the PC's key.
 */
export function upstreamUrl(
    path: string,
    requestUrl: string,
    key: string
): string | null {
    const mark = requestUrl.indexOf('?');
    const query = mark < 0 ? '' : requestUrl.slice(mark + 1);
    if (query.length > MAX_QUERY_LENGTH) return null;
    const url = new URL(`${TMDB_UPSTREAM}${path}`);
    new URLSearchParams(query).forEach((value, name) => {
        if (name.toLowerCase() !== 'api_key')
            url.searchParams.append(name, value);
    });
    if (!key.startsWith('eyJ')) url.searchParams.set('api_key', key);
    return url.toString();
}

async function readBounded(response: TmdbResponse): Promise<string | null> {
    if (Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
        void response.body?.cancel().catch(() => undefined);
        return null;
    }
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) {
            void reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
}

function fail(res: Response, status: number, code: string): void {
    res.status(status).json({ status, code });
}
