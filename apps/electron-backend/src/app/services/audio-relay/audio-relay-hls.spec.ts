import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
    createReadStream,
    existsSync,
    mkdtempSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import {
    createServer,
    type IncomingHttpHeaders,
    request,
    type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import ffmpegPath from 'ffmpeg-static';
import { AudioRelayHls, type AudioRelayHlsDeps } from './audio-relay-hls';
import {
    buildAudioRelayHlsArgs,
    HLS_TS_OFFSET_SECONDS,
    Mp4BoxSplitter,
    type Mp4FragmentTime,
    parseFragmentTime,
    parseTracks,
} from './audio-relay-hls-boxes';
import type { SpawnRelayProcess } from './audio-relay.server';

/*
 * The real ffmpeg (ffmpeg-static) on a 40 s film served over http with byte
 * ranges, like a provider's: a picture copied as is, a sound in AC-3 to
 * convert, and keyframes only where the film below forces them.
 */
// Read from the package, not through the app's resolveBundledFfmpeg (its own
// spec tests it): no app code runs while the file loads or in a beforeAll.
const FFMPEG = ffmpegPath && existsSync(ffmpegPath) ? ffmpegPath : null;
const SLOW = 60_000;
const DURATION = 40;
const KEYFRAMES = [0, 2.5, 7, 9.5, 16, 21, 22, 30, 37];
/** The test server's paths, by the relay token that plays them. */
const SOURCES: Record<string, string> = {
    film: '/film.mkv',
    missing: '/missing.mkv',
    hang: '/hang.mkv',
    // The same film, announced longer than it is (a provider rounds it up).
    long: '/film.mkv',
    // Its first half only, its header still saying 40 s.
    cut: '/cut.mkv',
};
/** How much longer than the film `long` is said to be. */
const LONG_BY = 5;

let dir = '';
let film = '';
/** The film's first image, in seconds after its earliest packet. */
let firstImage = 0;
let provider: Server | undefined;
let tv: Server | undefined;
let providerBase = '';
let tvBase = '';
let relay: AudioRelayHls | null = null;
const live = new Set<ChildProcess>();
const spawned: string[][] = [];
const warnings: string[] = [];

const spawnCounted: SpawnRelayProcess = (binary, args) => {
    const child = spawn(binary, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    spawned.push(args);
    live.add(child);
    child.once('exit', () => live.delete(child));
    child.once('error', () => live.delete(child));
    return child;
};

/** The real ffmpeg, what it writes held back for `ms`: a slow provider. */
const spawnHeldBack =
    (ms: number): SpawnRelayProcess =>
    (binary, args) => {
        const child = spawnCounted(binary, args) as ChildProcess;
        const written = child.stdout;
        const heard = new PassThrough();
        Object.defineProperty(child, 'stdout', { value: heard });
        setTimeout(() => written?.pipe(heard), ms);
        return child;
    };

function makeRelay(deps: Partial<AudioRelayHlsDeps> = {}): AudioRelayHls {
    relay?.shutdown();
    relay = new AudioRelayHls({
        binary: () => FFMPEG,
        spawnProcess: spawnCounted,
        warn: (message) => warnings.push(message),
        ...deps,
    });
    return relay;
}

function listen(server: Server): Promise<string> {
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as AddressInfo;
            resolve(`http://127.0.0.1:${port}`);
        })
    );
}

/** A provider: byte ranges, a 404, a cut film and one that never answers. */
function serveFilm(): Server {
    const whole = statSync(film).size;
    return createServer((req, res) => {
        const cut = req.url === SOURCES['cut'];
        const size = cut ? Math.floor(whole / 2) : whole;
        if (req.url === SOURCES['missing']) {
            res.writeHead(404).end();
            return;
        }
        if (req.url === SOURCES['hang']) return;
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
        const start = range ? Number(range[1]) : 0;
        const end = range && range[2] ? Number(range[2]) : size - 1;
        if (start >= size) {
            res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
            return;
        }
        const headers: Record<string, string> = {
            'Content-Type': 'video/x-matroska',
            'Accept-Ranges': 'bytes',
            'Content-Length': String(end - start + 1),
        };
        if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
        res.writeHead(range ? 206 : 200, headers);
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        createReadStream(film, { start, end }).pipe(res);
    });
}

/** What the TV asks: `/hls/<token>/<sub>`, as the relay's server routes it. */
function serveTv(): Server {
    return createServer((req, res) => {
        const match = /^\/hls\/(\w+)\/(.+)$/.exec(req.url ?? '');
        const path = match ? SOURCES[match[1]] : undefined;
        if (!match || !path || !relay) {
            res.writeHead(400).end();
            return;
        }
        const source = { url: providerBase + path };
        const duration = match[1] === 'long' ? DURATION + LONG_BY : DURATION;
        relay.handle(match[1], match[2], source, duration, req, res);
    });
}

interface Reply {
    readonly status: number;
    readonly headers: IncomingHttpHeaders;
    readonly body: Buffer;
}

function ask(path: string, method = 'GET'): Promise<Reply> {
    return new Promise((resolve, reject) => {
        const req = request(`${tvBase}/hls/${path}`, { method }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('error', reject);
            res.on('end', () =>
                resolve({
                    status: res.statusCode ?? 0,
                    headers: res.headers,
                    body: Buffer.concat(chunks),
                })
            );
        });
        req.on('error', reject);
        req.end();
    });
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
}

/** The main track's fragments of a segment, in seconds of the film. */
function fragmentsOf(init: Buffer, segment: Buffer) {
    const moov = new Mp4BoxSplitter()
        .push(init)
        .find((item) => item.type === 'moov');
    const tracks = moov ? parseTracks(moov.bytes) : null;
    if (!tracks) throw new Error('init.mp4 without tracks');
    const boxes = new Mp4BoxSplitter().push(segment);
    const moofs = boxes.filter((item) => item.type === 'moof');
    // Each fragment whole: a moof, then its mdat.
    expect(boxes.map((item) => item.type)).toEqual(
        moofs.reduce<string[]>((types) => types.concat('moof', 'mdat'), [])
    );
    return moofs.map((item) => {
        const time = parseFragmentTime(item.bytes, tracks);
        if (!time) throw new Error('unreadable fragment');
        return { ...time, start: time.start - HLS_TS_OFFSET_SECONDS };
    });
}

/** Segment k sent alone: decodable by itself, all of [6k, 6k + 6). */
function expectAlone(init: Buffer, k: number, segment: Buffer): void {
    const fragments = fragmentsOf(init, segment);
    expect(fragments.length).toBeGreaterThan(0);
    const first = fragments[0];
    const last = fragments[fragments.length - 1];
    // Nothing of the film comes before its first image.
    const from = Math.max(6 * k, firstImage);
    expect(first.start).toBeLessThanOrEqual(from + 0.001);
    expect(first.sync).toBe(true);
    // At 25 images a second, 2.5 s lands on the image at 2.52 s.
    const onKey = KEYFRAMES.some((key) => Math.abs(key - first.start) < 0.05);
    expect(onKey).toBe(true);
    const end = last.start + last.duration;
    expect(end).toBeGreaterThanOrEqual(Math.min(6 * k + 6, DURATION) - 0.1);
    for (const item of fragments) expect(item.start).toBeLessThan(6 * k + 6);
}

function expectCors(reply: Reply): void {
    expect(reply.headers['access-control-allow-origin']).toBe('*');
    expect(reply.headers['cache-control']).toBe('no-store');
}

/** Reads a file through ffmpeg: its errors, images and length. */
function readBack(file: string) {
    const run = (args: string[]) =>
        spawnSync(FFMPEG as string, ['-hide_banner', ...args], {
            windowsHide: true,
            timeout: SLOW,
            encoding: 'utf8',
        });
    const errors = run([
        ...['-v', 'error', '-nostats', '-i', file],
        ...['-f', 'null', '-'],
    ]);
    const stats = run([
        ...['-v', 'error', '-stats', '-i', file],
        ...['-map', '0:v:0', '-f', 'null', '-'],
    ]);
    const line =
        stats.stderr
            .split(/[\r\n]+/)
            .filter((text) => text.includes('frame='))
            .pop() ?? '';
    const frames = /frame=\s*(\d+)/.exec(line);
    const time = /time=(\d+):(\d+):([\d.]+)/.exec(line);
    return {
        status: errors.status,
        errors: errors.stderr.trim(),
        frames: frames ? Number(frames[1]) : -1,
        seconds: time
            ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3])
            : -1,
    };
}

/**
 * Where the film's first image sits after its earliest packet: the AC-3
 * encoder's delay starts the sound 5 ms early, and the relay's time line
 * (`-copyts -start_at_zero`) starts at that earliest packet.
 */
function firstImageSeconds(): number {
    const run = spawnSync(
        FFMPEG as string,
        [
            ...['-v', 'error', '-copyts', '-i', film, '-t', '1'],
            ...['-map', '0:v:0', '-map', '0:a:0', '-c', 'copy'],
            ...['-f', 'framecrc', '-'],
        ],
        { windowsHide: true, timeout: SLOW, encoding: 'utf8' }
    );
    const scale: Record<string, number> = {};
    const first: Record<string, number> = {};
    for (const line of run.stdout.split(/\r?\n/)) {
        const base = /^#tb (\d+): (\d+)\/(\d+)/.exec(line);
        if (base) scale[base[1]] = Number(base[2]) / Number(base[3]);
        const packet = /^(\d+),\s*-?\d+,\s*(-?\d+),/.exec(line);
        if (!packet || packet[1] in first) continue;
        first[packet[1]] = Number(packet[2]) * scale[packet[1]];
    }
    const image = first['0'];
    if (image === undefined || first['1'] === undefined) {
        throw new Error(`test film without its packets: ${run.stderr}`);
    }
    return image - Math.min(image, first['1']);
}

/** Runs ffmpeg as the relay does, up to its `moov`. */
function initFrom(seek: number): Promise<Buffer> {
    const url = providerBase + SOURCES['film'];
    const args = buildAudioRelayHlsArgs({ url }, seek, 6);
    const child = spawnCounted(FFMPEG as string, args);
    const splitter = new Mp4BoxSplitter();
    const parts: Buffer[] = [];
    let done = false;
    return new Promise((resolve, reject) => {
        child.stdout?.on('data', (chunk: Buffer) => {
            for (const item of splitter.push(chunk)) {
                if (done) return;
                parts.push(item.bytes);
                if (item.type !== 'moov') continue;
                done = true;
                child.kill();
                resolve(Buffer.concat(parts));
            }
        });
        child.once('close', () => {
            if (!done) reject(new Error(`no moov from ${seek} s`));
        });
    });
}

beforeAll(async () => {
    if (!FFMPEG) throw new Error('ffmpeg-static is missing: npm install');
    dir = mkdtempSync(join(tmpdir(), 'aurora-hls-'));
    film = join(dir, 'film.mkv');
    const made = spawnSync(
        FFMPEG,
        [
            ...['-hide_banner', '-loglevel', 'error', '-y'],
            ...['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25'],
            ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
            ...['-t', String(DURATION), '-map', '0:v', '-map', '1:a'],
            ...['-c:v', 'libx264', '-preset', 'ultrafast'],
            ...['-pix_fmt', 'yuv420p'],
            // No keyframe but the forced ones.
            ...['-g', '1000', '-keyint_min', '1000', '-sc_threshold', '0'],
            ...['-force_key_frames', KEYFRAMES.join(',')],
            ...['-c:a', 'ac3', '-b:a', '192k', film],
        ],
        { windowsHide: true, timeout: SLOW, encoding: 'utf8' }
    );
    if (made.status !== 0) throw new Error(`test film: ${made.stderr}`);
    firstImage = firstImageSeconds();
    // A few ms (the sound's delay), never a whole image or more.
    expect(firstImage).toBeGreaterThanOrEqual(0);
    expect(firstImage).toBeLessThan(0.04);
    provider = serveFilm();
    providerBase = await listen(provider);
    tv = serveTv();
    tvBase = await listen(tv);
}, SLOW);

beforeEach(() => {
    spawned.length = 0;
    warnings.length = 0;
});

afterEach(async () => {
    relay?.shutdown();
    relay = null;
    // close() and shutdown() leave no ffmpeg behind.
    await until(() => live.size === 0);
}, SLOW);

afterAll(async () => {
    for (const server of [provider, tv]) {
        if (!server) continue;
        // The provider that never answers keeps its connection open.
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('AudioRelayHls with the real ffmpeg', () => {
    it('lists the whole film at once, without running ffmpeg', async () => {
        makeRelay();
        const reply = await ask('film/index.m3u8');
        expect(reply.status).toBe(200);
        expect(reply.headers['content-type']).toBe('application/x-mpegURL');
        expectCors(reply);
        const playlist = reply.body.toString();
        const lengths = playlist
            .split('\n')
            .filter((line) => line.startsWith('#EXTINF:'))
            .map((line) => Number(line.slice(8, -1)));
        const sum = lengths.reduce((total, value) => total + value, 0);
        expect(Math.abs(sum - DURATION)).toBeLessThan(0.001);
        expect(lengths[lengths.length - 1]).toBeLessThan(6);
        expect(playlist).toContain('#EXT-X-TARGETDURATION:6\n');
        expect(playlist).toContain('#EXT-X-PLAYLIST-TYPE:VOD\n');
        expect(playlist).toContain('#EXT-X-MAP:URI="init.mp4"\n');
        expect(playlist).toContain('#EXT-X-ENDLIST\n');
        const head = await ask('film/index.m3u8', 'HEAD');
        expect(head.status).toBe(200);
        expect(head.headers['content-length']).toBe(String(reply.body.length));
        expect(head.body.length).toBe(0);
        expect(spawned).toHaveLength(0);
    });

    it(
        'serves every segment, asked out of order, from a keyframe before it',
        async () => {
            makeRelay();
            const init = await ask('film/init.mp4');
            expect(init.status).toBe(200);
            expect(init.headers['content-type']).toBe('video/mp4');
            expectCors(init);
            for (const k of [0, 2, 4, 6, 1, 3, 5]) {
                const reply = await ask(`film/${k}.m4s`);
                expect(reply.status).toBe(200);
                expect(reply.headers['content-length']).toBe(
                    String(reply.body.length)
                );
                expectAlone(init.body, k, reply.body);
            }
            // One run made them all: no seek was needed.
            expect(spawned).toHaveLength(1);
            expect(warnings).toEqual([]);
        },
        SLOW
    );

    it(
        'chains the segments asked in order into a film ffmpeg reads whole',
        async () => {
            makeRelay();
            const parts = [(await ask('film/init.mp4')).body];
            for (let k = 0; k < 7; k++) {
                const reply = await ask(`film/${k}.m4s`);
                expect(reply.status).toBe(200);
                parts.push(reply.body);
            }
            const out = join(dir, 'chained.mp4');
            writeFileSync(out, Buffer.concat(parts));
            const read = readBack(out);
            expect(read.status).toBe(0);
            expect(read.errors).toBe('');
            // Each image once: a fragment sent twice would add some.
            expect(read.frames).toBe(DURATION * 25);
            expect(Math.abs(read.seconds - DURATION)).toBeLessThanOrEqual(1);
            expect(spawned).toHaveLength(1);
        },
        SLOW
    );

    it(
        'starts a new run on a seek, from the keyframe before it',
        async () => {
            makeRelay({ readAhead: 1 });
            const init = await ask('film/init.mp4');
            expectAlone(init.body, 0, (await ask('film/0.m4s')).body);
            const five = await ask('film/5.m4s');
            expect(five.status).toBe(200);
            expect(spawned).toHaveLength(2);
            const seek = spawned[1][spawned[1].indexOf('-ss') + 1];
            expect(Number(seek)).toBe(30);
            expectAlone(init.body, 5, five.body);
            // The new run's init.mp4 was the same as the first one's.
            expect(warnings).toEqual([]);
            expect((await ask('film/init.mp4')).body.equals(init.body)).toBe(
                true
            );
        },
        SLOW
    );

    it(
        'gets the same init.mp4 from ffmpeg whatever the seek',
        async () => {
            const fromStart = await initFrom(0);
            const fromSeek = await initFrom(30);
            expect(fromStart.length).toBeGreaterThan(0);
            expect(fromSeek.equals(fromStart)).toBe(true);
        },
        SLOW
    );

    it(
        'answers two requests for the same segment with one run',
        async () => {
            makeRelay();
            const [a, b] = await Promise.all([
                ask('film/0.m4s'),
                ask('film/0.m4s'),
            ]);
            expect(a.status).toBe(200);
            expect(b.status).toBe(200);
            expect(a.body.equals(b.body)).toBe(true);
            expect(spawned).toHaveLength(1);
        },
        SLOW
    );

    it(
        'makes a segment dropped for memory again, with a new run',
        async () => {
            makeRelay({ maxBytesPerFilm: 1 });
            const init = (await ask('film/init.mp4')).body;
            const first = (await ask('film/0.m4s')).body;
            for (const k of [1, 2, 3]) {
                expect((await ask(`film/${k}.m4s`)).status).toBe(200);
            }
            const runs = spawned.length;
            const again = await ask('film/0.m4s');
            expect(again.status).toBe(200);
            expect(spawned.length).toBe(runs + 1);
            expect(spawned[spawned.length - 1]).not.toContain('-ss');
            const times = (segment: Buffer) =>
                fragmentsOf(init, segment).map((item) => item.start);
            expect(times(again.body)).toEqual(times(first));
        },
        SLOW
    );

    it(
        'stops a run nobody asks anything of, and keeps its segments',
        async () => {
            // The first answer takes almost twice the idle time. Counted from
            // the request, the run stopped 100 ms after it, and the segment
            // asked next started another one (a slow machine, 22 Dec 2026).
            makeRelay({ idleStopMs: 1000, spawnProcess: spawnHeldBack(1900) });
            await ask('film/init.mp4');
            await new Promise((resolve) => setTimeout(resolve, 400));
            expect((await ask('film/0.m4s')).status).toBe(200);
            const one = await ask('film/1.m4s');
            expect(one.status).toBe(200);
            await until(() => live.size === 0, 5000);
            const again = await ask('film/1.m4s');
            expect(again.body.equals(one.body)).toBe(true);
            expect(spawned).toHaveLength(1);
        },
        SLOW
    );

    it(
        'answers 502 and leaves no ffmpeg when the film closes during a wait',
        async () => {
            makeRelay();
            const pending = ask('hang/0.m4s');
            await until(() => spawned.length === 1 && live.size === 1);
            await new Promise((resolve) => setTimeout(resolve, 200));
            relay?.close('hang');
            const reply = await pending;
            expect(reply.status).toBe(502);
            expectCors(reply);
            await until(() => live.size === 0);
        },
        SLOW
    );

    it(
        'answers 502 when ffmpeg cannot read the source',
        async () => {
            makeRelay();
            const reply = await ask('missing/0.m4s');
            expect(reply.status).toBe(502);
            expectCors(reply);
            expect(warnings.some((text) => text.includes('ffmpeg'))).toBe(true);
            // The TV asking again (its retry, a provider back) starts a new
            // run: a failure is never served from memory.
            const again = await ask('missing/0.m4s');
            expect(again.status).toBe(502);
            expect(spawned).toHaveLength(2);
        },
        SLOW
    );

    it(
        'answers 404 past the real end of a film announced too long',
        async () => {
            makeRelay();
            // 45 s announced: 8 segments; the film ends in the 7th (36-40 s).
            for (let k = 0; k <= 6; k++) {
                expect((await ask(`long/${k}.m4s`)).status).toBe(200);
            }
            await until(() => live.size === 0);
            const runs = spawned.length;
            const past = await ask('long/7.m4s');
            expect(past.status).toBe(404);
            expectCors(past);
            // No ffmpeg is started for what the film does not have.
            expect(spawned).toHaveLength(runs);
        },
        SLOW
    );

    it(
        'answers 502 when the source stops long before its length, without an error',
        async () => {
            makeRelay({ readAhead: 20 });
            expect((await ask('cut/0.m4s')).status).toBe(200);
            // The run reaches the cut (near 20 s), ends with code 0, short of 40 s.
            const late = await ask('cut/6.m4s');
            expect(late.status).toBe(502);
            expectCors(late);
            expect(warnings.some((text) => text.includes('ended early'))).toBe(
                true
            );
            expect(spawned).toHaveLength(1);
        },
        SLOW
    );

    it(
        'pauses ffmpeg once it is readAhead segments past the furthest request',
        async () => {
            makeRelay({ readAhead: 1 });
            expect((await ask('film/0.m4s')).status).toBe(200);
            await new Promise((resolve) => setTimeout(resolve, 2000));
            // Unpaused, ffmpeg would have made the whole film and ended.
            expect(live.size).toBe(1);
            const far = await ask('film/5.m4s', 'HEAD');
            expect(far.status).toBe(200);
            expect(Number(far.headers['content-length'] ?? 0)).toBe(0);
            const made = await ask('film/1.m4s', 'HEAD');
            expect(Number(made.headers['content-length'])).toBeGreaterThan(0);
        },
        SLOW
    );

    it(
        'answers 502 at once to a request that a seek leaves behind',
        async () => {
            makeRelay();
            const behind = ask('hang/0.m4s');
            await until(() => spawned.length === 1);
            const ahead = ask('hang/6.m4s');
            const reply = await Promise.race([
                behind,
                new Promise<null>((resolve) =>
                    setTimeout(() => resolve(null), 5000)
                ),
            ]);
            expect(reply?.status).toBe(502);
            if (reply) expectCors(reply);
            expect(spawned).toHaveLength(2);
            relay?.close('hang');
            expect((await ahead).status).toBe(502);
            await behind;
        },
        SLOW
    );

    it(
        'keeps the first init.mp4, and says so, when a later run writes another',
        async () => {
            let runs = 0;
            makeRelay({
                readAhead: 1,
                // The 2nd run marks its ftyp: another init.mp4.
                spawnProcess: (binary, args) =>
                    spawnCounted(
                        binary,
                        runs++ === 0
                            ? args
                            : [
                                  ...args.slice(0, -3),
                                  '-brand',
                                  'mp42',
                                  ...args.slice(-3),
                              ]
                    ),
            });
            const init = await ask('film/init.mp4');
            expect((await ask('film/0.m4s')).status).toBe(200);
            expect((await ask('film/5.m4s')).status).toBe(200);
            expect(spawned).toHaveLength(2);
            expect(warnings).toEqual([
                'HLS relay: a run wrote another init.mp4; kept the first',
            ]);
            expect((await ask('film/init.mp4')).body.equals(init.body)).toBe(
                true
            );
        },
        SLOW
    );

    it(
        'starts the sound of a seek with its picture, at the keyframe before it',
        async () => {
            makeRelay();
            const three = (await ask('film/3.m4s')).body;
            const init = (await ask('film/init.mp4')).body;
            const seek = spawned[0][spawned[0].indexOf('-ss') + 1];
            expect(Number(seek)).toBe(18);
            const moov = new Mp4BoxSplitter()
                .push(init)
                .find((item) => item.type === 'moov');
            const tracks = moov ? parseTracks(moov.bytes) : null;
            const sound = tracks
                ? [...tracks.byId.keys()].find((id) => id !== tracks.main)
                : undefined;
            const track =
                sound === undefined ? undefined : tracks?.byId.get(sound);
            if (sound === undefined || !track)
                throw new Error('no sound track');
            // The sound alone: a fragment without it reads as null.
            const soundOnly = { main: sound, byId: new Map([[sound, track]]) };
            const starts = new Mp4BoxSplitter()
                .push(three)
                .filter((item) => item.type === 'moof')
                .map((item) => parseFragmentTime(item.bytes, soundOnly))
                .filter((time): time is Mp4FragmentTime => time !== null);
            expect(starts.length).toBeGreaterThan(0);
            const picture = fragmentsOf(init, three)[0].start;
            // 18 s asked: the picture from the keyframe at 16 s, the sound too.
            expect(Math.abs(picture - 16)).toBeLessThan(0.05);
            const heard = starts[0].start - HLS_TS_OFFSET_SECONDS;
            expect(Math.abs(heard - picture)).toBeLessThan(0.5);
        },
        SLOW
    );

    it('answers 404, 405, 503, HEAD and OPTIONS, all with CORS', async () => {
        makeRelay();
        for (const sub of ['abc.m4s', '7.m4s', '-1.m4s', 'init.mp5']) {
            const reply = await ask(`film/${sub}`);
            expect(reply.status).toBe(404);
            expectCors(reply);
        }
        const head = await ask('film/0.m4s', 'HEAD');
        expect(head.status).toBe(200);
        expect(head.body.length).toBe(0);
        expectCors(head);
        const options = await ask('film/0.m4s', 'OPTIONS');
        expect(options.status).toBe(204);
        expectCors(options);
        expect((await ask('film/index.m3u8', 'POST')).status).toBe(405);
        // HEAD and OPTIONS make nothing.
        expect(spawned).toHaveLength(0);
        makeRelay({ binary: () => null });
        const none = await ask('film/index.m3u8');
        expect(none.status).toBe(503);
        expectCors(none);
    });
});
