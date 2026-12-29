/**
 * 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3 — what a relayed film's ffmpeg has
 * already read of its two ends, kept for its next start.
 *
 * At each start past 0, ffmpeg asks the provider three to four times before
 * its first byte: the head of the file, its table at the other end, the head
 * again, then the place. The two ends never change, and the listing at opening
 * has read the first already. Here ffmpeg reads the film through this server
 * (loopback, one random key per run): what is kept is answered from memory,
 * the rest asked of the provider with ffmpeg's own headers. Measured with
 * ffmpeg alone on 23 Dec 2026, a resume at 60 s, the same bytes out: 423 ms →
 * 251 with the head, 219 with both (40 ms of latency); 736 → 407 → 298 (120).
 * In a 2 h MP4 whose 3 MB table comes last, at 2.5 MB/s: 1866 → 132 ms — and
 * from its first second too, the listing having read that table.
 *
 * One connection at a time: the one before is closed first — ffmpeg alone
 * opens the next before it closes the last.
 *
 * Where the film's address leads is kept too, and asked first: see
 * {@link FilmElsewhere}.
 *
 * A film's address may lead to an HLS list, whose own addresses start from
 * where it was read: ffmpeg is then sent to the film's address, as without
 * this server. So it is for a certificate not taken here: ffmpeg checks it
 * too, but knows the authorities and the missing links Windows knows, which
 * Node does not — that film had its sound before this server.
 */
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import { describeXtreamConnectionFailure } from '@iptvnator/shared/interfaces';
import { createPlaylistAgentFactory } from '../../util/secure-https';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import type { AudioRelaySource } from './audio-relay-args';
import { FilmElsewhere, RELAY_ELSEWHERE_MS } from './audio-relay-elsewhere';
import { askedFrom, rangedTotal } from './audio-relay-range';

/** Kept of each end of a film, at most: an MP4's table takes a few MB. */
export const RELAY_SOURCE_END_BYTES = 8 * 1024 * 1024;
/** Films whose ends are kept at once. */
export const RELAY_SOURCE_FILMS = 2;
/**
 * ffmpeg often leaves the kept head for another place: what follows it is
 * asked of the provider only if ffmpeg is still there after so long. The
 * listing keeps as little as 128 KB, less than a start needs: a film played
 * from 0 waits for this, all of it. Measured on 24 Dec 2026: ffmpeg left
 * within 14 ms in 180 jumps out of 180; from 0, the first byte comes at 174
 * ms with 20, 204 with 60, 266 with 120. Without it, a resume asked for what
 * follows for nothing one time in three.
 */
export const RELAY_SOURCE_FOLLOW_MS = 20;
/**
 * What follows the kept head, refused — by a panel still holding the
 * connection before, most likely — is asked again after these: the element
 * plays the head meanwhile. The player's own delays for a refused jump
 * (`AUDIO_RELAY_JUMP_RETRY_DELAYS_MS`).
 */
export const RELAY_SOURCE_RETRY_MS: readonly number[] = [1000, 2000];

export const RELAY_SOURCE_PREFIX = '/audio-relay-source/';

/** What the provider answered: `status` as it is, `url` after redirects. */
export interface RelaySourceAnswer {
    readonly status: number;
    readonly headers: Readonly<Record<string, unknown>>;
    readonly body: Readable;
    readonly url: string;
}

export type OpenRelaySource = (
    url: string,
    headers: Record<string, string>,
    signal: AbortSignal
) => Promise<RelaySourceAnswer>;

/** Every redirect checked, the certificate judged as for the playlists. */
const openSource: OpenRelaySource = async (url, headers, signal) => {
    const response = await requestWithValidatedRedirects<Readable>(
        url,
        {
            method: 'GET',
            headers,
            responseType: 'stream',
            decompress: false,
            signal,
            validateStatus: () => true,
            agentFactory: createPlaylistAgentFactory(),
        },
        { allowPrivateNetworks: true }
    );
    return {
        status: response.status,
        headers: response.headers as Record<string, unknown>,
        body: response.data,
        url: response.config.url ?? url,
    };
};

/**
 * A film in one file, which ffmpeg enters by its table. Neither an HLS list
 * (its addresses are relative to its own) nor a `.ts` (no table); nor through
 * a proxy, which ffmpeg would ask for the loopback too.
 */
export function keepsSourceEnds(
    url: string,
    proxy = process.env['http_proxy']
): boolean {
    return (
        !proxy &&
        /^https?:[^?#]*\.(?:mkv|webm|mp4|m4v|mov|avi)(?:[?#]|$)/i.test(url)
    );
}

/** One run of bytes of the film, without a hole. */
class KeptSpan {
    private chunks: Buffer[] = [];
    private from = 0;
    private end = 0;

    /** `anchored`: from the film's first byte, or not at all. */
    constructor(private readonly anchored: boolean) {}

    add(at: number, chunk: Buffer): void {
        const follows = at <= this.end && at + chunk.length > this.end;
        if (this.end === this.from || (!follows && !this.anchored)) {
            if (this.anchored && at !== 0) return;
            // Already inside what is kept: nothing new.
            if (at >= this.from && at + chunk.length <= this.end) return;
            this.chunks = [];
            this.from = this.end = at;
        } else if (!follows) return;
        const room = RELAY_SOURCE_END_BYTES - (this.end - this.from);
        const fresh = chunk.subarray(this.end - at).subarray(0, room);
        if (fresh.length === 0) return;
        this.chunks.push(fresh);
        this.end += fresh.length;
    }

    /** It goes to the film's last byte. */
    reaches(total: number): boolean {
        return this.end === total && this.end > this.from;
    }

    /** What is kept from `at` on; nothing when `at` is not in it. */
    read(at: number): Buffer[] {
        if (at < this.from || at >= this.end) return [];
        const found: Buffer[] = [];
        let place = this.from;
        for (const chunk of this.chunks) {
            const next = place + chunk.length;
            if (next > at) found.push(chunk.subarray(Math.max(0, at - place)));
            place = next;
        }
        return found;
    }
}

/** The two ends of one film. */
class KeptEnds {
    /** The film's length, once a provider that serves ranges said it. */
    total: number | null = null;
    type = 'application/octet-stream';
    /** ffmpeg reads it at its address: a list, or a certificate not taken. */
    direct = false;
    readonly elsewhere = new FilmElsewhere();
    private head = new KeptSpan(true);
    private tail = new KeptSpan(false);

    add(at: number, chunk: Buffer): void {
        if (this.total === null) return;
        this.head.add(at, chunk);
        if (at < this.total - RELAY_SOURCE_END_BYTES) return;
        // The table goes to the last byte: a resume in the film's last seconds
        // does not take its place.
        if (!this.tail.reaches(this.total)) this.tail.add(at, chunk);
    }

    read(at: number): Buffer[] {
        if (this.total === null) return [];
        const head = this.head.read(at);
        return head.length > 0 ? head : this.tail.read(at);
    }

    /** Another length: another file behind the same address. */
    is(total: number): boolean {
        if (this.total === total) return true;
        const first = this.total === null;
        this.total = total;
        this.head = new KeptSpan(true);
        this.tail = new KeptSpan(false);
        return first;
    }
}

/** One ffmpeg's way to its film. */
interface Road {
    readonly ends: KeptEnds;
    /** The film's address, as the player gave it. */
    readonly film: string;
    /** The film's address, then the one this run was led to. */
    url: string;
    /** The connection open at the provider. */
    asking: AbortController | null;
    /** ffmpeg was given a part of the film: it holds it for open. */
    opened: boolean;
    /** `RelaySources.road`'s. */
    readonly lost: () => void;
}

/** One ffmpeg's source as it reads it here, closed when that ffmpeg ends. */
export interface RelayWay {
    readonly source: AudioRelaySource;
    readonly close: () => void;
}

export interface RelaySourceRoad {
    /** What follows the server's own address. */
    readonly path: string;
    /** The run is over: its connection closes, its address dies. */
    readonly close: () => void;
}

/** Reached, but its certificate or its TLS was not taken here. */
function distrusted(error: unknown): boolean {
    return describeXtreamConnectionFailure(error).kind === 'tls';
}

/** Not past the film's end (416), which ffmpeg takes for what it is. */
function refused({ status }: RelaySourceAnswer): boolean {
    return status >= 400 && status !== 416;
}

const PASSED_ON = ['user-agent', 'referer', 'origin', 'accept', 'icy-metadata'];
const PASSED_BACK = [
    'content-type',
    'content-length',
    'content-range',
    'accept-ranges',
];

export class RelaySources {
    private readonly films = new Map<string, KeptEnds>();
    private readonly roads = new Map<string, Road>();

    constructor(
        private readonly open: OpenRelaySource = openSource,
        private readonly followMs = RELAY_SOURCE_FOLLOW_MS,
        private readonly retryMs = RELAY_SOURCE_RETRY_MS,
        private readonly elsewhereMs = RELAY_ELSEWHERE_MS
    ) {}

    /**
     * The way of one ffmpeg run to `url`. `lost`: the provider refused a
     * place of the film ffmpeg already holds for open. It must be stopped,
     * before it hears of it: it would read on from where it was, and the film
     * would play another second than the one asked.
     */
    road(url: string, lost: () => void = () => undefined): RelaySourceRoad {
        const ends = this.films.get(url) ?? new KeptEnds();
        // The last one read is the last one let go.
        this.films.delete(url);
        this.films.set(url, ends);
        for (const oldest of this.films.keys()) {
            if (this.films.size <= RELAY_SOURCE_FILMS) break;
            this.films.delete(oldest);
        }
        const key = randomBytes(18).toString('base64url');
        const road: Road = {
            ends,
            film: url,
            url,
            asking: null,
            opened: false,
            lost,
        };
        this.roads.set(key, road);
        const name = /\.\w+(?=[?#]|$)/.exec(url)?.[0] ?? '';
        return {
            path: `${RELAY_SOURCE_PREFIX}${key}/film${name}`,
            close: () => {
                this.roads.delete(key);
                road.asking?.abort();
            },
        };
    }

    /** The film is closed: its ends are let go. */
    forget(url: string): void {
        this.films.delete(url);
    }

    clear(): void {
        for (const road of this.roads.values()) road.asking?.abort();
        this.roads.clear();
        this.films.clear();
    }

    /** `path`: what follows {@link RELAY_SOURCE_PREFIX}. */
    handle(
        path: string,
        request: IncomingMessage,
        response: ServerResponse
    ): void {
        const road = this.roads.get(path.split('/')[0]);
        if (!road || request.method !== 'GET') {
            response.writeHead(road ? 405 : 404).end();
            return;
        }
        // The provider may allow one connection: the last one closes first.
        road.asking?.abort();
        const asking = new AbortController();
        road.asking = asking;
        response.once('close', () => asking.abort());
        response.on('error', () => asking.abort());
        void this.serve(road, request, response, asking.signal).catch(() => {
            if (response.destroyed) return;
            if (response.headersSent || asking.signal.aborted) {
                response.destroy();
                return;
            }
            if (road.opened) road.lost();
            response.writeHead(502).end();
        });
    }

    private async serve(
        road: Road,
        request: IncomingMessage,
        response: ServerResponse,
        signal: AbortSignal
    ): Promise<void> {
        const { range } = request.headers;
        const from = askedFrom(range);
        const { ends } = road;
        if (ends.direct) return sendTo(road.film, response);
        const kept = from === null ? [] : ends.read(from);
        if (from === null || ends.total === null || kept.length === 0) {
            const answer = await this.ask(road, request, range, signal).catch(
                (error: unknown) => {
                    if (road.opened || !distrusted(error)) throw error;
                    return null;
                }
            );
            if (
                !answer ||
                (from === 0 &&
                    answer.status < 400 &&
                    (await startsAsText(answer.body, signal)))
            ) {
                ends.direct = true;
                answer?.body.destroy();
                return sendTo(road.film, response);
            }
            if (road.opened && refused(answer)) {
                answer.body.destroy();
                throw new Error('Audio relay: a place of the film refused');
            }
            road.opened ||= answer.status < 400;
            const total = from === null ? null : rangedTotal(answer, from);
            if (total !== null) {
                ends.is(total);
                ends.type = String(answer.headers['content-type'] ?? ends.type);
            }
            const headers: Record<string, string> = {};
            for (const name of PASSED_BACK) {
                const value = answer.headers[name];
                if (value !== undefined) headers[name] = String(value);
            }
            response.writeHead(answer.status, headers);
            await pour(
                answer.body,
                response,
                from !== null && total !== null ? ends : null,
                from ?? 0
            );
            return;
        }

        const total = ends.total;
        road.opened = true;
        response.writeHead(range === undefined ? 200 : 206, {
            'content-type': ends.type,
            'accept-ranges': 'bytes',
            'content-length': String(total - from),
            ...(range === undefined
                ? {}
                : { 'content-range': `bytes ${from}-${total - 1}/${total}` }),
        });
        let next = from;
        for (const chunk of kept) {
            next += chunk.length;
            await written(response, chunk);
        }
        if (next >= total) {
            response.end();
            return;
        }
        await pause(this.followMs, signal);
        signal.throwIfAborted();
        const answer = await this.follow(road, request, next, signal);
        const said = rangedTotal(answer, next);
        if (said === null || !ends.is(said)) {
            // No longer the film whose head was just given.
            answer.body.destroy();
            throw new Error('Audio relay: the source changed');
        }
        await pour(answer.body, response, ends, next);
    }

    /** What follows the kept head, asked again when refused. */
    private async follow(
        road: Road,
        request: IncomingMessage,
        next: number,
        signal: AbortSignal
    ): Promise<RelaySourceAnswer> {
        const range = `bytes=${next}-`;
        for (const wait of this.retryMs) {
            const answer = await this.ask(road, request, range, signal).catch(
                () => null
            );
            if (answer && !refused(answer)) return answer;
            answer?.body.destroy();
            await pause(wait, signal);
            signal.throwIfAborted();
        }
        return this.ask(road, request, range, signal);
    }

    private async ask(
        road: Road,
        request: IncomingMessage,
        range: string | undefined,
        signal: AbortSignal
    ): Promise<RelaySourceAnswer> {
        const headers: Record<string, string> = {
            'Accept-Encoding': 'identity',
        };
        for (const name of PASSED_ON) {
            const value = request.headers[name];
            if (typeof value === 'string') headers[name] = value;
        }
        if (range !== undefined) headers['Range'] = range;
        const { elsewhere, total } = road.ends;
        const known =
            road.url === road.film
                ? await elsewhere.ask(
                      this.open,
                      headers,
                      signal,
                      this.elsewhereMs,
                      total
                  )
                : null;
        const answer = known ?? (await this.open(road.url, headers, signal));
        // As ffmpeg does: one redirect for the run, not one per request.
        if (answer.status < 400) {
            road.url = answer.url;
            elsewhere.learn(road.film, answer.url);
        }
        return answer;
    }
}

/**
 * `#EXTM3U` or `<MPD`: no film in one file starts by these two characters.
 * Its first piece is read, then put back.
 */
async function startsAsText(
    body: Readable,
    signal: AbortSignal
): Promise<boolean> {
    await once(body, 'readable', { signal });
    const first: Buffer | null = body.read();
    if (!first) return false;
    body.unshift(first);
    return first[0] === 0x23 || first[0] === 0x3c;
}

/** ffmpeg follows it with its own headers, and starts the list from there. */
function sendTo(film: string, response: ServerResponse): void {
    response.writeHead(302, { Location: new URL(film).href }).end();
}

/** Resolves once `chunk` left; rejects when the reader is gone. */
function written(response: ServerResponse, chunk: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
        if (response.destroyed) return reject(new Error('closed'));
        response.write(chunk, (error) => (error ? reject(error) : resolve()));
    });
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
        };
        const timer = setTimeout(done, ms);
        signal.addEventListener('abort', done);
    });
}

/** The provider's bytes to ffmpeg, its two ends kept on the way. */
async function pour(
    body: Readable,
    response: ServerResponse,
    ends: KeptEnds | null,
    from: number
): Promise<void> {
    let at = from;
    // A cut at the provider throws here: ffmpeg's connection is cut in turn.
    for await (const chunk of body as AsyncIterable<Buffer>) {
        ends?.add(at, chunk);
        at += chunk.length;
        await written(response, chunk);
    }
    response.end();
}
