import { spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AudioRelaySource } from './audio-relay-args';
import {
    buildAudioRelayHlsArgs,
    buildAudioRelayHlsPlaylist,
    type HlsSegment,
    HlsSegmentCutter,
    hlsSegmentBytes,
    hlsSegmentCount,
    HlsSegmentStore,
    type Mp4Box,
    Mp4BoxSplitter,
    type Mp4Tracks,
    parseFragmentTime,
    parseTracks,
} from './audio-relay-hls-boxes';
import type { RelayProcess, SpawnRelayProcess } from './audio-relay.server';

/**
 * The film sent to the TV as an HLS VOD playlist (C275 b; Hugo, 1 Dec 2026 at
 * 15:52: « Pour le choix 275B »).
 *
 * The Freebox's Default Media Receiver showed the live fragmented MP4 as 0:01
 * long, and its remote could not seek in it. A complete VOD playlist gives it
 * the film's length and native seeks (heyarr-kmp #249, on a Google TV). The
 * playlist lists segments of a fixed length on an absolute grid from 0, and
 * ffmpeg makes them on demand, one run at a time per film.
 *
 * ffmpeg's own HLS muxer cuts relative to where a run starts, which shifts the
 * segments after a seek (Jellyfin #17966); this server cuts ffmpeg's fragments
 * itself instead (heyarr-core #909), on the source's own timestamps, so a
 * fragment has the same time whichever run made it
 * (`audio-relay-hls-boxes.ts`).
 */

export interface AudioRelayHlsDeps {
    /** The ffmpeg to run, or null when this build has none. */
    readonly binary: () => string | null;
    readonly spawnProcess?: SpawnRelayProcess;
    readonly warn?: (message: string) => void;
    /** The segments' length in the playlist; 6 s by default. */
    readonly segmentSeconds?: number;
    /** A run nobody asked anything of for this long stops; 30 s by default. */
    readonly idleStopMs?: number;
    /** Segments made past the furthest request; 4 by default. */
    readonly readAhead?: number;
    /** Segments kept per film; ~300 MB by default. */
    readonly maxBytesPerFilm?: number;
}

const MP4_TYPE = 'video/mp4';
const MP4_HEADER = { 'Content-Type': MP4_TYPE };
const PLAYLIST_TYPE = 'application/x-mpegURL';
/** The Cast receiver reads the segments by XHR from another origin. */
const BASE_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Cache-Control': 'no-store',
};

const defaultSpawn: SpawnRelayProcess = (binary, args) =>
    spawn(binary, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });

interface Waiter {
    /** -1 for `init.mp4`. */
    readonly k: number;
    /** Fetched out of order: the segment's head comes with its body. */
    readonly alone: boolean;
    readonly response: ServerResponse;
}

/** One ffmpeg, from the keyframe at or before segment `first`. */
class Run {
    readonly splitter = new Mp4BoxSplitter();
    readonly initParts: Buffer[] = [];
    readonly cutter: HlsSegmentCutter;
    tracks: Mp4Tracks | null = null;
    moof: Buffer | null = null;
    paused = false;
    stopped = false;
    ended = false;
    stderr = '';

    constructor(
        readonly child: RelayProcess,
        readonly first: number,
        count: number,
        seconds: number
    ) {
        this.cutter = new HlsSegmentCutter(count, seconds, first);
    }
}

class Film {
    readonly count: number;
    readonly playlist: Buffer;
    readonly segments: HlsSegmentStore;
    readonly waiters = new Set<Waiter>();
    init: Buffer | null = null;
    initWarned = false;
    run: Run | null = null;
    furthest = 0;
    lastRequest = 0;
    /** The last segment asked for, and in which form. */
    chain: { readonly k: number; readonly alone: boolean } | null = null;
    /** Known once a run reached the end of the source. */
    endSegment: number | null = null;
    idle: ReturnType<typeof setTimeout> | null = null;

    constructor(
        readonly source: AudioRelaySource,
        readonly duration: number,
        seconds: number,
        maxBytes: number
    ) {
        this.count = hlsSegmentCount(duration, seconds);
        this.playlist = Buffer.from(
            buildAudioRelayHlsPlaylist(duration, seconds)
        );
        this.segments = new HlsSegmentStore(maxBytes);
    }
}

function reply(
    response: ServerResponse,
    status: number,
    headers: Record<string, string> = {}
): void {
    if (response.destroyed || response.writableEnded) return;
    response.writeHead(status, { ...BASE_HEADERS, ...headers }).end();
}

function send(
    response: ServerResponse,
    head: boolean,
    bytes: Buffer,
    type: string
): void {
    if (response.destroyed || response.writableEnded) return;
    if (!bytes.length) return reply(response, 404);
    response.writeHead(200, {
        ...BASE_HEADERS,
        'Content-Type': type,
        'Content-Length': String(bytes.length),
    });
    response.end(head ? undefined : bytes);
}

/**
 * Serves `/audio-relay/<token>/index.m3u8`, `init.mp4` and `<k>.m4s`.
 *
 * A segment already made is sent at once; one the run will reach soon (at
 * most `readAhead` past what it made) waits for it; any other is a seek: the
 * run stops, and a new one starts at that segment. A run makes at most
 * `readAhead` segments past the furthest request, then waits.
 */
export class AudioRelayHls {
    private readonly films = new Map<string, Film>();
    private readonly spawnProcess: SpawnRelayProcess;
    private readonly segmentSeconds: number;
    private readonly idleStopMs: number;
    private readonly readAhead: number;
    private readonly maxBytes: number;

    constructor(private readonly deps: AudioRelayHlsDeps) {
        this.spawnProcess = deps.spawnProcess ?? defaultSpawn;
        this.segmentSeconds =
            deps.segmentSeconds && deps.segmentSeconds > 0
                ? deps.segmentSeconds
                : 6;
        this.idleStopMs = deps.idleStopMs ?? 30_000;
        this.readAhead = deps.readAhead ?? 4;
        this.maxBytes = deps.maxBytesPerFilm ?? 300 * 1024 * 1024;
    }

    /** `sub` is what follows `/audio-relay/<token>/`. */
    handle(
        token: string,
        sub: string,
        source: AudioRelaySource,
        durationSeconds: number,
        request: IncomingMessage,
        response: ServerResponse
    ): void {
        const method = request.method ?? 'GET';
        // A CORS preflight, should the receiver send one.
        if (method === 'OPTIONS') return reply(response, 204);
        if (method !== 'GET' && method !== 'HEAD') {
            return reply(response, 405, { Allow: 'GET, HEAD, OPTIONS' });
        }
        const binary = this.deps.binary();
        if (!binary) return reply(response, 503);
        const film = this.film(token, source, durationSeconds);
        if (!film) return reply(response, 404);
        this.touch(film);
        const head = method === 'HEAD';
        if (sub === 'index.m3u8') {
            return send(response, head, film.playlist, PLAYLIST_TYPE);
        }
        const match = /^(\d{1,9})\.m4s$/.exec(sub);
        const k = match ? Number(match[1]) : -1;
        const past = film.endSegment !== null && k > film.endSegment;
        if (sub !== 'init.mp4' && (k < 0 || k >= film.count || past)) {
            return reply(response, 404);
        }
        const ready = k < 0 ? film.init : film.segments.get(k);
        if (head) {
            // Nothing is made for a HEAD: the length only when known.
            if (!ready) return reply(response, 200, MP4_HEADER);
            const bytes = Buffer.isBuffer(ready)
                ? ready
                : hlsSegmentBytes(ready, true);
            return send(response, true, bytes, MP4_TYPE);
        }
        if (k >= 0) return this.segment(film, k, binary, response);
        if (film.init) return send(response, false, film.init, MP4_TYPE);
        this.wait(film, { k: -1, alone: true, response });
        if (!film.run) this.startRun(film, film.lastRequest, binary);
    }

    /** Stops this film's ffmpeg and forgets its segments. */
    close(token: string): void {
        const film = this.films.get(token);
        if (!film) return;
        this.films.delete(token);
        if (film.idle) clearTimeout(film.idle);
        film.idle = null;
        this.stopRun(film);
        this.failAll(film, 502);
    }

    /** At quit: on Windows a child outlives its parent unless it is killed. */
    shutdown(): void {
        for (const token of [...this.films.keys()]) this.close(token);
    }

    private film(
        token: string,
        source: AudioRelaySource,
        durationSeconds: number
    ): Film | null {
        const known = this.films.get(token);
        if (known) return known;
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
            this.deps.warn?.(`HLS relay: no film length (${durationSeconds})`);
            return null;
        }
        const film = new Film(
            source,
            durationSeconds,
            this.segmentSeconds,
            this.maxBytes
        );
        this.films.set(token, film);
        return film;
    }

    /**
     * A run nobody asks anything of stops; the segments made stay. Counted
     * from the last request or, when it had to wait, from its answer: the
     * receiver asks for the next segment only once it has this one.
     */
    private touch(film: Film): void {
        if (film.idle) clearTimeout(film.idle);
        film.idle = setTimeout(() => {
            film.idle = null;
            if (film.waiters.size > 0) this.touch(film);
            else this.stopRun(film);
        }, this.idleStopMs);
        film.idle.unref();
    }

    private segment(
        film: Film,
        k: number,
        binary: string,
        response: ServerResponse
    ): void {
        // The same segment again keeps its form; the next one, its body.
        const alone =
            film.chain?.k === k ? film.chain.alone : film.chain?.k !== k - 1;
        film.chain = { k, alone };
        film.lastRequest = k;
        const ready = film.segments.get(k);
        if (ready) {
            send(response, false, hlsSegmentBytes(ready, alone), MP4_TYPE);
            return this.readOn(film, k);
        }
        this.wait(film, { k, alone, response });
        const run = film.run;
        const cursor = run ? run.cutter.cursor : -1;
        if (run && k >= cursor && k <= cursor + this.readAhead) {
            return this.readOn(film, k);
        }
        // A seek: the run in progress would not get there soon.
        this.startRun(film, k, binary);
    }

    /** Lets the run go on to `readAhead` segments past the furthest request. */
    private readOn(film: Film, k: number): void {
        const run = film.run;
        if (!run || k < run.first) return;
        film.furthest = Math.max(film.furthest, k);
        if (run.paused && run.cutter.cursor <= film.furthest + this.readAhead) {
            run.paused = false;
            run.child.stdout?.resume();
        }
    }

    private wait(film: Film, waiter: Waiter): void {
        film.waiters.add(waiter);
        // The receiver let go (a seek, a stop): nobody to answer any more.
        waiter.response.once('close', () => film.waiters.delete(waiter));
    }

    private release(film: Film, waiter: Waiter, status: number): void {
        film.waiters.delete(waiter);
        reply(waiter.response, status);
    }

    private failAll(film: Film, status: number): void {
        for (const waiter of [...film.waiters]) {
            this.release(film, waiter, status);
        }
    }

    private stopRun(film: Film): void {
        const run = film.run;
        if (!run) return;
        film.run = null;
        run.stopped = true;
        run.child.kill();
        // A paused pipe never ends: the run would never send its `close`.
        run.child.stdout?.resume();
    }

    private startRun(film: Film, k: number, binary: string): void {
        // A provider allowing one connection per account: the old run first.
        this.stopRun(film);
        for (const waiter of [...film.waiters]) {
            const far = waiter.k < k || waiter.k > k + this.readAhead;
            if (waiter.k >= 0 && far) this.release(film, waiter, 502);
        }
        const seconds = this.segmentSeconds;
        let child: RelayProcess;
        const seek = k * seconds;
        try {
            const args = buildAudioRelayHlsArgs(film.source, seek, seconds);
            child = this.spawnProcess(binary, args);
        } catch (error) {
            this.deps.warn?.(
                `HLS relay could not start ffmpeg: ${(error as Error).message}`
            );
            return this.failAll(film, 502);
        }
        const run = new Run(child, k, film.count, seconds);
        film.run = run;
        film.furthest = k;
        child.stdout?.on('data', (chunk: Buffer) =>
            this.onData(film, run, chunk)
        );
        child.stderr?.on('data', (chunk: Buffer) => {
            run.stderr = (run.stderr + chunk.toString()).slice(-2000);
        });
        child.once('error', (error) =>
            this.onEnd(film, run, `could not run ffmpeg: ${error.message}`)
        );
        child.once('close', (code) => {
            const failure = code === 0 ? null : `ffmpeg stopped (${code})`;
            this.onEnd(film, run, failure);
        });
    }

    private failRun(film: Film, run: Run, why: string): void {
        this.deps.warn?.(`HLS relay: ${why}`);
        if (film.run === run) this.stopRun(film);
        this.failAll(film, 502);
    }

    private onData(film: Film, run: Run, chunk: Buffer): void {
        if (run.stopped) return;
        let boxes: Mp4Box[];
        try {
            boxes = run.splitter.push(chunk);
        } catch (error) {
            return this.failRun(film, run, (error as Error).message);
        }
        for (const box of boxes) {
            if (run.stopped) return;
            this.onBox(film, run, box);
        }
    }

    private onBox(film: Film, run: Run, box: Mp4Box): void {
        if (box.type === 'moof') {
            run.moof = box.bytes;
            return;
        }
        if (box.type === 'mdat' && run.moof && run.tracks) {
            const time = parseFragmentTime(run.moof, run.tracks);
            const bytes = Buffer.concat([run.moof, box.bytes]);
            run.moof = null;
            if (!time) return this.failRun(film, run, 'unreadable fragment');
            for (const segment of run.cutter.push(time, bytes)) {
                this.store(film, run, segment);
            }
            return;
        }
        // Past the header, what follows the last fragment is not needed.
        if (run.tracks) return;
        run.initParts.push(box.bytes);
        if (box.type !== 'moov') return;
        run.tracks = parseTracks(box.bytes);
        if (!run.tracks) return this.failRun(film, run, 'no track in moov');
        this.onInit(film, Buffer.concat(run.initParts));
    }

    /** The receiver reads `init.mp4` once: every run's must be the same. */
    private onInit(film: Film, init: Buffer): void {
        if (film.init) {
            if (!film.init.equals(init) && !film.initWarned) {
                film.initWarned = true;
                this.deps.warn?.(
                    'HLS relay: a run wrote another init.mp4; kept the first'
                );
            }
            return;
        }
        film.init = init;
        for (const waiter of [...film.waiters]) {
            if (waiter.k !== -1) continue;
            film.waiters.delete(waiter);
            send(waiter.response, false, init, MP4_TYPE);
            this.touch(film);
        }
    }

    private store(film: Film, run: Run, segment: HlsSegment): void {
        const keepTo = film.lastRequest + this.readAhead;
        film.segments.put(segment, film.lastRequest, keepTo);
        for (const waiter of [...film.waiters]) {
            if (waiter.k !== segment.k) continue;
            film.waiters.delete(waiter);
            const bytes = hlsSegmentBytes(segment, waiter.alone);
            send(waiter.response, false, bytes, MP4_TYPE);
            this.touch(film);
        }
        const cursor = run.cutter.cursor;
        if (!run.paused && cursor > film.furthest + this.readAhead) {
            run.paused = true;
            run.child.stdout?.pause();
        }
    }

    private onEnd(film: Film, run: Run, failure: string | null): void {
        if (run.ended) return;
        run.ended = true;
        if (run.stopped) return;
        if (film.run === run) film.run = null;
        if (failure !== null || !run.cutter.reachedEnd(film.duration)) {
            const why = failure ?? 'the source ended early';
            this.deps.warn?.(`HLS relay ${why}: ${run.stderr.trim()}`);
            return this.failAll(film, 502);
        }
        for (const segment of run.cutter.finishAll()) {
            this.store(film, run, segment);
        }
        const end = run.cutter.cursor - 1;
        film.endSegment = end;
        for (const waiter of [...film.waiters]) {
            // The source is shorter than its announced length.
            if (waiter.k > end) this.release(film, waiter, 404);
        }
    }
}
