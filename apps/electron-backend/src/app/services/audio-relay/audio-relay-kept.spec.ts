/**
 * 5-LECTEUR-GESTES-F5: a jump of the PC's player inside what its relay
 * already converted starts no other ffmpeg. The processes are faked, the
 * boxes written by hand, one second of film a fragment, a keyframe every two.
 * That the element gets the same pictures at the same instants as from an
 * ffmpeg started there: `audio-relay-fragments.spec.ts`, the real one.
 */
import { EventEmitter, once } from 'node:events';
import { get, request as httpRequest, type ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { Mp4BoxSplitter } from './audio-relay-hls-boxes';
import {
    KeptRelayRun,
    RELAY_KEPT_ENDED_MS,
    RELAY_KEPT_GRACE_MS,
    RELAY_KEPT_LIMITS,
} from './audio-relay-kept';
import { readKeptFragment, readKeptHeader } from './audio-relay-kept-boxes';
import {
    AudioRelayServer,
    type AudioRelayServerDeps,
    type RelayProcess,
} from './audio-relay.server';

class FakeProcess extends EventEmitter implements RelayProcess {
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    killed = false;

    constructor(readonly args: string[] = []) {
        super();
    }

    kill(): boolean {
        if (this.killed) return false;
        this.killed = true;
        this.end(null);
        return true;
    }

    end(code: number | null): void {
        this.stdout.end();
        this.emit('close', code);
    }

    /** The film's seconds `from` to `to`, one fragment each. */
    converts(from: number, to: number): void {
        if (from === 0) this.stdout.write(HEADER);
        for (let second = from; second <= to; second++) {
            this.stdout.write(fragment(second));
        }
    }
}

function u32(...values: number[]): Buffer {
    const buffer = Buffer.alloc(values.length * 4);
    values.forEach((value, at) => buffer.writeUInt32BE(value, at * 4));
    return buffer;
}

function box(type: string, ...parts: Buffer[]): Buffer {
    const body = Buffer.concat(parts);
    return Buffer.concat([
        u32(8 + body.length),
        Buffer.from(type, 'latin1'),
        body,
    ]);
}

const TICKS = 1000;

const PICTURE = 1;
const SOUND = 2;

function trak(track: number, kind: string): Buffer {
    return box(
        'trak',
        box('tkhd', u32(3, 0, 0, track, 0)),
        // Skipping nothing.
        box('edts', box('elst', u32(0, 1, 0, 0, 0x10000))),
        box(
            'mdia',
            box('mdhd', u32(0, 0, 0, TICKS, 0)),
            box('hdlr', u32(0, 0), Buffer.from(kind))
        )
    );
}

/** `ftyp` and `moov`. */
const HEADER = Buffer.concat([
    box('ftyp', Buffer.from('isom')),
    box(
        'moov',
        box('mvhd', u32(0, 0, 0, TICKS, 0)),
        trak(PICTURE, 'vide'),
        trak(SOUND, 'soun'),
        box(
            'mvex',
            box('trex', u32(0, PICTURE, 1, 0, 0, 0)),
            box('trex', u32(0, SOUND, 1, 0, 0, 0))
        )
    ),
]);

/** One sample of `seconds`, from `from`. */
function traf(track: number, from: number, seconds: number, flags: number) {
    return box(
        'traf',
        box('tfhd', u32(0x8, track, seconds * TICKS)),
        box('tfdt', u32(0, from * TICKS)),
        box('trun', u32(0x5, 1, 0, flags))
    );
}

/** The sound of a keyframe's second comes with the second after it. */
function fragment(second: number): Buffer {
    const keyframe = second % 2 === 0;
    return Buffer.concat([
        box(
            'moof',
            box('mfhd', u32(0, second + 1)),
            traf(PICTURE, second, 1, keyframe ? 0x2000000 : 0x1010000),
            ...(keyframe ? [] : [traf(SOUND, second - 1, 2, 0x2000000)])
        ),
        box('mdat', Buffer.from(`<${second}>`)),
    ]);
}

/** What a reader got: its seconds of film, its clock, what it skips. */
function read(bytes: Buffer) {
    const boxes = new Mp4BoxSplitter().push(bytes);
    const all = (type: string) =>
        boxes.filter((one) => one.type === type).map((one) => one.bytes);
    const [moov] = all('moov');
    const header = moov ? readKeptHeader(moov) : null;
    const clock = (track: number) =>
        all('moof')
            .map((moof) => header && readKeptFragment(moof, header))
            .map((read) => read?.ticks.get(track)?.from)
            .filter((from) => from !== undefined);
    return {
        film: all('mdat')
            .map((mdat) => mdat.toString('latin1', 8))
            .join(''),
        clock: clock(PICTURE),
        sound: clock(SOUND),
        skips: 0 - (header?.shifts.get(PICTURE) ?? NaN),
    };
}

const until = async (check: () => boolean) => {
    const late = Date.now() + 5000;
    while (!check() && Date.now() < late) {
        await new Promise((resolve) => setImmediate(resolve));
    }
    expect(check()).toBe(true);
};

describe('AudioRelayServer — a jump inside what is converted (keepConverted)', () => {
    let server: AudioRelayServer;
    let processes: FakeProcess[];
    let film: { token: string; url: string };

    async function open(
        deps: Partial<AudioRelayServerDeps> = {},
        convertVideo = false
    ) {
        processes = [];
        server = new AudioRelayServer({
            binary: () => '/bin/ffmpeg',
            spawnProcess: (_binary, args) => {
                processes.push(new FakeProcess(args));
                return processes[processes.length - 1];
            },
            everyAudioTrack: true,
            keepConverted: true,
            ...deps,
        });
        const url = 'http://panel.example/movie/u/p/42.mkv';
        const opened = await server.open({ url, convertVideo }, 1);
        if (!opened) throw new Error('not opened');
        film = opened;
    }

    beforeEach(() => open());

    afterEach(() => {
        jest.useRealTimers();
        server.shutdown();
    });

    /** The element's request: what came so far, and its end. */
    function ask(query: string) {
        const got = {
            status: 0,
            bytes: Buffer.alloc(0),
            ended: false,
            letGo: () => request.destroy(),
        };
        const request = get(`${film.url}?start=${query}`, (response) => {
            got.status = response.statusCode ?? 0;
            response.on('data', (chunk: Buffer) => {
                got.bytes = Buffer.concat([got.bytes, chunk]);
            });
            response.on('end', () => (got.ended = true));
            response.on('error', () => undefined);
        });
        request.on('error', () => undefined);
        return got;
    }

    /** The film from its second 100, ten seconds converted and read. */
    async function playing() {
        const first = ask('100');
        await until(() => processes.length === 1);
        processes[0].converts(0, 9);
        await until(() => read(first.bytes).film.endsWith('<9>'));
        return first;
    }

    it.each([
        ['copied', false],
        ['converted', true],
    ])(
        'goes on with the same ffmpeg, its picture %s: from the keyframe before the jump, its clock from 0, skipping to the jump',
        async (_picture, convertVideo) => {
            server.shutdown();
            await open({}, convertVideo);
            const first = await playing();
            expect(first.bytes.subarray(0, HEADER.length)).toEqual(HEADER);
            first.letGo();

            const ahead = ask('105.5');
            await until(() => read(ahead.bytes).film.endsWith('<9>'));
            expect(ahead.status).toBe(200);
            expect(read(ahead.bytes)).toEqual({
                film: '<4><5><6><7><8><9>',
                clock: [0, 1000, 2000, 3000, 4000, 5000],
                sound: [0, 2000, 4000],
                skips: 1.5,
            });
            // What ffmpeg converts next follows, on the same clock.
            processes[0].converts(10, 10);
            await until(() => read(ahead.bytes).film.endsWith('<10>'));
            expect(read(ahead.bytes).clock.at(-1)).toBe(6000);

            // Back, the request before left open.
            const back = ask('102');
            await until(() => read(back.bytes).film.endsWith('<10>'));
            expect(read(back.bytes)).toMatchObject({ skips: 0 });
            expect(read(back.bytes).film.startsWith('<2><3>')).toBe(true);
            await until(() => ahead.ended);

            // To the last keyframe, its sound not converted yet.
            const last = ask('110');
            await until(() => read(last.bytes).film === '<10>');
            processes[0].converts(11, 11);
            await until(() => read(last.bytes).film === '<10><11>');
            expect(read(last.bytes)).toMatchObject({
                clock: [0, 1000],
                sound: [0],
            });

            expect(processes).toHaveLength(1);
            expect(processes[0].killed).toBe(false);
            expect(processes[0].args.includes('libx264')).toBe(convertVideo);
        }
    );

    it.each([
        ['before its start', '99.5', '99.5'],
        ['further than it converted', '110.5', '110.5'],
        ['with another choice of sounds', '103&audio=1', '103'],
    ])(
        'a jump %s: another ffmpeg, the older one stopped',
        async (_where, query, second) => {
            await playing();
            ask(query);
            await until(() => processes.length === 2);

            expect(processes[0].killed).toBe(true);
            const { args } = processes[1];
            expect(args[args.indexOf('-ss') + 1]).toBe(second);
        }
    );

    it('once ffmpeg ended, a jump back is still served, whole; one at its very end asks the film again (a cut: html-video-audio-relay-cut.ts)', async () => {
        const first = await playing();
        processes[0].end(0);
        await until(() => first.ended);

        const back = ask('107');
        await until(() => back.ended);
        expect(read(back.bytes).film).toBe('<6><7><8><9>');
        expect(processes).toHaveLength(1);

        ask('109');
        await until(() => processes.length === 2);
    });

    describe('the element let go of its request', () => {
        beforeEach(async () => {
            const first = await playing();
            // The requests' own clocks go on: only the wait's is held.
            jest.useFakeTimers({
                doNotFake: [
                    'Date',
                    'nextTick',
                    'performance',
                    'queueMicrotask',
                    'setImmediate',
                    'clearImmediate',
                    'setInterval',
                    'clearInterval',
                ],
            });
            first.letGo();
            await until(() => jest.getTimerCount() === 1);
        });

        /** A burst's word: where it is, asking for nothing. */
        const say = (query: string) =>
            new Promise<unknown[]>((said, fail) => {
                httpRequest(
                    `${film.url}${query}`,
                    { method: 'HEAD' },
                    ({ statusCode, headers }) =>
                        said([
                            statusCode,
                            headers['access-control-allow-origin'],
                        ])
                )
                    .on('error', fail)
                    .end();
            });

        it('a burst says where it is: it hears what is kept; past it, ffmpeg lets go of the provider at once', async () => {
            // The PC's page is of another origin: it reads the answer all the same.
            expect(await say('?start=106')).toEqual([204, '*']);
            expect(await say('')).toEqual([200, '*']);
            expect(processes[0].killed).toBe(false);
            expect(await say('?start=130')).toEqual([200, '*']);
            expect(processes[0].killed).toBe(true);
            expect(processes).toHaveLength(1);
        });

        it('ffmpeg waits for the jump, and stops when none comes', () => {
            jest.advanceTimersByTime(RELAY_KEPT_GRACE_MS - 1);
            expect(processes[0].killed).toBe(false);
            jest.advanceTimersByTime(1);
            expect(processes[0].killed).toBe(true);
        });

        it('a jump in time keeps it', async () => {
            const jump = ask('104');
            await until(() => jump.status === 200);
            jest.advanceTimersByTime(RELAY_KEPT_GRACE_MS * 2);
            expect(processes[0].killed).toBe(false);
        });

        it('ffmpeg ended meanwhile: a jump back is served for ten minutes more, then forgotten', async () => {
            processes[0].end(0);
            jest.advanceTimersByTime(RELAY_KEPT_GRACE_MS);
            jest.advanceTimersByTime(RELAY_KEPT_ENDED_MS - 1);
            const back = ask('104');
            await until(() => back.ended && jest.getTimerCount() === 1);
            expect(read(back.bytes).film.startsWith('<4>')).toBe(true);
            expect(processes).toHaveLength(1);

            jest.advanceTimersByTime(RELAY_KEPT_ENDED_MS);
            ask('104');
            await until(() => processes.length === 2);
        });

        it('the player closing its relay stops it at once', () => {
            server.close(film.token);
            expect(processes[0].killed).toBe(true);
            expect(jest.getTimerCount()).toBe(0);
        });
    });

    it.each<[string, () => void, Partial<AudioRelayServerDeps>]>([
        ['ffmpeg stops', () => processes[0].end(1), {}],
        [
            'ffmpeg cannot start',
            () => processes[0].emit('error', new Error('ENOENT')),
            {},
        ],
        [
            'the source lets no connection in',
            () => undefined,
            { reach: () => Promise.resolve('never' as const) },
        ],
    ])(
        '%s before its first byte: 502, the element raises an error',
        async (_what, happens, deps) => {
            server.shutdown();
            await open(deps);
            const asked = ask('100');
            await until(() => processes.length === 1);
            happens();
            await until(() => asked.status > 0);
            expect(asked.status).toBe(502);
        }
    );

    // C658 B: its header must say which keyframe it starts on.
    it('asked near a second, it holds its header until its first picture; ffmpeg ended before it, the answer ends too', async () => {
        const asked = ask('100&near=1');
        await until(() => processes.length === 1);
        const read = once(processes[0].stdout, 'data');
        processes[0].stdout.write(HEADER);
        await read;
        expect(asked.status).toBe(0);

        processes[0].end(0);
        await until(() => asked.ended);
        expect(asked.bytes).toEqual(HEADER);
    });

    it('what is no MP4 is handed over as it comes, and never served twice', async () => {
        const asked = ask('100');
        await until(() => processes.length === 1);
        processes[0].stdout.write('not an ');
        processes[0].stdout.write('MP4');
        await until(() => asked.bytes.toString() === 'not an MP4');
        processes[0].stdout.write(' at all');
        await until(() => asked.bytes.toString() === 'not an MP4 at all');

        ask('100');
        await until(() => processes.length === 2);
    });
});

/** A reader that takes what it is given, or says it is full. */
class FakeResponse extends EventEmitter {
    headersSent = false;
    destroyed = false;
    writableEnded = false;
    full = false;
    bytes = Buffer.alloc(0);

    writeHead(): this {
        this.headersSent = true;
        return this;
    }

    write(bytes: Buffer): boolean {
        this.bytes = Buffer.concat([this.bytes, bytes]);
        return !this.full;
    }

    end(): void {
        this.writableEnded = true;
    }
}

describe('KeptRelayRun — how much is kept', () => {
    function start(limits = RELAY_KEPT_LIMITS) {
        const child = new FakeProcess();
        const run = new KeptRelayRun(child, 0, true, {}, jest.fn(), limits);
        const response = new FakeResponse();
        run.answer(response as unknown as ServerResponse);
        /** What a jump there gets; null: another ffmpeg must start. */
        const jump = (second: number) => {
            const got = new FakeResponse();
            return run.answerJump(
                second,
                true,
                got as unknown as ServerResponse
            )
                ? read(got.bytes)
                : null;
        };
        return { child, response, jump, run };
    }

    it.each([
        ['seconds', RELAY_KEPT_LIMITS],
        [
            'bytes',
            { ...RELAY_KEPT_LIMITS, aheadSeconds: Infinity, aheadBytes: 1000 },
        ],
    ])(
        'ffmpeg waits once far enough ahead of its reader, in %s, and goes on once it reads',
        async (_unit, limits) => {
            const { child, response } = start(limits);
            response.full = true;
            child.converts(0, 89);
            await until(() => child.stdout.isPaused());

            expect(child.stdout.readableLength).toBeGreaterThan(0);
            response.full = false;
            response.emit('drain');
            await until(() => read(response.bytes).film.endsWith('<89>'));
            expect(child.stdout.isPaused()).toBe(false);
        }
    );

    it('writes nothing more in a request it closed, whatever ffmpeg still had on the way', async () => {
        const { child, response, run } = start();
        // « The source lets no connection in »: ffmpeg is not gone yet.
        run.finish();
        expect(response.writableEnded).toBe(true);

        const late = once(child.stdout, 'data');
        child.converts(0, 1);
        await late;
        expect(response.bytes).toHaveLength(0);
    });

    it.each([
        ['seconds', RELAY_KEPT_LIMITS, 110],
        // Its last eight fragments, to the byte.
        [
            'bytes',
            {
                ...RELAY_KEPT_LIMITS,
                behindBytes: [192, 193, 194, 195, 196, 197, 198, 199]
                    .map((second) => fragment(second).length)
                    .reduce((sum, length) => sum + length),
            },
            192,
        ],
    ])(
        'forgets what its reader took long ago, in %s; a jump to the first keyframe kept is on a clock from 0',
        async (_unit, limits, first) => {
            const { child, response, jump } = start(limits);
            child.converts(0, 199);
            await until(() => read(response.bytes).film.endsWith('<199>'));

            expect(jump(first - 1)).toBeNull();
            expect(jump(first)?.film.startsWith(`<${first}>`)).toBe(true);
            expect(jump(first)?.clock[0]).toBe(0);
        }
    );
});
