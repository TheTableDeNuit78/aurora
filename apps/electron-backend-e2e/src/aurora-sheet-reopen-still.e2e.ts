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
    restartElectronApp,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a sheet opened again in the session is drawn whole at once — the
// provider's kept answer with TMDB's kept merge — and nothing in its head
// moves after. Measured in the exe of 21:05 before: reopened, each sheet still
// changed 40 to 60 ms after its head (poster, rating, title) when TMDB came.
// A relay in front of the mock sends the details with neither a plot nor a
// rating, so TMDB's merge shows in the head; TMDB answers late here.
// ---------------------------------------------------------------------------

const TMDB_DELAY_MS = 400;
/** How long a reopened head is watched, frame by frame. */
const WATCH_MS = 2_500;
const TMDB_SCORE = 6.6;
const overviewOf = (title: string) => `TMDB overview of ${title}.`;
/** What TMDB tells of each episode (C145 d). */
const EPISODE_STORY = 'TMDB story of episode';
/** A film's sheet asks TMDB for the provider's `tmdb_id` first. */
const providerTmdbIds = new Map<number, { title: string; day: string }>();
/** A series is searched without its year: TMDB gives it the provider's. */
const providerDays = new Map<string, string>();

interface RewritingPortal {
    readonly origin: string;
    close(): Promise<void>;
}

/** Forwards to the Xtream mock; the details come without a plot or a rating. */
async function startBarePortal(): Promise<RewritingPortal> {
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
                    const film = action === 'get_vod_info';
                    const day = String(
                        info.releasedate ?? info.releaseDate ?? ''
                    );
                    if (typeof info.name === 'string' && day) {
                        providerDays.set(
                            `${film ? 'movie' : 'tv'}:${info.name}`,
                            day
                        );
                    }
                    delete info.plot;
                    delete info.description;
                    delete info.rating_imdb;
                    delete info.rating_kinopoisk;
                    info.rating = film ? '0' : '';
                    if (!film) info.rating_5based = 0;
                    const tmdbId = Number(info.tmdb_id);
                    if (film && tmdbId > 0 && typeof info.name === 'string') {
                        providerTmdbIds.set(tmdbId, { title: info.name, day });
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

// A title keeps its TMDB id across a restart, as on TMDB: a fresh numbering
// per page gave a kept match's id to another title (seen at 22:33).
const found = new Map<number, { title: string; day: string }>();
const ids = new Map<string, number>();

/** TMDB finds every title searched; its details come TMDB_DELAY_MS late. */
async function routeTmdb(page: Page): Promise<void> {
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const url = new URL(route.request().url());
        const tv = url.pathname.endsWith('/search/tv');
        if (tv || url.pathname.endsWith('/search/movie')) {
            const kind = tv ? 'tv' : 'movie';
            const title = url.searchParams.get('query') ?? '';
            const key = `${kind}:${title.toLowerCase()}`;
            const id = ids.get(key) ?? 992_001 + ids.size;
            ids.set(key, id);
            const year =
                url.searchParams.get('year') ??
                url.searchParams.get('first_air_date_year');
            const day = year
                ? `${year}-01-01`
                : (providerDays.get(`${kind}:${title}`) ??
                  found.get(id)?.day ??
                  '');
            found.set(id, { title, day });
            const hit = tv
                ? { id, name: title, original_name: title, first_air_date: day }
                : { id, title, original_title: title, release_date: day };
            return route.fulfill({
                json: { page: 1, total_pages: 1, results: [hit] },
            });
        }
        // C145 d: a season's episodes, named and told by TMDB.
        const season = url.pathname.match(/\/tv\/(\d+)\/season\/(\d+)$/);
        if (season) {
            const show = found.get(Number(season[1]));
            if (!show)
                return route.fulfill({
                    status: 404,
                    json: { status_code: 34 },
                });
            await new Promise((resolve) => setTimeout(resolve, TMDB_DELAY_MS));
            const number = Number(season[2]);
            return route.fulfill({
                json: {
                    id: Number(season[1]) * 100 + number,
                    season_number: number,
                    name: `Season ${number}`,
                    overview: `TMDB season ${number} of ${show.title}.`,
                    episodes: Array.from({ length: 40 }, (_, index) => ({
                        episode_number: index + 1,
                        season_number: number,
                        name: `TMDB chapter ${number}.${index + 1}`,
                        overview: `${EPISODE_STORY} ${number}.${index + 1}.`,
                        air_date: show.day,
                        runtime: 42,
                        vote_average: 7.1,
                    })),
                },
            });
        }
        const match = url.pathname.match(/\/(movie|tv)\/(\d+)$/);
        const id = match ? Number(match[2]) : 0;
        const hit =
            found.get(id) ??
            (match?.[1] === 'movie' ? providerTmdbIds.get(id) : undefined);
        if (!match || !hit) {
            return route.fulfill({ status: 404, json: { status_code: 34 } });
        }
        await new Promise((resolve) => setTimeout(resolve, TMDB_DELAY_MS));
        const common = {
            id,
            overview: overviewOf(hit.title),
            genres: [],
            vote_average: TMDB_SCORE,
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
                          first_air_date: hit.day,
                          number_of_seasons: 3,
                      }
                    : {
                          ...common,
                          title: hit.title,
                          original_title: hit.title,
                          release_date: hit.day,
                      },
        });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
}

const cardTitle = async (card: ReturnType<Page['locator']>): Promise<string> =>
    // textContent: a card whose poster is shown hides its title.
    ((await card.locator('.title').first().textContent()) ?? '').trim();

/**
 * Opens the card at `rank` in the tab's first category; returns the title its
 * sheet shows once TMDB's merge has landed. The sheet names what opened: the
 * category's cards can still land under the pointer (a card read first, then
 * another one clicked, seen at 21:51).
 */
async function openCard(
    page: Page,
    tab: 'movies' | 'series',
    rank: number
): Promise<string> {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').nth(rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.click();
    const description = page.locator('app-content-hero .details__description');
    await expect(description).toContainText(/TMDB overview of .+\./, {
        timeout: 30_000,
    });
    const title =
        /TMDB overview of (.+)\./.exec(
            (await description.textContent()) ?? ''
        )?.[1] ?? '';
    expect(title).not.toBe('');
    await expect(page.locator('.details__title')).toContainText(title);
    if (tab === 'series') {
        // C145 d: its first season merged by TMDB, and kept, before leaving.
        await expect(
            page.locator('app-episode-item .episode-item__description').first()
        ).toContainText(EPISODE_STORY, { timeout: 30_000 });
    }
    return title;
}

interface Head {
    readonly title: string;
    readonly rating: string;
    readonly description: string;
    readonly pending: boolean;
    /** The film's « il reste » bar (C145 d5). */
    readonly progress: boolean;
}

/**
 * C145 d5: the film whose sheet is open, left at 20 of its 90 minutes, as a
 * player would have saved it. Before, a film already started drew its head
 * without its bar, then with it a frame later, 26 px higher (« Bury the
 * Devil », measured on Hugo's provider after a restart at 22:50).
 */
async function startOpenFilm(page: Page): Promise<void> {
    const url = page.url();
    const playlistId = xtreamPlaylistIdFromUrl(url);
    const vodId = Number(/\/vod\/[^/?#]+\/(\d+)/.exec(url)?.[1]);
    if (!playlistId || !vodId) throw new Error(`No film sheet in ${url}`);
    await page.evaluate(
        ({ id, vod }) =>
            window.electron.dbSavePlaybackPosition(id, {
                contentXtreamId: vod,
                contentType: 'vod',
                positionSeconds: 1_200,
                durationSeconds: 5_400,
            }),
        { id: playlistId, vod: vodId }
    );
}

/**
 * The catalog has read the film's position again: its card shows it. The
 * capsule's host has no box of its own (its bar is absolutely placed), so the
 * bar itself is what shows.
 */
async function expectCardStarted(
    card: ReturnType<Page['locator']>
): Promise<void> {
    await expect(
        card.locator('app-progress-capsule .progress-capsule')
    ).toBeVisible({
        timeout: 30_000,
    });
}

/** From now on, keeps each distinct head the sheet shows, frame by frame. */
async function recordHeads(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as {
            e2eHeads: string[];
            e2eRows: string[];
            e2eRecording: boolean;
        };
        w.e2eHeads = [];
        w.e2eRows = [];
        w.e2eRecording = true;
        const text = (hero: Element, selector: string) =>
            (hero.querySelector(selector)?.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
        const tick = () => {
            if (!w.e2eRecording) return;
            // C145 d: the episode rows too — their skeletons, names and stories.
            const rows = JSON.stringify({
                skeletons: document.querySelectorAll('app-episode-skeleton')
                    .length,
                episodes: [
                    ...document.querySelectorAll('app-episode-item'),
                ].map(
                    (item) =>
                        `${text(item, '.episode-item__title')} | ${text(item, '.episode-item__description')}`
                ),
            });
            if (w.e2eRows[w.e2eRows.length - 1] !== rows) w.e2eRows.push(rows);
            const hero = document.querySelector('app-content-hero');
            const head = hero
                ? JSON.stringify({
                      title: text(hero, '.details__title'),
                      rating: text(hero, 'app-meta-chip[variant="rating"]'),
                      description: text(hero, '.details__description'),
                      pending:
                          hero.querySelector(
                              '[data-test-id="hero-pending-description"]'
                          ) !== null,
                      progress:
                          hero.querySelector(
                              '[data-test-id="detail-progress"]'
                          ) !== null,
                  })
                : '';
            if (w.e2eHeads[w.e2eHeads.length - 1] !== head) {
                w.e2eHeads.push(head);
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

/** Stops the recording; the heads that showed a title, in order. */
async function recordedHeads(page: Page): Promise<Head[]> {
    const heads = await page.evaluate(() => {
        const w = window as unknown as {
            e2eHeads: string[];
            e2eRecording: boolean;
        };
        w.e2eRecording = false;
        return w.e2eHeads;
    });
    return heads
        .filter(Boolean)
        .map((head) => JSON.parse(head) as Head)
        .filter((head) => head.title !== '');
}

interface Rows {
    readonly skeletons: number;
    readonly episodes: readonly string[];
}

/** The episode rows recorded with the heads (C145 d), the empty ones left out. */
async function recordedRows(page: Page): Promise<Rows[]> {
    const rows = await page.evaluate(
        () => (window as unknown as { e2eRows: string[] }).e2eRows
    );
    return rows
        .map((row) => JSON.parse(row) as Rows)
        .filter((row) => row.skeletons > 0 || row.episodes.length > 0);
}

/** A series reopened: its rows drawn merged in their first frame, then still. */
function expectRowsStill(rows: readonly Rows[], label: string): void {
    console.log(
        `[C145 d rows] « ${label} »: ${rows.length} state(s) ${JSON.stringify(
            rows.map((row) => ({
                skeletons: row.skeletons,
                episodes: row.episodes.length,
                first: row.episodes[0] ?? '',
            }))
        )}`
    );
    expect(rows.length).toBeGreaterThan(0);
    // A list drawn in parts may add rows; none ever changes or waits.
    const last = rows[rows.length - 1];
    for (const row of rows) {
        expect(row.skeletons).toBe(0);
        expect(row.episodes).toEqual(
            last.episodes.slice(0, row.episodes.length)
        );
    }
    expect(last.episodes[0]).toContain(EPISODE_STORY);
}

/** Back to the list, the same card again: one head, TMDB's, from the first frame. */
async function reopenedHeads(
    page: Page,
    rank: number,
    title: string,
    started: boolean
): Promise<Head[]> {
    await page.goBack();
    const card = page.locator('.category-content-layout mat-card').nth(rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => cardTitle(card)).toContain(title);
    if (started) await expectCardStarted(card);
    await recordHeads(page);
    await card.click();
    await page.evaluate(
        (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        WATCH_MS
    );
    const heads = await recordedHeads(page);
    console.log(
        `[C145 d1] « ${title} » reopened: ${heads.length} head(s) ${JSON.stringify(heads)}`
    );
    return heads;
}

test.describe('Aurora: a sheet opened again is drawn whole and stays still (C145 d1)', () => {
    test('a film and a series reopened show TMDB at once, then nothing moves', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startBarePortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await routeTmdb(page);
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

                const rating = `★ ${TMDB_SCORE.toFixed(1)}`;
                for (const tab of ['movies', 'series'] as const) {
                    const title = await openCard(page, tab, 0);
                    const film = tab === 'movies';
                    if (film) await startOpenFilm(page);
                    const heads = await reopenedHeads(page, 0, title, film);
                    expect(heads).toHaveLength(1);
                    expect(heads[0].title).toContain(title);
                    expect(heads[0].description).toContain(overviewOf(title));
                    expect(heads[0].rating).toBe(rating);
                    expect(heads[0].pending).toBe(false);
                    // C145 d5: a film already started has its bar at once.
                    expect(heads[0].progress).toBe(film);
                    if (tab === 'series')
                        expectRowsStill(await recordedRows(page), title);
                }
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });

    // The same after a restart: the sheets opened before are kept on disk
    // (`xtream_detail_answers`), read back in the background once the catalog
    // shows, and drawn whole in their first frame — before, each one opened
    // after a restart drew the provider's sheet, then TMDB's.
    test('a film and a series opened before a restart show TMDB at once after it', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startBarePortal();
        try {
            let app = await launchElectronApp(dataDir);
            let page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await routeTmdb(page);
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
                const movie = await openCard(page, 'movies', 0);
                await startOpenFilm(page);
                const titles = {
                    movies: movie,
                    series: await openCard(page, 'series', 0),
                };

                app = await restartElectronApp(app, dataDir);
                page = app.mainWindow;
                await page.setViewportSize({ width: 1600, height: 900 });
                await routeTmdb(page);
                await openActiveAccount(page);
                // A person opens a sheet a moment after the catalog shows.
                await page.waitForTimeout(1_000);

                const rating = `★ ${TMDB_SCORE.toFixed(1)}`;
                for (const tab of ['movies', 'series'] as const) {
                    await page.getByTestId(`bar-tab-${tab}`).click();
                    await page
                        .locator(
                            'app-workspace-context-panel .category-item:visible'
                        )
                        .first()
                        .click();
                    const card = page
                        .locator('.category-content-layout mat-card')
                        .first();
                    await expect(card).toBeVisible({ timeout: 30_000 });
                    await expect
                        .poll(() => cardTitle(card))
                        .toContain(titles[tab]);
                    if (tab === 'movies') await expectCardStarted(card);
                    await recordHeads(page);
                    await card.click();
                    await page.evaluate(
                        (ms) =>
                            new Promise((resolve) => setTimeout(resolve, ms)),
                        WATCH_MS
                    );
                    const heads = await recordedHeads(page);
                    console.log(
                        `[C145 d1 disk] « ${titles[tab]} » after a restart: ${heads.length} head(s) ${JSON.stringify(heads)}`
                    );
                    expect(heads).toHaveLength(1);
                    expect(heads[0].title).toContain(titles[tab]);
                    expect(heads[0].description).toContain(
                        overviewOf(titles[tab])
                    );
                    expect(heads[0].rating).toBe(rating);
                    expect(heads[0].pending).toBe(false);
                    expect(heads[0].progress).toBe(tab === 'movies');
                    if (tab === 'series')
                        expectRowsStill(
                            await recordedRows(page),
                            `${titles[tab]}, after a restart`
                        );
                }
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
