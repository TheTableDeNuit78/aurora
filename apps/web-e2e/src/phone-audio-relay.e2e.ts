import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { APIRequestContext, Locator, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    STORAGE_BACKEND_URL,
    newServerPage,
} from './server-storage-pwa.helpers';
import { enterAccount } from './sources-pwa.helpers';
import { MOCK_SERVER, routeEpisodeClip } from './xtream-series-playback.fixture';

/**
 * C329 a (Hugo, 3 Dec 2026 at 19:25: « sur mobile certain serie je n'ai pas
 * le son […] alors que sur pc j'ai le son »; 19:56: « A »). The phone's page
 * — served by the PC, as `newServerPage` stands for it, joined by its code —
 * plays an episode its provider announces in AC-3, a sound its browser drops:
 * it asks the server for the PC's relay before loading anything, then plays
 * the relay's stream, with its sound. The PC's side (the server's route, its
 * link to the PC, the relay and ffmpeg) has its own specs and the PC relay's
 * e2e: the hosted server only listens on 4334, Hugo's own, never a test's.
 */
const RELAY = `${STORAGE_BACKEND_URL}/v1/aurora/audio-relay`;
const TOKEN = 'PhoneRelayToken0123456789';
const PORTAL = { id: 'phone-audio-relay', title: 'Phone sound portal' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-relay-code';

/** 30 s of tiny VP8 with an Opus sine: a sound this Chromium decodes, as the relay's AAC is for the phone. */
function makeSoundClip(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-phone-relay-'));
    const file = join(dir, 'relay.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc=size=64x36:rate=5',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                '30',
                '-c:v',
                'libvpx',
                '-b:v',
                '50k',
                '-c:a',
                'libopus',
                '-b:a',
                '32k',
                file,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** Serves `bytes` with byte ranges, as Chromium's media pipeline asks. */
async function fulfillBytes(route: Route, bytes: Buffer): Promise<void> {
    const range = /^bytes=(\d*)-(\d*)$/.exec(
        route.request().headers()['range'] ?? ''
    );
    const last = bytes.length - 1;
    const start = range?.[1] ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), last) : last;
    await route.fulfill({
        status: range ? 206 : 200,
        headers: {
            'accept-ranges': 'bytes',
            'content-length': String(end - start + 1),
            'content-type': 'video/webm',
            ...(range
                ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` }
                : {}),
        },
        body: bytes.subarray(start, end + 1),
    });
}

/** The PC's Xtream account, on the server the phone joins. */
async function seedPortal(request: APIRequestContext): Promise<void> {
    await request.delete(`${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`);
    const created = await request.put(
        `${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`,
        {
            data: {
                _id: PORTAL.id,
                title: PORTAL.title,
                serverUrl: MOCK_SERVER,
                ...ACCOUNT,
            },
        }
    );
    expect(created.ok()).toBe(true);
}

/**
 * The provider's scan announces AC-3 for every episode; `.mp4` keeps them on
 * the native source path the relay watches (as `rewriteSeriesEpisodesToMp4`).
 */
async function announceAc3(page: Page): Promise<void> {
    await page.route(
        (url) =>
            url.origin === STORAGE_BACKEND_URL &&
            url.searchParams.get('action') === 'get_series_info',
        async (route) => {
            const response = await route.fetch();
            const body = await response.json();
            const holder = body?.payload ?? body;
            const seasons = Object.values(holder?.episodes ?? {}) as Array<
                Array<{ container_extension?: string; info?: unknown }>
            >;
            for (const episodes of seasons) {
                for (const episode of episodes) {
                    const info =
                        episode.info &&
                        typeof episode.info === 'object' &&
                        !Array.isArray(episode.info)
                            ? episode.info
                            : {};
                    episode.info = {
                        ...info,
                        audio: { codec_name: 'ac3', channels: 6 },
                    };
                    episode.container_extension = 'mp4';
                }
            }
            await route.fulfill({ response, json: body });
        }
    );
}

/** The phone joins by the PC's QR, then opens the first episode of the first series. */
async function joinAndPlayFirstEpisode(
    page: Page,
    request: APIRequestContext
): Promise<Locator> {
    const credentials = new URLSearchParams(ACCOUNT);
    const [category] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series_categories`
        )
    ).json()) as Array<{ category_id: string; category_name: string }>;
    const [series] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series&category_id=${category.category_id}`
        )
    ).json()) as Array<{ name: string }>;

    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    // index.html says « fr » until the app has read its language (English
    // here): the bar's names are read once it has.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en', {
        timeout: 20_000,
    });
    await enterAccount(page, PORTAL.title, 'Series');
    const categoryItem = page
        .locator('.context-panel .category-item')
        .filter({ hasText: category.category_name })
        .first();
    await expect(categoryItem).toBeVisible({ timeout: 15_000 });
    await categoryItem.click();
    const seriesCard = page
        .locator('app-grid-list mat-card')
        .filter({ hasText: series.name })
        .first();
    await expect(seriesCard).toBeVisible({ timeout: 15_000 });
    await seriesCard.click();
    const episode = page.locator('.episode-item').first();
    await expect(episode).toBeVisible({ timeout: 15_000 });
    await episode.click();
    // C316 b: a phone never set plays in the HTML5 player, the relay's.
    await expect(
        page.locator('app-web-player-view app-html-video-player')
    ).toBeVisible({ timeout: 15_000 });
    return page.locator('app-web-player-view video');
}

const playedSeconds = (video: Locator) =>
    video.evaluate((v: HTMLVideoElement) => v.currentTime);

test.describe('phone sound through the PC relay @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('an episode announced in AC-3 plays from the relay, with its sound, and the provider is read by the PC alone', async ({
        browser,
        request,
    }) => {
        test.setTimeout(90_000);
        const clip = makeSoundClip();
        const { instanceId } = await (
            await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        await seedPortal(request);
        const page = await newServerPage(browser);
        try {
            const opened: Array<{
                headers: Record<string, string>;
                body: Record<string, unknown>;
            }> = [];
            const starts: Array<string | null> = [];
            const closed: string[] = [];
            const providerReads: string[] = [];
            page.on('request', (sent) => {
                const url = new URL(sent.url());
                if (
                    url.origin === MOCK_SERVER &&
                    url.pathname.startsWith('/series/')
                )
                    providerReads.push(url.pathname);
            });
            await announceAc3(page);
            await page.route(RELAY, async (route) => {
                opened.push({
                    headers: route.request().headers(),
                    body: route.request().postDataJSON(),
                });
                await route.fulfill({
                    json: {
                        ok: true,
                        token: TOKEN,
                        url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
                        durationSeconds: 30,
                    },
                });
            });
            await page.route(`${RELAY}/stream/${TOKEN}**`, async (route) => {
                starts.push(
                    new URL(route.request().url()).searchParams.get('start')
                );
                await fulfillBytes(route, clip);
            });
            await page.route(`${RELAY}/${TOKEN}`, async (route) => {
                closed.push(route.request().method());
                await route.fulfill({ status: 204 });
            });

            const video = await joinAndPlayFirstEpisode(page, request);

            await expect.poll(() => opened.length, { timeout: 20_000 }).toBe(1);
            expect(opened[0].headers['authorization']).toBe(`Bearer ${CODE}`);
            expect(opened[0].headers['x-iptvnator-instance-id']).toBe(
                instanceId
            );
            expect(String(opened[0].body['url'])).toMatch(
                new RegExp(
                    `^${MOCK_SERVER}/series/${ACCOUNT.username}/${ACCOUNT.password}/`
                )
            );
            await expect
                .poll(
                    () =>
                        video.evaluate((v: HTMLVideoElement) => v.currentSrc),
                    { timeout: 15_000 }
                )
                .toBe(`${RELAY}/stream/${TOKEN}?start=0`);
            await expect
                .poll(() => playedSeconds(video), { timeout: 20_000 })
                .toBeGreaterThan(1);
            // The sound itself: bytes the element decoded, not a silent picture.
            expect(
                await video.evaluate(
                    (v) =>
                        (
                            v as HTMLVideoElement & {
                                webkitAudioDecodedByteCount: number;
                            }
                        ).webkitAudioDecodedByteCount
                )
            ).toBeGreaterThan(0);
            expect(starts[0]).toBe('0');
            // One connection to the provider, the PC's: the phone never read it.
            expect(providerReads).toEqual([]);

            // Leaving the episode lets the PC stop its ffmpeg.
            await page.goBack();
            await expect
                .poll(() => closed, { timeout: 10_000 })
                .toEqual(['DELETE']);
        } finally {
            await page.context().close();
            await request.delete(
                `${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });

    test('without the PC relay, the announced episode plays as it is', async ({
        browser,
        request,
    }) => {
        test.setTimeout(90_000);
        await seedPortal(request);
        const page = await newServerPage(browser);
        try {
            const asked: string[] = [];
            page.on('request', (sent) => {
                if (sent.url() === RELAY && sent.method() === 'POST')
                    asked.push(sent.url());
            });
            await announceAc3(page);
            await routeEpisodeClip(page);

            // This server is not the PC's: no relay answers.
            const video = await joinAndPlayFirstEpisode(page, request);

            await expect.poll(() => asked.length, { timeout: 20_000 }).toBe(1);
            await expect
                .poll(
                    () =>
                        video.evaluate((v: HTMLVideoElement) => v.currentSrc),
                    { timeout: 15_000 }
                )
                .toMatch(
                    new RegExp(
                        `^${MOCK_SERVER}/series/${ACCOUNT.username}/${ACCOUNT.password}/`
                    )
                );
            await expect
                .poll(() => playedSeconds(video), { timeout: 20_000 })
                .toBeGreaterThan(1);
        } finally {
            await page.context().close();
            await request.delete(
                `${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
