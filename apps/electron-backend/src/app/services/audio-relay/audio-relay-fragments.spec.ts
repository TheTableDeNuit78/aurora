/**
 * The cause of 5-5, locked without a clock (Hugo, 27 Nov 2026 at 00:32: a
 * speed gain is only done with a lock on its cause, which does not depend on
 * how busy the machine is). The bundled ffmpeg relays, with the app's own
 * arguments, a 6 s film whose only keyframes are at 0 and 4 s, as a
 * provider's film has them every few seconds. Before 5-5, ffmpeg cut a
 * fragment only at a keyframe: 2 fragments, and nothing written before 4 s of
 * film had been read. With `-frag_duration`, a fragment at least every 0.25 s.
 * After a jump between two keyframes, the picture's edit list still skips to
 * the jump: Chromium starts exactly there (`audio-relay-args.ts`).
 */
import { spawn, spawnSync } from 'node:child_process';
import {
    createReadStream,
    existsSync,
    mkdtempSync,
    rmSync,
    statSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { buildAudioRelayArgs } from './audio-relay-args';

// Read from the package, not through the app's resolveBundledFfmpeg (its own
// spec tests it): no app code runs while the file loads or in a beforeAll.
const FFMPEG = ffmpegPath && existsSync(ffmpegPath) ? ffmpegPath : null;
const FILM_SECONDS = 6;

interface Box {
    readonly type: string;
    readonly start: number;
    readonly size: number;
}

function topLevelBoxes(mp4: Buffer): Box[] {
    const boxes: Box[] = [];
    let at = 0;
    while (at + 8 <= mp4.length) {
        let size = mp4.readUInt32BE(at);
        if (size === 1) size = Number(mp4.readBigUInt64BE(at + 8));
        if (size < 8) break;
        boxes.push({
            type: mp4.toString('latin1', at + 4, at + 8),
            start: at,
            size,
        });
        at += size;
    }
    return boxes;
}

/** Every position of a four-letter box type inside `buffer`. */
function boxTypePositions(buffer: Buffer, type: string): number[] {
    const positions: number[] = [];
    for (let at = buffer.indexOf(type, 0, 'latin1'); at >= 0;) {
        positions.push(at);
        at = buffer.indexOf(type, at + 4, 'latin1');
    }
    return positions;
}

/**
 * The first track's (the picture's) edit list, in seconds: its first entry
 * that plays media (media_time ≥ 0), over the timescale of its `mdhd`.
 */
function pictureEditSkip(moov: Buffer): number | null {
    const [elst] = boxTypePositions(moov, 'elst');
    const [mdhd] = boxTypePositions(moov, 'mdhd');
    if (elst === undefined || mdhd === undefined) return null;
    const mdhdVersion = moov.readUInt8(mdhd + 4);
    const timescale = moov.readUInt32BE(
        mdhd + 4 + 4 + (mdhdVersion === 1 ? 16 : 8)
    );
    const elstVersion = moov.readUInt8(elst + 4);
    const entries = moov.readUInt32BE(elst + 8);
    const entrySize = elstVersion === 1 ? 20 : 12;
    for (let i = 0; i < entries; i++) {
        const entry = elst + 12 + i * entrySize;
        const mediaTime =
            elstVersion === 1
                ? Number(moov.readBigInt64BE(entry + 8))
                : moov.readInt32BE(entry + 4);
        if (mediaTime >= 0) return mediaTime / timescale;
    }
    return null;
}

describe('the audio relay with the bundled ffmpeg (5-5)', () => {
    let folder = '';
    let server: Server;
    let filmUrl = '';

    beforeAll(async () => {
        expect(FFMPEG).toBeTruthy();
        folder = mkdtempSync(join(tmpdir(), 'aurora-relay-'));
        const film = join(folder, 'film-ac3.mkv');
        const made = spawnSync(
            FFMPEG as string,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-y',
                '-f',
                'lavfi',
                '-i',
                'testsrc2=size=320x180:rate=25',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                String(FILM_SECONDS),
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                // One keyframe every 4 s, as in a provider's film.
                '-g',
                '100',
                '-keyint_min',
                '100',
                '-sc_threshold',
                '0',
                '-c:a',
                'ac3',
                film,
            ],
            { windowsHide: true }
        );
        expect(made.status).toBe(0);

        // Over HTTP, as a provider serves it (the relay's `-reconnect`
        // options are the HTTP protocol's), with byte ranges for `-ss`.
        server = createServer((req, res) => {
            const size = statSync(film).size;
            const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
            const start = range ? Number(range[1]) : 0;
            const end = range && range[2] ? Number(range[2]) : size - 1;
            res.writeHead(range ? 206 : 200, {
                'Content-Type': 'video/x-matroska',
                'Accept-Ranges': 'bytes',
                'Content-Length': end - start + 1,
                ...(range
                    ? { 'Content-Range': `bytes ${start}-${end}/${size}` }
                    : {}),
            });
            createReadStream(film, { start, end }).pipe(res);
        });
        await new Promise<void>((ready) =>
            server.listen(0, '127.0.0.1', ready)
        );
        filmUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/film-ac3.mkv`;
    }, 60000);

    afterAll(async () => {
        await new Promise((closed) => server?.close(closed));
        if (folder) rmSync(folder, { recursive: true, force: true });
    });

    function relay(startSeconds: number): Promise<Buffer> {
        return new Promise((done, fail) => {
            const child = spawn(
                FFMPEG as string,
                buildAudioRelayArgs({ url: filmUrl }, startSeconds),
                { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
            );
            const chunks: Buffer[] = [];
            let errors = '';
            child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
            child.stderr.on('data', (chunk: Buffer) => (errors += chunk));
            child.on('error', fail);
            child.on('close', (code) =>
                code === 0
                    ? done(Buffer.concat(chunks))
                    : fail(new Error(`ffmpeg ${code}: ${errors}`))
            );
        });
    }

    it('writes the header with a fragment every 0.25 s of film, not one per keyframe', async () => {
        const boxes = topLevelBoxes(await relay(0));
        const types = boxes.map((box) => box.type);

        expect(types.slice(0, 3)).toEqual(['ftyp', 'moov', 'moof']);
        // 6 s in fragments of 0.25 s at most: 24. One per keyframe: 2.
        expect(
            types.filter((type) => type === 'moof').length
        ).toBeGreaterThanOrEqual(20);
    }, 60000);

    it('after a jump between two keyframes, keeps the edit list that starts the picture at the jump', async () => {
        const mp4 = await relay(2.5);
        const boxes = topLevelBoxes(mp4);
        const moov = boxes.find((box) => box.type === 'moov');

        expect(moov).toBeDefined();
        const skip = pictureEditSkip(
            mp4.subarray(
                moov?.start ?? 0,
                (moov?.start ?? 0) + (moov?.size ?? 0)
            )
        );
        // The copied picture starts on the keyframe at 0 s; the edit list
        // skips the 2.5 s before the jump (one frame of 25 i/s either way).
        expect(skip).not.toBeNull();
        expect(Math.abs((skip ?? 0) - 2.5)).toBeLessThanOrEqual(0.04);
        // The 3.5 s left, still in fragments of 0.25 s at most.
        expect(
            boxes.filter((box) => box.type === 'moof').length
        ).toBeGreaterThanOrEqual(12);
    }, 60000);
});
