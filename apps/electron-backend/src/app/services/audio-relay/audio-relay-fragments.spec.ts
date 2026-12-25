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
 *
 * 5-LECTEUR-GESTES-F5: a jump served from what the relay already converted
 * (`audio-relay-kept.ts`) gives the element the same pictures, at the same
 * instants, as an ffmpeg started there.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
    copyFileSync,
    createReadStream,
    existsSync,
    mkdtempSync,
    rmSync,
    statSync,
} from 'node:fs';
import { createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { buildAudioRelayArgs } from './audio-relay-args';
import { AudioRelayServer } from './audio-relay.server';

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

    /** Next to `filmUrl`: an H.264 picture and an AC-3 sound. */
    function makeFilm(name: string, seconds: number, picture: string[] = []) {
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
                String(seconds),
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                ...picture,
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
                join(folder, name),
            ],
            { windowsHide: true }
        );
        expect(made.status).toBe(0);
    }

    beforeAll(async () => {
        expect(FFMPEG).toBeTruthy();
        folder = mkdtempSync(join(tmpdir(), 'aurora-relay-'));
        makeFilm('film-ac3.mkv', FILM_SECONDS);

        // Over HTTP, as a provider serves it (the relay's `-reconnect`
        // options are the HTTP protocol's), with byte ranges for `-ss`.
        server = createServer((req, res) => {
            const film = join(folder, basename(req.url ?? ''));
            const size = statSync(film).size;
            const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
            const start = range ? Number(range[1]) : 0;
            const end = range && range[2] ? Number(range[2]) : size - 1;
            res.writeHead(range ? 206 : 200, {
                // Said of another film, ffmpeg would take it for a Matroska.
                ...(film.endsWith('.mkv')
                    ? { 'Content-Type': 'video/x-matroska' }
                    : {}),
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

    function relay(
        startSeconds: number,
        url = filmUrl,
        convertVideo = false
    ): Promise<Buffer> {
        return new Promise((done, fail) => {
            const child = spawn(
                FFMPEG as string,
                buildAudioRelayArgs({ url, convertVideo }, startSeconds),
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

    /** A track's frames and their instants, as `read` has them decoded. */
    function decoded(mp4: Buffer, track: string, read: string[] = []) {
        const { stdout } = spawnSync(
            FFMPEG as string,
            [
                ...['-hide_banner', '-loglevel', 'error', '-copyts'],
                ...[...read, '-i', 'pipe:0', '-map', track],
                // Each picture as it is, none added nor dropped.
                ...(track === '0:v:0' ? ['-fps_mode', 'passthrough'] : []),
                ...['-f', 'framemd5', '-'],
            ],
            { input: mp4, windowsHide: true, maxBuffer: 1 << 28 }
        );
        const text = stdout.toString();
        const [, over, under] = /#tb 0: (\d+)\/(\d+)/.exec(text) ?? [];
        const tick = (1000 * Number(over)) / Number(under);
        return text
            .split('\n')
            .filter((line) => /^\d+,/.test(line))
            .map((line) => line.split(/,\s*/))
            .map(([, , at, , , md5]) => ({
                ms: Math.round(Number(at) * tick),
                md5,
            }));
    }

    it('a converted picture has a keyframe every 2 s of film: a jump inside it decodes no more than that for nothing', async () => {
        const mp4 = await relay(0, filmUrl, true);
        const keyframes = decoded(mp4, '0:v:0', ['-skip_frame', 'nokey']);
        expect(keyframes.map(({ ms }) => ms)).toEqual([0, 2000, 4000]);
    }, 60000);

    /** What the element shows: each picture and its instant; the sound's. */
    function shown(mp4: Buffer) {
        const sound = decoded(mp4, '0:a:0').map(({ ms }) => ms);
        return {
            // Before 0: decoded for what follows, never shown.
            pictures: decoded(mp4, '0:v:0').filter(({ ms }) => ms >= 0),
            soundFrom: sound[0],
            soundTo: sound[sound.length - 1],
        };
    }

    it('a jump inside what the relay converted shows what an ffmpeg started there shows, without starting one', async () => {
        // Pictures decoded in another order than shown, as a provider's.
        makeFilm('film-b.mkv', 10, ['-bf', '3']);
        const url = filmUrl.replace('film-ac3', 'film-b');
        let started = 0;
        const player = new AudioRelayServer({
            binary: () => FFMPEG,
            keepConverted: true,
            spawnProcess: (binary, args) => {
                started += 1;
                return spawn(binary, args, {
                    windowsHide: true,
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
            },
        });
        const opened = await player.open({ url }, 1);
        const ask = (start: number) =>
            new Promise<Buffer>((done, fail) => {
                get(`${opened?.url}?start=${start}`, (response) => {
                    const chunks: Buffer[] = [];
                    response.on('data', (chunk: Buffer) => chunks.push(chunk));
                    response.on('end', () => done(Buffer.concat(chunks)));
                }).on('error', fail);
            });
        try {
            // The request that starts ffmpeg: its bytes, untouched.
            expect((await ask(1.3)).equals(await relay(1.3, url))).toBe(true);
            // Between two keyframes, on the picture before one, on it, just after.
            for (const start of [2.5, 3.96, 4, 4.04, 6.7]) {
                const kept = shown(await ask(start));
                const restarted = shown(await relay(start, url));
                expect(kept.pictures.length).toBeGreaterThan(50);
                expect(kept.pictures).toEqual(restarted.pictures);
                expect(kept.soundFrom).toBe(0);
                // Encoded from another instant: one AAC frame apart at most.
                expect(
                    Math.abs(kept.soundTo - restarted.soundTo)
                ).toBeLessThanOrEqual(22);
            }
            expect(started).toBe(1);
            // Before its start: the picture is there from the keyframe, the
            // sound was never converted.
            await ask(1);
            expect(started).toBe(2);
        } finally {
            player.shutdown();
        }
    }, 60000);

    // 5-REPRISE-RELAYEE-IMAGE-CLE-F3 (C658 B): exact, a resume waited for all
    // that lies between the keyframe and its second.
    it('asked near a second, starts on the keyframe before it, its sound with it, and says which', async () => {
        makeFilm('film-b.mkv', 10, ['-bf', '3']);
        const url = filmUrl.replace('film-ac3', 'film-b');
        const made = spawnSync(
            FFMPEG as string,
            [
                ...['-y', '-i', join(folder, 'film-b.mkv'), '-map', '0:a'],
                ...['-c', 'copy', join(folder, 'sound.mka')],
            ],
            { windowsHide: true }
        );
        expect(made.status).toBe(0);
        let started = 0;
        const opened = async (url: string) => {
            const player = new AudioRelayServer({
                binary: () => FFMPEG,
                keepConverted: true,
                spawnProcess: (binary, args) => {
                    started += 1;
                    return spawn(binary, args, {
                        windowsHide: true,
                        stdio: ['ignore', 'pipe', 'pipe'],
                    });
                },
            });
            const film = await player.open({ url }, 1);
            const ask = (query: string) =>
                new Promise<Buffer>((done, fail) => {
                    get(`${film?.url}?start=${query}`, (response) => {
                        const chunks: Buffer[] = [];
                        response.on('data', (chunk: Buffer) =>
                            chunks.push(chunk)
                        );
                        response.on('end', () => done(Buffer.concat(chunks)));
                    }).on('error', fail);
                });
            return { player, ask };
        };
        const saidBy = (mp4: Buffer) =>
            /aurora-start:([\d.]{10})/.exec(mp4.toString('latin1'))?.[1];
        const exact = shown(await relay(4, url));
        // 4 itself, where the last visit started, never the keyframe before.
        for (const second of ['6.7', '4']) {
            const { player, ask } = await opened(url);
            started = 0;
            try {
                const mp4 = await ask(`${second}&near=1`);
                expect(saidBy(mp4)).toBe('000004.000');
                const near = shown(mp4);
                expect(near.pictures).toEqual(exact.pictures);
                // Kept from the keyframe: thrown away up to 6.7, it began at 2700.
                expect(near.soundFrom).toBeLessThanOrEqual(40);
                expect(
                    Math.abs(near.soundTo - exact.soundTo)
                ).toBeLessThanOrEqual(22);
                // Converted already: exact, and its own second said.
                expect(saidBy(await ask('5'))).toBe('000005.000');
                expect(started).toBe(1);
            } finally {
                player.shutdown();
            }
        }

        // No picture to start on: its second, as asked, and none said.
        const { player, ask } = await opened(
            url.replace('film-b.mkv', 'sound.mka')
        );
        try {
            const mp4 = await ask('6.7&near=1');
            expect(saidBy(mp4)).toBeUndefined();
            const heard = decoded(mp4, '0:a:0').map(({ ms }) => ms);
            expect(heard[0]).toBeLessThanOrEqual(40);
            expect(heard[heard.length - 1]).toBeGreaterThan(3000);
        } finally {
            player.shutdown();
        }

        // MPEG-TS is entered between two keyframes: its first picture is at
        // 8, past the second asked. Nothing is skipped to reach it, whether
        // its address says what it is (exact) or not.
        const ts = join(folder, 'film-b.ts');
        const wrapped = spawnSync(
            FFMPEG as string,
            ['-y', '-i', join(folder, 'film-b.mkv'), '-c', 'copy', ts],
            { windowsHide: true }
        );
        expect(wrapped.status).toBe(0);
        copyFileSync(ts, join(folder, 'film-b.bin'));
        for (const [name, said] of [
            ['film-b.bin', '000006.700'],
            ['film-b.ts', undefined],
        ] as const) {
            const address = url.replace('film-b.mkv', name);
            const today = shown(await relay(6.7, address));
            expect(today.pictures[0].ms).toBeGreaterThan(1000);
            const { player, ask } = await opened(address);
            try {
                const mp4 = await ask('6.7&near=1');
                expect(saidBy(mp4)).toBe(said);
                const near = shown(mp4);
                expect(near.pictures.map(({ md5 }) => md5)).toEqual(
                    today.pictures.map(({ md5 }) => md5)
                );
                expect(
                    Math.abs(near.pictures[0].ms - today.pictures[0].ms)
                ).toBeLessThanOrEqual(10);
                expect(near.soundFrom).toBeLessThanOrEqual(150);
            } finally {
                player.shutdown();
            }
        }
    }, 60000);
});
