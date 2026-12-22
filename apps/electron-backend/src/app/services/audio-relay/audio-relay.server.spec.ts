import { EventEmitter } from 'node:events';
import { get, request as httpRequest } from 'node:http';
import { PassThrough } from 'node:stream';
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
