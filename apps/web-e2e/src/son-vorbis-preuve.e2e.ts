import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

/**
 * PROVISOIRE, jamais commité (3.50) : Chrome 161 jette-t-il les morceaux de son Vorbis dont le film ne dit pas la durée,
 * et les garde-t-il tous une fois qu'elle est dite ? Un film fabriqué comme ceux de mkvmerge : huit morceaux par bloc.
 */
test.use({
    launchOptions: {
        args: [
            '--autoplay-policy=no-user-gesture-required',
            '--mute-audio',
            '--disable-audio-output',
        ],
    },
});

const FILM_SECONDS = 12;
const LISTEN_SECONDS = 7;
const CLUSTER = 0x1f43b675;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const SIMPLE_BLOCK = 0xa3;
const VOID = 0xec;
const CHECKSUM = 0xbf;
const TRACKS = 0x1654ae6b;
const TRACK = 0xae;
const AUDIO_TRACK = 0x82;
/** 1024 samples at 48000 Hz, in nanoseconds: what a piece of this sound lasts. */
const LENGTH_SAID = Buffer.from('23e3838401458555', 'hex');

interface Element {
    readonly id: number;
    readonly start: number;
    readonly body: number;
    readonly end: number;
}

function ffmpeg(args: readonly string[], input?: Buffer): Buffer {
    return execFileSync(
        require('ffmpeg-static') as string,
        ['-hide_banner', '-loglevel', 'error', ...args],
        {
            input,
            timeout: 60_000,
            maxBuffer: 256 * 1024 * 1024,
            windowsHide: true,
        }
    );
}

function elementAt(film: Buffer, start: number): Element {
    const idWidth = Math.clz32(film[start]) - 23;
    const sizeAt = start + idWidth;
    const sizeWidth = Math.clz32(film[sizeAt]) - 23;
    const id = film.readUIntBE(start, idWidth);
    let size = film[sizeAt] & (0xff >> sizeWidth);
    let unknown = size === 0xff >> sizeWidth;
    for (let at = 1; at < sizeWidth; at++) {
        size = size * 256 + film[sizeAt + at];
        unknown &&= film[sizeAt + at] === 0xff;
    }
    const body = sizeAt + sizeWidth;
    return { id, start, body, end: unknown ? film.length : body + size };
}

function element(id: number, inside: Buffer): Buffer {
    const idWidth = id > 0xff ? 4 : 1;
    const head = Buffer.alloc(idWidth + 8);
    head.writeUIntBE(id, 0, idWidth);
    // A size on eight bytes.
    head[idWidth] = 1;
    head.writeUIntBE(inside.length, idWidth + 2, 6);
    return Buffer.concat([head, inside]);
}

/** As it is; a checksum, wrong once anything moves, becomes empty space. */
function withoutChecksum(film: Buffer, part: Element): Buffer {
    const bytes = Buffer.from(film.subarray(part.start, part.end));
    if (part.id === CHECKSUM) bytes[0] = VOID;
    return bytes;
}

/** Up to eight pieces in one block, their sizes said as Xiph does: only the block has a time. */
function lacedBlock(pieces: readonly Buffer[]): Buffer {
    // Each piece is a whole block: its track, its time on two bytes, its flags, then its sound.
    const sizes: number[] = [];
    for (const piece of pieces.slice(0, -1)) {
        let size = piece.length - 4;
        for (; size >= 255; size -= 255) sizes.push(255);
        sizes.push(size);
    }
    return element(
        SIMPLE_BLOCK,
        Buffer.concat([
            pieces[0].subarray(0, 3),
            Buffer.from([0x82, pieces.length - 1, ...sizes]),
            ...pieces.map((piece) => piece.subarray(4)),
        ])
    );
}

function lacedCluster(film: Buffer, cluster: Element): Buffer {
    const parts: Buffer[] = [];
    let pieces: Buffer[] = [];
    let place = -1;
    const flush = () => {
        if (pieces.length) parts[place] = lacedBlock(pieces);
        pieces = [];
    };
    for (let at = cluster.body; at < cluster.end;) {
        const part = elementAt(film, at);
        at = part.end;
        let block: Element | null = part.id === SIMPLE_BLOCK ? part : null;
        for (let k = part.body; part.id === BLOCK_GROUP && k < part.end;) {
            const inside = elementAt(film, k);
            if (inside.id === BLOCK) block = inside;
            k = inside.end;
        }
        if (!block || film[block.body] !== AUDIO_TRACK) {
            parts.push(withoutChecksum(film, part));
            continue;
        }
        if (!pieces.length) place = parts.push(Buffer.alloc(0)) - 1;
        pieces.push(film.subarray(block.body, block.end));
        if (pieces.length === 8) flush();
    }
    flush();
    return element(CLUSTER, Buffer.concat(parts));
}

/** The film's start; the sound's track says how long a piece lasts, whatever this ffmpeg wrote (64 samples on Linux). */
function headSaying(film: Buffer, several: 0 | 1): Buffer {
    const tracks = elementAt(
        film,
        film.lastIndexOf(Buffer.from('1654ae6b', 'hex'))
    );
    const parts: Buffer[] = [];
    let changed = 0;
    for (let at = tracks.body; at < tracks.end;) {
        const track = elementAt(film, at);
        at = track.end;
        const whole = film.subarray(track.body, track.end);
        const lacing = whole.indexOf(Buffer.from('9c8100', 'hex'));
        const length = whole.indexOf(Buffer.from('23e383', 'hex'), lacing);
        if (track.id !== TRACK || !whole.includes('A_VORBIS')) {
            parts.push(withoutChecksum(film, track));
            continue;
        }
        expect(lacing).toBeGreaterThan(0);
        expect(length).toBeGreaterThan(lacing);
        const inside = Buffer.concat([
            whole.subarray(0, length),
            LENGTH_SAID,
            whole.subarray(length + 4 + (whole[length + 3] & 0x7f)),
        ]);
        inside[lacing + 2] = several;
        parts.push(element(TRACK, inside));
        changed++;
    }
    expect(changed).toBe(1);
    return Buffer.concat([
        film.subarray(0, tracks.start),
        element(TRACKS, Buffer.concat(parts)),
    ]);
}

interface Films {
    /** As ffmpeg makes it: one piece in each block. */
    readonly plain: Buffer;
    /** Eight pieces in a block, whose length is not said. */
    readonly silent: Buffer;
    /** The same, their length said. */
    readonly said: Buffer;
}

function makeFilms(): Films {
    const made = ffmpeg([
        ...['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25'],
        ...['-f', 'lavfi', '-i', 'anoisesrc=r=48000:c=pink:a=0.5:seed=7'],
        ...['-c:v', 'libvpx', '-deadline', 'realtime', '-ac', '2'],
        ...['-c:a', 'libvorbis', '-t', `${FILM_SECONDS}`, '-live', '1'],
        ...['-f', 'matroska', 'pipe:1'],
    ]);
    const { end } = elementAt(
        made,
        made.lastIndexOf(Buffer.from('1654ae6b', 'hex'))
    );
    const clusters: Buffer[] = [];
    for (let at = end; at < made.length;) {
        const part = elementAt(made, at);
        if (part.id === CLUSTER) clusters.push(lacedCluster(made, part));
        at = part.end;
    }
    expect(clusters.length).toBeGreaterThan(0);
    const plain = Buffer.concat([headSaying(made, 0), made.subarray(end)]);
    const said = Buffer.concat([headSaying(made, 1), ...clusters]);
    const silent = Buffer.from(said);
    silent.set([VOID, 0x86], silent.indexOf(LENGTH_SAID));
    return { plain, silent, said };
}

/** 8 000 points a second, both channels added. */
function reduced(pcm: Float32Array): Float32Array {
    const out = new Float32Array(Math.floor(pcm.length / 12));
    for (let i = 0; i < out.length; i++) {
        let sum = 0;
        for (let k = i * 12; k < (i + 1) * 12; k++) sum += pcm[k];
        out[i] = sum / 12;
    }
    return out;
}

function likeness(
    a: Float32Array,
    i: number,
    b: Float32Array,
    j: number,
    n: number
): number {
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let k = 0; k < n; k++) {
        ab += a[i + k] * b[j + k];
        aa += a[i + k] ** 2;
        bb += b[j + k] ** 2;
    }
    return aa > 1e-7 * n && bb > 1e-7 * n ? ab / Math.sqrt(aa * bb) : 0;
}

/** The share of tenths of a second found in the film's own sound, at their place. */
function judge(
    heard: Float32Array,
    film: Float32Array
): { part: number; tenths: number } {
    const start = heard.findIndex((value) => Math.abs(value) > 1e-4);
    if (start < 0) return { part: 0, tenths: 0 };
    let best = { likeness: -1, shift: 0 };
    for (let s = start; s + 2000 <= heard.length; s += 16_000) {
        for (let j = 0; j + 2000 <= film.length; j++) {
            const found = likeness(heard, s, film, j, 2000);
            if (found > best.likeness) best = { likeness: found, shift: j - s };
        }
    }
    let good = 0;
    let tenths = 0;
    for (let i = start; i + 800 <= heard.length; i += 800) {
        const j = i + best.shift;
        if (j < 400 || j + 1200 > film.length) continue;
        tenths++;
        let found = 0;
        for (let d = -400; d <= 400; d++)
            found = Math.max(found, likeness(heard, i, film, j + d, 800));
        if (found > 0.9) good++;
    }
    return { part: tenths ? Math.round((100 * good) / tenths) : 0, tenths };
}

let server: Server;
let base: string;
let films: Films;
let sound: Float32Array;

test.beforeAll(async () => {
    films = makeFilms();
    const pcm = ffmpeg(
        ['-i', 'pipe:0', '-vn', '-ac', '2', '-f', 'f32le', 'pipe:1'],
        films.plain
    );
    sound = reduced(
        new Float32Array(
            pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length)
        )
    );
    server = createServer((ask, answer) => {
        const film = films[(ask.url ?? '').slice(1, -4) as keyof Films];
        if (!film) {
            answer.writeHead(200, { 'Content-Type': 'text/html' });
            answer.end('<!doctype html><meta charset="utf-8">');
            return;
        }
        const range = /bytes=(\d+)-(\d*)/.exec(ask.headers.range ?? '');
        const from = Number(range?.[1] ?? 0);
        const to = range?.[2] ? Number(range[2]) : film.length - 1;
        answer.writeHead(range ? 206 : 200, {
            'Content-Type': 'video/x-matroska',
            'Accept-Ranges': 'bytes',
            'Content-Length': to - from + 1,
            ...(range && {
                'Content-Range': `bytes ${from}-${to}/${film.length}`,
            }),
        });
        answer.end(film.subarray(from, to + 1));
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => {
    server?.close();
});

for (const [name, whole] of [
    ['plain', true],
    ['silent', false],
    ['said', true],
] as const) {
    test(`le son du film « ${name} » : ${whole ? 'entier' : 'troué'}`, async ({
        page,
        browser,
    }) => {
        await page.goto(`${base}/`);
        const heard = await page.evaluate(
            async ({ url, seconds }) => {
                const context = new AudioContext({ sampleRate: 48000 });
                const video = document.createElement('video');
                video.src = url;
                document.body.append(video);
                await new Promise<void>((ready, failed) => {
                    video.oncanplay = () => ready();
                    video.onerror = () =>
                        failed(new Error(video.error?.message ?? 'error'));
                });
                const code = `registerProcessor('tap', class extends AudioWorkletProcessor {
                    process([input]) {
                        if (input.length) {
                            const out = new Float32Array(input[0].length);
                            for (const channel of input)
                                for (let i = 0; i < out.length; i++) out[i] += channel[i] / input.length;
                            this.port.postMessage(out);
                        }
                        return true;
                    }
                });`;
                await context.audioWorklet.addModule(
                    URL.createObjectURL(
                        new Blob([code], { type: 'text/javascript' })
                    )
                );
                const tap = new AudioWorkletNode(context, 'tap', {
                    channelCount: 2,
                    channelCountMode: 'explicit',
                });
                const blocks: Float32Array[] = [];
                tap.port.onmessage = ({ data }) => blocks.push(data);
                context.createMediaElementSource(video).connect(tap);
                await context.resume();
                await video.play();
                await new Promise((done) => setTimeout(done, seconds * 1000));
                const at = video.currentTime;
                const bytes = (
                    video as HTMLVideoElement & {
                        webkitAudioDecodedByteCount: number;
                    }
                ).webkitAudioDecodedByteCount;
                video.pause();
                await context.close();
                const all = blocks.flatMap((block) => Array.from(block));
                const points: number[] = [];
                for (let i = 0; i + 6 <= all.length; i += 6)
                    points.push(
                        all.slice(i, i + 6).reduce((a, b) => a + b, 0) / 6
                    );
                return { at, bytes, points };
            },
            { url: `${base}/${name}.mkv`, seconds: LISTEN_SECONDS }
        );
        const { part, tenths } = judge(Float32Array.from(heard.points), sound);
        const said = `Chromium ${browser.version()}, film « ${name} » : ${part} % du son retrouvé sur ${tenths} dixièmes ; ${heard.bytes} octets de son décodés ; le film est à ${heard.at.toFixed(2)} s`;
        console.log(said);
        expect(browser.version().split('.')[0], said).toBe('161');
        expect(whole ? part >= 90 && tenths >= 20 : part < 50, said).toBe(true);
    });
}
