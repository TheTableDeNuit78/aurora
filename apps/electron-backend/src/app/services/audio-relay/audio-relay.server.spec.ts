import { EventEmitter } from 'node:events';
import { get, type IncomingMessage, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { PassThrough } from 'node:stream';
import { buildAudioRelayArgs } from './audio-relay-args';
import { DVD_NUT, pngLines } from './audio-relay-picture.spec-data';
import {
    AudioRelayServer,
    type RelayProcess,
    type SpawnRelayProcess,
} from './audio-relay.server';

class FakeProcess extends EventEmitter implements RelayProcess {
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    killed = false;

    constructor(readonly args: string[]) {
        super();
    }

    kill(): boolean {
        if (this.killed) return false;
        this.killed = true;
        this.stdout.end();
        this.emit('close', null);
        return true;
    }
}

function setup(
    options: {
        binary?: string | null;
        maxSessions?: number;
        probeTimeoutMs?: number;
        host?: string;
        everyAudioTrack?: boolean;
        endsWhenCut?: boolean;
        warn?: (message: string) => void;
    } = {}
) {
    const processes: FakeProcess[] = [];
    const spawnProcess: SpawnRelayProcess = (_binary, args) => {
        const child = new FakeProcess(args);
        processes.push(child);
        return child;
    };
    const server = new AudioRelayServer({
        binary: () =>
            options.binary === undefined ? '/bin/ffmpeg' : options.binary,
        spawnProcess,
        maxSessions: options.maxSessions,
        probeTimeoutMs: options.probeTimeoutMs,
        host: options.host,
        everyAudioTrack: options.everyAudioTrack,
        endsWhenCut: options.endsWhenCut,
        warn: options.warn,
    });
    return { server, processes };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function fetchStatus(url: string, method = 'GET'): Promise<number> {
    return new Promise((resolve, reject) => {
        const req = httpRequest(url, { method }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
        });
        req.on('error', reject);
        req.end();
    });
}

/** Opens a GET, waits for the headers, and hands back the response. */
function openStream(url: string) {
    return new Promise<{
        status: number;
        type: string | undefined;
        body: Promise<string>;
        abort: () => void;
    }>((resolve, reject) => {
        const req = get(url, (res) => {
            const chunks: Buffer[] = [];
            const body = new Promise<string>((done) => {
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('end', () => done(Buffer.concat(chunks).toString()));
                res.on('aborted', () => done(Buffer.concat(chunks).toString()));
                res.on('error', () => done(Buffer.concat(chunks).toString()));
            });
            resolve({
                status: res.statusCode ?? 0,
                type: res.headers['content-type'],
                body,
                abort: () => req.destroy(),
            });
        });
        req.on('error', reject);
    });
}

const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i += 1) {
        await new Promise((r) => setTimeout(r, 10));
    }
};

const SOURCE = {
    url: 'http://panel.example/movie/u/p/42.mkv',
    userAgent: 'VLC/3.0',
};

describe('AudioRelayServer', () => {
    let current: AudioRelayServer | null = null;
    afterEach(() => {
        current?.shutdown();
        current = null;
    });

    it('streams ffmpeg from the asked second, on loopback, as video/mp4', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);

        expect(opened?.url).toMatch(
            /^http:\/\/127\.0\.0\.1:\d+\/audio-relay\/[A-Za-z0-9_-]{24}$/
        );
        const pending = openStream(`${opened?.url}?start=12.5`);
        await waitFor(() => processes.length === 1);
        const args = processes[0].args;
        expect(args[args.indexOf('-ss') + 1]).toBe('12.5');
        expect(args[args.indexOf('-i') + 1]).toBe(SOURCE.url);
        expect(args[args.indexOf('-user_agent') + 1]).toBe('VLC/3.0');

        processes[0].stdout.write('frag');
        const stream = await pending;
        expect(stream.status).toBe(200);
        expect(stream.type).toBe('video/mp4');
        processes[0].stdout.write('ment');
        processes[0].stdout.end();
        processes[0].emit('close', 0);
        await expect(stream.body).resolves.toBe('fragment');
    });

    // DEFAUT-CHAINE-SON-AC3-F7: a channel whose sound Chromium refuses.
    it('gives a channel back as the MPEG-TS the page may read, one ffmpeg at a time, and tells a failure without its address', async () => {
        const warn = jest.fn();
        const { server, processes } = setup({ warn });
        current = server;
        const url = 'http://panel.example/live/u/p/7.ts';
        const opened = await server.open({ url }, 1, { live: true });
        const ask = () =>
            new Promise<IncomingMessage>((resolve, reject) => {
                get(`${opened?.url}`, (answer) => {
                    answer.resume();
                    resolve(answer);
                }).on('error', reject);
            });
        const readable = {
            'access-control-allow-origin': '*',
            'content-type': 'video/mp2t',
        };

        const playing = ask();
        await waitFor(() => processes.length === 1);
        const { args } = processes[0];
        // Before `-i`: how long the source is read before its picture leaves.
        expect(args.slice(0, 2)).toEqual(['-analyzeduration', '1000000']);
        expect(args[args.indexOf('-c:v') + 1]).toBe('copy');
        expect(args[args.indexOf('-c:a') + 1]).toBe('aac');
        expect(args.slice(-3)).toEqual(['-f', 'mpegts', 'pipe:1']);
        // Alone, it would take the place a parent has just got.
        expect(args).not.toContain('-reconnect');
        processes[0].stdout.write('ts');
        const answer = await playing;
        expect(answer.statusCode).toBe(200);
        expect(answer.headers).toMatchObject(readable);

        // Started again after a cut: the older one lets go of its place first.
        const again = ask();
        await waitFor(() => processes.length === 2);
        expect(processes[0].killed).toBe(true);
        processes[1].stderr.write(`Error opening input file ${url}.`);
        processes[1].stdout.end();
        processes[1].emit('close', 1);
        const refused = await again;
        expect(refused.statusCode).toBe(502);
        expect(refused.headers).toMatchObject(readable);
        expect(warn).toHaveBeenCalled();
        expect(JSON.stringify(warn.mock.calls)).not.toContain('/u/p/');
    });

    it.each([
        ['the PC player (everyAudioTrack)', true, '0:a?'],
        ['the TV server (left off)', undefined, '0:a:0?'],
    ])(
        'C288: %s maps its sound tracks so',
        async (_who, everyAudioTrack, map) => {
            const { server, processes } = setup({ everyAudioTrack });
            current = server;
            const opened = await server.open(SOURCE, 1);
            const pending = openStream(`${opened?.url}`);
            await waitFor(() => processes.length === 1);
            const args = processes[0].args;
            const maps = args.filter((_arg, at) => args[at - 1] === '-map');
            expect(maps).toEqual(['0:v:0?', map]);
            processes[0].stdout.end('x');
            processes[0].emit('close', 0);
            await (
                await pending
            ).body;
        }
    );

    // 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1 (Hugo, 22 Dec 2026, #2628): his
    // provider keeps the most recent connection, and his parents share it.
    it.each([
        ['the player, on an account', true, SOURCE.url, false],
        ['the player, a file of nobody’s', true, 'http://f.example/42', true],
        ['the TV (left off)', undefined, SOURCE.url, true],
    ])(
        'cut, ffmpeg connects again by itself or not: %s',
        async (_who, endsWhenCut, url, reconnects) => {
            const { server, processes } = setup({ endsWhenCut });
            current = server;
            const opened = await server.open({ url }, 1);
            // `near`: exact all the same, nothing here moves a stream's 0 to
            // its keyframe (`keepConverted`, the PC's player alone).
            const pending = openStream(`${opened?.url}?start=12.5&near=1`);
            await waitFor(() => processes.length === 1);
            expect(processes[0].args).toEqual(
                buildAudioRelayArgs({ url }, 12.5, false, [], !reconnects)
            );
            processes[0].stdout.end('x');
            processes[0].emit('close', 0);
            await (
                await pending
            ).body;
        }
    );

    it.each([
        ['?audio=1', '0:a:1?'],
        ['?start=40&audio=0', '0:a:0?'],
        // Not a track: the relay keeps its own choice, every one.
        ['?audio=32', '0:a?'],
        ['?audio=-1', '0:a?'],
        ['?audio=a', '0:a?'],
    ])(
        'C416 A: the phone asks for one sound track — %s maps %s',
        async (query, map) => {
            const { server, processes } = setup({ everyAudioTrack: true });
            current = server;
            const opened = await server.open(SOURCE, 1);
            const pending = openStream(`${opened?.url}${query}`);
            await waitFor(() => processes.length === 1);
            const args = processes[0].args;
            const maps = args.filter((_arg, at) => args[at - 1] === '-map');
            expect(maps).toEqual(['0:v:0?', map]);
            processes[0].stdout.end('x');
            processes[0].emit('close', 0);
            await (
                await pending
            ).body;
        }
    );

    it('answers 502 when ffmpeg stops before its first byte, so the element raises an error', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);

        const status = fetchStatus(`${opened?.url}`);
        await waitFor(() => processes.length === 1);
        processes[0].stderr.write('Could not find tag for codec vp8');
        processes[0].stdout.end();
        processes[0].emit('close', 1);

        await expect(status).resolves.toBe(502);
    });

    it('stops the older ffmpeg when the same playback jumps', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);

        const pendingFirst = openStream(`${opened?.url}?start=0`);
        await waitFor(() => processes.length === 1);
        processes[0].stdout.write('a');
        const first = await pendingFirst;
        const pendingSecond = openStream(`${opened?.url}?start=600`);
        await waitFor(() => processes.length === 2);

        expect(processes[0].killed).toBe(true);
        expect(processes[1].killed).toBe(false);
        expect(processes[1].args).toContain('600');
        processes[1].stdout.write('b');
        const second = await pendingSecond;
        expect(second.status).toBe(200);
        first.abort();
        second.abort();
    });

    it('kills ffmpeg when the element lets go of the stream', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);

        const pending = openStream(`${opened?.url}`);
        await waitFor(() => processes.length === 1);
        processes[0].stdout.write('a');
        const stream = await pending;
        stream.abort();
        await waitFor(() => processes[0].killed);

        expect(processes[0].killed).toBe(true);
    });

    it('answers 404 to an unknown or closed token, and kills what a closed one ran', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);
        const base = opened?.url.replace(/[^/]+$/, '') ?? '';

        expect(await fetchStatus(`${base}not-a-token`)).toBe(404);
        const pending = openStream(`${opened?.url}`);
        await waitFor(() => processes.length === 1);
        processes[0].stdout.write('a');
        const stream = await pending;
        server.close(opened?.token ?? '');

        expect(processes[0].killed).toBe(true);
        expect(await fetchStatus(`${opened?.url}`)).toBe(404);
        stream.abort();
    });

    it('refuses anything but GET and HEAD, and spawns nothing for HEAD', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);

        expect(await fetchStatus(`${opened?.url}`, 'POST')).toBe(405);
        expect(await fetchStatus(`${opened?.url}`, 'HEAD')).toBe(200);
        expect(processes).toHaveLength(0);
    });

    it('closes the sessions of a closed page only', async () => {
        const { server } = setup();
        current = server;
        await server.open(SOURCE, 1);
        await server.open(SOURCE, 1);
        const other = await server.open(SOURCE, 2);

        server.closeOwner(1);

        expect(server.openSessions).toBe(1);
        expect(await fetchStatus(`${other?.url}`, 'HEAD')).toBe(200);
    });

    it("C329 a: close with an owner closes its token only (the phone never closes a PC page's film)", async () => {
        const { server } = setup();
        current = server;
        const page = await server.open(SOURCE, 12);
        const phone = await server.open(SOURCE, -1);

        server.close(`${page?.token}`, -1);
        expect(server.openSessions).toBe(2);
        expect(await fetchStatus(`${page?.url}`, 'HEAD')).toBe(200);

        server.close(`${phone?.token}`, -1);
        expect(server.openSessions).toBe(1);
        expect(await fetchStatus(`${phone?.url}`, 'HEAD')).toBe(404);
        server.close('unknown', -1);
        expect(server.openSessions).toBe(1);

        // Without an owner, as the PC player closes: as before.
        server.close(`${page?.token}`);
        expect(server.openSessions).toBe(0);
        expect(await fetchStatus(`${page?.url}`, 'HEAD')).toBe(404);
    });

    it('keeps at most maxSessions, closing the oldest', async () => {
        const { server } = setup({ maxSessions: 2 });
        current = server;
        const first = await server.open(SOURCE, 1);
        await server.open(SOURCE, 1);
        await server.open(SOURCE, 1);

        expect(server.openSessions).toBe(2);
        expect(await fetchStatus(`${first?.url}`, 'HEAD')).toBe(404);
    });

    it('opens nothing without a bundled ffmpeg', async () => {
        const { server } = setup({ binary: null });
        current = server;

        await expect(server.open(SOURCE, 1)).resolves.toBeNull();
        expect(server.openSessions).toBe(0);
    });

    it('listens on the address it is given (the TV reads the PC over the home network, C228 d)', async () => {
        const { server } = setup({ host: '127.0.0.2' });
        current = server;
        const opened = await server.open(SOURCE, 1);

        expect(opened?.url).toMatch(
            /^http:\/\/127\.0\.0\.2:\d+\/audio-relay\/[A-Za-z0-9_-]{24}$/
        );
        expect(await fetchStatus(`${opened?.url}`, 'HEAD')).toBe(200);
    });

    it('a session kept for one reader answers 404 to any other machine, and spawns nothing', async () => {
        const { server, processes } = setup();
        current = server;
        const forTv = await server.open(SOURCE, 1, {
            allowFrom: '192.168.1.167',
        });
        const forUs = await server.open(SOURCE, 1, {
            allowFrom: '::ffff:127.0.0.1',
        });

        expect(await fetchStatus(`${forTv?.url}`)).toBe(404);
        expect(processes).toHaveLength(0);
        expect(await fetchStatus(`${forUs?.url}`, 'HEAD')).toBe(200);
    });

    it('kills every ffmpeg at shutdown', async () => {
        const { server, processes } = setup();
        current = server;
        const a = await server.open(SOURCE, 1);
        const b = await server.open(SOURCE, 2);
        const pendingA = openStream(`${a?.url}`);
        await waitFor(() => processes.length === 1);
        processes[0].stdout.write('a');
        const streamA = await pendingA;
        const pendingB = openStream(`${b?.url}`);
        await waitFor(() => processes.length === 2);
        processes[1].stdout.write('b');
        const streamB = await pendingB;
        const listing = server.inspect(SOURCE);
        await waitFor(() => processes.length === 3);

        server.shutdown();
        current = null;

        expect(processes.every((child) => child.killed)).toBe(true);
        expect(server.openSessions).toBe(0);
        await expect(listing).resolves.toBe('unknown');
        streamA.abort();
        streamB.abort();
    });
});

describe('AudioRelayServer.inspect', () => {
    let current: AudioRelayServer | null = null;
    afterEach(() => {
        current?.shutdown();
        current = null;
    });

    it('lists the tracks with the playlist headers, writing nothing, and says to relay an AC-3 film', async () => {
        const { server, processes } = setup();
        current = server;

        const verdict = server.inspect({
            ...SOURCE,
            referer: 'http://panel.example/',
        });
        await waitFor(() => processes.length === 1);
        const args = processes[0].args;
        expect(args[args.indexOf('-i') + 1]).toBe(SOURCE.url);
        expect(args[args.indexOf('-user_agent') + 1]).toBe('VLC/3.0');
        expect(args[args.indexOf('-headers') + 1]).toBe(
            'Referer: http://panel.example/\r\n'
        );
        expect(args).not.toContain('pipe:1');
        processes[0].stderr.write(
            "Input #0, matroska,webm, from 'http://panel.example/movie/u/p/42.mkv':\n" +
                '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1280x720\n' +
                '  Stream #0:1(fre): Audio: ac3, 48000 Hz, 5.1(side), fltp, 384 kb/s\n'
        );
        await tick();
        processes[0].emit('close', 1);

        await expect(verdict).resolves.toBe('relay');
    });

    it('says no-audio for a silent VP8 WebM, the e2e clip', async () => {
        const { server, processes } = setup();
        current = server;

        const verdict = server.inspect(SOURCE);
        await waitFor(() => processes.length === 1);
        processes[0].stderr.write(
            "Input #0, matroska,webm, from 'http://panel.example/episode.webm':\n" +
                '  Stream #0:0: Video: vp8, yuv420p(tv, progressive), 64x36\n'
        );
        await tick();
        processes[0].emit('close', 1);

        await expect(verdict).resolves.toBe('no-audio');
    });

    it('inspectDetails also gives the length ffmpeg read (C228 d), none for a live stream', async () => {
        const { server, processes } = setup();
        current = server;

        const film = server.inspectDetails(SOURCE);
        await waitFor(() => processes.length === 1);
        processes[0].stderr.write(
            "Input #0, matroska,webm, from 'http://panel.example/movie/u/p/42.mkv':\n" +
                '  Duration: 01:58:20.04, start: 0.000000, bitrate: 4012 kb/s\n' +
                '  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv), 3840x2160\n' +
                '  Stream #0:1(fre): Audio: eac3, 48000 Hz, 5.1(side), fltp, 640 kb/s\n'
        );
        await tick();
        processes[0].emit('close', 1);
        const details = await film;
        expect(details.verdict).toBe('relay');
        expect(details.durationSeconds).toBeCloseTo(7100.04, 5);
        // What the DLNA TV's MPEG-TS length is made of (`audio-relay-ts.ts`).
        expect(details.bitRateKbps).toBe(4012);
        expect(details.video).toBe('hevc');
        // C416 A: and its sound tracks, for the phone's menu « Langue ».
        expect(details.audioTracks).toEqual([
            { index: 0, language: 'fre', title: '' },
        ]);
        expect(details.audioCodecs).toEqual(['eac3']);

        const live = server.inspectDetails(SOURCE);
        await waitFor(() => processes.length === 2);
        processes[1].stderr.write(
            "Input #0, mpegts, from 'http://panel.example/live/u/p/7.ts':\n" +
                '  Duration: N/A, start: 1.400000, bitrate: N/A\n' +
                '  Stream #0:0[0x100]: Video: h264 (High), yuv420p, 1920x1080\n' +
                '  Stream #0:1[0x101](fra): Audio: aac (LC), 48000 Hz, stereo\n'
        );
        await tick();
        processes[1].emit('close', 1);
        await expect(live).resolves.toEqual({
            verdict: 'relay',
            durationSeconds: null,
            bitRateKbps: null,
            video: 'h264',
            videoSize: { height: 1080, width: 1920 },
            audioTracks: [{ index: 0, language: 'fra', title: '' }],
            audioCodecs: ['aac'],
        });
    });

    it('gives up after its delay, kills the listing, and says unknown', async () => {
        const { server, processes } = setup({ probeTimeoutMs: 30 });
        current = server;

        const verdict = server.inspect(SOURCE);

        await expect(verdict).resolves.toBe('unknown');
        expect(processes[0].killed).toBe(true);
    });

    it('says unknown when the source refused to open, and without ffmpeg', async () => {
        const { server, processes } = setup();
        current = server;
        const refused = server.inspect(SOURCE);
        await waitFor(() => processes.length === 1);
        processes[0].stderr.write(
            'http://panel.example/movie/u/p/42.mkv: Server returned 403 Forbidden (access denied)\n'
        );
        await tick();
        processes[0].emit('close', 1);
        await expect(refused).resolves.toBe('unknown');

        const without = setup({ binary: null });
        await expect(without.server.inspect(SOURCE)).resolves.toBe('unknown');
        expect(without.processes).toHaveLength(0);
    });
});

/** A request with its headers; the body as bytes, even when it is cut. */
function fetchBytes(
    url: string,
    options: { method?: string; range?: string } = {}
) {
    return new Promise<{
        status: number;
        headers: Record<string, string | string[] | undefined>;
        body: Promise<Buffer>;
    }>((resolve, reject) => {
        const req = httpRequest(
            url,
            {
                method: options.method ?? 'GET',
                headers: options.range ? { Range: options.range } : {},
            },
            (res) => {
                const chunks: Buffer[] = [];
                const body = new Promise<Buffer>((done) => {
                    const finish = () => done(Buffer.concat(chunks));
                    res.on('data', (chunk: Buffer) => chunks.push(chunk));
                    res.on('end', finish);
                    res.on('aborted', finish);
                    res.on('error', finish);
                    res.on('close', finish);
                });
                resolve({
                    status: res.statusCode ?? 0,
                    headers: res.headers,
                    body,
                });
            }
        );
        req.on('error', reject);
        req.end();
    });
}

/**
 * `…/<token>/film.ts`, the film as MPEG-TS with a length, for a DLNA TV
 * (`audio-relay-ts.ts`). Hugo, 1 Dec. 2026 at 15:47: « Le bouton de la
 * télécommande pour skipper un peu plus loin ne marche pas ».
 */
describe('AudioRelayServer — film.ts, for a DLNA TV', () => {
    let current: AudioRelayServer | null = null;
    afterEach(() => {
        current?.shutdown();
        current = null;
    });
    const plan = { durationSeconds: 600, sizeBytes: 6000 };

    it('only for a session opened with its plan; HEAD gives its length, its byte ranges and video/mpeg, without ffmpeg', async () => {
        const { server, processes } = setup();
        current = server;
        const withTs = await server.open(SOURCE, 1, { transportStream: plan });
        const without = await server.open(SOURCE, 1);
        expect(await fetchStatus(`${without?.url}/film.ts`)).toBe(404);
        expect(await fetchStatus(`${withTs?.url}/film.mp4`)).toBe(404);
        expect(await fetchStatus(`${withTs?.url}/film.ts`, 'POST')).toBe(405);
        const head = await fetchBytes(`${withTs?.url}/film.ts`, {
            method: 'HEAD',
        });
        expect(head.status).toBe(200);
        expect(head.headers).toMatchObject({
            'content-type': 'video/mpeg',
            'content-length': '6000',
            'accept-ranges': 'bytes',
            'transfermode.dlna.org': 'Streaming',
        });
        expect(head.headers['contentfeatures.dlna.org']).toMatch(
            /^DLNA\.ORG_OP=11;/
        );
        expect(processes).toHaveLength(0);
    });

    it('a Range from byte 3000 of 6000: 206, ffmpeg from second 300 with its clock shifted to it, and never a byte past the length', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { transportStream: plan });
        const pending = fetchBytes(`${opened?.url}/film.ts`, {
            range: 'bytes=3000-',
        });
        await waitFor(() => processes.length === 1);
        const args = processes[0].args;
        expect(
            args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)
        ).toEqual(['-ss', '300']);
        expect(args.slice(-6)).toEqual([
            '-dn',
            '-output_ts_offset',
            '300',
            '-f',
            'mpegts',
            'pipe:1',
        ]);
        processes[0].stdout.write(Buffer.alloc(5000, 7));
        const answer = await pending;
        expect(answer.status).toBe(206);
        expect(answer.headers).toMatchObject({
            'content-range': 'bytes 3000-5999/6000',
            'content-length': '3000',
        });
        const body = await answer.body;
        expect(body.length).toBe(3000);
        expect(body.every((byte) => byte === 7)).toBe(true);
        // The length reached: ffmpeg is stopped, nothing more is read.
        expect(processes[0].killed).toBe(true);
    });

    it('ffmpeg giving more than the range: what goes on the wire stops at its last byte (the TV reads exactly the bytes it asked)', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { transportStream: plan });
        const url = new URL(`${opened?.url}/film.ts`);
        // A raw socket: an http client would stop at Content-Length and hide
        // any byte past it.
        const socket = connect(Number(url.port), url.hostname);
        const received: Buffer[] = [];
        socket.on('data', (chunk: Buffer) => received.push(chunk));
        const closed = new Promise<void>((resolve) =>
            socket.on('close', () => resolve())
        );
        socket.write(
            `GET ${url.pathname} HTTP/1.1\r\nHost: ${url.host}\r\nRange: bytes=5000-5099\r\nConnection: close\r\n\r\n`
        );
        await waitFor(() => processes.length === 1);
        // One read of 300 bytes for a range of 100 (the server then stops
        // ffmpeg: a 2nd write would go to a closed pipe).
        processes[0].stdout.write(
            Buffer.concat([Buffer.alloc(150, 7), Buffer.alloc(150, 8)])
        );
        await closed;
        expect(processes[0].killed).toBe(true);
        const raw = Buffer.concat(received);
        const body = raw.subarray(raw.indexOf('\r\n\r\n') + 4);
        expect(raw.toString('latin1')).toMatch(/^HTTP\/1\.1 206 /);
        expect(body.length).toBe(100);
        expect(body.every((byte) => byte === 7)).toBe(true);
    });

    it("the film's end before the announced length: empty TS packets (PID 0x1FFF) up to it, so the TV stops on the last second", async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { transportStream: plan });
        const pending = fetchBytes(`${opened?.url}/film.ts`, {
            range: 'bytes=5000-',
        });
        await waitFor(() => processes.length === 1);
        processes[0].stdout.write(Buffer.alloc(400, 7));
        await tick();
        processes[0].stdout.end();
        processes[0].emit('close', 0);
        const body = await (await pending).body;
        expect(body.length).toBe(1000);
        expect(body.subarray(0, 400).every((byte) => byte === 7)).toBe(true);
        expect([...body.subarray(400, 404)]).toEqual([0x47, 0x1f, 0xff, 0x10]);
        expect([...body.subarray(588, 592)]).toEqual([0x47, 0x1f, 0xff, 0x10]);
    });

    it('ffmpeg failing in the middle cuts the answer (never padded, the TV must not take it for the end); before any byte, 502', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { transportStream: plan });
        const pending = fetchBytes(`${opened?.url}/film.ts`);
        await waitFor(() => processes.length === 1);
        processes[0].stdout.write(Buffer.alloc(100, 7));
        const answer = await pending;
        expect(answer.status).toBe(200);
        expect(answer.headers['content-range']).toBeUndefined();
        processes[0].stdout.end();
        processes[0].emit('close', 1);
        expect((await answer.body).length).toBe(100);

        const empty = fetchBytes(`${opened?.url}/film.ts`, {
            range: 'bytes=0-',
        });
        await waitFor(() => processes.length === 2);
        processes[1].stdout.end();
        processes[1].emit('close', 1);
        expect((await empty).status).toBe(502);
    });

    it('a Range past the end: 416 with the length; a newer request stops the older ffmpeg (the TV reads the start, the middle, the end)', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { transportStream: plan });
        const past = await fetchBytes(`${opened?.url}/film.ts`, {
            range: 'bytes=6000-',
        });
        expect(past.status).toBe(416);
        expect(past.headers['content-range']).toBe('bytes */6000');
        expect(processes).toHaveLength(0);

        void fetchBytes(`${opened?.url}/film.ts`, { range: 'bytes=0-' }).catch(
            () => undefined
        );
        await waitFor(() => processes.length === 1);
        void fetchBytes(`${opened?.url}/film.ts`, {
            range: 'bytes=5900-',
        }).catch(() => undefined);
        await waitFor(() => processes.length === 2);
        expect(processes[0].killed).toBe(true);
        expect(processes[1].killed).toBe(false);
        expect(processes[1].args).toContain('-output_ts_offset');
    });

    it('only its TV reads it, as the MP4', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, {
            allowFrom: '192.168.1.198',
            transportStream: plan,
        });
        expect(await fetchStatus(`${opened?.url}/film.ts`)).toBe(404);
        expect(processes).toHaveLength(0);
    });
});

/**
 * `…/<token>/hls/…`, the whole film as an HLS VOD list, for a Cast TV
 * (`audio-relay-hls.ts`, C275 b). Hugo, 1 Dec. 2026 at 13:51: « La fin de
 * l'épisode il dit 0:01 ».
 */
describe('AudioRelayServer — hls/, for a Cast TV', () => {
    let current: AudioRelayServer | null = null;
    afterEach(() => {
        current?.shutdown();
        current = null;
    });
    /** An HLS run writes its own fragmented MP4 for the cutting. */
    const isHlsRun = (child: FakeProcess) =>
        child.args.join(' ').includes('frag_discont');

    it('a film opened with its length gets its list at hls/index.m3u8, made without ffmpeg; none without a usable length', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { hlsDurationSeconds: 40 });
        expect(opened?.hlsUrl).toBe(`${opened?.url}/hls/index.m3u8`);
        const list = await fetchBytes(`${opened?.hlsUrl}`);
        expect(list.status).toBe(200);
        expect(list.headers['content-type']).toBe('application/x-mpegURL');
        expect(list.headers['access-control-allow-origin']).toBe('*');
        const text = (await list.body).toString();
        expect(text).toContain('#EXT-X-PLAYLIST-TYPE:VOD');
        expect(text).toContain('6.m4s');
        expect(text).toContain('#EXT-X-ENDLIST');
        expect(processes).toHaveLength(0);
        for (const length of [
            undefined,
            null,
            0,
            -5,
            Number.NaN,
            Number.POSITIVE_INFINITY,
        ]) {
            const without = await server.open(SOURCE, 1, {
                hlsDurationSeconds: length,
            });
            expect(without?.hlsUrl).toBeUndefined();
            expect(await fetchStatus(`${without?.url}/hls/index.m3u8`)).toBe(
                404
            );
        }
        expect(processes).toHaveLength(0);
    });

    it('only its TV reads the list, as the MP4', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, {
            allowFrom: '192.168.1.198',
            hlsDurationSeconds: 40,
        });
        expect(await fetchStatus(`${opened?.hlsUrl}`)).toBe(404);
        expect(await fetchStatus(`${opened?.url}/hls/0.m4s`)).toBe(404);
        expect(processes).toHaveLength(0);
    });

    it('answers the CORS preflight; refuses a POST', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { hlsDurationSeconds: 40 });
        const preflight = await fetchBytes(`${opened?.url}/hls/0.m4s`, {
            method: 'OPTIONS',
        });
        expect(preflight.status).toBe(204);
        expect(preflight.headers['access-control-allow-origin']).toBe('*');
        expect(await fetchStatus(`${opened?.hlsUrl}`, 'POST')).toBe(405);
        expect(processes).toHaveLength(0);
    });

    it('one ffmpeg per film: a segment stops the MP4 relay, the MP4 relay stops the segments (a provider may allow one connection)', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { hlsDurationSeconds: 40 });
        void fetchBytes(`${opened?.url}`).catch(() => undefined);
        await waitFor(() => processes.length === 1);
        expect(isHlsRun(processes[0])).toBe(false);

        const segment = fetchBytes(`${opened?.url}/hls/0.m4s`);
        await waitFor(() => processes.length === 2);
        expect(processes[0].killed).toBe(true);
        expect(isHlsRun(processes[1])).toBe(true);
        expect(processes[1].killed).toBe(false);

        void fetchBytes(`${opened?.url}`).catch(() => undefined);
        await waitFor(() => processes.length === 3);
        expect(processes[1].killed).toBe(true);
        expect(isHlsRun(processes[2])).toBe(false);
        // The segment's wait ends: never left hanging.
        expect((await segment).status).toBe(502);
    });

    it('closing the film stops its HLS ffmpeg and answers the wait', async () => {
        const { server, processes } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1, { hlsDurationSeconds: 40 });
        const segment = fetchBytes(`${opened?.url}/hls/0.m4s`);
        await waitFor(() => processes.length === 1);
        expect(isHlsRun(processes[0])).toBe(true);
        server.close(opened?.token ?? '');
        expect(processes[0].killed).toBe(true);
        expect((await segment).status).toBe(502);
        expect(await fetchStatus(`${opened?.hlsUrl}`)).toBe(404);
    });
});

/** ffmpeg with its subtitle pipes after stderr (`pipe:3`…), as `spawn` gives them. */
class PipedProcess extends FakeProcess {
    readonly stdio: (PassThrough | null)[];

    constructor(
        args: string[],
        /** The spawn's third argument: undefined for the call of before. */
        readonly extraPipes: number | undefined
    ) {
        super(args);
        this.stdio = [
            null,
            this.stdout,
            this.stderr,
            ...Array.from({ length: extraPipes ?? 0 }, () => new PassThrough()),
        ];
    }

    pipe(fd: number): PassThrough {
        const pipe = this.stdio[fd];
        if (!pipe) throw new Error(`no pipe ${fd}`);
        return pipe;
    }

    kill(): boolean {
        if (!this.killed) {
            for (const pipe of this.stdio.slice(3)) pipe?.end();
        }
        return super.kill();
    }
}

function setupSubtitles(options: { filmSubtitles?: boolean } = {}) {
    const processes: PipedProcess[] = [];
    const spawnProcess: SpawnRelayProcess = (_binary, args, extraPipes) => {
        const child = new PipedProcess(args, extraPipes);
        processes.push(child);
        return child;
    };
    const server = new AudioRelayServer({
        binary: () => '/bin/ffmpeg',
        spawnProcess,
        everyAudioTrack: true,
        filmSubtitles: options.filmSubtitles ?? true,
    });
    return { server, processes };
}

/** A GET whose headers may never come: its status, or 0 once it is cut. */
function startGet(url: string) {
    let cut: () => void = () => undefined;
    const status = new Promise<number>((resolve) => {
        const req = get(url, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
        });
        req.on('error', () => resolve(0));
        cut = () => {
            req.destroy();
        };
    });
    return { status, cut: () => cut() };
}

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The real listing the 1 read: fre text, a PGS picture track, eng text « SDH ».
const SUBTITLED_PROBE = [
    "Input #0, matroska,webm, from 'film.mkv':",
    '  Stream #0:0: Video: h264 (Constrained Baseline), yuv420p(tv, progressive), 640x360, 25 fps',
    '  Stream #0:1: Audio: ac3, 48000 Hz, mono, fltp, 96 kb/s',
    '  Stream #0:2(fre): Subtitle: subrip (default)',
    '    Metadata:',
    '      DURATION        : 00:00:10.005000000',
    '  Stream #0:3: Subtitle: hdmv_pgs_subtitle, 1920x1080',
    '    Metadata:',
    '      DURATION        : 00:00:09.000000000',
    '  Stream #0:4(eng): Subtitle: subrip',
    '    Metadata:',
    '      title           : SDH',
    '',
].join('\n');

const webVttOutput = (
    index: number,
    start: string,
    fd: number,
    codec = ['webvtt'],
    format = 'webvtt'
) => [
    '-map',
    `0:s:${index}?`,
    '-c:s',
    ...codec,
    '-output_ts_offset',
    start,
    '-flush_packets',
    '1',
    '-f',
    format,
    `pipe:${fd}`,
];
/** Idea 17: a Blu-ray's track, copied. */
const blurayOutput = (index: number, start: string, fd: number) =>
    webVttOutput(index, start, fd, ['copy', '-tag:s', 'PGSS'], 'nut');

const afterMp4 = (args: string[]) => args.slice(args.indexOf('pipe:1') + 1);

describe("AudioRelayServer — the film's subtitles (C291 b)", () => {
    const OWNER = 7;
    const FRE = { index: 0, language: 'fre', title: '' };
    const SDH = { index: 2, language: 'eng', title: 'SDH' };
    const PGS = {
        index: 1,
        language: '',
        title: '',
        picture: 'bluray' as const,
    };
    let current: AudioRelayServer | null = null;
    afterEach(() => {
        current?.shutdown();
        current = null;
    });

    it('a GET runs ffmpeg with a WebVTT output and a pipe per text track; its lines read back for the owner only, a jump doubling none', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const opened = await relay.open(SOURCE, OWNER, {
            subtitleTracks: [FRE],
        });
        const token = opened?.token ?? '';
        expect(relay.readSubtitles(token, OWNER, 0)).toEqual({
            tracks: [FRE],
            cues: [],
            next: 0,
        });

        const stream = openStream(`${opened?.url}?start=61.3`);
        await waitFor(() => processes.length === 1);
        const args = processes[0].args;
        // The MP4 output of before, to the byte; then the track's WebVTT.
        expect(args.slice(0, args.indexOf('pipe:1') + 1)).toEqual(
            buildAudioRelayArgs(SOURCE, 61.3, true)
        );
        expect(afterMp4(args)).toEqual(webVttOutput(0, '61.3', 3));
        expect(processes[0].extraPipes).toBe(1);
        processes[0].stdout.write('ftyp');
        processes[0]
            .pipe(3)
            .write(
                'WEBVTT\n\nnot a cue\n\n01:01.005 --> 01:02.005\nBonjour 61\n\n'
            );
        expect((await stream).status).toBe(200);
        await waitFor(() => relay.readSubtitles(token, OWNER, 0)?.next === 1);

        expect(relay.readSubtitles(token, OWNER, 0)).toEqual({
            tracks: [{ index: 0, language: 'fre', title: '' }],
            cues: [
                {
                    track: 0,
                    startSeconds: expect.closeTo(61.005, 3),
                    endSeconds: expect.closeTo(62.005, 3),
                    text: 'Bonjour 61',
                },
            ],
            next: 1,
        });
        expect(relay.readSubtitles(token, OWNER + 1, 0)).toBeNull();
        expect(relay.readSubtitles('no-such-token', OWNER, 0)).toBeNull();

        // A jump: a new ffmpeg writes the line under way again.
        const jumped = openStream(`${opened?.url}?start=61.3`);
        await waitFor(() => processes.length === 2);
        expect(processes[0].killed).toBe(true);
        expect(processes[1].extraPipes).toBe(1);
        processes[1].stdout.write('ftyp');
        processes[1]
            .pipe(3)
            .write('WEBVTT\n\n01:01.005 --> 01:02.005\nBonjour 61\n\n');
        expect((await jumped).status).toBe(200);
        await waitFor(() => processes[1].pipe(3).readableLength === 0);
        await tick();
        await tick();
        expect(relay.readSubtitles(token, OWNER, 1)).toEqual({
            tracks: [{ index: 0, language: 'fre', title: '' }],
            cues: [],
            next: 1,
        });

        // The pipe is still read: a new line comes, once whole.
        processes[1].pipe(3).write('\n01:03.005 --> 01:04.005\nBonjour 63\n');
        await waitFor(() => relay.readSubtitles(token, OWNER, 1)?.next === 2);
        expect(relay.readSubtitles(token, OWNER, 1)?.cues).toEqual([
            {
                track: 0,
                startSeconds: expect.closeTo(63.005, 3),
                endSeconds: expect.closeTo(64.005, 3),
                text: 'Bonjour 63',
            },
        ]);
    });

    it('every pipe read to its end, the film going on whatever a pipe writes; closing a session drops its lines', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const opened = await relay.open(SOURCE, OWNER, {
            subtitleTracks: [FRE, SDH],
        });
        const token = opened?.token ?? '';
        const stream = openStream(`${opened?.url}`);
        await waitFor(() => processes.length === 1);
        expect(processes[0].extraPipes).toBe(2);
        expect(afterMp4(processes[0].args)).toEqual([
            ...webVttOutput(0, '0', 3),
            ...webVttOutput(2, '0', 4),
        ]);
        processes[0].stdout.write('ftyp');
        const opening = await stream;
        // More than a pipe's buffer of nothing readable, then a broken pipe.
        processes[0].pipe(3).write('x'.repeat(200000));
        processes[0]
            .pipe(4)
            .write('WEBVTT\n\n00:05.000 --> 00:06.000\nHello\n\n');
        processes[0].pipe(4).destroy(new Error('EPIPE'));
        processes[0].stdout.write('moof');
        processes[0].stdout.end();
        expect(await opening.body).toBe('ftypmoof');
        await waitFor(() => processes[0].pipe(3).readableLength === 0);
        expect(processes[0].pipe(3).readableLength).toBe(0);
        expect(relay.readSubtitles(token, OWNER, 0)?.cues).toEqual([
            { track: 2, startSeconds: 5, endSeconds: 6, text: 'Hello' },
        ]);

        relay.close(token);
        expect(relay.readSubtitles(token, OWNER, 0)).toBeNull();
        const other = await relay.open(SOURCE, OWNER, {
            subtitleTracks: [FRE],
        });
        relay.closeOwner(OWNER);
        expect(relay.readSubtitles(other?.token ?? '', OWNER, 0)).toBeNull();
        const last = await relay.open(SOURCE, OWNER, { subtitleTracks: [FRE] });
        relay.shutdown();
        expect(relay.readSubtitles(last?.token ?? '', OWNER, 0)).toBeNull();
    });

    it('idea 17: the picture tracks are copied, and a picture is served beside the film, which goes on', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const opened = await relay.open(SOURCE, OWNER, {
            subtitleTracks: [PGS, { ...PGS, index: 3, picture: 'dvd' }],
        });
        const stream = openStream(`${opened?.url}`);
        await waitFor(() => processes.length === 1);
        expect(afterMp4(processes[0].args)).toEqual([
            ...blurayOutput(1, '0', 3),
            ...webVttOutput(3, '0', 4, ['copy'], 'nut'),
        ]);
        processes[0].stdout.write('ftyp');
        processes[0].pipe(4).write(DVD_NUT);
        const film = await stream;
        const pictures = `${opened?.url}/subtitle`;
        await waitFor(
            () => relay.readSubtitles(opened?.token ?? '', OWNER, 0)?.next === 1
        );

        const picture = await fetchBytes(`${pictures}/1.png`);
        expect(picture.status).toBe(200);
        expect(picture.headers).toMatchObject({
            'content-type': 'image/png',
            'cache-control': 'private, max-age=86400, immutable',
        });
        expect(pngLines(await picture.body)).toHaveLength(5);
        for (const file of ['2.png', '1.jpg', '1.png/1.png'])
            expect(await fetchStatus(`${pictures}/${file}`)).toBe(404);

        expect(processes).toHaveLength(1);
        processes[0].stdout.end('moof');
        expect(await film.body).toBe('ftypmoof');
    });

    it('tracks unknown at opening: the first GET lists them, once, then starts ffmpeg with them; a jump lists nothing', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const opened = await relay.open(SOURCE, OWNER);
        const token = opened?.token ?? '';
        expect(relay.readSubtitles(token, OWNER, 0)).toEqual({
            tracks: null,
            cues: [],
            next: 0,
        });

        const stream = openStream(`${opened?.url}?start=12`);
        await waitFor(() => processes.length === 1);
        // The listing: no output, no pipe of its own.
        expect(processes[0].args).not.toContain('pipe:1');
        expect(processes[0].extraPipes).toBeUndefined();
        processes[0].stderr.write(SUBTITLED_PROBE);
        await tick();
        processes[0].emit('close', 1);
        await waitFor(() => processes.length === 2);
        expect(afterMp4(processes[1].args)).toEqual([
            ...webVttOutput(0, '12', 3),
            ...webVttOutput(2, '12', 4),
            ...blurayOutput(1, '12', 5),
        ]);
        expect(processes[1].extraPipes).toBe(3);
        processes[1].stdout.write('ftyp');
        expect((await stream).status).toBe(200);
        expect(relay.readSubtitles(token, OWNER, 0)?.tracks).toEqual([
            FRE,
            SDH,
            PGS,
        ]);

        const jumped = openStream(`${opened?.url}?start=40`);
        await waitFor(() => processes.length === 3);
        processes[2].stdout.write('ftyp');
        expect((await jumped).status).toBe(200);
        await later(30);
        expect(processes).toHaveLength(3);
        expect(processes[2].args).toContain('pipe:1');
        expect(processes[2].extraPipes).toBe(3);
    });

    it('the late listing fails too: the film starts at once without subtitles, and is never listed again', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const opened = await relay.open(SOURCE, OWNER, {
            subtitleTracks: null,
        });
        const token = opened?.token ?? '';
        const stream = openStream(`${opened?.url}?start=12`);
        await waitFor(() => processes.length === 1);
        processes[0].stderr.write(
            'http://panel.example/movie/u/p/42.mkv: Server returned 403 Forbidden (access denied)\n'
        );
        await tick();
        processes[0].emit('close', 1);
        await waitFor(() => processes.length === 2);
        // The command and the pipes of before.
        expect(processes[1].args).toEqual(
            buildAudioRelayArgs(SOURCE, 12, true)
        );
        expect(processes[1].extraPipes).toBeUndefined();
        processes[1].stdout.write('ftyp');
        expect((await stream).status).toBe(200);
        expect(relay.readSubtitles(token, OWNER, 0)).toEqual({
            tracks: [],
            cues: [],
            next: 0,
        });

        const jumped = openStream(`${opened?.url}?start=40`);
        await waitFor(() => processes.length === 3);
        processes[2].stdout.write('ftyp');
        expect((await jumped).status).toBe(200);
        expect(processes[2].args).toEqual(
            buildAudioRelayArgs(SOURCE, 40, true)
        );
        expect(processes).toHaveLength(3);
    });

    it('a request closed during the listing starts nothing; of two waiting, only the latest starts ffmpeg', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const opened = await relay.open(SOURCE, OWNER);
        const first = startGet(`${opened?.url}?start=5`);
        await waitFor(() => processes.length === 1);
        first.cut();
        await later(50);
        processes[0].stderr.write(SUBTITLED_PROBE);
        await tick();
        processes[0].emit('close', 1);
        await later(30);
        expect(processes).toHaveLength(1);
        expect(await first.status).toBe(0);

        // Another session: two requests wait on one listing.
        const second = await relay.open(SOURCE, OWNER);
        const older = startGet(`${second?.url}?start=5`);
        await waitFor(() => processes.length === 2);
        const newer = openStream(`${second?.url}?start=9`);
        await later(30);
        // One listing for both.
        expect(processes).toHaveLength(2);
        processes[1].stderr.write(SUBTITLED_PROBE);
        await tick();
        processes[1].emit('close', 1);
        await waitFor(() => processes.length === 3);
        expect(await older.status).toBe(502);
        expect(afterMp4(processes[2].args)).toEqual([
            ...webVttOutput(0, '9', 3),
            ...webVttOutput(2, '9', 4),
            ...blurayOutput(1, '9', 5),
        ]);
        processes[2].stdout.write('ftyp');
        expect((await newer).status).toBe(200);
        await later(30);
        expect(processes).toHaveLength(3);
    });

    it("without the option (the TV's server): the command, the pipes and the listing of before, and no lines to read", async () => {
        const { server: relay, processes } = setupSubtitles({
            filmSubtitles: false,
        });
        current = relay;
        const opened = await relay.open(SOURCE, OWNER, {
            subtitleTracks: [FRE],
        });
        const stream = openStream(`${opened?.url}?start=61.3`);
        await waitFor(() => processes.length === 1);
        expect(processes[0].args).toEqual(
            buildAudioRelayArgs(SOURCE, 61.3, true)
        );
        expect(processes[0].extraPipes).toBeUndefined();
        processes[0].stdout.write('ftyp');
        expect((await stream).status).toBe(200);
        expect(relay.readSubtitles(opened?.token ?? '', OWNER, 0)).toBeNull();

        const unknown = await relay.open(SOURCE, OWNER);
        const direct = openStream(`${unknown?.url}`);
        await waitFor(() => processes.length === 2);
        // No listing first: ffmpeg at once.
        expect(processes[1].args).toContain('pipe:1');
        processes[1].stdout.write('ftyp');
        expect((await direct).status).toBe(200);

        const listing = relay.inspectDetails(SOURCE);
        await waitFor(() => processes.length === 3);
        processes[2].stderr.write(SUBTITLED_PROBE);
        await tick();
        processes[2].emit('close', 1);
        expect(await listing).toEqual({
            verdict: 'relay',
            durationSeconds: null,
            bitRateKbps: null,
            video: 'h264',
            videoSize: { height: 360, width: 640 },
            audioTracks: [{ index: 0, language: '', title: '' }],
            audioCodecs: ['ac3'],
        });
    });

    it('with the option, the listing also gives the subtitle tracks; none when it could not read the film', async () => {
        const { server: relay, processes } = setupSubtitles();
        current = relay;
        const listing = relay.inspectDetails(SOURCE);
        await waitFor(() => processes.length === 1);
        processes[0].stderr.write(SUBTITLED_PROBE);
        await tick();
        processes[0].emit('close', 1);
        expect(await listing).toEqual({
            verdict: 'relay',
            durationSeconds: null,
            bitRateKbps: null,
            video: 'h264',
            videoSize: { height: 360, width: 640 },
            subtitles: [FRE, SDH, PGS],
            audioTracks: [{ index: 0, language: '', title: '' }],
            audioCodecs: ['ac3'],
        });

        const refused = relay.inspectDetails(SOURCE);
        await waitFor(() => processes.length === 2);
        processes[1].stderr.write('Connection refused\n');
        await tick();
        processes[1].emit('close', 1);
        const unread = await refused;
        expect(unread.verdict).toBe('unknown');
        expect(unread).not.toHaveProperty('subtitles');
        // C416 A: nothing read, nothing to name — the phone asks again.
        expect(unread).not.toHaveProperty('audioTracks');
        expect(unread).not.toHaveProperty('audioCodecs');

        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: a TV film, its pictures
        // not shown — told by the listing, then to the player.
        const broadcast = relay.inspectDetails(SOURCE);
        await waitFor(() => processes.length === 3);
        processes[2].stderr.write(
            SUBTITLED_PROBE.replace(/subrip|hdmv_pgs_subtitle/g, 'dvb_subtitle')
        );
        await tick();
        processes[2].emit('close', 1);
        const { subtitles, pictureSubtitlesOnly } = await broadcast;
        expect(subtitles).toEqual([]);
        expect(pictureSubtitlesOnly).toBe(true);
        const opened = await relay.open(SOURCE, OWNER, {
            subtitleTracks: subtitles,
            pictureSubtitlesOnly,
        });
        expect(relay.readSubtitles(opened?.token ?? '', OWNER, 0)).toEqual({
            tracks: [],
            cues: [],
            next: 0,
            pictureSubtitlesOnly: true,
        });
    });
});
