import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveBundledFfmpeg } from './audio-relay/audio-relay-binary';
import { mp4SoundTracks } from './mp4-sound-tracks';
import {
    ffmpegListing,
    readSoundTracks,
    remoteSoundTracksFile,
    type SoundTracksFile,
} from './sound-tracks-file';

const never = new AbortController().signal;
let ffmpeg = '';
beforeEach(() => {
    ffmpeg = resolveBundledFfmpeg() ?? '';
});

/** An MP4 box: its size, its type, what it holds. */
function box(type: string, ...parts: (Buffer | string)[]): Buffer {
    const body = Buffer.concat(parts.map((part) => Buffer.from(part)));
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
}

/** `mdhd`: three letters, five bits each; version 1 has longer dates. */
function mediaHeader(language: string, version = 0): Buffer {
    const at = version === 1 ? 32 : 20;
    const body = Buffer.alloc(at + 4);
    body[0] = version;
    const [a, b, c] = [...language].map((x) => x.charCodeAt(0) - 0x60);
    body.writeUInt16BE((a << 10) | (b << 5) | c, at);
    return box('mdhd', body);
}

function handler(type: string, name: string): Buffer {
    return box(
        'hdlr',
        Buffer.alloc(8),
        type,
        Buffer.alloc(12),
        Buffer.from(`${name}\0`)
    );
}

const track = (type: string, name: string, ...media: Buffer[]): Buffer =>
    box(
        'trak',
        box('tkhd', Buffer.alloc(84)),
        box('mdia', ...media, handler(type, name))
    );

const INDEX = box(
    'moov',
    box('mvhd', Buffer.alloc(100)),
    track('vide', 'VideoHandler', mediaHeader('eng')),
    track('soun', 'SoundHandler', mediaHeader('eng')),
    track('soun', 'VFF', mediaHeader('fra', 1)),
    track('soun', '', mediaHeader('und')),
    track(
        'soun',
        'VFQ',
        mediaHeader('eng'),
        box('elng', Buffer.alloc(4), 'fr-CA\0')
    )
);
const TRACKS = [
    { language: 'eng', title: 'SoundHandler' },
    { language: 'fra', title: 'VFF' },
    { language: '', title: '' },
    { language: 'fr-CA', title: 'VFQ' },
];
const START = box('ftyp', 'isom', Buffer.alloc(4), 'isomiso2');

describe("an MP4's index", () => {
    it('lists each sound with its language and its name', () => {
        expect(mp4SoundTracks(INDEX)).toEqual(TRACKS);
    });

    it('says nothing of bytes that are no index, or of a broken one', () => {
        expect(mp4SoundTracks(Buffer.alloc(0))).toEqual([]);
        expect(mp4SoundTracks(Buffer.alloc(64, 0xff))).toEqual([]);
        expect(mp4SoundTracks(START)).toEqual([]);
        // Cut in the middle of a track: the tracks before it, no error.
        for (let at = 8; at < INDEX.length; at += 7)
            expect(() => mp4SoundTracks(INDEX.subarray(0, at))).not.toThrow();
        const broken = Buffer.from(INDEX);
        broken.fill(0xff, 120);
        expect(mp4SoundTracks(broken)).toEqual([]);
    });
});

/** A file held in memory, and what was asked of it. */
function fileOf(
    content: Buffer,
    listing = ''
): SoundTracksFile & {
    readonly asked: [number, number][];
    readonly listed: number[];
} {
    const asked: [number, number][] = [];
    const listed: number[] = [];
    return {
        asked,
        listed,
        bytes: async (from, to) => {
            asked.push([from, to]);
            return content.subarray(from, to + 1);
        },
        listing: async (bytes) => {
            listed.push(bytes.length);
            return listing;
        },
    };
}

const MKV = Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    Buffer.alloc(9_000_000),
]);
const LISTING = [
    "Input #0, matroska,webm, from 'pipe:0':",
    '  Stream #0:0: Video: h264',
    '  Stream #0:1(eng): Audio: aac (LC), 48000 Hz',
    '  Stream #0:2(fre): Audio: eac3, 48000 Hz (default)',
    '    Metadata:',
    '      title           : VFF',
].join('\n');

describe('the sound tracks of a file', () => {
    it("reads an MP4's index after its pictures, without the pictures", async () => {
        const pictures = box('mdat', Buffer.alloc(3_000_000));
        const file = fileOf(Buffer.concat([START, pictures, INDEX]));
        expect(await readSoundTracks(file, never)).toEqual(TRACKS);
        const at = START.length + pictures.length;
        expect(file.asked).toEqual([
            [0, 159_999],
            [at, at + 15],
            [at, at + INDEX.length - 1],
        ]);
        expect(file.listed).toEqual([]);
    });

    it('reads an index at the start once, and whole when the first bytes cut it', async () => {
        const small = fileOf(Buffer.concat([START, INDEX]));
        expect(await readSoundTracks(small, never)).toEqual(TRACKS);
        expect(small.asked).toHaveLength(1);

        const long = box('moov', INDEX.subarray(8), Buffer.alloc(0));
        const padded = box(
            'moov',
            box('free', Buffer.alloc(200_000)),
            long.subarray(8)
        );
        const cut = fileOf(Buffer.concat([START, padded]));
        expect(await readSoundTracks(cut, never)).toEqual(TRACKS);
        expect(cut.asked).toEqual([
            [0, 159_999],
            [START.length, START.length + padded.length - 1],
        ]);
    });

    it('leaves an index too long to be one', async () => {
        const head = Buffer.alloc(16);
        head.writeUInt32BE(41_000_000, 0);
        head.write('moov', 4, 'latin1');
        const file = fileOf(Buffer.concat([START, head]));
        await expect(readSoundTracks(file, never)).rejects.toThrow(
            'No sound track'
        );
        expect(file.asked).toHaveLength(1);
    });

    it("lists another file's tracks from its first bytes, more of them only if it must", async () => {
        const file = fileOf(MKV, LISTING);
        const tracks = await readSoundTracks(file, never);
        expect(tracks.map(({ language, title }) => [language, title])).toEqual([
            ['eng', ''],
            ['fre', 'VFF'],
        ]);
        expect(file.asked).toEqual([[0, 159_999]]);

        const silent = fileOf(MKV, 'pipe:0: Invalid data found');
        await expect(readSoundTracks(silent, never)).rejects.toThrow(
            'No sound track'
        );
        expect(silent.listed).toEqual([160_000, 1_500_000, 8_000_000]);

        // The whole file was read: the same bytes are not asked again.
        const short = fileOf(MKV.subarray(0, 900), '');
        await expect(readSoundTracks(short, never)).rejects.toThrow();
        expect(short.asked).toHaveLength(1);
    });
});

describe('with the ffmpeg of the app', () => {
    const sounds = (...out: string[]) => [
        '-hide_banner',
        '-loglevel',
        'error',
        ...['-f', 'lavfi', '-i', 'sine=duration=1'],
        ...['-f', 'lavfi', '-i', 'sine=duration=1'],
        ...['-map', '0', '-map', '1'],
        ...['-metadata:s:a:0', 'language=eng'],
        ...['-metadata:s:a:1', 'language=fre'],
        ...out,
    ];

    it("lists a film's sounds from its first bytes alone", async () => {
        const film = execFileSync(
            ffmpeg,
            sounds('-metadata:s:a:1', 'title=VFF', '-f', 'matroska', 'pipe:1')
        );
        const file: SoundTracksFile = {
            bytes: async () => film.subarray(0, 9_000),
            listing: (bytes, signal) => ffmpegListing(ffmpeg, bytes, signal),
        };
        expect(await readSoundTracks(file, never)).toEqual([
            { index: 0, language: 'eng', title: '' },
            { index: 1, language: 'fre', title: 'VFF' },
        ]);
    });

    it('reads the index ffmpeg writes in an MP4', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'aurora-pistes-'));
        try {
            const path = join(folder, 'film.mp4');
            execFileSync(ffmpeg, sounds(path));
            const tracks = await readSoundTracks(
                fileOf(readFileSync(path)),
                never
            );
            expect(tracks.map(({ language }) => language)).toEqual([
                'eng',
                'fre',
            ]);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });

    it('stops with the reading', async () => {
        const controller = new AbortController();
        const listing = ffmpegListing(ffmpeg, MKV, controller.signal);
        controller.abort();
        await expect(listing).rejects.toThrow();
    });
});

describe("the provider's file", () => {
    let server: Server;
    let answer: (request: IncomingMessage, response: ServerResponse) => void;
    const ranges: (string | undefined)[] = [];
    const open = new Set<ServerResponse>();

    beforeAll(async () => {
        server = createServer((request, response) => {
            if (request.url === '/movie/u/p/1.mkv') {
                response.writeHead(302, { location: '/file' }).end();
                return;
            }
            ranges.push(request.headers.range);
            open.add(response);
            response.on('close', () => open.delete(response));
            answer(request, response);
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
    });
    afterAll(() => new Promise((resolve) => server.close(resolve)));
    beforeEach(() => ranges.splice(0));

    const file = () =>
        remoteSoundTracksFile(
            `http://127.0.0.1:${(server.address() as AddressInfo).port}/movie/u/p/1.mkv`,
            'Synthetic/1.0',
            ffmpeg
        );
    /** The film goes on for as long as it is read. */
    const endless = (response: ServerResponse) => {
        const more = () => {
            while (!response.destroyed && response.write(Buffer.alloc(65_536)));
        };
        response.on('drain', more);
        more();
    };

    /** Every connection was closed: the account's place is free. */
    const expectHungUp = async () => {
        for (let wait = 0; open.size > 0 && wait < 100; wait++)
            await new Promise((resolve) => setTimeout(resolve, 10));
        expect(open.size).toBe(0);
    };

    it('asks for the range alone, and hangs up once it has it', async () => {
        let agent: string | undefined;
        answer = (request, response) => {
            agent = request.headers['user-agent'];
            response.writeHead(206);
            endless(response);
        };
        expect(await file().bytes(1_000, 1_999, never)).toHaveLength(1_000);
        expect(ranges).toEqual(['bytes=1000-1999']);
        expect(agent).toBe('Synthetic/1.0');
        await expectHungUp();
    });

    it('takes a whole film for its first bytes, never for its middle', async () => {
        answer = (_request, response) => {
            response.writeHead(200);
            endless(response);
        };
        expect(await file().bytes(0, 999, never)).toHaveLength(1_000);
        await expect(file().bytes(1_000, 1_999, never)).rejects.toThrow('200');
        await expectHungUp();
    });

    it('says a refusal, and stops when it is cut', async () => {
        answer = (_request, response) => {
            response.writeHead(400).end();
        };
        await expect(file().bytes(0, 999, never)).rejects.toThrow('400');

        const controller = new AbortController();
        answer = (_request, response) => {
            response.writeHead(206);
            response.write('a little');
            controller.abort();
        };
        await expect(file().bytes(0, 999, controller.signal)).rejects.toThrow();
        await expectHungUp();
    });
});
