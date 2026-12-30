import { EventEmitter } from 'node:events';
import { get, type IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import type { RelayReach } from './audio-relay-reach';
import {
    AudioRelayServer,
    type RelayProcess,
    type SpawnRelayProcess,
} from './audio-relay.server';

/**
 * 3R-SAUT-BLOQUE-RELAIS-F4: the player's relay asks whether the source's
 * server lets a connection in, alongside each ffmpeg; `never` answers 502 at
 * once, where the bundled ffmpeg would wait 5.5 s under Windows.
 */
class FakeProcess extends EventEmitter implements RelayProcess {
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    killed = false;
    exited = false;

    /** `slowExit`: as a real ffmpeg, it is gone some time after kill(). */
    constructor(
        private readonly slowExit = false,
        readonly args: string[] = []
    ) {
        super();
    }

    kill(): boolean {
        if (this.killed) return false;
        this.killed = true;
        if (!this.slowExit) this.exit();
        return true;
    }

    /** The process is gone. */
    exit(code: number | null = null): void {
        if (this.exited) return;
        this.exited = true;
        this.stdout.end();
        this.emit('close', code);
    }
}

/**
 * Every fake ffmpeg of the test, ended after it: a test that fails before
 * its slow ffmpeg exits would leave its request open, and jest would never
 * return (seen on 12 Dec 2026: 11 min, a mutant of (d')).
 */
const spawned: FakeProcess[] = [];

/** One reach per ffmpeg, answered when the test says. */
function setup(options: { slowExit?: boolean } = {}) {
    const processes: FakeProcess[] = [];
    const answers: ((reach: RelayReach) => void)[] = [];
    const asked: string[] = [];
    const warnings: string[] = [];
    const spawnProcess: SpawnRelayProcess = (_binary, args) => {
        const child = new FakeProcess(options.slowExit, args);
        processes.push(child);
        spawned.push(child);
        return child;
    };
    const server = new AudioRelayServer({
        binary: () => '/bin/ffmpeg',
        spawnProcess,
        warn: (message) => warnings.push(message),
        reach: (url) => {
            asked.push(url);
            return new Promise<RelayReach>((resolve) => answers.push(resolve));
        },
    });
    return { server, processes, answers, asked, warnings };
}

function openStream(url: string) {
    return new Promise<{
        status: number;
        body: Promise<string>;
        abort: () => void;
    }>((resolve, reject) => {
        const req = get(url, { agent: false }, (res) => {
            const chunks: Buffer[] = [];
            const body = new Promise<string>((done) => {
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('end', () => done(Buffer.concat(chunks).toString()));
                res.on('error', () => done(Buffer.concat(chunks).toString()));
            });
            const abort = () => req.destroy();
            resolve({ status: res.statusCode ?? 0, body, abort });
        });
        req.on('error', reject);
    });
}

const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i += 1) {
        await new Promise((r) => setTimeout(r, 10));
    }
};

const SOURCE = { url: 'http://panel.example:8080/movie/u/p/42.mkv' };

describe('AudioRelayServer — the source that lets no connection in, and a channel', () => {
    let current: AudioRelayServer | null = null;
    afterEach(() => {
        for (const child of spawned.splice(0)) child.exit();
        current?.shutdown();
        current = null;
    });

    it('(a) never: 502 before any byte, ffmpeg stopped, one warning without the address', async () => {
        const { server, processes, answers, asked, warnings } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);
        const pending = openStream(`${opened?.url}?start=1500`);
        await waitFor(() => answers.length === 1);
        expect(asked).toEqual([SOURCE.url]);

        answers[0]('never');
        const stream = await pending;
        expect(stream.status).toBe(502);
        await expect(stream.body).resolves.toBe('');
        expect(processes[0].killed).toBe(true);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).not.toContain('panel.example');
    });

    it.each<[RelayReach]>([['open'], ['unknown']])(
        '(b, c) %s: nothing changes, the first byte of ffmpeg answers 200',
        async (reach) => {
            const { server, processes, answers, warnings } = setup();
            current = server;
            const opened = await server.open(SOURCE, 1);
            const pending = openStream(`${opened?.url}?start=12`);
            await waitFor(() => answers.length === 1);

            answers[0](reach);
            await new Promise((r) => setTimeout(r, 20));
            expect(processes[0].killed).toBe(false);
            processes[0].stdout.write('frag');
            const stream = await pending;
            expect(stream.status).toBe(200);
            processes[0].stdout.end('ment');
            processes[0].emit('close', 0);
            await expect(stream.body).resolves.toBe('fragment');
            expect(warnings).toEqual([]);
        }
    );

    it('(d) a newer jump took the place: the older never touches it', async () => {
        const { server, processes, answers } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);
        const first = openStream(`${opened?.url}?start=10`);
        await waitFor(() => answers.length === 1);
        const second = openStream(`${opened?.url}?start=20`);
        await waitFor(() => answers.length === 2);
        // The jump stopped the first ffmpeg, as before.
        expect(processes[0].killed).toBe(true);
        await first;

        answers[0]('never');
        await new Promise((r) => setTimeout(r, 20));
        expect(processes[1].killed).toBe(false);
        processes[1].stdout.write('second');
        const stream = await second;
        expect(stream.status).toBe(200);
        processes[1].stdout.end();
        processes[1].emit('close', 0);
        await expect(stream.body).resolves.toBe('second');
    });

    it("(d') a newer jump while the older ffmpeg is still exiting: the older says nothing, answers nothing", async () => {
        // A real ffmpeg is gone some milliseconds after it is stopped; until
        // then the older request is still open, and its 502 is its exit's.
        const { server, processes, answers, warnings } = setup({
            slowExit: true,
        });
        current = server;
        const opened = await server.open(SOURCE, 1);
        const first = openStream(`${opened?.url}?start=10`);
        await waitFor(() => answers.length === 1);
        const second = openStream(`${opened?.url}?start=20`);
        await waitFor(() => answers.length === 2);
        expect(processes[0].killed).toBe(true);
        let firstStatus = 0;
        void first.then((stream) => (firstStatus = stream.status));

        answers[0]('never');
        await new Promise((r) => setTimeout(r, 20));
        expect(warnings).toEqual([]);
        expect(firstStatus).toBe(0);

        processes[0].exit();
        await expect(first.then((stream) => stream.status)).resolves.toBe(502);
        processes[1].stdout.write('second');
        const stream = await second;
        expect(stream.status).toBe(200);
        processes[1].exit(0);
        await expect(stream.body).resolves.toBe('second');
        expect(warnings).toEqual([]);
    });

    it('a never that comes after the first byte: the film already flows, it goes on', async () => {
        const { server, processes, answers, warnings } = setup();
        current = server;
        const opened = await server.open(SOURCE, 1);
        const pending = openStream(`${opened?.url}?start=12`);
        await waitFor(() => answers.length === 1);
        processes[0].stdout.write('frag');
        const stream = await pending;
        expect(stream.status).toBe(200);

        answers[0]('never');
        await new Promise((r) => setTimeout(r, 20));
        expect(processes[0].killed).toBe(false);
        processes[0].stdout.end('ment');
        processes[0].emit('close', 0);
        await expect(stream.body).resolves.toBe('fragment');
        expect(warnings).toEqual([]);
    });

    // DEFAUT-CHAINE-SON-AC3-F7: a channel whose sound Chromium refuses.
    it('gives a channel back as the MPEG-TS the page may read, one ffmpeg at a time, and tells a failure without its address', async () => {
        const { server, processes, warnings } = setup();
        current = server;
        const url = 'http://panel.example/live/u/p/7.ts';
        const opened = await server.open({ url }, 1, { live: true });
        const ask = () =>
            new Promise<IncomingMessage>((resolve, reject) => {
                get(`${opened?.url}`, { agent: false }, (answer) => {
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
        processes[1].exit(1);
        const refused = await again;
        expect(refused.statusCode).toBe(502);
        expect(refused.headers).toMatchObject(readable);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).not.toContain('/u/p/');
    });

    // DEFAUT-REPLAY-SON-AC3-F7: the page asks its provider for the next source
    // once this is answered; killed, ffmpeg holds the place a moment more.
    it.each([
        ['a channel', { live: true }],
        ['a film', {}],
    ] as const)(
        'closing %s is answered once its ffmpeg is over, even let go of before',
        async (_what, options) => {
            const { server, processes } = setup({ slowExit: true });
            current = server;
            const opened = await server.open(SOURCE, 1, options);
            const pending = openStream(`${opened?.url}`);
            await waitFor(() => processes.length === 1);
            processes[0].stdout.write('a');
            (await pending).abort();
            await waitFor(() => processes[0].killed);
            expect(processes[0].killed).toBe(true);

            const over = jest.fn();
            void server.close(`${opened?.token}`).then(over);
            await new Promise((r) => setTimeout(r, 20));
            expect(over).not.toHaveBeenCalled();
            processes[0].exit();
            await waitFor(() => over.mock.calls.length > 0);
            expect(over).toHaveBeenCalledTimes(1);
        }
    );

    it('a reach that fails says nothing: ffmpeg answers as before', async () => {
        const processes: FakeProcess[] = [];
        const server = new AudioRelayServer({
            binary: () => '/bin/ffmpeg',
            spawnProcess: () => {
                const child = new FakeProcess();
                processes.push(child);
                return child;
            },
            reach: () => Promise.reject(new Error('boom')),
        });
        current = server;
        const opened = await server.open(SOURCE, 1);
        const pending = openStream(`${opened?.url}`);
        await waitFor(() => processes.length === 1);
        await new Promise((r) => setTimeout(r, 20));
        expect(processes[0].killed).toBe(false);
        processes[0].stdout.end('film');
        const stream = await pending;
        expect(stream.status).toBe(200);
        processes[0].emit('close', 0);
        await expect(stream.body).resolves.toBe('film');
    });
});
