import { Injectable } from '@angular/core';
import type {
    StreamProbeHeaders,
    StreamProbeOptions,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import { redactSensitiveData } from '@iptvnator/shared/logging';

/**
 * On-demand stream reachability checks via the Electron main process.
 *
 * The renderer cannot do this itself: a browser request to an arbitrary IPTV
 * host is CORS-blocked, and `no-cors` returns an opaque response in which 200,
 * 403 and 404 are indistinguishable. So in the PWA `isAvailable` is false and
 * every source stays honestly "unchecked" rather than being guessed at.
 *
 * Probing is explicitly user-triggered — this is not a background pinger.
 */

/** Results older than this are re-fetched; a stream can die at any moment. */
const CACHE_TTL_MS = 30_000;

/**
 * How long a stream a probe opened is remembered (`openedWithin`): longer than
 * any provider's grace the readers ask for (six minutes, the account's
 * `RELEASED_STREAM_GRACE_MS`), each reader asking its own window.
 */
const OPENED_KEPT_MS = 15 * 60_000;
/** At most this many, the oldest dropped: a long sweep never grows it unbounded. */
const MAX_OPENED = 1000;

/** Names each probe its caller may cut, for the main process. */
let cuttableProbes = 0;

interface CacheEntry {
    result: VodSourceProbeResult;
    storedAt: number;
}

@Injectable({ providedIn: 'root' })
export class StreamProbeService {
    private readonly cache = new Map<string, CacheEntry>();
    /** Deduplicates concurrent probes of the same URL into one request. */
    private readonly inFlight = new Map<
        string,
        Promise<VodSourceProbeResult>
    >();
    /** The streams a GET opened, oldest first (`openedWithin`). */
    private opened: { readonly url: string; readonly at: number }[] = [];

    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.probeStreamUrl === 'function'
        );
    }

    /**
     * The key an answer is stored under.
     *
     * Not the URL alone: the same stream URL can be shared by two playlists
     * that require different headers, and one of them answering 403 says
     * nothing about the other. Reusing that result would state a source is
     * dead without ever having asked it.
     */
    private cacheKey(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions
    ): string {
        return [
            url,
            method,
            headers?.userAgent ?? '',
            headers?.referer ?? '',
            headers?.origin ?? '',
            // An answer without the body check cannot say « empty ».
            options?.detectEmptyBody ? 'body' : '',
            // C361 a: a caller that waits 10 s never joins a 25 s probe.
            typeof options?.waitMs === 'number' ? String(options.waitMs) : '',
        ].join('\u0000');
    }

    /** A cached result for this exact request, if one is still fresh. */
    peek(
        url: string,
        method: 'GET' | 'HEAD' = 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions
    ): VodSourceProbeResult | null {
        const entry = this.cache.get(
            this.cacheKey(url, method, headers, options)
        );
        if (!entry || Date.now() - entry.storedAt > CACHE_TTL_MS) {
            return null;
        }
        return entry.result;
    }

    /**
     * @param headers what the owning playlist plays this stream with. A panel
     * that requires them answers 401/403 without them, and a source that plays
     * fine must never be reported as dead.
     * @param options `detectEmptyBody` (C72 A) waits for the first byte;
     * `waitMs` (C361 a) how long the provider may take, 10 s without it.
     * @param signal 3R-T1, add (4): aborted, the probe is cut in the main
     * process at once — the account's place freed — and answers « unknown »,
     * kept nowhere. Such a probe runs on its own: cut, it answers nobody else.
     */
    async probe(
        url: string,
        method: 'GET' | 'HEAD' = 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions,
        signal?: AbortSignal
    ): Promise<VodSourceProbeResult> {
        if (!this.isAvailable || !url || signal?.aborted) {
            // Not "offline" — we are simply unable to find out.
            return { status: 'unknown' };
        }

        const key = this.cacheKey(url, method, headers, options);
        const cached = this.peek(url, method, headers, options);
        if (cached) {
            return cached;
        }

        const pending = this.inFlight.get(key);
        if (pending) {
            return pending;
        }
        if (signal) {
            return this.runProbe(url, method, headers, options, signal);
        }

        const request = this.runProbe(url, method, headers, options).finally(
            () => {
                this.inFlight.delete(key);
            }
        );
        this.inFlight.set(key, request);
        return request;
    }

    /** Drops cached results, e.g. after a playlist refresh changed the URLs. */
    invalidate(): void {
        this.cache.clear();
    }

    /**
     * The stream addresses this app's probes opened less than `withinMs`
     * before `nowMs`, one per probe (R4-compte-plein-faux, 30 Nov 2026). A GET
     * the provider answered opened the stream for a moment, and a provider
     * still counts a stream a while after it closes (30 s to ~5 min on Hugo's,
     * a single place): the « Compte plein » check must not take the ⚠'s
     * background probe for someone else's. A HEAD, a refusal or no answer
     * opened nothing and is not kept; a cached answer asked nobody.
     */
    openedWithin(withinMs: number, nowMs: number): string[] {
        return this.opened
            .filter((stream) => nowMs - stream.at < withinMs)
            .map((stream) => stream.url);
    }

    private noteOpened(url: string): void {
        const now = Date.now();
        this.opened = this.opened.filter(
            (stream) => now - stream.at < OPENED_KEPT_MS
        );
        this.opened.push({ url, at: now });
        if (this.opened.length > MAX_OPENED)
            this.opened.splice(0, this.opened.length - MAX_OPENED);
    }

    private async runProbe(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions,
        signal?: AbortSignal
    ): Promise<VodSourceProbeResult> {
        let result: VodSourceProbeResult;
        // The method of the request that gave the answer (a HEAD may retry).
        let answeredBy = method;
        const probeId = signal ? `probe-${++cuttableProbes}` : undefined;
        const cut = () =>
            void window.electron
                .cancelStreamProbe?.(probeId ?? '')
                ?.catch(() => undefined);
        signal?.addEventListener('abort', cut, { once: true });
        // Without an option, the bridge is asked exactly as before.
        const asksMore =
            options?.detectEmptyBody === true ||
            typeof options?.waitMs === 'number';
        const ask = (asked: 'GET' | 'HEAD') =>
            probeId
                ? window.electron.probeStreamUrl(url, asked, headers, {
                      ...options,
                      probeId,
                  })
                : asksMore
                  ? window.electron.probeStreamUrl(url, asked, headers, options)
                  : window.electron.probeStreamUrl(url, asked, headers);

        try {
            let response = await ask(method);

            // Plenty of stream servers reject HEAD outright yet serve the media
            // happily over GET. Reporting those as unavailable would be a
            // confident lie, so retry once with the ranged GET the main process
            // already supports.
            if (
                method === 'HEAD' &&
                refusesHeadRequests(response.status) &&
                !signal?.aborted
            ) {
                answeredBy = 'GET';
                response = await ask('GET');
            }

            result = {
                status: toProbeStatus(response.status),
                httpStatus: response.status,
                latencyMs: response.latencyMs,
                probedAt: new Date().toISOString(),
                // Only a ranged GET can tell: absent stays « don't know ».
                ...(typeof response.emptyBody === 'boolean'
                    ? { emptyBody: response.emptyBody }
                    : {}),
            };
        } catch (error) {
            // The probed URL is a stream URL, and Xtream builds those out
            // of the username and password — never log one raw.
            console.warn('Stream probe failed:', redactSensitiveData(error));
            result = { status: 'unknown' };
        }
        signal?.removeEventListener('abort', cut);
        // Cut: whatever came back says nothing, and is kept nowhere.
        if (signal?.aborted) return { status: 'unknown' };

        // A GET the provider answered opened the stream (`openedWithin`).
        if (answeredBy === 'GET' && result.status === 'ok') {
            this.noteOpened(url);
        }

        // Only cache answers. An 'unknown' is a failure to measure, and
        // caching it would keep a perfectly good source looking unverified
        // for the whole TTL.
        if (result.status !== 'unknown') {
            this.cache.set(this.cacheKey(url, method, headers, options), {
                result,
                storedAt: Date.now(),
            });
        }

        return result;
    }
}

/**
 * Map an HTTP status onto a verdict.
 *
 * Status 0 means no response was obtained at all — a timeout, or a URL the
 * redirect-safety policy refused. That is NOT evidence the source is dead, so
 * it maps to 'unknown' and the UI keeps offering a check.
 */
/**
 * Statuses that may mean "not this method" rather than "not this resource".
 *
 * 405/501 say so outright. 403 and 400 are the ones a WAF or a stream server
 * returns for a HEAD it does not expect while serving the same URL over GET
 * perfectly well — and calling that source unavailable is a confident lie that
 * also ranks it below worse ones. The retry is bounded (one ranged GET), so
 * being generous here costs a request, while being strict costs a working
 * source.
 */
function refusesHeadRequests(httpStatus: number): boolean {
    return (
        httpStatus === 400 ||
        httpStatus === 403 ||
        httpStatus === 405 ||
        httpStatus === 501
    );
}

function toProbeStatus(httpStatus: number): VodSourceProbeResult['status'] {
    if (httpStatus === 0) {
        return 'unknown';
    }
    if (httpStatus >= 200 && httpStatus < 400) {
        return 'ok';
    }
    return 'fail';
}
