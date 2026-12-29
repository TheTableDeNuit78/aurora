import { Injectable, signal } from '@angular/core';
import {
    phoneApp,
    type StreamProbeHeaders,
    type StreamProbeOptions,
    type VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import { redactSensitiveData } from '@iptvnator/shared/logging';
import {
    hostedStreamProbeBridge,
    type HostedStreamProbeBridge,
} from './hosted-stream-probe-bridge';

/**
 * On-demand stream reachability checks via the Electron main process.
 *
 * The renderer cannot do this itself: a browser request to an arbitrary IPTV
 * host is CORS-blocked, and `no-cors` returns an opaque response in which 200,
 * 403 and 404 are indistinguishable. So in the PWA `isAvailable` is false and
 * every source stays honestly "unchecked" rather than being guessed at — save
 * what the player asks after a failure on the phone, which the phone app
 * (4.29), or its PC (C510 B), answers (`probeOnDemand`).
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
/** At most this many, the oldest dropped: the list never grows unbounded. */
const MAX_OPENED = 1000;

/**
 * How long a server that let no connection in stays « unreachable » without
 * a newer probe: the player's message is about now, not about last night.
 */
const UNREACHABLE_KEPT_MS = 2 * 60_000;

/** At most this many addresses' last answers (`lastAnswer`), the oldest dropped. */
const MAX_ANSWERS = 200;
/** At most this many addresses a reader asked about, the oldest dropped. */
const MAX_ASKED = 50;

/** What the last probe of an address heard (`StreamProbeService.lastAnswer`). */
export interface StreamProbeAnswer {
    /** The server's HTTP status; 0 when nothing answered. */
    readonly httpStatus: number;
    /** A ranged GET's verdict on the body: absent when it could not tell. */
    readonly emptyBody?: boolean;
    /** No connection let in at all. */
    readonly unreachable?: true;
    /** When it was heard (`Date.now()`). */
    readonly at: number;
}

/**
 * What {@link OpenWhenFree} gives back: the stream's answer, or why it was not
 * opened — a place of its account is `taken`, or the account did not say.
 */
export type OpenedWhenFree<T> =
    { readonly answer: T } | { readonly refused: 'taken' | 'unsaid' };

/**
 * Runs `open`, which opens a stream for a moment, only while its account has
 * nothing else open (DEFAUT-VERIFIER-VERSIONS-PREND-LA-PLACE-F1).
 */
export type OpenWhenFree = <T>(
    open: () => Promise<T>
) => Promise<OpenedWhenFree<T>>;

/** The server part of an address (never its path: it holds the account). */
function serverOf(url: string | undefined): string | null {
    if (!url) return null;
    try {
        const origin = new URL(url).origin;
        return origin === 'null' ? null : origin;
    } catch {
        return null;
    }
}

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
    private readonly openedCount = signal(0);
    /** Changes each time a GET opens a stream (C407 D: the PC tells its phone). */
    readonly streamsOpened = this.openedCount.asReadonly();
    /** Servers whose last probe found no way in, with when (`isUnreachable`). */
    private readonly unreachableSince = signal<ReadonlyMap<string, number>>(
        new Map()
    );
    /** Each address's last answer, oldest first (`lastAnswer`). */
    private readonly answers = new Map<string, StreamProbeAnswer>();
    /** The addresses a reader asked about: only their answers wake it. */
    private readonly asked = new Set<string>();
    private readonly answersHeard = signal(0);

    /**
     * The PC's own probe, or the phone app's (4.34, over 4.29): the app asks
     * the provider itself, so « Vérifier » works there without a PC. A phone's
     * browser linked to its PC keeps only {@link onDemandAvailable}.
     */
    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            (typeof window.electron?.probeStreamUrl === 'function' ||
                (phoneApp() !== null && hostedStreamProbeBridge() !== null))
        );
    }

    /**
     * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): whether
     * {@link probeOnDemand} can ask — on the PC by its own probe, on the phone
     * by the phone app, or its PC through the server it came from
     * (`hostedStreamProbeBridge`).
     * Only for what the player says after a failure: « Ton fournisseur ne
     * répond pas », and the server's answer in the copied diagnostic. The
     * other sources of a film keep {@link isAvailable}: a phone's browser
     * never asks its PC about them.
     */
    get onDemandAvailable(): boolean {
        return this.isAvailable || hostedStreamProbeBridge() !== null;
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
     * @param options `detectEmptyBody` (C72 A) waits for the first byte.
     * @param whenFree asked before the GET that follows a refused HEAD: it
     * opens the stream, which takes a place of the account.
     */
    async probe(
        url: string,
        method: 'GET' | 'HEAD' = 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions,
        whenFree?: OpenWhenFree
    ): Promise<VodSourceProbeResult> {
        if (!this.isAvailable || !url) {
            // Not "offline" — we are simply unable to find out.
            return { status: 'unknown' };
        }
        // Null on the PC, whose probe is `window.electron`'s.
        const bridge = hostedStreamProbeBridge() ?? undefined;
        return this.askOnce(url, method, headers, options, bridge, whenFree);
    }

    /**
     * {@link probe}, for what {@link onDemandAvailable} names: the PC's own
     * probe on the PC; on the phone, the app's or its PC's — with the
     * same cache, the same facts kept (`isUnreachable`, `lastAnswer`,
     * `openedWithin`: it opened the stream on this very account). The
     * probe ends within its own wait (10 s).
     */
    async probeOnDemand(
        url: string,
        method: 'GET' | 'HEAD' = 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions
    ): Promise<VodSourceProbeResult> {
        if (this.isAvailable) return this.probe(url, method, headers, options);
        const bridge = hostedStreamProbeBridge();
        if (!bridge || !url) return { status: 'unknown' };
        return this.askOnce(url, method, headers, options, bridge);
    }

    /** A fresh cached answer, the same probe already asked, or a new one. */
    private askOnce(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions,
        bridge?: HostedStreamProbeBridge,
        whenFree?: OpenWhenFree
    ): Promise<VodSourceProbeResult> {
        const key = this.cacheKey(url, method, headers, options);
        const cached = this.peek(url, method, headers, options);
        if (cached) {
            return Promise.resolve(cached);
        }

        const pending = this.inFlight.get(key);
        if (pending) {
            return pending;
        }
        const request = this.runProbe(
            url,
            method,
            headers,
            options,
            bridge,
            whenFree
        ).finally(() => {
            this.inFlight.delete(key);
        });
        this.inFlight.set(key, request);
        return request;
    }

    /**
     * The stream addresses this app's probes opened less than `withinMs`
     * before `nowMs`, one per probe (R4-compte-plein-faux, 30 Nov 2026). A GET
     * the provider answered opened the stream for a moment, and a provider
     * still counts a stream a while after it closes (30 s to ~5 min on Hugo's,
     * a single place): the « Compte plein » check must not take the app's own
     * probe for someone else's. A HEAD, a refusal or no answer
     * opened nothing and is not kept; a cached answer asked nobody.
     */
    openedWithin(withinMs: number, nowMs: number): string[] {
        return this.openedSince(withinMs, nowMs).map((stream) => stream.url);
    }

    /**
     * {@link openedWithin} with when each opened (C407 D: the PC tells its
     * phone, whose « Compte plein » counts them as Hugo's own).
     */
    openedSince(
        withinMs: number,
        nowMs: number
    ): { readonly url: string; readonly at: number }[] {
        return this.opened.filter((stream) => nowMs - stream.at < withinMs);
    }

    /**
     * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le
     * meme probleme sur pc quand je fais juste reprendre »): his provider
     * refused every connection that night, and the player blamed the file's
     * container. Whether the last probe of this address's server, less than
     * two minutes before `nowMs`, found it letting no connection in — and no
     * answer from it came since. A signal: the player's message follows.
     */
    isUnreachable(url: string | undefined, nowMs = Date.now()): boolean {
        const server = serverOf(url);
        if (!server) return false;
        const since = this.unreachableSince().get(server);
        return since !== undefined && nowMs - since < UNREACHABLE_KEPT_MS;
    }

    /**
     * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied
     * diagnostic did not say what the server answered): what the last probe
     * of this very address heard, less than two minutes before `nowMs` — for
     * the player's copied diagnostic. A signal for its readers alone: a
     * catalogue's answers wake none of them.
     */
    lastAnswer(
        url: string | undefined,
        nowMs = Date.now()
    ): StreamProbeAnswer | null {
        if (!url) return null;
        this.answersHeard();
        this.asked.delete(url);
        this.asked.add(url);
        if (this.asked.size > MAX_ASKED)
            this.asked.delete(this.asked.values().next().value as string);
        const answer = this.answers.get(url);
        return answer && nowMs - answer.at < UNREACHABLE_KEPT_MS
            ? answer
            : null;
    }

    private noteAnswer(url: string, result: VodSourceProbeResult): void {
        this.answers.delete(url);
        this.answers.set(url, {
            httpStatus: result.httpStatus ?? 0,
            ...(typeof result.emptyBody === 'boolean'
                ? { emptyBody: result.emptyBody }
                : {}),
            ...(result.unreachable ? { unreachable: true as const } : {}),
            at: Date.now(),
        });
        if (this.answers.size > MAX_ANSWERS)
            this.answers.delete(this.answers.keys().next().value as string);
        if (this.asked.has(url)) this.answersHeard.update((n) => n + 1);
    }

    /** A probe that reached nothing marks its server; any answer clears it. */
    private noteReach(url: string, reach: 'none' | 'answered'): void {
        const server = serverOf(url);
        if (!server) return;
        const known = this.unreachableSince();
        if (reach === 'answered' && !known.has(server)) return;
        const next = new Map(known);
        if (reach === 'none') next.set(server, Date.now());
        else next.delete(server);
        this.unreachableSince.set(next);
    }

    /**
     * A stream this app read outside a probe and closed (the speed test):
     * kept with the probes' ({@link openedWithin}).
     */
    noteStream(url: string): void {
        this.noteOpened(url);
    }

    private noteOpened(url: string): void {
        const now = Date.now();
        this.opened = this.opened.filter(
            (stream) => now - stream.at < OPENED_KEPT_MS
        );
        this.opened.push({ url, at: now });
        if (this.opened.length > MAX_OPENED)
            this.opened.splice(0, this.opened.length - MAX_OPENED);
        this.openedCount.update((count) => count + 1);
    }

    private async runProbe(
        url: string,
        method: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions,
        bridge?: HostedStreamProbeBridge,
        whenFree?: OpenWhenFree
    ): Promise<VodSourceProbeResult> {
        let result: VodSourceProbeResult;
        // Without an option, the bridge is asked exactly as before.
        const ask = (asked: 'GET' | 'HEAD') =>
            // C510 B, 4.29: the phone's probe, asked of its PC or its app.
            bridge
                ? bridge.probeStreamUrl(url, asked, headers, options)
                : options?.detectEmptyBody === true
                  ? window.electron.probeStreamUrl(url, asked, headers, options)
                  : window.electron.probeStreamUrl(url, asked, headers);
        // A GET the provider answered opened the stream (`openedWithin`):
        // noted before the next one of its account may ask (`whenFree`).
        const open = async () => {
            const answer = await ask('GET');
            if (toProbeStatus(answer.status) === 'ok') this.noteOpened(url);
            return answer;
        };

        try {
            let response = await (method === 'GET' ? open() : ask(method));

            // Plenty of stream servers reject HEAD outright yet serve the media
            // happily over GET. Reporting those as unavailable would be a
            // confident lie, so retry once with the ranged GET the main process
            // already supports — which opens the film: never on an account
            // that serves, when the caller asks it (`whenFree`).
            if (method === 'HEAD' && refusesHeadRequests(response.status)) {
                const opened = whenFree
                    ? await whenFree(open)
                    : { answer: await open() };
                if ('refused' in opened) {
                    this.noteReach(url, 'answered');
                    return {
                        status: 'unknown',
                        ...(opened.refused === 'taken'
                            ? { placeTaken: true as const }
                            : {}),
                    };
                }
                response = opened.answer;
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
                // No answer at all, and no way in: the server, not the title.
                ...(response.status === 0 && response.unreachable === true
                    ? { unreachable: true as const }
                    : {}),
            };
        } catch (error) {
            // The probed URL is a stream URL, and Xtream builds those out
            // of the username and password — never log one raw.
            console.warn('Stream probe failed:', redactSensitiveData(error));
            result = { status: 'unknown' };
        }

        // 3R-PC-REPRENDRE-CONTENEUR-F5: what this probe learnt of its server
        // (`isUnreachable`); a probe that failed in the bridge says nothing.
        if (result.unreachable) this.noteReach(url, 'none');
        else if ((result.httpStatus ?? 0) > 0) this.noteReach(url, 'answered');
        // 3R-DIAG-SANS-CAUSE-F5: the same facts, for this address alone.
        if (result.unreachable || (result.httpStatus ?? 0) > 0)
            this.noteAnswer(url, result);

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
