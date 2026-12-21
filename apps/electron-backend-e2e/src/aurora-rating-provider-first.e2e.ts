import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C145 d4 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a sheet shows its provider's rating, the one its card shows, and
// TMDB's only where the provider gives none. Seen on Hugo's provider before:
// Heart of the Beast 7.3 → ★ 7.7, Tulsa King 9.0 → ★ 8.3, once TMDB came.
// A relay in front of the mock sends the detail as Hugo's provider does —
// `rating` alone, no `rating_imdb` — with 7.3 for « Black Harbor » and 9.0
// for « Skyline Sentinels », and none (0, blank) for the others; TMDB is
// answered here with other scores.
// ---------------------------------------------------------------------------

const PROVIDER_FILM = { name: 'Black Harbor', rating: '7.3' };
const PROVIDER_SHOW = { name: 'Skyline Sentinels', rating: '9.0' };
/** TMDB's score for each title; the overview says TMDB's detail landed. */
const TMDB_SCORE: Record<string, number> = {
    'Black Harbor': 7.7,
    'Skyline Sentinels': 8.3,
    'The Aegis Club': 6.9,
};
const TMDB_FALLBACK_SCORE = 6.4;
const overviewOf = (title: string) => `TMDB overview of ${title}.`;
/**
 * The `tmdb_id` each film's detail gave, with its title: a film's sheet asks
 * TMDB for that id first (`xtream-tmdb-enrichment.ts`: `tmdbId:
 * info.tmdb_id`), so TMDB answers it as the film it names.
 */
const providerTmdbIds = new Map<number, { title: string; day: string }>();
/**
 * Each detail's release date, by kind and name: a series is searched without
 * its year, and a result without one is never taken
 * (`tmdb-matcher.ts`, `yearEvidenceTier`) — TMDB gives it the provider's.
 */
const providerDays = new Map<string, string>();

interface RewritingPortal {
    readonly origin: string;
    close(): Promise<void>;
}

/** Forwards to the Xtream mock; the details come with Hugo's provider's rating fields. */
async function startProviderRatingPortal(): Promise<RewritingPortal> {
    const upstream = new URL(xtreamMockServer);
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const action = url.searchParams.get('action');
        const rewrite =
            action === 'get_vod_info' || action === 'get_series_info';
        const headers = { ...request.headers, host: upstream.host };
        if (rewrite) delete headers['accept-encoding'];
        const forwarded = forwardRequest(
            {
                headers,
                hostname: upstream.hostname,
                method: request.method,
                path: request.url,
                port: upstream.port,
            },
            (answer) => {
                if (!rewrite) {
                    response.writeHead(
                        answer.statusCode ?? 502,
                        answer.headers
                    );
                    answer.pipe(response);
                    return;
                }
                const chunks: Buffer[] = [];
                answer.on('data', (chunk: Buffer) => chunks.push(chunk));
                answer.on('end', () => {
                    const body = JSON.parse(
                        Buffer.concat(chunks).toString('utf8')
                    );
                    const info = body.info ?? {};
                    const day = String(
                        info.releasedate ?? info.releaseDate ?? ''
                    );
                    if (typeof info.name === 'string' && day) {
                        const kind = action === 'get_vod_info' ? 'movie' : 'tv';
                        providerDays.set(`${kind}:${info.name}`, day);
                    }
                    if (action === 'get_vod_info') {
                        delete info.rating_imdb;
                        delete info.rating_kinopoisk;
                        info.rating =
                            info.name === PROVIDER_FILM.name
                                ? PROVIDER_FILM.rating
                                : '0';
                        const tmdbId = Number(info.tmdb_id);
                        if (tmdbId > 0 && typeof info.name === 'string') {
                            providerTmdbIds.set(tmdbId, {
                                title: info.name,
                                day: String(info.releasedate ?? ''),
                            });
                        }
                    } else {
                        const own = info.name === PROVIDER_SHOW.name;
                        info.rating = own ? PROVIDER_SHOW.rating : '';
                        info.rating_5based = own
                            ? Number(PROVIDER_SHOW.rating) / 2
                            : 0;
                    }
                    response.writeHead(200, {
                        'content-type': 'application/json',
                    });
                    response.end(JSON.stringify(body));
                });
            }
        );
        forwarded.on('error', () => response.destroy());
        forwarded.end();
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

/** TMDB finds every title searched, with its score in TMDB_SCORE. */
async function routeTmdb(page: Page): Promise<string[]> {
    const asked: string[] = [];
    const found = new Map<number, { title: string; day: string }>();
    const ids = new Map<string, number>();
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        asked.push(`${url.pathname}?${url.searchParams.get('query') ?? ''}`);
        const tv = url.pathname.endsWith('/search/tv');
        if (tv || url.pathname.endsWith('/search/movie')) {
            const title = url.searchParams.get('query') ?? '';
            // One id per title, whatever the search; the year the app asks
            // for (tmdb-api-client.ts: `year`, `first_air_date_year`), so
            // the match is never doubted.
            const key = `${tv ? 'tv' : 'movie'}:${title.toLowerCase()}`;
            const id = ids.get(key) ?? 991_001 + ids.size;
            ids.set(key, id);
            const year =
                url.searchParams.get('year') ??
                url.searchParams.get('first_air_date_year');
            const day = year
                ? `${year}-01-01`
                : (providerDays.get(`${tv ? 'tv' : 'movie'}:${title}`) ??
                  found.get(id)?.day ??
                  '');
            found.set(id, { title, day });
            return route.fulfill({
                json: {
                    page: 1,
                    total_pages: 1,
                    results: [
                        tv
                            ? {
                                  id,
                                  name: title,
                                  original_name: title,
                                  first_air_date: day,
                              }
                            : {
                                  id,
                                  title,
                                  original_title: title,
                                  release_date: day,
                              },
                    ],
                },
            });
        }
        const match = url.pathname.match(/\/(movie|tv)\/(\d+)$/);
        const id = match ? Number(match[2]) : 0;
        const hit =
            found.get(id) ??
            (match?.[1] === 'movie' ? providerTmdbIds.get(id) : undefined);
        if (match && hit) {
            const { day } = hit;
            const common = {
                id: Number(match[2]),
                overview: overviewOf(hit.title),
                genres: [],
                vote_average: TMDB_SCORE[hit.title] ?? TMDB_FALLBACK_SCORE,
                vote_count: 240,
                credits: { cast: [], crew: [] },
            };
            return route.fulfill({
                json:
                    match[1] === 'tv'
                        ? {
                              ...common,
                              name: hit.title,
                              original_name: hit.title,
                              first_air_date: day,
                              number_of_seasons: 3,
                          }
                        : {
                              ...common,
                              title: hit.title,
                              original_title: hit.title,
                              release_date: day,
                          },
            });
        }
        return route.fulfill({ status: 404, json: { status_code: 34 } });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
    return asked;
}

/** Opens a card of the tab's first category, by its rank or its title; returns its title. */
async function openCard(
    page: Page,
    tab: 'movies' | 'series',
    pick: number | string
): Promise<string> {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const cards = page.locator('.category-content-layout mat-card');
    const card =
        typeof pick === 'number'
            ? cards.nth(pick)
            : cards.filter({ hasText: pick }).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    // textContent: a card whose poster is shown hides its title, and
    // innerText reads a hidden one as empty.
    const title = (
        (await card.locator('.title').first().textContent()) ?? ''
    ).trim();
    expect(title).not.toBe('');
    await card.click();
    return title;
}

/** The sheet's rating chip once TMDB's detail has landed on it. */
async function ratingAfterTmdb(page: Page, title: string): Promise<string> {
    await expect(page.locator('.details__title')).toContainText(title, {
        timeout: 20_000,
    });
    await expect(
        page.locator('app-content-hero .details__description')
    ).toContainText(overviewOf(title), { timeout: 30_000 });
    const chip = page.locator(
        'app-content-hero app-meta-chip[variant="rating"]'
    );
    await expect(chip).toBeVisible();
    return (await chip.innerText()).trim();
}

test.describe('Aurora: the provider rating first, TMDB only where it gives none (C145 d4)', () => {
    test('a film and a series keep their provider rating; without one, TMDB gives it', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startProviderRatingPortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            let asked: string[] = [];
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                asked = await routeTmdb(page);
                await openSettings(page);
                await openSettingsSection(page, 'tmdb');
                await setSwitch(
                    page.getByTestId('tmdb-enabled').getByRole('switch'),
                    true
                );
                await page
                    .getByTestId('tmdb-api-key')
                    .fill('fictional-e2e-key');
                await saveSettings(page);
                await goToDashboard(page);
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                await waitForXtreamWorkspaceReady(page);

                // The provider's 7.3, not TMDB's 7.7.
                const film = await openCard(page, 'movies', 0);
                expect(film).toBe(PROVIDER_FILM.name);
                expect(await ratingAfterTmdb(page, film)).toBe(
                    `★ ${PROVIDER_FILM.rating}`
                );

                // A provider's 0 is no rating: TMDB's.
                const unrated = await openCard(page, 'movies', 1);
                expect(await ratingAfterTmdb(page, unrated)).toBe(
                    `★ ${(TMDB_SCORE[unrated] ?? TMDB_FALLBACK_SCORE).toFixed(1)}`
                );

                // The provider's 9.0, not TMDB's 8.3.
                const show = await openCard(page, 'series', PROVIDER_SHOW.name);
                expect(show).toBe(PROVIDER_SHOW.name);
                expect(await ratingAfterTmdb(page, show)).toBe(
                    `★ ${PROVIDER_SHOW.rating}`
                );

                // A blank provider rating: TMDB's 6.9.
                const blank = await openCard(page, 'series', 'The Aegis Club');
                expect(blank).toBe('The Aegis Club');
                expect(await ratingAfterTmdb(page, blank)).toBe('★ 6.9');
                console.log(
                    `[C145 d4] ${film} ★ ${PROVIDER_FILM.rating}, ${show} ★ ${PROVIDER_SHOW.rating} kept; ${unrated} and ${blank} from TMDB`
                );
            } catch (error) {
                // What TMDB was asked, when a sheet never got its answer.
                console.log(`[C145 d4] TMDB asked: ${asked.join(' | ')}`);
                throw error;
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
