import type { Page } from '@playwright/test';
import ffmpegPath from 'ffmpeg-static';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    openSourceEditor,
    updateSourceDialog,
    saveSettings,
    saveSourceDialog,
    test,
} from './electron-test-fixtures';
import { noonTimezone } from './epg-guide.helpers';
import { closeDesktopMini } from './playable-stream-fixture';
import { enterAccount } from './support/open-active-account';
import {
    addLiveFormatPortal,
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
    liveFormatMock,
    MPEG2_ACCOUNT,
    observeLiveFormatMedia,
    startDolbyPortal,
} from './xtream-live-format.fixture';

// One app for both choices of Settings → Playback, the hand-picked TS first:
// after Auto, a channel already played from its TS could play it again
// whatever the setting says.
test('@electron @xtream live format, chosen TS then Auto: TS alone, then a failing segment to playable TS; a Dolby channel is heard, its archive too; an MPEG-2 one is seen', async ({
    dataDir,
}) => {
    test.setTimeout(300_000);
    const dolby = await startDolbyPortal();
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
        // Its past programme is there to be clicked, whatever the hour.
        env: { TZ: noonTimezone() },
    });
    try {
        const page = app.mainWindow;
        const media = observeLiveFormatMedia(page);

        // The manual TS workaround: no .m3u8 asked at all, the TS once.
        await configureLiveFormat(page, 'html5', 'ts');
        await addLiveFormatPortal(page);
        await liveChannels(page).first().click();
        await expectLiveFormatPlaying(page, 'html5');
        expect(media.some((r) => r.file.endsWith('.m3u8'))).toBe(false);
        expect(media.filter((r) => r.file === '10000.ts')).toHaveLength(1);

        // Back to Auto, saved. The channel goes with its page: a mini still
        // playing it would answer for the next one.
        await openSettings(page);
        await closeDesktopMini(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-stream-format').click();
        await page.getByRole('option', { name: 'auto', exact: true }).click();
        await saveSettings(page);
        await openSources(page);
        const dialog = await openSourceEditor(page, 'Synthetic live');
        await updateSourceDialog(dialog, {
            userAgent: 'IPTVnator-1513-fixture',
        });
        await saveSourceDialog(page, dialog);
        media.length = 0;
        // S2-6: no row under the account's poster — it is chosen by its
        // card on « Comptes », then the bar's Live TV opens it.
        await enterAccount(page, { title: 'Synthetic live', tab: 'live' });
        await page.locator('.context-panel .category-item').first().click();
        const [tsResponse] = await Promise.all([
            page.waitForResponse(
                (response) => response.url().endsWith('/10000.ts'),
                { timeout: 60_000 }
            ),
            liveChannels(page).first().click(),
            expectLiveFormatPlaying(page, 'html5'),
        ]);
        expect(await tsResponse.headerValue('x-fixture-user-agent')).toBe(
            'IPTVnator-1513-fixture'
        );

        expect(media).toContainEqual({ file: '10000.m3u8', status: 200 });
        expect(media).toContainEqual({
            file: 'denied-segment.ts',
            status: 403,
        });
        expect(media.filter((r) => r.file === '10000.ts')).toEqual([
            { file: '10000.ts', status: 200 },
        ]);

        // DEFAUT-CHAINE-SON-AC3-F7: this channel played without its sound.
        // The app's ffmpeg reads it, the account's one place never taken
        // twice.
        await openSettings(page);
        await closeDesktopMini(page);
        await addLiveFormatPortal(page, {
            title: 'Dolby live',
            serverUrl: dolby.origin,
        });
        await liveChannels(page).first().click();
        const video = await expectLiveFormatPlaying(page, 'html5');
        const soundBytes = () =>
            video.evaluate(
                (
                    v: HTMLVideoElement & {
                        webkitAudioDecodedByteCount?: number;
                    }
                ) => v.webkitAudioDecodedByteCount ?? 0
            );
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.pieces()).toBe(0);
        expect(dolby.together()).toEqual([]);

        // DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: the next one has a list that
        // plays, without its sound too. Its first piece says so, once the
        // channel before is gone: its TS is read instead, never with it.
        await liveChannels(page).nth(1).click();
        await expect.poll(dolby.pieces, { timeout: 30_000 }).toBeGreaterThan(0);
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.together()).toEqual([]);

        // LATM: its TS again, which plays it without the relay.
        const pieces = dolby.pieces();
        await liveChannels(page).nth(2).click();
        await expect
            .poll(dolby.pieces, { timeout: 30_000 })
            .toBeGreaterThan(pieces);
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.together()).toEqual([]);

        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: a channel in MPEG-2 stayed black
        // for ever, without a word, its sound alone. Its first bytes say it:
        // its TS's own, its list refused, then those of a list. The app's
        // ffmpeg converts it, once the connection that told so is over.
        await openSettings(page);
        await closeDesktopMini(page);
        await addLiveFormatPortal(page, {
            title: 'MPEG-2 live',
            serverUrl: dolby.origin,
            account: MPEG2_ACCOUNT,
        });
        const pictures = () =>
            video.evaluate(
                (v: HTMLVideoElement) =>
                    v.getVideoPlaybackQuality().totalVideoFrames
            );
        for (const at of [0, 1]) {
            const before = dolby.pieces();
            await liveChannels(page).nth(at).click();
            if (at)
                await expect
                    .poll(dolby.pieces, { timeout: 30_000 })
                    .toBeGreaterThan(before);
            await expect
                .poll(pictures, { timeout: 30_000 })
                .toBeGreaterThan(25);
            await expect
                .poll(soundBytes, { timeout: 30_000 })
                .toBeGreaterThan(0);
            expect(dolby.together()).toEqual([]);
        }

        // DEFAUT-REPLAY-SON-AC3-F7: a programme watched again played its
        // picture alone. The films' relay reads it, once the connection that
        // told so is over.
        await openSettings(page);
        await closeDesktopMini(page);
        await addLiveFormatPortal(page, {
            title: 'Dolby archive',
            serverUrl: dolby.origin,
            account: 'epg',
        });
        await channelItemByTitle(page, 'Timezone News').first().click();
        await expectLiveFormatPlaying(page, 'html5');
        await page
            .locator('app-epg-timeline .epg-timeline__block')
            .filter({ hasText: 'Earlier Bulletin' })
            .first()
            .click();
        await expect
            .poll(dolby.programmes, { timeout: 30_000 })
            .toBeGreaterThan(0);
        await expectLiveFormatPlaying(page, 'html5');
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.together()).toEqual([]);
    } finally {
        await closeElectronApp(app);
        dolby.close();
    }
});

/** EXPLORATION: never committed. A channel whose sound changes on its way. */
interface Sound {
    readonly rate: number;
    readonly channels: 1 | 2;
}
const CHANGING = {
    temoin: [
        { rate: 48000, channels: 2 },
        { rate: 48000, channels: 2 },
    ],
    canaux: [
        { rate: 48000, channels: 1 },
        { rate: 48000, channels: 2 },
    ],
    debit: [
        { rate: 48000, channels: 2 },
        { rate: 44100, channels: 2 },
    ],
} as const satisfies Record<string, readonly [Sound, Sound]>;
type Changing = keyof typeof CHANGING;
const FFMPEG = ffmpegPath ?? 'ffmpeg';
const HALF_SECONDS = 6;

/** Six seconds of the mock's picture, and a pure tone of 1000 Hz. */
function makeHalf({ rate, channels }: Sound, from: number, file: string) {
    const made = spawnSync(
        FFMPEG,
        [
            ...['-y', '-loglevel', 'error', '-i'],
            join(
                __dirname,
                '../../xtream-mock-server/src/fixtures/live.mpegts'
            ),
            ...['-f', 'lavfi', '-i'],
            `sine=frequency=1000:sample_rate=${rate}`,
            ...['-map', '0:v:0', '-map', '1:a:0', '-t', String(HALF_SECONDS)],
            ...['-c:v', 'copy'],
            // As loud in stereo as in mono: only the change is heard.
            ...(channels === 2 ? ['-af', 'pan=stereo|c0=c0|c1=c0'] : []),
            ...['-c:a', 'aac', '-b:a', '128k'],
            ...['-output_ts_offset', String(from), '-f', 'mpegts', file],
        ],
        { windowsHide: true, encoding: 'utf8' }
    );
    if (made.status !== 0) throw new Error(`ffmpeg: ${made.stderr}`);
    const told = spawnSync(FFMPEG, ['-hide_banner', '-i', file], {
        windowsHide: true,
        encoding: 'utf8',
    }).stderr;
    return {
        bytes: readFileSync(file),
        told: /Audio: [^\n]*/.exec(told)?.[0].trim() ?? told.slice(-200),
    };
}

async function startChangingPortal(
    kind: Changing,
    fileOf: (name: string) => string
) {
    const halves = CHANGING[kind].map((sound, at) =>
        makeHalf(sound, at * HALF_SECONDS, fileOf(`${kind}-${at}.ts`))
    );
    const whole = fileOf(`${kind}.ts`);
    writeFileSync(whole, Buffer.concat(halves.map(({ bytes }) => bytes)));
    const readable = { 'Access-Control-Allow-Origin': '*' };
    const server = createServer(async (request, response) => {
        const url = new URL(request.url ?? '/', liveFormatMock);
        if (!url.pathname.startsWith('/live/')) {
            const answer = await fetch(
                new URL(`${url.pathname}${url.search}`, liveFormatMock)
            ).catch(() => null);
            response
                .writeHead(answer?.status ?? 502, {
                    'content-type': 'application/json',
                })
                .end(await answer?.text());
            return;
        }
        const [, channel, format] = /(\d+)\.(\w+)$/.exec(url.pathname) ?? [];
        if (format !== 'ts') {
            // The first channel is read by its TS, the others by their list.
            if (channel === '10000') response.writeHead(404, readable).end();
            else
                response
                    .writeHead(200, {
                        ...readable,
                        'content-type': 'application/vnd.apple.mpegurl',
                    })
                    .end(
                        [
                            '#EXTM3U',
                            '#EXT-X-VERSION:3',
                            `#EXT-X-TARGETDURATION:${listTarget}`,
                            '#EXT-X-MEDIA-SEQUENCE:0',
                            ...[0, 1, 2, 3, 4, 5].flatMap((at) => [
                                '#EXT-X-DISCONTINUITY',
                                `#EXTINF:${HALF_SECONDS},`,
                                `piece-${at}/${channel}.ts`,
                            ]),
                            '',
                        ].join('\n')
                    );
            return;
        }
        response.writeHead(200, { ...readable, 'content-type': 'video/mp2t' });
        const piece = /\/piece-(\d)\//.exec(url.pathname)?.[1];
        if (piece) {
            response.end(halves[Number(piece) % 2].bytes);
            return;
        }
        const sent = spawn(
            FFMPEG,
            [
                ...['-loglevel', 'error', '-re', '-stream_loop', '-1'],
                ...['-i', whole, '-c', 'copy', '-f', 'mpegts', 'pipe:1'],
            ],
            { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
        );
        sent.stdout.pipe(response);
        response.once('close', () => sent.kill());
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        made: halves.map(({ told }) => told),
        close: () => {
            server.close();
            server.closeAllConnections();
        },
    };
}

/** What Chromium has and TypeScript's own types do not. */
interface HeardVideo extends HTMLVideoElement {
    captureStream(): MediaStream;
    webkitAudioDecodedByteCount?: number;
}
interface HeardPart {
    readonly numberOfFrames: number;
    readonly sampleRate: number;
    copyTo(
        to: Float32Array,
        how: { planeIndex: number; format: 'f32-planar' }
    ): void;
    close(): void;
}
interface HearingRoom extends Window {
    /** The first box of each addition of sound: « ftyp », a header; « moof ». */
    addedSound: string[];
    MediaStreamTrackProcessor: new (from: { track: MediaStreamTrack }) => {
        readable: ReadableStream<HeardPart>;
    };
}

/** What the list tells of its pieces: 8 starts the channel at 12 s, 6 at 18. */
let listTarget = 8;

/**
 * Second by second, two ears. « now » goes to each video that appears;
 * « first » stays on the one that played before the click, as the only ear of
 * the exploration before could.
 */
const hearTwice = (page: Page, seconds: number) =>
    page.evaluate(async (seconds) => {
        const room = window as unknown as HearingRoom & { earOpen?: boolean };
        interface Ear {
            readonly video: HeardVideo;
            readonly track: MediaStreamTrack | undefined;
            parts: Float32Array[];
            rate: number;
            broken: string;
        }
        const shown = () =>
            document.querySelector<HeardVideo>('app-web-player-view video');
        const openEar = (video: HeardVideo): Ear => {
            const track = video.captureStream().getAudioTracks()[0];
            const ear: Ear = { video, track, parts: [], rate: 0, broken: '' };
            if (!track) return ear;
            const reader = new room.MediaStreamTrackProcessor({
                track,
            }).readable.getReader();
            void (async () => {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) return;
                    const part = new Float32Array(value.numberOfFrames);
                    value.copyTo(part, { planeIndex: 0, format: 'f32-planar' });
                    ear.rate = value.sampleRate;
                    ear.parts.push(part);
                    value.close();
                }
            })().catch((error: unknown) => {
                ear.broken = `broken: ${String(error).slice(0, 60)}`;
            });
            return ear;
        };
        const middle = (list: number[]) =>
            [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
        const judge = (ear: Ear) => {
            const { parts, rate } = ear;
            ear.parts = [];
            const sound = new Float32Array(
                parts.reduce((length, part) => length + part.length, 0)
            );
            let at = 0;
            for (const part of parts) {
                sound.set(part, at);
                at += part.length;
            }
            const state = `${ear.track?.readyState ?? 'no track'}${ear.broken}`;
            if (!rate || !sound.length) return `${state}, NOTHING`;
            const block = Math.round(rate / 100);
            const levels: number[] = [];
            for (let from = 0; from + block <= sound.length; from += block) {
                let sum = 0;
                for (let i = from; i < from + block; i++) sum += sound[i] ** 2;
                levels.push(Math.sqrt(sum / block));
            }
            const usual = middle(levels);
            const periods: number[] = [];
            let last: number | null = null;
            for (let i = 1; i < sound.length; i++) {
                if (sound[i - 1] >= 0 || sound[i] < 0) continue;
                const now = i - sound[i] / (sound[i] - sound[i - 1]);
                if (last !== null) periods.push(now - last);
                last = now;
            }
            const off = levels.filter(
                (level) => Math.abs(level - usual) > usual * 0.15
            ).length;
            return [
                `${state}, ${(sound.length / rate).toFixed(2)} s`,
                usual < 0.001
                    ? 'SILENCE'
                    : `${(rate / middle(periods)).toFixed(0)} Hz`,
                `level ${usual.toFixed(3)} off ${off}`,
            ].join(' ');
        };
        const before = shown();
        if (!before) return ['no video before the click'];
        const first = openEar(before);
        let now = first;
        let videos = 1;
        room.earOpen = true;
        const lines: string[] = [];
        const start = performance.now();
        for (let second = 1; second <= seconds; second++) {
            const until = start + second * 1000;
            while (performance.now() < until) {
                const video = shown();
                const another = video !== now.video;
                if (
                    video &&
                    video.readyState >= 3 &&
                    (another || now.track?.readyState !== 'live')
                ) {
                    now = openEar(video);
                    if (another) videos++;
                }
                await new Promise((resolve) =>
                    setTimeout(resolve, Math.min(50, until - performance.now()))
                );
            }
            const video = shown();
            const place = video?.currentTime ?? 0;
            const kept = first.video.isConnected ? 'in the page' : 'gone';
            lines.push(
                [
                    `${second}`.padStart(2),
                    `video ${videos} at ${place.toFixed(1)} half ${1 + (Math.floor(place / 6) % 2)}`,
                    `now: ${judge(now)}`,
                    `first (${kept}): ${now === first ? 'the same' : judge(first)}`,
                    `bytes ${video?.webkitAudioDecodedByteCount ?? '-'}`,
                ].join(' | ')
            );
        }
        room.earOpen = false;
        now.track?.stop();
        first.track?.stop();
        return lines;
    }, seconds);

test('@electron @xtream EXPLORATION: two ears on a channel opened by its list, whose sound changes', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(480_000);
    const reports: Record<string, string[]> = {};
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
    });
    const portals: Awaited<ReturnType<typeof startChangingPortal>>[] = [];
    try {
        const page = app.mainWindow;
        await configureLiveFormat(page, 'html5');
        const portal = await startChangingPortal('debit', (name) =>
            testInfo.outputPath(name)
        );
        portals.push(portal);
        await addLiveFormatPortal(page, {
            title: 'Sound debit',
            serverUrl: portal.origin,
        });
        for (const [name, target] of [
            ['depart-12-a', 8],
            ['depart-18-a', 6],
            ['depart-12-b', 8],
            ['depart-18-b', 6],
        ] as const) {
            listTarget = target;
            // The channel before, by its TS: it plays when the list is asked.
            await liveChannels(page).nth(0).click();
            await page.waitForTimeout(6_000);
            const hearing = hearTwice(page, 17);
            await page.waitForFunction(
                () => (window as unknown as { earOpen?: boolean }).earOpen
            );
            await page.waitForTimeout(1_200);
            await liveChannels(page).nth(1).click();
            reports[name] = [
                `=== ${name}, target ${target}: ${portal.made.join(' THEN ')}`,
                ...(await hearing),
            ];
        }
        for (const [name, lines] of Object.entries(reports)) {
            await page.evaluate((text) => {
                document.getElementById('sound-report')?.remove();
                const paper = document.createElement('pre');
                paper.id = 'sound-report';
                paper.textContent = text;
                paper.style.cssText =
                    'position:fixed;inset:0;z-index:99999;margin:0;padding:8px;background:#fff;color:#000;font:13px/1.45 monospace;white-space:pre-wrap;overflow:hidden';
                (
                    document.querySelector('.cdk-overlay-container') ??
                    document.body
                ).append(paper);
            }, lines.join('\n'));
            await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
        }
    } finally {
        await closeElectronApp(app);
        for (const portal of portals) portal.close();
    }
    expect(Object.values(reports).flat().join('\n')).toBe('');
});
