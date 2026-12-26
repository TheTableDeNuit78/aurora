import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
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

// PROBE 2 (window 7, 26 Dec 2026), never delivered, on the remedy: when does a
// channel whose sound Chromium drops show its picture, then its sound; how
// many connections at once does its account see; does it survive a cut?
const SECONDS = 120;
/** `burst`: the seconds a provider sends at once, before it keeps to time. */
const SOUNDS = [
    { name: 'aac', codec: 'aac', flags: [], burst: 3 },
    { name: 'ac3', codec: 'ac3', flags: [], burst: 3 },
    { name: 'ac3-dvb', codec: 'ac3', flags: ['system_b'], burst: 3 },
    { name: 'eac3-dvb', codec: 'eac3', flags: ['system_b'], burst: 3 },
    { name: 'eac3-dvb-slow', codec: 'eac3', flags: ['system_b'], burst: 0.5 },
] as const;
const READABLE = { 'Access-Control-Allow-Origin': '*' };
const READINGS = join(tmpdir(), 'aurora-probe-ac3-2.txt');

type Sound = (typeof SOUNDS)[number];

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function makeChannel(sound: Sound): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-probe-ac3-'));
    const raw = join(dir, 'raw.ts');
    try {
        execFileSync(
            ffmpeg,
            [
                ...['-hide_banner', '-loglevel', 'error'],
                ...['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25'],
                ...[
                    '-f',
                    'lavfi',
                    '-i',
                    'sine=frequency=440:sample_rate=48000',
                ],
                ...['-t', String(SECONDS), '-c:v', 'libx264'],
                ...['-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25'],
                ...['-c:a', sound.codec, '-b:a', '192k'],
                ...(sound.flags.length
                    ? ['-mpegts_flags', sound.flags.join('+')]
                    : []),
                raw,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(raw);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The mock's portal, with this channel behind every live address. */
async function createPortal(sound: Sound) {
    const raw = makeChannel(sound);
    const open = new Set<ServerResponse>();
    let most = 0;
    let from = Date.now();
    let told: string[] = [];
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (incoming.pathname.startsWith('/live/')) {
            open.add(response);
            most = Math.max(most, open.size);
            told.push(`+${Date.now() - from}`);
            response.on('close', () => {
                open.delete(response);
                told.push(`-${Date.now() - from}`);
            });
            response.writeHead(200, {
                ...READABLE,
                'content-type': 'video/mp2t',
            });
            const step = Math.ceil(raw.length / SECONDS / 2);
            let at = step * sound.burst * 2;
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
        begin: () => {
            from = Date.now();
            told = [];
            most = open.size;
        },
        tell: () => `provider ${told.join(' ')}, at most ${most} at once`,
        cut: () => {
            for (const response of open) response.destroy();
        },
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

/** Notes what the page's video says, in ms since the next click or now. */
function listen(page: Page): Promise<void> {
    return page.evaluate(() => {
        const host = window as unknown as { probe?: () => string };
        host.probe?.();
        type Counted = HTMLVideoElement & {
            webkitAudioDecodedByteCount?: number;
        };
        const video = () =>
            document.querySelector<Counted>('app-web-player-view video');
        let from = performance.now();
        const log: string[] = [];
        const note = (what: string) =>
            log.push(`${what} ${Math.round(performance.now() - from)}`);
        const clicked = () => {
            from = performance.now();
            log.length = 0;
        };
        const told = (event: Event) => note(event.type);
        const names = ['emptied', 'loadeddata', 'playing', 'waiting', 'error'];
        document.addEventListener('click', clicked, {
            capture: true,
            once: true,
        });
        for (const name of names) document.addEventListener(name, told, true);
        let heard = (video()?.webkitAudioDecodedByteCount ?? 0) > 0;
        const timer = setInterval(() => {
            const now = (video()?.webkitAudioDecodedByteCount ?? 0) > 0;
            if (now === heard) return;
            heard = now;
            note(now ? 'SOUND' : 'no-sound');
        }, 20);
        host.probe = () => {
            clearInterval(timer);
            document.removeEventListener('click', clicked, true);
            for (const name of names)
                document.removeEventListener(name, told, true);
            const last = video();
            const view = document.querySelector<HTMLElement>(
                'app-web-player-view'
            );
            return [
                log.join(' '),
                last
                    ? `at ${last.currentTime.toFixed(1)} s, sound ${last.webkitAudioDecodedByteCount}, paused ${last.paused}, ready ${last.readyState}, error ${last.error?.message ?? 'none'}`
                    : 'no video',
                `text « ${(view?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 120)} »`,
            ].join(' | ');
        };
    });
}
const heard = (page: Page) =>
    page.evaluate(
        () =>
            (window as unknown as { probe?: () => string }).probe?.() ??
            'nothing noted'
    );

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => rmSync(READINGS, { force: true }));

for (const sound of SOUNDS) {
    test(`@probe @electron a live channel by its relay, ${sound.name}`, async ({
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
        const read = async (
            what: string,
            act: () => Promise<unknown> | void
        ) => {
            portal.begin();
            await listen(page);
            await act();
            await pause(12_000);
            appendFileSync(
                READINGS,
                `${sound.name}, ${what}: ${await heard(page)} | ${portal.tell()}\n`
            );
        };
        try {
            await configureLiveFormat(page, 'html5', 'ts');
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
            await page.locator('.context-panel .category-item').first().click();
            await read('first', () => liveChannels(page).first().click());
            await read('another', () => liveChannels(page).nth(1).click());
            await read('back', () => liveChannels(page).first().click());
            await read('cut', () => portal.cut());
        } catch (error) {
            appendFileSync(
                READINGS,
                `${sound.name} STOPPED: ${String(error).replace(/\s+/g, ' ').slice(0, 300)}\n`
            );
        } finally {
            await closeElectronApp(app);
            await portal.close();
        }
        // The last one tells them all.
        if (sound === SOUNDS.at(-1))
            throw probeError(
                'AC-3 LIVE 2',
                readFileSync(READINGS, 'utf8').split('\n').filter(Boolean)
            );
    });
}
