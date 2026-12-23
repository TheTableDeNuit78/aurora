/**
 * The films of the subtitle e2e (C301): a real file made by ffmpeg, served by
 * a mock portal whose films are all this one (byte ranges served); every
 * other request goes on to the Xtream mock server.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { xtreamMockServer } from './electron-test-fixtures';

export const FILM_SECONDS = 40;

/** One line every 2 s: « <word> N » from second N to N + 1.5. */
function srt(word: string): string {
    const time = (seconds: number) => {
        const whole = Math.floor(seconds);
        const ms = Math.round((seconds - whole) * 1000);
        return `00:00:${String(whole).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    };
    const lines: string[] = [];
    for (let n = 1, i = 1; n < FILM_SECONDS - 1; n += 2, i++) {
        lines.push(
            String(i),
            `${time(n)} --> ${time(n + 1.5)}`,
            `${word} ${n}`,
            ''
        );
    }
    return lines.join('\n');
}

export interface TestFilm {
    readonly bytes: Buffer;
    readonly contentType: string;
    /** What the portal's lists and sheets say the film's file is. */
    readonly extension: 'mkv' | 'mp4';
}

/**
 * 40 s of H.264. `matroska-ac3`: a Matroska file whose AC-3 sound Chromium
 * drops (the relay takes it); `mp4-aac`: an MP4 the element plays as it is.
 * With `subtitles`, two text tracks: French (« Bonjour N »), and English
 * titled « SDH » (« Hello N »).
 */
export function makeTestFilm(
    kind: 'matroska-ac3' | 'mp4-aac',
    subtitles: boolean
): TestFilm {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-subs-'));
    const mp4 = kind === 'mp4-aac';
    const file = join(dir, mp4 ? 'film.mp4' : 'film.mkv');
    try {
        const subtitleInputs: string[] = [];
        const subtitleOutputs: string[] = [];
        if (subtitles) {
            writeFileSync(join(dir, 'fr.srt'), srt('Bonjour'));
            writeFileSync(join(dir, 'en.srt'), srt('Hello'));
            subtitleInputs.push(
                '-i',
                join(dir, 'fr.srt'),
                '-i',
                join(dir, 'en.srt')
            );
            subtitleOutputs.push(
                '-map',
                '2:s',
                '-map',
                '3:s',
                '-c:s',
                mp4 ? 'mov_text' : 'srt',
                '-metadata:s:s:0',
                'language=fre',
                '-metadata:s:s:1',
                'language=eng',
                '-metadata:s:s:1',
                'title=SDH'
            );
        }
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                `testsrc=size=320x240:rate=25:duration=${FILM_SECONDS}`,
                '-f',
                'lavfi',
                '-i',
                `sine=frequency=440:sample_rate=48000:duration=${FILM_SECONDS}`,
                ...subtitleInputs,
                '-map',
                '0:v',
                '-map',
                '1:a',
                ...subtitleOutputs,
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                '-g',
                '25',
                '-c:a',
                mp4 ? 'aac' : 'ac3',
                '-b:a',
                '128k',
                // The element starts an MP4 without reading it to its end.
                ...(mp4 ? ['-movflags', '+faststart'] : []),
                file,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return {
            bytes: readFileSync(file),
            contentType: mp4 ? 'video/mp4' : 'video/x-matroska',
            extension: mp4 ? 'mp4' : 'mkv',
        };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

const u16 = (value: number) => [value >> 8, value & 255];

function pgsSegment(type: number, seconds: number, body: number[]): Buffer {
    const head = Buffer.alloc(13);
    head.write('PG', 0, 'latin1');
    head.writeUInt32BE(seconds * 90000, 2);
    head.writeUInt8(type, 10);
    head.writeUInt16BE(body.length, 11);
    return Buffer.concat([head, Buffer.from(body)]);
}

/** A picture's width tells its second: {@link pictureSecond}. */
const PICTURE_WIDTH = 300;
export const pictureSecond = (width: number) => (width - PICTURE_WIDTH) / 10;

/**
 * A Blu-ray's subtitles: from second N to N + 1.5, as the text ones, a white
 * bar edged in black at the foot of a 1920 × 1080 plane.
 */
function pgs(): Buffer {
    const parts: Buffer[] = [];
    const plane = [...u16(1920), ...u16(1080), 0x10];
    for (let n = 1; n < FILM_SECONDS - 1; n += 2) {
        const width = PICTURE_WIDTH + 10 * n;
        const at = [...u16((1920 - width) / 2), ...u16(960)];
        const size = [...u16(width), ...u16(60)];
        const window = [1, 0, ...at, ...size];
        const data: number[] = [];
        for (let line = 0; line < 60; line++) {
            const colour = line < 6 || line >= 54 ? 2 : 1;
            data.push(0, 0xc0 | (width >> 8), width & 255, colour, 0, 0);
        }
        parts.push(
            pgsSegment(0x16, n, [
                ...[...plane, ...u16(n - 1), 0x80, 0, 0, 1],
                ...[0, 0, 0, 0, ...at],
            ]),
            pgsSegment(0x17, n, window),
            pgsSegment(0x14, n, [
                ...[0, 0],
                ...[1, 235, 128, 128, 255],
                ...[2, 16, 128, 128, 255],
            ]),
            pgsSegment(0x15, n, [
                ...[0, 0, 0, 0xc0, 0, ...u16(data.length + 4), ...size],
                ...data,
            ]),
            pgsSegment(0x80, n, []),
            pgsSegment(0x16, n + 1.5, [...plane, ...u16(n), 0, 0, 0, 0]),
            pgsSegment(0x17, n + 1.5, window),
            pgsSegment(0x80, n + 1.5, [])
        );
    }
    return Buffer.concat(parts);
}

/** `film` with a German track more, its lines pictures (idea 17). */
export function withPictureSubtitles(film: TestFilm): TestFilm {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-subs-picture-'));
    try {
        const input = join(dir, 'in.mkv');
        const output = join(dir, 'out.mkv');
        writeFileSync(input, film.bytes);
        writeFileSync(join(dir, 'de.sup'), pgs());
        execFileSync(
            ffmpeg,
            [
                ...['-hide_banner', '-loglevel', 'error'],
                ...['-i', input, '-i', join(dir, 'de.sup')],
                ...['-map', '0', '-map', '1', '-c', 'copy'],
                ...['-metadata:s:s:2', 'language=ger', output],
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return { ...film, bytes: readFileSync(output) };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * The mock portal, whose films are all `film`. The Xtream mock server draws
 * each film's extension from its number; with `sameExtension` its lists and
 * sheets name `film`'s own, so the first card plays the way the file asks.
 */
export async function createFilmPortal(film: TestFilm, sameExtension = false) {
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (/^\/(movie|series)\//.test(incoming.pathname)) {
            const bytes = film.bytes;
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2]
                ? Math.min(Number(range[2]), bytes.length - 1)
                : bytes.length - 1;
            response
                .writeHead(range ? 206 : 200, {
                    'content-type': film.contentType,
                    'cache-control': 'no-store',
                    'accept-ranges': 'bytes',
                    'content-length': end - start + 1,
                    ...(range
                        ? {
                              'content-range': `bytes ${start}-${end}/${bytes.length}`,
                          }
                        : {}),
                })
                .end(bytes.subarray(start, end + 1));
            return;
        }
        try {
            const upstream = new URL(xtreamMockServer);
            upstream.pathname = incoming.pathname;
            upstream.search = incoming.search;
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(10_000),
            });
            const text = await result.text();
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(
                    sameExtension
                        ? text.replace(
                              /"container_extension":"\w*"/g,
                              `"container_extension":"${film.extension}"`
                          )
                        : text
                );
        } catch {
            response.writeHead(502).end();
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing port');
    }
    return {
        origin: `http://127.0.0.1:${address.port}`,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}
