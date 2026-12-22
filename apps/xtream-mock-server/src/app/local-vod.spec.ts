import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildLocalVodArgs,
    createLocalVod,
    LOCAL_VOD_PLAYLIST,
    LOCAL_VOD_SECONDS,
    localVodDirectory,
} from './local-vod.js';
import {
    createXtreamMockApp,
    parseXtreamMockServerEnvironment,
} from './server.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => {
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    const fixedText = 'Fixture value';
    return {
        faker: {
            seed: jest.fn(),
            company: {
                catchPhrase: () => fixedText,
                name: () => fixedText,
            },
            date: {
                past: () => fixedDate,
                recent: () => fixedDate,
            },
            location: { country: () => fixedText },
            lorem: {
                paragraph: () => fixedText,
                sentence: () => fixedText,
                words: () => fixedText,
            },
            music: {
                genre: () => fixedText,
                songName: () => fixedText,
            },
            number: {
                int: ({ min = 0 }: { min?: number }) => min,
            },
            person: { fullName: () => fixedText },
        },
    };
});

const PUBLIC_STUB = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const PLAYLIST = '#EXTM3U\n#EXTINF:10.000000,\nsegment000.ts\n#EXT-X-ENDLIST\n';

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'local-vod-spec-'));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

/** A maker that writes a tiny film and counts its calls. */
function fakeMaker(): {
    make: (directory: string) => Promise<void>;
    calls: () => number;
} {
    let calls = 0;
    return {
        make: async (directory) => {
            calls += 1;
            writeFileSync(join(directory, LOCAL_VOD_PLAYLIST), PLAYLIST);
            writeFileSync(join(directory, 'segment000.ts'), 'TS');
        },
        calls: () => calls,
    };
}

describe('the local film (3O-E2E-RELAIS-FLUX-INTERNET-F1)', () => {
    it('has the public film shape: HLS VOD of ten-second MPEG-TS segments, H.264 + AAC, as long as it', () => {
        const args = buildLocalVodArgs('D');
        const after = (flag: string) => args[args.indexOf(flag) + 1];

        expect(after('-t')).toBe(String(LOCAL_VOD_SECONDS));
        expect(LOCAL_VOD_SECONDS).toBe(634.584);
        expect(after('-c:v')).toBe('libx264');
        expect(after('-c:a')).toBe('aac');
        expect(after('-f')).toBe('lavfi');
        // From 0, not 1.4 s: a relay from a hair past 0 starts at 0.018 s.
        expect(after('-muxdelay')).toBe('0');
        expect(after('-muxpreload')).toBe('0');
        expect(args.slice(-9)).toEqual([
            '-f',
            'hls',
            '-hls_time',
            '10',
            '-hls_playlist_type',
            'vod',
            '-hls_segment_filename',
            join('D', 'segment%03d.ts'),
            join('D', LOCAL_VOD_PLAYLIST),
        ]);
        expect(localVodDirectory(root)).toBe(
            join(root, 'xtream-mock-local-vod-v2')
        );
    });

    it('is made once, beside its place, then renamed there whole', async () => {
        const directory = join(root, 'film');
        const maker = fakeMaker();
        const localVod = createLocalVod({ directory, make: maker.make });

        const [first, second] = await Promise.all([localVod(), localVod()]);

        expect(first).toBe(directory);
        expect(second).toBe(directory);
        expect(maker.calls()).toBe(1);
        expect(readdirSync(directory).sort()).toEqual([
            LOCAL_VOD_PLAYLIST,
            'segment000.ts',
        ]);
        // nothing half-made is left beside it
        expect(readdirSync(root)).toEqual(['film']);
    });

    it('reuses a film already made, by an earlier run or another mock', async () => {
        const directory = join(root, 'film');
        mkdirSync(directory);
        writeFileSync(join(directory, LOCAL_VOD_PLAYLIST), PLAYLIST);
        const maker = fakeMaker();

        await expect(
            createLocalVod({ directory, make: maker.make })()
        ).resolves.toBe(directory);
        expect(maker.calls()).toBe(0);
    });

    it('keeps the film another mock renamed first, and drops its own', async () => {
        const directory = join(root, 'film');
        const localVod = createLocalVod({
            directory,
            make: async (part) => {
                writeFileSync(join(part, LOCAL_VOD_PLAYLIST), PLAYLIST);
                // the other mock finishes first
                mkdirSync(directory);
                writeFileSync(join(directory, LOCAL_VOD_PLAYLIST), PLAYLIST);
                writeFileSync(join(directory, 'other.txt'), 'first');
            },
        });

        await expect(localVod()).resolves.toBe(directory);
        expect(existsSync(join(directory, 'other.txt'))).toBe(true);
        expect(readdirSync(root)).toEqual(['film']);
    });

    it('tries again after a failed making, and never keeps a film without its playlist', async () => {
        const directory = join(root, 'film');
        let calls = 0;
        const localVod = createLocalVod({
            directory,
            make: async (part) => {
                calls += 1;
                if (calls === 1) throw new Error('ffmpeg failed');
                if (calls === 2) return; // made nothing
                writeFileSync(join(part, LOCAL_VOD_PLAYLIST), PLAYLIST);
            },
        });

        await expect(localVod()).rejects.toThrow('ffmpeg failed');
        await expect(localVod()).rejects.toThrow('without its playlist');
        expect(existsSync(directory)).toBe(false);
        await expect(localVod()).resolves.toBe(directory);
        expect(calls).toBe(3);
        expect(readdirSync(root)).toEqual(['film']);
    });
});

describe('the mock with XTREAM_MOCK_LOCAL_VOD', () => {
    it('reads the variable: set to 1 only', () => {
        expect(
            parseXtreamMockServerEnvironment({ XTREAM_MOCK_LOCAL_VOD: '1' })
                .localVod
        ).toBe(true);
        expect(
            parseXtreamMockServerEnvironment({ XTREAM_MOCK_LOCAL_VOD: '0' })
                .localVod
        ).toBeUndefined();
        expect(parseXtreamMockServerEnvironment({}).localVod).toBeUndefined();
    });

    it('sends films and episodes to its own film, and serves it; the live keeps the public stub', async () => {
        const directory = join(root, 'film');
        mkdirSync(directory);
        writeFileSync(join(directory, LOCAL_VOD_PLAYLIST), PLAYLIST);
        writeFileSync(join(directory, 'segment000.ts'), 'TS-BYTES');
        const running = await startLoopbackServer(
            createXtreamMockApp({
                host: '127.0.0.1',
                port: 0,
                localVod: async () => directory,
            })
        );
        try {
            const get = (path: string) =>
                fetch(`${running.origin}${path}`, { redirect: 'manual' });
            const movie = await get('/movie/user1/pass1/1.mp4');
            const episode = await get('/series/user1/pass1/2.mkv');
            const live = await get('/live/user1/pass1/10000.m3u8');
            const playlist = await get('/local-vod/index.m3u8');
            const segment = await get('/local-vod/segment000.ts');
            const outside = await get('/local-vod/..%2Fsecret.txt');
            const other = await get('/local-vod/other.mp4');

            const local = `${running.origin}/local-vod/index.m3u8`;
            expect(movie.status).toBe(302);
            expect(movie.headers.get('location')).toBe(local);
            expect(episode.status).toBe(302);
            expect(episode.headers.get('location')).toBe(local);
            expect(live.headers.get('location')).toBe(PUBLIC_STUB);
            expect(playlist.status).toBe(200);
            expect(playlist.headers.get('content-type')).toContain(
                'application/vnd.apple.mpegurl'
            );
            expect(await playlist.text()).toBe(PLAYLIST);
            expect(segment.status).toBe(200);
            expect(segment.headers.get('content-type')).toContain('video/mp2t');
            expect(await segment.text()).toBe('TS-BYTES');
            expect(outside.status).toBe(404);
            expect(other.status).toBe(404);
        } finally {
            await running.close();
        }
    });

    it('says when its film cannot be made, instead of hanging', async () => {
        const quiet = jest.spyOn(console, 'error').mockImplementation(() => {
            // the making's failure is logged once at start
        });
        const running = await startLoopbackServer(
            createXtreamMockApp({
                host: '127.0.0.1',
                port: 0,
                localVod: () => Promise.reject(new Error('no ffmpeg')),
            })
        );
        try {
            const playlist = await fetch(
                `${running.origin}/local-vod/index.m3u8`
            );

            expect(playlist.status).toBe(503);
            expect(await playlist.json()).toEqual({
                error: 'local-vod-unavailable',
                message: 'no ffmpeg',
            });
            expect(quiet).toHaveBeenCalledWith(
                '[xtream-mock] the local film could not be made:',
                expect.any(Error)
            );
        } finally {
            quiet.mockRestore();
            await running.close();
        }
    });

    it('keeps the public stub without the variable, and serves no local film', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const movie = await fetch(
                `${running.origin}/movie/user1/pass1/1.mp4`,
                { redirect: 'manual' }
            );
            const playlist = await fetch(
                `${running.origin}/local-vod/index.m3u8`
            );

            expect(movie.headers.get('location')).toBe(PUBLIC_STUB);
            expect(playlist.status).toBe(404);
        } finally {
            await running.close();
        }
    });
});
