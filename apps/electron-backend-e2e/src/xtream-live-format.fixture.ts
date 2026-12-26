import { expect, type Page } from '@playwright/test';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
    openSettings,
    openSettingsSection,
    xtreamMockServer,
} from './electron-test-fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * Settings → Playback, where the player was chosen: HTML5 is the only one
 * left (3R-LECTEURS-HTML5-SEUL-F5, Hugo, 3 Dec 2026 at 14:18), nothing to
 * pick nor to save; its shared controls row shows once the page is up.
 */
export async function choosePlayer(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'playback');
    await expect(
        page.getByTestId('web-player-shared-controls-setting')
    ).toBeVisible();
}

// The Xtream mock of this worker (e2e-mock-ports.ts), not always the base one.
export const liveFormatMock = xtreamMockServer;
export type LiveFormatPlayer = 'html5';

export async function configureLiveFormat(
    page: Page,
    player: LiveFormatPlayer,
    format = 'auto'
) {
    await page.getByRole('link', { name: 'Open settings' }).click();
    await page.locator('[data-test-id="settings-section-playback"]').click();
    await page.locator('[data-test-id="select-stream-format"]').click();
    await page.getByRole('option', { name: format, exact: true }).click();
    // C316 b: auto is the default; choosing it saves nothing. HTML5 is the
    // only player (3R-LECTEURS-HTML5-SEUL-F5): no choice left to click.
    if (format !== 'auto') {
        const save = page.getByRole('button', { name: 'Save changes' });
        await expect(save).toBeVisible();
        await save.click();
        await expect(save).toBeHidden();
    }
    // Back from a settings page is their summary, then the page before.
    const back = page.getByRole('button', { name: 'Back', exact: true });
    await back.click();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await back.click();
    await page.waitForURL((url) => !url.href.includes('/workspace/settings'));
}

/** Six seconds of a channel whose sound is E-AC-3, named the European way. */
const dolbyBroadcast = (...reading: string[]) =>
    spawn(
        ffmpegPath ?? 'ffmpeg',
        [
            ...['-loglevel', 'error', ...reading, '-i'],
            join(
                __dirname,
                '../../xtream-mock-server/src/fixtures/live.mpegts'
            ),
            ...['-c:v', 'copy', '-c:a', 'eac3'],
            ...['-mpegts_flags', 'system_b', '-f', 'mpegts', 'pipe:1'],
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );

/**
 * DEFAUT-CHAINE-SON-AC3-F7: the mock's portal, each of its channels a
 * broadcast whose sound Chromium has no decoder for, and that neither
 * mpegts.js nor hls.js tells. The first one's list is refused; the others'
 * plays (DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7).
 */
export async function startDolbyPortal() {
    const readable = { 'Access-Control-Allow-Origin': '*' };
    const chunks: Buffer[] = [];
    for await (const chunk of dolbyBroadcast().stdout) chunks.push(chunk);
    const piece = Buffer.concat(chunks);
    /** How many times each channel is being read. */
    const open = new Map<string, number>();
    let most = 0;
    let pieces = 0;
    const server = createServer(async (request, response) => {
        const asked = new URL(request.url ?? '/', liveFormatMock);
        if (!asked.pathname.startsWith('/live/')) {
            const answer = await fetch(
                new URL(`${asked.pathname}${asked.search}`, liveFormatMock)
            ).catch(() => null);
            response
                .writeHead(answer?.status ?? 502, {
                    'content-type': 'application/json',
                })
                .end(await answer?.text());
            return;
        }
        const [, channel, format] = /(\d+)\.(\w+)$/.exec(asked.pathname) ?? [];
        if (format !== 'ts') {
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
                            '#EXT-X-TARGETDURATION:6',
                            '#EXT-X-MEDIA-SEQUENCE:0',
                            ...[0, 1, 2].flatMap((at) => [
                                '#EXT-X-DISCONTINUITY',
                                '#EXTINF:6,',
                                `piece-${at}/${channel}.ts`,
                            ]),
                            '',
                        ].join('\n')
                    );
            return;
        }
        const reading = (open.get(channel) ?? 0) + 1;
        open.set(channel, reading);
        most = Math.max(most, reading);
        const closed = () => open.set(channel, (open.get(channel) ?? 1) - 1);
        response.once('close', closed);
        response.writeHead(200, { ...readable, 'content-type': 'video/mp2t' });
        if (asked.pathname.includes('/piece-')) {
            pieces += 1;
            response.end(piece);
            return;
        }
        const broadcast = dolbyBroadcast('-re', '-stream_loop', '-1');
        broadcast.stdout.pipe(response);
        response.once('close', () => broadcast.kill());
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        /** How many times one of its channels was read at the same time. */
        mostAtOnce: () => most,
        /** The pieces of its channels' lists asked so far. */
        pieces: () => pieces,
        close: () => {
            server.close();
            server.closeAllConnections();
        },
    };
}

export async function addLiveFormatPortal(
    page: Page,
    { title = 'Synthetic live', serverUrl = liveFormatMock } = {}
) {
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Xtream credentials/i }).click();
    await dialog.locator('#title').fill(title);
    await dialog.locator('#serverUrl').fill(serverUrl);
    await dialog.locator('#username').fill('live-fallback');
    await dialog.locator('#password').fill('live-fallback');
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await page.waitForURL(/xtreams.*vod/);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    // The column turns to the live categories only once the navigation
    // ends; clicked before, the first row is a Movies category.
    await expect(
        page.getByRole('heading', { name: 'Live Categories', exact: true })
    ).toBeVisible();
    await page.locator('.context-panel .category-item').first().click();
    await expect(liveChannels(page).first()).toBeVisible();
}

/**
 * A channel of Direct to play: its row, or its tile while a category shows
 * its tiles (C63 A, Hugo, 18 Nov 2026 at 12:55) — never both at once.
 */
export const liveChannels = (page: Page) =>
    page.locator(
        'app-live-stream-layout [data-test-id="channel-item"], app-live-stream-layout mat-card.grid-card--tile'
    );
export function observeLiveFormatMedia(page: Page) {
    const media: { file: string; status: number }[] = [];
    page.on('response', (response) => {
        if (response.url().startsWith(`${liveFormatMock}/live/`))
            media.push({
                file: new URL(response.url()).pathname.split('/').pop() ?? '',
                status: response.status(),
            });
    });
    return media;
}
export async function expectLiveFormatPlaying(
    page: Page,
    player: LiveFormatPlayer
) {
    await expect(
        page.locator(`app-${player === 'html5' ? 'html-video' : player}-player`)
    ).toBeVisible();
    const video = page.locator('app-web-player-view video').first();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), {
            timeout: 50_000,
        })
        .toBeGreaterThan(0.5);
    return video;
}
