/**
 * Stream reachability probe.
 *
 * A cheap "is this URL alive" check that runs in the main process because the
 * renderer cannot do it: a browser request to an arbitrary IPTV host is
 * CORS-blocked, and `no-cors` yields an opaque response where 200, 403 and 404
 * are indistinguishable. Electron does not escape this either — `webSecurity`
 * stays on — so the honest answer has to come from Node.
 *
 * Originally inline in `xtream.events.ts` for catchup URL checks; extracted so
 * VOD multi-source can reuse it, and so that file stays inside its line budget.
 */

import axios, { AxiosRequestConfig } from 'axios';
import { ipcMain } from 'electron';
import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces';
import { UnsafeUrlError } from './url-safety';
import { requestWithValidatedRedirects } from '../util/validated-axios';

const PROBE_TIMEOUT_MS = 10000;
/** The longest wait a caller may ask (`waitMs`), never more. */
const PROBE_TIMEOUT_MAX_MS = 30000;
const PROBE_TIMEOUT_MIN_MS = 1000;

/**
 * C361 a (Hugo, 5 Dec 2026 at 02:48: « C361A »): the ⚠'s probe waits 25 s —
 * on Hugo's provider some dead channels answer « 200 » only after 20.5 s,
 * then end without a byte; at 10 s they were never marked. Any other probe,
 * or a wait that is not a number, keeps 10 s; a wait is held within 1-30 s.
 */
export function probeTimeoutMs(waitMs: unknown): number {
    if (typeof waitMs !== 'number' || !Number.isFinite(waitMs))
        return PROBE_TIMEOUT_MS;
    return Math.min(
        PROBE_TIMEOUT_MAX_MS,
        Math.max(PROBE_TIMEOUT_MIN_MS, Math.round(waitMs))
    );
}

export interface StreamProbePayload {
    url: string;
    method?: 'GET' | 'HEAD';
    /**
     * The headers the playlist would actually play this stream with.
     *
     * A panel that requires its configured User-Agent, Referer or Origin
     * answers 401/403 to a request without them — and reporting that as a
     * dead source would be a lie about a stream that plays fine. Probing the
     * way playback requests is the only honest check.
     */
    userAgent?: string | null;
    referer?: string | null;
    origin?: string | null;
    /**
     * Read the first chunk of a 2xx ranged GET to tell an empty body (C72 A).
     * Off by default: the other callers keep their answer at the headers.
     */
    detectEmptyBody?: boolean;
    /**
     * 3R-T1, add (4): a probe its caller may cut (`STREAM_PROBE_CANCEL`) — the
     * ⚠'s background probe, cut as soon as a playback starts, so the
     * account's single place is never held by a probe when Hugo clicks.
     */
    probeId?: string;
    /** C361 a: how long the provider may take to answer (`probeTimeoutMs`). */
    waitMs?: number;
}

export interface StreamProbeResponse {
    /**
     * The HTTP status, or 0 when no response was obtained at all.
     *
     * 0 is NOT "offline" — it also covers a timeout and a URL rejected by the
     * redirect-safety policy. Callers must render it as "could not check",
     * never as a dead source.
     */
    status: number;
    url: string;
    /** Round-trip time; present whenever the request completed either way. */
    latencyMs?: number;
    error?: string;
    /**
     * A ranged GET answered 2xx: whether its body ended before a single byte
     * (Aurora's « muet », C72 A) — or before a byte of media: a short HTML
     * page in its place (`MEDIA_PROBE_BYTES`). Absent for HEAD, a refusal, or
     * a body that neither sent nor ended in time — those say nothing.
     */
    emptyBody?: boolean;
    /**
     * Set only with status 0: the server never let a connection in — it
     * refused it, or no route or name led to it ({@link NEVER_CONNECTED}).
     * A timeout is not this (a slow server takes connections too).
     */
    unreachable?: true;
}

/**
 * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le meme
 * probleme sur pc quand je fais juste reprendre »): his provider refused
 * every connection that night (ECONNREFUSED, probed at 03:00 and 03:05), and
 * the player said « conteneur ». The codes that can only come before any
 * connection exists — what `HOST_LEVEL_FAILURE_CODES` holds, without its two
 * timeouts (`ECONNABORTED`, `ETIMEDOUT`: a slow server that accepted the
 * connection gives them too).
 */
const NEVER_CONNECTED: ReadonlySet<string> = new Set([
    'ECONNREFUSED',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'EAI_AGAIN',
]);

/** How long a 2xx body may stay silent before emptiness is left unknown. */
const EMPTY_BODY_WAIT_MS = 5000;

type ProbeBody = {
    on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    once?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    destroy?: () => void;
};

/**
 * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24): back at 03:59,
 * Hugo's provider answered every film and episode « 200 », text/html, with
 * the 17 bytes « FAILED TO CONNECT » (lecteur-mkv/corps-0413.txt) — its own
 * page, never a video: the player said « ce fichier n'a pas pu être ouvert ».
 * A whole HTML body shorter than the ranged GET asked for is that page: no
 * picture or sound, like a body with no byte (« muet »). A stream labelled
 * text/html by a careless server sends the 4096 bytes asked, and stays one.
 */
const MEDIA_PROBE_BYTES = 4096;

function isHtml(contentType: unknown): boolean {
    return /^\s*text\/html\b/i.test(String(contentType ?? ''));
}

/** The probes in flight a caller may still cut, by their id. */
const cuttable = new Map<string, AbortController>();

/** Cuts a probe in flight; one already over, or unknown, is left alone. */
export function cancelStreamProbe(probeId: string): void {
    cuttable.get(probeId)?.abort();
}

/**
 * The first chunk says « not empty », the end before it says « empty ». An
 * HTML body is read to its end instead (`MEDIA_PROBE_BYTES` at most): ended
 * shorter, it is the provider's page in the video's place — no media.
 */
function bodyIsEmpty(
    body: ProbeBody | undefined,
    contentLength: unknown,
    signal?: AbortSignal,
    contentType?: unknown
): Promise<boolean | undefined> {
    if (String(contentLength ?? '').trim() === '0') {
        return Promise.resolve(true);
    }
    const page = isHtml(contentType);
    const listen = page ? body?.on : body?.once;
    if (typeof listen !== 'function' || signal?.aborted) {
        return Promise.resolve(undefined);
    }
    return new Promise((resolve) => {
        let settled = false;
        const settle = (value: boolean | undefined) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', cut);
            resolve(value);
        };
        // Cut while waiting for the first byte: nothing is said.
        const cut = () => settle(undefined);
        const timer = setTimeout(() => settle(undefined), EMPTY_BODY_WAIT_MS);
        signal?.addEventListener('abort', cut, { once: true });
        let read = 0;
        listen.call(body, 'data', (chunk: unknown) => {
            if (!page) return settle(false);
            read += (chunk as { length?: number } | null)?.length ?? 0;
            if (read >= MEDIA_PROBE_BYTES) settle(false);
        });
        body?.once?.('end', () =>
            settle(page ? read < MEDIA_PROBE_BYTES : true)
        );
        body?.once?.('error', () => settle(undefined));
    });
}

export async function runStreamProbe(
    payload: StreamProbePayload
): Promise<StreamProbeResponse> {
    const method = payload.method ?? 'HEAD';
    const probeId = payload.probeId;
    const cut = probeId ? new AbortController() : undefined;
    if (probeId && cut) cuttable.set(probeId, cut);
    try {
        const response = await probeOnce(payload, method, cut?.signal);
        // Cut: no verdict at all — never a « 200 » from a stream let go.
        return cut?.signal.aborted
            ? { status: 0, url: payload.url, error: 'cancelled' }
            : response;
    } finally {
        if (probeId && cuttable.get(probeId) === cut) cuttable.delete(probeId);
    }
}

async function probeOnce(
    payload: StreamProbePayload,
    method: 'GET' | 'HEAD',
    signal: AbortSignal | undefined
): Promise<StreamProbeResponse> {
    const config: AxiosRequestConfig = {
        method,
        url: payload.url,
        headers: {
            // The playlist's own User-Agent wins when it has one: the default
            // below is a guess that merely gets past most WAFs, while that
            // one is what the server was configured to expect.
            'User-Agent': payload.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
            ...(payload.referer?.trim()
                ? { Referer: payload.referer.trim() }
                : {}),
            ...(payload.origin?.trim()
                ? { Origin: payload.origin.trim() }
                : {}),
            // Some servers reject a bare HEAD but answer a tiny ranged GET.
            ...(method === 'GET'
                ? { Range: `bytes=0-${MEDIA_PROBE_BYTES - 1}` }
                : {}),
        },
        timeout: probeTimeoutMs(payload.waitMs),
        responseType: method === 'GET' ? 'stream' : undefined,
        validateStatus: () => true,
        ...(signal ? { signal } : {}),
    };

    // Monotonic: a wall-clock change mid-probe must not yield a negative latency.
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);

    try {
        const response = await requestWithValidatedRedirects(
            payload.url,
            config,
            {
                allowPrivateNetworkRedirects: false,
                allowPrivateNetworks: true,
                pinAllowedPrivateNetworkHosts: true,
            }
        );
        // A ranged GET opens a stream: read at most its first chunk (is
        // anything there?), then release it.
        // The latency ranks sources: it stays the answer's, not the body's.
        const latencyMs = elapsed();
        const responseBody = response.data as ProbeBody | undefined;
        const readBody =
            payload.detectEmptyBody === true &&
            method === 'GET' &&
            response.status >= 200 &&
            response.status < 300;
        const headers = response.headers as Record<string, unknown> | undefined;
        const emptyBody = readBody
            ? await bodyIsEmpty(
                  responseBody,
                  headers?.['content-length'],
                  signal,
                  headers?.['content-type']
              )
            : undefined;
        responseBody?.destroy?.();
        return {
            status: response.status,
            url: response.config?.url ?? payload.url,
            latencyMs,
            ...(emptyBody === undefined ? {} : { emptyBody }),
        };
    } catch (error) {
        // A refusal still answers the question "is anything there".
        if (axios.isAxiosError(error) && error.response) {
            return {
                status: error.response.status,
                url: payload.url,
                latencyMs: elapsed(),
            };
        }

        if (error instanceof UnsafeUrlError) {
            return {
                status: 0,
                url: payload.url,
                error: error.message,
                // Its host never resolved — no network on this PC (Hugo's
                // case: « coupe le Wi-Fi »), or a name gone: no connection.
                ...(error.code && NEVER_CONNECTED.has(error.code)
                    ? { unreachable: true as const }
                    : {}),
            };
        }

        const code = (error as { code?: unknown } | null)?.code;
        return {
            status: 0,
            url: payload.url,
            ...(typeof code === 'string' && NEVER_CONNECTED.has(code)
                ? { unreachable: true as const }
                : {}),
        };
    }
}

export function registerStreamProbeHandlers(): void {
    ipcMain.handle(
        'STREAM_PROBE_URL',
        async (_event, payload: StreamProbePayload) => runStreamProbe(payload)
    );

    ipcMain.handle('STREAM_PROBE_CANCEL', async (_event, probeId: unknown) => {
        if (typeof probeId === 'string') cancelStreamProbe(probeId);
    });

    // Retained for the Xtream catchup variant probe, which predates this
    // module and whose renderer call site still uses the old channel.
    ipcMain.handle(
        'XTREAM_PROBE_URL',
        async (_event, payload: StreamProbePayload) => runStreamProbe(payload)
    );
}
