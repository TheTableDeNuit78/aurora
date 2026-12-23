import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { setInputValue, setSwitch } from './e2e-helpers';
import {
    getRegisteredProviderUrl,
    interceptProviderTargetRegistration,
} from './provider-target-route';
import { openAddPlaylist } from './workspace-bar.helpers';
import { keepXtreamAccount } from './kept-account.helpers';

/**
 * Shared Xtream helpers for `xtream.e2e.ts` and `xtream-series-playback.e2e.ts`:
 * the mock-server address and credentials, the PWA proxy intercept, the
 * portal import, and the inline series playback setup.
 */

const XTREAM_MOCK_PORT = process.env['XTREAM_MOCK_PORT'] ?? '3211';
export const MOCK_SERVER = `http://localhost:${XTREAM_MOCK_PORT}`;

/** Default scenario credentials */
export const DEFAULT_USERNAME = 'user1';
export const DEFAULT_PASSWORD = 'pass1';

/**
 * Intercept calls from the Angular PWA proxy (/xtream) and redirect them
 * to the mock server. This avoids any real backend requirement.
 */
export async function interceptXtreamRequests(page: Page): Promise<void> {
    const providerTargets = await interceptProviderTargetRegistration(page);

    await page.route('**/localhost:3000/xtream**', async (route) => {
        const originalUrl = new URL(route.request().url());
        const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
        const providerUrl = getRegisteredProviderUrl(
            originalUrl,
            providerTargets
        );

        if (providerUrl) {
            mockUrl.searchParams.set('url', providerUrl);
        }

        originalUrl.searchParams.forEach((value, key) => {
            if (key === 'targetId') {
                return;
            }

            mockUrl.searchParams.set(key, value);
        });
        await route.continue({ url: mockUrl.toString() });
    });
}

/** An Xtream account, opened on Movies; by its form only on a server's page. */
export async function addXtreamPortal(
    page: Page,
    options: { name?: string; username?: string; password?: string } = {}
): Promise<void> {
    const {
        name = 'Mock Xtream Portal',
        username = DEFAULT_USERNAME,
        password = DEFAULT_PASSWORD,
    } = options;
    const account = { title: name, serverUrl: MOCK_SERVER, username, password };
    if (await keepXtreamAccount(page, account)) return;

    await openAddPlaylist(page);
    const dialog = page.locator('mat-dialog-container');
    // The dialog had 5 s here, and on 30 Nov 2026 at 14:54 (8 workers, a
    // game running) four tests started together all missed it, green on the
    // next two runs (S3-favoris-dialogue): 20 s, as the palette, its door
    // then, gave a busy machine. Only a failing run waits longer.
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    // v0.22 redesign: tabs were replaced with a flat 5-card radio picker.
    await dialog.getByRole('radio', { name: /Xtream credentials/i }).click();

    await setInputValue(dialog.locator('#title'), name);
    await setInputValue(dialog.locator('#serverUrl'), MOCK_SERVER);
    await setInputValue(dialog.locator('#username'), username);
    await setInputValue(dialog.locator('#password'), password);

    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await page.waitForSelector('mat-dialog-container', { state: 'detached' });
    await page.waitForURL(/xtreams.*vod/);
}

// ---------------------------------------------------------------------------
// Inline series playback helpers
// ---------------------------------------------------------------------------

/**
 * Serve a tiny VP8 clip for every episode stream. Chromium ships no
 * proprietary codecs, so the clip stands in for the mock's external HLS
 * redirect; the browser sniffs the WebM container from the bytes. Registered
 * after the beforeEach proxy route, so it runs first and fetches from the
 * mock itself (the mock ignores the url parameter).
 */
export async function routeEpisodeClip(page: Page): Promise<void> {
    await routePlaybackClip(page, 'series');
}

/** A local movie clip keeps history tests independent of the external HLS stub. */
export async function routeMovieClip(page: Page): Promise<void> {
    await routePlaybackClip(page, 'movie');
}

async function routePlaybackClip(
    page: Page,
    contentType: 'series' | 'movie'
): Promise<void> {
    const episodeClip = readFileSync(
        join(__dirname, 'fixtures/playback/episode.webm')
    );
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER &&
            url.pathname.startsWith(`/${contentType}/`),
        async (route) => {
            // Chromium's media pipeline seeks through byte ranges; a plain
            // 200 to a Range request clamps every seek to the start, which
            // would defeat end-of-episode steps.
            const range = /^bytes=(\d*)-(\d*)$/.exec(
                route.request().headers()['range'] ?? ''
            );
            const last = episodeClip.length - 1;
            const start = range?.[1]
                ? Number(range[1])
                : range?.[2]
                  ? Math.max(0, episodeClip.length - Number(range[2]))
                  : 0;
            const end =
                range?.[1] && range[2]
                    ? Math.min(Number(range[2]), last)
                    : last;
            await route.fulfill({
                status: range ? 206 : 200,
                headers: {
                    'accept-ranges': 'bytes',
                    'content-length': String(end - start + 1),
                    'content-type': 'video/webm',
                    ...(range
                        ? {
                              'content-range': `bytes ${start}-${end}/${episodeClip.length}`,
                          }
                        : {}),
                },
                body: episodeClip.subarray(start, end + 1),
            });
        }
    );
}

/**
 * The mock's episodes are .mkv, which the HTML5 player would hand to hls.js;
 * get_series_info is rewritten to .mp4 — the extension the player gives to
 * the native source path.
 */
export async function rewriteSeriesEpisodesToMp4(
    page: Page,
    info: { name?: string; plot?: string } = {}
): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_series_info') {
            await route.fallback();
            return;
        }
        const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') {
                mockUrl.searchParams.set(key, value);
            }
        });
        const response = await route.fetch({ url: mockUrl.toString() });
        const body = (await response.json()) as {
            payload: {
                info?: Record<string, unknown>;
                episodes?: Record<
                    string,
                    Array<{
                        container_extension: string;
                        info?: Record<string, unknown>;
                    }>
                >;
            };
        };
        // The caller's own texts of the series, in place of the mock's; its
        // summary for each episode too: the player shows an episode's first.
        for (const episodes of Object.values(body.payload.episodes ?? {})) {
            for (const episode of episodes) {
                episode.container_extension = 'mp4';
                if (info.plot) {
                    episode.info = { ...episode.info, plot: info.plot };
                }
            }
        }
        Object.assign(body.payload.info ?? {}, info);
        await route.fulfill({ response, json: body });
    });
}

/**
 * Persist the shared-controls preference, saved only when it changes: on by
 * default (C316 b). HTML5 is the only player (3R-LECTEURS-HTML5-SEUL-F5):
 * `engine` names it for the callers, there is nothing left to pick — as
 * `selectPlayer` in player-settings-panel.fixture.ts.
 */
export async function selectWebPlayer(
    page: Page,
    engine: string,
    sharedControls = true
): Promise<void> {
    await page.goto('/workspace/settings/playback');
    const toggle = page.locator(
        '[data-test-id="web-player-shared-controls-toggle"] [role="switch"]'
    );
    // A cold start shows « Preparing your library » first (see selectPlayer).
    await expect(toggle).toBeVisible({ timeout: 20_000 });
    const previousShared =
        (await toggle.getAttribute('aria-checked')) === 'true';
    await setSwitch(toggle, sharedControls);
    if (previousShared === sharedControls) {
        return;
    }
    const saveButton = page.getByRole('button', { name: 'Save changes' });
    await saveButton.click();
    await expect(saveButton).toBeHidden();
}

/**
 * The least test budget of a test that plays the first episode. The journey
 * alone (portal import, series, episode) took up to 37.7 s on the dev server
 * under load (inline-player-layout, 60 s budget); with the default 30 s, the
 * pause-screen test ran out during its 6 s wait for the screen (15 Dec 2026,
 * 08:34; 3R-E2E-PAUSE-SCREEN-DEV-CHARGE-F2). A green run still takes 11-21 s.
 */
export const PLAY_EPISODE_TEST_TIMEOUT_MS = 60_000;

/**
 * Add the mock portal and start the first episode of the first series.
 * Raises the running test's budget to `PLAY_EPISODE_TEST_TIMEOUT_MS`, never
 * lowers it, and leaves an unlimited one (0) alone.
 *
 * `account` keeps a test off the shared user1 account: a parallel test's
 * reset of user1 regenerates its details from the shared faker, so what the
 * test read before and what the page reads after can differ.
 */
export async function playFirstSeriesEpisode(
    page: Page,
    request: APIRequestContext,
    account: { username: string; password: string } = {
        username: DEFAULT_USERNAME,
        password: DEFAULT_PASSWORD,
    }
): Promise<{ playerView: Locator; video: Locator }> {
    const testInfo = test.info();
    if (
        testInfo.timeout !== 0 &&
        testInfo.timeout < PLAY_EPISODE_TEST_TIMEOUT_MS
    ) {
        testInfo.setTimeout(PLAY_EPISODE_TEST_TIMEOUT_MS);
    }
    const credentials = new URLSearchParams({
        username: account.username,
        password: account.password,
    });
    const categories = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series_categories`
        )
    ).json()) as Array<{ category_id: string; category_name: string }>;
    const category = categories[0];
    const seriesItems = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series&category_id=${category.category_id}`
        )
    ).json()) as Array<{ name: string; series_id: number }>;
    const targetSeries = seriesItems[0];

    await page.goto('/');
    await addXtreamPortal(page, {
        username: account.username,
        password: account.password,
    });
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    const categoryItem = page
        .locator('.context-panel .category-item')
        .filter({ hasText: category.category_name })
        .first();
    await expect(categoryItem).toBeVisible({ timeout: 10_000 });
    await categoryItem.click();
    const seriesCard = page
        .locator('app-grid-list mat-card')
        .filter({ hasText: targetSeries.name })
        .first();
    await expect(seriesCard).toBeVisible({ timeout: 10_000 });
    await seriesCard.click();

    const episodeCards = page.locator('.episode-item');
    await expect(episodeCards).toHaveCount(8, { timeout: 15_000 });
    await episodeCards.first().click();

    const playerView = page.locator(
        'app-portal-inline-player app-web-player-view'
    );
    return { playerView, video: playerView.locator('video') };
}

/**
 * The same on a phone held upright, where its episode is found: turned, the
 * app asks to stand it up again (3R-TEL-VERTICAL-F5) — only the playing film
 * lies down, so a test turns the phone once the episode plays. Séries, its
 * first series, its first episode, on the phone's own screens (no context
 * panel there: its categories are pills).
 */
export async function playFirstSeriesEpisodeUpright(
    page: Page,
    account: { username: string; password: string } = {
        username: DEFAULT_USERNAME,
        password: DEFAULT_PASSWORD,
    }
): Promise<{ playerView: Locator; video: Locator }> {
    await page.goto('/');
    await addXtreamPortal(page, account);
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    const seriesCard = page.locator('app-grid-list mat-card').first();
    await expect(seriesCard).toBeVisible({ timeout: 20_000 });
    await seriesCard.click();
    const episodeCards = page.locator('.episode-item');
    await expect(episodeCards.first()).toBeVisible({ timeout: 15_000 });
    await episodeCards.first().click();

    const playerView = page.locator(
        'app-portal-inline-player app-web-player-view'
    );
    return { playerView, video: playerView.locator('video') };
}

/**
 * The pause screen, once risen in: the lines its title, its episode (or year)
 * and its summary show — whole numbers when none is cut, 0 for a part it has
 * not — and the room left, in px, under the phone's title and above the time
 * bar.
 */
export function readPauseScreen(page: Page): Promise<{
    lines: number[];
    underTheTitle: number;
    aboveTheBar: number;
}> {
    return page.evaluate(async () => {
        const box = (selector: string) =>
            (
                document.querySelector(selector) as HTMLElement
            ).getBoundingClientRect();
        await Promise.all(
            document
                .querySelector('.player-pause-screen')
                ?.getAnimations({ subtree: true })
                .map(({ finished }) => finished) ?? []
        );
        const lines = ['title', 'line', 'overview'].map((name) => {
            const part = document.querySelector(
                `.player-pause-screen__${name}`
            );
            if (!part) return 0;
            const style = getComputedStyle(part);
            const text =
                part.getBoundingClientRect().height -
                parseFloat(style.paddingBottom);
            const count = text / parseFloat(style.lineHeight);
            return Math.round(count * 100) / 100;
        });
        const text = box('.player-pause-screen__text');
        return {
            lines,
            underTheTitle: text.top - box('.player-shell__phone-top').bottom,
            aboveTheBar:
                box('.player-controls__timeline-bar').top - text.bottom,
        };
    });
}
