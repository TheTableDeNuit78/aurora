import { execFileSync } from 'node:child_process';
import {
    appendFileSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    configureLiveFormat,
    liveChannels,
} from './xtream-live-format.fixture';

// PROBE (window 7, 26 Dec 2026), never delivered: a live channel whose sound
// Chromium cannot decode — what does the viewer see and hear? `dvb` is how
// European broadcasts name the sound (private stream, its own descriptor).
const SECONDS = 120;
const SEGMENT_SECONDS = 4;
const SOUNDS = [
    { name: 'aac', codec: 'aac', flags: [] },
    { name: 'ac3', codec: 'ac3', flags: [] },
    { name: 'ac3-dvb', codec: 'ac3', flags: ['system_b'] },
    { name: 'eac3-dvb', codec: 'eac3', flags: ['system_b'] },
] as const;
const FORMATS = ['ts', 'auto'] as const;
/** The page reads another server's stream only when that server says so. */
const READABLE = { 'Access-Control-Allow-Origin': '*' };
const READINGS = join(tmpdir(), 'aurora-probe-ac3.txt');

type Sound = (typeof SOUNDS)[number];

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function makeChannel(sound: Sound): { raw: Buffer; segments: Buffer[] } {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-probe-ac3-'));
    const run = (args: string[]) =>
        execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], {
            windowsHide: true,
            stdio: 'ignore',
        });
    const raw = join(dir, 'raw.ts');
    try {
        run([
            ...['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25'],
            ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
            ...['-t', String(SECONDS), '-c:v', 'libx264'],
            ...['-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25'],
            ...['-c:a', sound.codec, '-b:a', '192k'],
            ...(sound.flags.length
                ? ['-mpegts_flags', sound.flags.join('+')]
                : []),
            raw,
        ]);
        run([
            ...['-i', raw, '-c', 'copy', '-f', 'hls'],
            ...['-hls_time', String(SEGMENT_SECONDS), '-hls_list_size', '0'],
            ...(sound.flags.length
                ? [
                      '-hls_segment_options',
                      `mpegts_flags=${sound.flags.join('+')}`,
                  ]
                : []),
            ...['-hls_segment_filename', join(dir, 'seg%03d.ts')],
            join(dir, 'list.m3u8'),
        ]);
        const segments = readdirSync(dir)
            .filter((name) => /^seg\d+\.ts$/.test(name))
            .sort()
            .map((name) => readFileSync(join(dir, name)));
        return { raw: readFileSync(raw), segments };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The mock's portal, with this channel behind every live address. */
async function createPortal(sound: Sound) {
    const { raw, segments } = makeChannel(sound);
    const asked: string[] = [];
    const startedAt = Date.now();
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        const file = incoming.pathname.split('/').pop() ?? '';
        if (incoming.pathname.startsWith('/live/')) {
            const segment = /^seg(\d+)\.ts$/.exec(file);
            if (segment) {
                response
                    .writeHead(200, {
                        ...READABLE,
                        'content-type': 'video/mp2t',
                    })
                    .end(segments[Number(segment[1])]);
                return;
            }
            asked.push(file.split('.').pop() ?? '?');
            if (file.endsWith('.m3u8')) {
                const first = Math.min(
                    Math.floor(
                        (Date.now() - startedAt) / 1000 / SEGMENT_SECONDS
                    ) % segments.length,
                    segments.length - 6
                );
                response
                    .writeHead(200, {
                        ...READABLE,
                        'content-type': 'application/vnd.apple.mpegurl',
                    })
                    .end(
                        [
                            '#EXTM3U',
                            '#EXT-X-VERSION:3',
                            `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
                            `#EXT-X-MEDIA-SEQUENCE:${first}`,
                            ...Array.from({ length: 6 }, (_, index) => [
                                `#EXTINF:${SEGMENT_SECONDS}.0,`,
                                `seg${first + index}.ts`,
                            ]).flat(),
                            '',
                        ].join('\n')
                    );
                return;
            }
            // Three seconds at once, then as a broadcast: half a second each.
            response.writeHead(200, {
                ...READABLE,
                'content-type': 'video/mp2t',
            });
            const step = Math.ceil(raw.length / SECONDS / 2);
            let at = step * 6;
            response.write(raw.subarray(0, at));
            const timer = setInterval(() => {
                response.write(raw.subarray(at, at + step));
                at += step;
                if (at >= raw.length) {
                    clearInterval(timer);
                    response.end();
                }
            }, 500);
            response.on('close', () => clearInterval(timer));
            return;
        }
        try {
            const upstream = new URL(xtreamMockServer);
            upstream.pathname = incoming.pathname;
            upstream.search = incoming.search;
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(10_000),
            });
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(await result.text());
        } catch {
            response.writeHead(502).end();
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    return {
        origin: `http://127.0.0.1:${address.port}`,
        asked,
        close: () =>
            new Promise<void>((resolve) => {
                server.close(() => resolve());
                server.closeAllConnections();
            }),
    };
}

/** The form the GitHub report keeps whole (its « direMessage »). */
const probeError = (title: string, lines: readonly string[]) =>
    new Error(
        [
            `PROBE ${title}`,
            '- Expected  -  1',
            '+ Received  +  1',
            ...lines.map((line) => line.replace(/\s+/g, ' ')),
        ].join('\n')
    );

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => rmSync(READINGS, { force: true }));

for (const format of FORMATS) {
    for (const sound of SOUNDS) {
        const name = `${format} ${sound.name}`;
        test(`@probe @electron a live channel, ${name}`, async ({
            dataDir,
            request,
        }) => {
            test.setTimeout(240_000);
            await resetMockServers(request, ['xtream']);
            const portal = await createPortal(sound);
            const app = await launchElectronApp(dataDir, {
                args: ['--autoplay-policy=no-user-gesture-required'],
            });
            const page = app.mainWindow;
            try {
                await configureLiveFormat(page, 'html5', format);
                await addXtreamPortal(page, {
                    name: 'Probe',
                    serverUrl: portal.origin,
                    username: 'live-fallback',
                    password: 'live-fallback',
                });
                await page.waitForURL(/xtreams.*vod/);
                await page
                    .getByRole('link', { name: 'Live TV', exact: true })
                    .click();
                await expect(
                    page.getByRole('heading', {
                        name: 'Live Categories',
                        exact: true,
                    })
                ).toBeVisible();
                await page
                    .locator('.context-panel .category-item')
                    .first()
                    .click();
                await liveChannels(page).first().click();
                for (const seconds of [8, 30]) {
                    await pause(seconds === 8 ? 8_000 : 22_000);
                    const seen = await page.evaluate(() => {
                        const view = document.querySelector<HTMLElement>(
                            'app-web-player-view'
                        );
                        const video = view?.querySelector('video') as
                            | (HTMLVideoElement & {
                                  webkitAudioDecodedByteCount?: number;
                                  webkitVideoDecodedByteCount?: number;
                              })
                            | null
                            | undefined;
                        return [
                            video
                                ? `at ${video.currentTime.toFixed(1)} s, sound ${video.webkitAudioDecodedByteCount}, picture ${video.webkitVideoDecodedByteCount}, paused ${video.paused}, ready ${video.readyState}, error ${video.error?.message ?? 'none'}`
                                : 'no video',
                            `text « ${(view?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 260)} »`,
                        ].join(', ');
                    });
                    appendFileSync(
                        READINGS,
                        `${name}, ${seconds} s: ${seen}, asked ${portal.asked.join(' ')}\n`
                    );
                }
            } catch (error) {
                appendFileSync(
                    READINGS,
                    `${name} STOPPED: ${String(error).replace(/\s+/g, ' ').slice(0, 300)}\n`
                );
            } finally {
                await closeElectronApp(app);
                await portal.close();
            }
            // The last one tells them all.
            if (format === FORMATS.at(-1) && sound === SOUNDS.at(-1))
                throw probeError(
                    'AC-3 LIVE',
                    readFileSync(READINGS, 'utf8').split('\n').filter(Boolean)
                );
        });
    }
}
