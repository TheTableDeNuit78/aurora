import { expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { xtreamMockServer } from './electron-test-fixtures';

/**
 * Local, deterministic media for flows that must really play.
 *
 * A channel, movie or episode is only recorded as recently viewed once its
 * stream has advanced for two seconds, so history tests can no longer use
 * unreachable URLs or the public HLS streams the portal mocks redirect to.
 * These routes answer those requests from the renderer with fixtures that
 * the Electron player actually decodes:
 * - `.m3u8` → a one-segment HLS playlist over the H.264/AAC MPEG-TS clip;
 * - `.ts` → that clip (6 s) directly;
 * - anything else (mp4, mkv, avi, webm) → the VP8 WebM clip (30 s), which
 *   Chromium sniffs from its bytes regardless of the declared type.
 */
const SEGMENT_URL = 'https://playable-stream-fixture.test/segment.ts';
const transportStream = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const webmClip = readFileSync(
    join(__dirname, '../../web-e2e/src/fixtures/playback/episode.webm')
);
const hlsPlaylist = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXTINF:6,',
    SEGMENT_URL,
    '#EXT-X-ENDLIST',
    '',
].join('\n');

/** Hosts whose streams tests play: fixtures, portal mocks, mock redirects. */
const PLAYABLE_STREAM_HOSTS = [
    'https://streams.example.test',
    'https://playable-stream-fixture.test',
    // Stalker mock `create_link` answers and the Xtream mock redirect target.
    'https://test-streams.mux.dev',
    'https://devstreaming-cdn.apple.com',
    'https://playertest.longtailvideo.com',
];
const XTREAM_MEDIA_PATH = /^\/(live|movie|series)\//;

export async function routePlayableStreams(
    page: Page,
    additionalXtreamOrigins: readonly string[] = []
): Promise<void> {
    await page.route(
        (url) =>
            PLAYABLE_STREAM_HOSTS.includes(url.origin) ||
            ([
                new URL(xtreamMockServer).origin,
                ...additionalXtreamOrigins,
            ].includes(url.origin) &&
                XTREAM_MEDIA_PATH.test(url.pathname)),
        (route) => fulfillPlayableStream(route)
    );
}

/**
 * Runs `start` and waits until a media element it brought up has played for
 * `seconds` of real stream time — longer than the two seconds after which
 * the app records the item. Elements already on the page are ignored, so a
 * still-mounted previous player cannot satisfy the wait.
 *
 * Only what really played counts (`played`), as for the app: a film resumed
 * at 9 s and seen at 0 just before that seek had « played » nine seconds, and
 * the test closed it before the app had recorded anything
 * (5-INSTABLE-E2E-SELECTION-PRESERVATION-F2).
 */
export async function startAndConfirmPlayback(
    page: Page,
    start: () => Promise<void>,
    seconds = 2.5
): Promise<void> {
    await page.evaluate(() =>
        document
            .querySelectorAll('video, audio')
            .forEach((media) => media.setAttribute('data-e2e-previous', ''))
    );
    await start();
    await expect
        .poll(
            () =>
                page.evaluate((minimum) => {
                    const starts = ((
                        window as unknown as {
                            __e2eMediaStarts?: WeakMap<Element, number>;
                        }
                    ).__e2eMediaStarts ??= new WeakMap());
                    return [
                        ...document.querySelectorAll<HTMLMediaElement>(
                            'video:not([data-e2e-previous]), audio:not([data-e2e-previous])'
                        ),
                    ].some((media) => {
                        if (media.paused || media.readyState < 2) {
                            return false;
                        }
                        let played = 0;
                        for (let i = 0; i < media.played.length; i++) {
                            played +=
                                media.played.end(i) - media.played.start(i);
                        }
                        if (!starts.has(media)) {
                            starts.set(media, played);
                        }
                        return played - (starts.get(media) ?? 0) >= minimum;
                    });
                }, seconds),
            { timeout: 45_000 }
        )
        .toBe(true);
}

/**
 * The film's second an element shows, relayed or not. Electron finds no sound
 * track in the WebM clip of `routePlayableStreams` and hands the film to its
 * sound relay (`html-video-audio-relay.ts`), where the element counts from 0:
 * the stream says the second it starts at — a resume starts on a keyframe
 * near the one asked (5-REPRISE-RELAYEE-IMAGE-CLE-F3) —, or its address does.
 * For `locator.evaluate`: nothing from outside in it.
 */
export function shownFilmSecond(media: HTMLMediaElement): number {
    const { videoTracks } = media as HTMLMediaElement & {
        videoTracks?: ArrayLike<{ label?: string }>;
    };
    const said = /^aurora-start:([\d.]+)$/.exec(videoTracks?.[0]?.label ?? '');
    const asked = /[?&]start=([\d.]+)/.exec(media.currentSrc);
    return Number((said ?? asked)?.[1] ?? 0) + media.currentTime;
}

/**
 * Closes the inline player the way a hand does. Its header — and « Close
 * player » with it — fades 3 s after the last mouse activity over the player
 * (`idle-controls-visibility.ts`) and then lets clicks through
 * (`pointer-events: none`), so a still mouse after a few seconds of playback
 * finds the button under a section that takes the click: Playwright retries
 * without ever moving the mouse, until its timeout
 * (3R-E2E-XTREAM-SELECTION-PRESERVATION-INSTABLE-F1). A move over the player
 * wakes the header, as it does for a person; two points, since a move to
 * where the mouse already is may raise no event.
 */
export async function closeInlinePlayer(page: Page): Promise<void> {
    const player = page.locator('app-portal-inline-player').first();
    const shell = player.locator('.player-shell').first();
    const header = player.locator('.player-shell__header').first();
    const close = player.getByRole('button', {
        name: 'Close player',
        exact: true,
    });
    await expect(async () => {
        await shell.hover({ position: { x: 8, y: 8 } });
        await shell.hover({ position: { x: 12, y: 12 } });
        await expect(header).not.toHaveClass(/player-shell__header--idle/, {
            timeout: 1_000,
        });
        await close.click({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
}

/**
 * Waits until the channel playing in Direct has a picture. Its page left
 * before that, the channel goes with it instead of going on in the mini
 * (`goesOnSmall`), so a test that closes the mini next waits here first
 * (3R-E2E-SIDEBAR-WIDTH-INSTABLE-F4). With `routePlayableStreams`: the
 * portal mock sends every channel to a public site, whose first picture comes
 * when it can. Once there the picture stays, the clip over included.
 */
export async function expectChannelPicture(page: Page): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(() =>
                    [
                        ...document.querySelectorAll<HTMLVideoElement>(
                            'app-live-stream-layout video'
                        ),
                    ].some((video) => !video.error && video.readyState >= 2)
                ),
            { timeout: 30_000 }
        )
        .toBe(true);
}

/**
 * The PC's mini-player closed by its own ✕ (4b-1): a page left while something
 * plays keeps it playing in the mini, and Direct comes back with its channel,
 * not its tiles. By its `data-testid`: this suite's `getByTestId` reads
 * `data-test-id`.
 */
export async function closeDesktopMini(page: Page): Promise<void> {
    const close = page.locator('[data-testid="mini-close"]');
    await close.click({ timeout: 15_000 });
    await expect(close).toHaveCount(0);
}

async function fulfillPlayableStream(route: Route): Promise<void> {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('.m3u8')) {
        await route.fulfill({
            status: 200,
            contentType: 'application/vnd.apple.mpegurl',
            body: hlsPlaylist,
        });
        return;
    }
    if (pathname.endsWith('.ts')) {
        await route.fulfill({
            status: 200,
            contentType: 'video/mp2t',
            body: transportStream,
        });
        return;
    }
    await fulfillRange(route, webmClip, 'video/webm');
}

/**
 * Chromium's media pipeline reads files through byte ranges; answering a
 * Range request with the whole body would clamp every read to the start.
 */
export async function fulfillRange(
    route: Route,
    body: Buffer,
    contentType: string
): Promise<void> {
    const range = /^bytes=(\d*)-(\d*)$/.exec(
        route.request().headers()['range'] ?? ''
    );
    const last = body.length - 1;
    const start = range?.[1]
        ? Number(range[1])
        : range?.[2]
          ? Math.max(0, body.length - Number(range[2]))
          : 0;
    const end =
        range?.[1] && range[2] ? Math.min(Number(range[2]), last) : last;
    await route.fulfill({
        status: range ? 206 : 200,
        headers: {
            'accept-ranges': 'bytes',
            'content-length': String(end - start + 1),
            'content-type': contentType,
            ...(range
                ? { 'content-range': `bytes ${start}-${end}/${body.length}` }
                : {}),
        },
        body: body.subarray(start, end + 1),
    });
}
