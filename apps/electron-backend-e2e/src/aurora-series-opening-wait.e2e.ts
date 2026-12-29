import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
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
import { pageAsks } from './page-asks.helpers';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »; his case:
// « Films, puis Séries › garde la souris 1 s sur un titre jamais ouvert, puis
// clique-le » → the whole sheet at once). A series card rested on asks for its
// sheet ahead; clicked while that answer is still on its way, the grid stays
// on screen until the sheet can be drawn whole, 150 ms at most
// (`serial-opening-wait.resolver.ts`), instead of opening « pending » and then
// changing its head. A relay in front of the mock holds the series' details
// until the test lets them go: no fixed delay decides what is « on its way ».
//
// C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a sheet opened again in the session is drawn whole at once — the
// provider's kept answer with TMDB's kept merge — and nothing in its head
// moves after. Measured in the exe of 21:05 before: reopened, each sheet still
// changed 40 to 60 ms after its head (poster, rating, title) when TMDB came.
// The relay sends every detail with neither a plot nor a rating, so TMDB's
// merge shows in the head; TMDB answers late there.
// ---------------------------------------------------------------------------

/** What the route waits for at most (`XTREAM_SERIES_OPENING_WAIT_MS`). */
const OPENING_WAIT_MS = 150;
/**
 * What the opening then waits for TMDB's merge at most, once the provider has
 * answered (`XTREAM_SHEET_AHEAD_MERGE_WAIT_MS`).
 */
const MERGE_WAIT_MS = 300;
/** Longer than any case lasts: a stretched wait never ends by itself. */
const STRETCHED_MS = 60_000;
/** How long a held answer stays held: far past the route's wait. */
const HELD_MS = 1_200;
/** How long an opened head is watched, frame by frame. */
const WATCH_MS = 2_000;
/** The same for a reopened one. */
const REOPENED_WATCH_MS = 2_500;
const TMDB_DELAY_MS = 400;
/** How late TMDB's details come now. */
let tmdbDelayMs = 0;
const TMDB_SCORE = 6.6;
const overviewOf = (title: string) => `TMDB overview of ${title}.`;
/** What TMDB tells of each episode (C145 d). */
const EPISODE_STORY = 'TMDB story of episode';
/** A film's sheet asks TMDB for the provider's `tmdb_id` first. */
const providerTmdbIds = new Map<number, { title: string; day: string }>();

/**
 * Each title's first day, as its provider gives it: TMDB's hit carries it, as
 * the real one does — a hit without a day is not taken for the series, and
 * the sheet would keep an empty head.
 */
const providerDays = new Map<string, string>();

interface GatedPortal {
    readonly origin: string;
    /** Each series' details asked so far, as `get_series_info:id`, in order. */
    readonly asked: readonly string[];
    /** From now on, a series' details wait for `release()`. */
    hold(): void;
    /** Sends the held details, and stops holding. */
    release(): void;
    close(): Promise<void>;
}

/**
 * Forwards to the Xtream mock; the details lose their plot and rating (the
 * sheet's head is then TMDB's, told apart from « pending »); a series' wait,
 * while held, for `release()`.
 */
async function startGatedPortal(): Promise<GatedPortal> {
    const upstream = new URL(xtreamMockServer);
    const asked: string[] = [];
    let holding = false;
    let held: (() => void)[] = [];
    // A silent provider is asked again (askAgainWhileSilent): while one is on
    // its way, the same detail is kept once. `asked` tells what was asked, and
    // when; how many times, the page does (`pageAsks`).
    const onTheWay = new Map<string, number>();
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const action = url.searchParams.get('action');
        const film = action === 'get_vod_info';
        const detail = film || action === 'get_series_info';
        if (detail && !film) {
            const key = `get_series_info:${url.searchParams.get('series_id')}`;
            const already = onTheWay.get(key) ?? 0;
            onTheWay.set(key, already + 1);
            response.once('close', () =>
                onTheWay.set(key, (onTheWay.get(key) ?? 1) - 1)
            );
            if (!already) asked.push(key);
        }
        const headers = { ...request.headers, host: upstream.host };
        if (detail) delete headers['accept-encoding'];
        const forwarded = forwardRequest(
            {
                headers,
                hostname: upstream.hostname,
                method: request.method,
                path: request.url,
                port: upstream.port,
            },
            (answer) => {
                if (!detail) {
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
                        providerDays.set(
                            `${film ? 'movie' : 'tv'}:${info.name}`,
                            day
                        );
                    }
                    const tmdbId = Number(info.tmdb_id);
                    if (film && tmdbId > 0 && typeof info.name === 'string') {
                        providerTmdbIds.set(tmdbId, { title: info.name, day });
                    }
                    delete info.plot;
                    delete info.description;
                    delete info.rating_imdb;
                    delete info.rating_kinopoisk;
                    info.rating = film ? '0' : '';
                    if (!film) info.rating_5based = 0;
                    const send = () => {
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        });
                        response.end(JSON.stringify(body));
                    };
                    if (holding && !film) held.push(send);
                    else send();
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
        asked,
        hold: () => {
            holding = true;
        },
        release: () => {
            holding = false;
            const sends = held;
            held = [];
            for (const send of sends) send();
        },
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

/** The first key of `log` after `from` that starts with `prefix`. */
async function nextAsked(
    log: readonly string[],
    from: number,
    prefix: string
): Promise<string> {
    const find = () =>
        log.slice(from).find((key) => key.startsWith(prefix)) ?? '';
    await expect.poll(find, { timeout: 5_000 }).not.toBe('');
    return find();
}

// A title keeps its TMDB id across a restart, as on TMDB: a fresh numbering
// per page gave a kept match's id to another title (seen at 22:33).
const found = new Map<number, { title: string; day: string }>();
const ids = new Map<string, number>();

/** TMDB finds every title searched; its details come `tmdbDelayMs` late. */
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
            await new Promise((resolve) => setTimeout(resolve, tmdbDelayMs));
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
        await new Promise((resolve) => setTimeout(resolve, tmdbDelayMs));
        const common = {
            id,
            overview: overviewOf(hit.title),
            genres: [],
            vote_average: TMDB_SCORE,
            vote_count: 240,
            credits: { cast: [], crew: [] },
            // What the real client always asks (tmdb-api-client.ts).
            textless_backdrop_path: null,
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
                          content_ratings: { results: [] },
                      }
                    : {
                          ...common,
                          title: hit.title,
                          original_title: hit.title,
                          release_date: hit.day,
                          release_dates: { results: [] },
                      },
        });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
}

interface Head {
    readonly title: string;
    readonly rating: string;
    readonly description: string;
    readonly pending: boolean;
    /** The film's « il reste » bar (C145 d5). */
    readonly progress: boolean;
    /** Ms from the pointer going down to the frame that showed this head. */
    readonly at: number;
}

/** From now on, keeps each distinct head the sheet shows, frame by frame. */
async function recordHeads(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as {
            e2eHeads: string[];
            e2eHeadsAt: number[];
            e2eRows: string[];
            e2ePressedAt: number;
            e2eRecording: boolean;
        };
        w.e2eHeads = [];
        w.e2eHeadsAt = [];
        w.e2eRows = [];
        w.e2ePressedAt = 0;
        w.e2eRecording = true;
        document.addEventListener(
            'pointerdown',
            () => (w.e2ePressedAt = performance.now()),
            { capture: true, once: true }
        );
        // The keyboard's press: Enter on the framed card.
        document.addEventListener(
            'keydown',
            (event) => {
                if (event.key === 'Enter') w.e2ePressedAt = performance.now();
            },
            { capture: true }
        );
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
                w.e2eHeadsAt.push(performance.now());
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

/** Stops the recording; the heads that showed a title, in order. */
async function recordedHeads(page: Page): Promise<Head[]> {
    const { heads, at, pressedAt } = await page.evaluate(() => {
        const w = window as unknown as {
            e2eHeads: string[];
            e2eHeadsAt: number[];
            e2ePressedAt: number;
            e2eRecording: boolean;
        };
        w.e2eRecording = false;
        return {
            heads: w.e2eHeads,
            at: w.e2eHeadsAt,
            pressedAt: w.e2ePressedAt,
        };
    });
    return heads
        .map((head, index) =>
            head
                ? {
                      ...(JSON.parse(head) as Omit<Head, 'at'>),
                      at: Math.round(at[index] - pressedAt),
                  }
                : null
        )
        .filter((head): head is Head => head !== null && head.title !== '');
}

/**
 * Watches the opened sheet WATCH_MS from TMDB's head on; its heads, in order,
 * told apart by their title, their summary and « pending ». TMDB's comes when
 * it can on a busy machine (its summary was still empty after WATCH_MS, once in
 * 20 runs, two at a time); one that never comes is told by what is expected of
 * the heads.
 */
async function watchedHeads(page: Page, label: string): Promise<Head[]> {
    await page
        .locator('app-content-hero .details__description')
        .filter({ hasText: /TMDB overview of .+\./ })
        .waitFor({ timeout: 10_000 })
        .catch(() => undefined);
    await page.waitForTimeout(WATCH_MS);
    const look = (head: Head) =>
        JSON.stringify([head.title, head.description, head.pending]);
    const shown = (await recordedHeads(page)).filter(
        (head, index, all) => index === 0 || look(head) !== look(all[index - 1])
    );
    console.log(
        `[C156 b] ${label}: ${shown.length} head(s) ${JSON.stringify(shown)}`
    );
    return shown;
}

/** One head, TMDB's, from its first frame: nothing pending, nothing moved. */
function expectWholeAtOnce(heads: readonly Head[]): void {
    expect(heads).toHaveLength(1);
    expect(heads[0].pending).toBe(false);
    expect(heads[0].description).toMatch(/TMDB overview of .+\./);
}

/**
 * The series card at `rank` in `category`, on screen: « Speculative Series »
 * is the only category of the marketing portal with four series (the others
 * have 2 or 3), one per case, so that no case opens a sheet an earlier one
 * kept; the keyboard's case opens one of « Noir & Neon ».
 */
async function seriesCard(
    page: Page,
    rank: number,
    category = 'Speculative Series'
): Promise<Locator> {
    await page.getByTestId('bar-tab-series').click();
    await page
        .locator('app-workspace-context-panel .category-item:visible', {
            hasText: category,
        })
        .click();
    const cards = page.locator('.category-content-layout mat-card');
    const card = cards.nth(rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    // The category's cards can still land under the pointer: let them settle.
    await page.waitForTimeout(500);
    return card;
}

/** Rests the pointer on `card` until its details are asked ahead: which ones. */
async function restOn(card: Locator, portal: GatedPortal): Promise<string> {
    const from = portal.asked.length;
    await card.hover();
    return nextAsked(portal.asked, from, 'get_series_info');
}

type SetTimer = (run: () => void, ms?: number, ...rest: unknown[]) => number;

/**
 * The opening's two waits last STRETCHED_MS from now on, until
 * `ownOpeningWaits`: an answer let go after the click then comes within them
 * on a busy machine too (548 ms after the press, seen at two runs at a time).
 * What opens the sheet is then the answer, never the end of a wait.
 */
async function stretchOpeningWaits(page: Page): Promise<void> {
    await page.evaluate(
        ({ waits, stretched }) => {
            const w = window as unknown as {
                setTimeout: SetTimer;
                e2eOwnSetTimeout?: SetTimer;
            };
            const own = w.setTimeout;
            w.e2eOwnSetTimeout = own;
            w.setTimeout = (run, ms, ...rest) =>
                own.call(
                    window,
                    run,
                    waits.includes(ms ?? 0) ? stretched : ms,
                    ...rest
                );
        },
        { waits: [OPENING_WAIT_MS, MERGE_WAIT_MS], stretched: STRETCHED_MS }
    );
}

/** The app's own waits again. */
async function ownOpeningWaits(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as {
            setTimeout: SetTimer;
            e2eOwnSetTimeout?: SetTimer;
        };
        if (w.e2eOwnSetTimeout) w.setTimeout = w.e2eOwnSetTimeout;
    });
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
        expect(row.skeletons, `« ${label} », skeletons`).toBe(0);
        expect(row.episodes, `« ${label} », rows`).toEqual(
            last.episodes.slice(0, row.episodes.length)
        );
    }
    expect(last.episodes[0]).toContain(EPISODE_STORY);
}

/**
 * The series open on `page` is on the disk with its season told by TMDB. The
 * app writes it in the background, just before it shows it: closed at that
 * very moment, it keeps the sheet of before (seen once in 75 runs, two at a
 * time).
 */
async function expectSeasonOnDisk(page: Page): Promise<void> {
    const url = page.url();
    const playlistId = xtreamPlaylistIdFromUrl(url);
    const itemId = /\/series\/[^/?#]+\/(\d+)/.exec(url)?.[1];
    if (!playlistId || !itemId) throw new Error(`No series sheet in ${url}`);
    await expect
        .poll(
            () =>
                page.evaluate(
                    async ({ id, item, story }) => {
                        const kept =
                            await window.electron.dbGetXtreamDetailAnswers?.(
                                id
                            );
                        return (kept ?? []).some(
                            (row) =>
                                row.kind === 'series' &&
                                row.itemId === item &&
                                !!row.merge?.includes(story)
                        );
                    },
                    { id: playlistId, item: itemId, story: EPISODE_STORY }
                ),
            { message: 'the season TMDB told, on the disk', timeout: 10_000 }
        )
        .toBe(true);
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
        REOPENED_WATCH_MS
    );
    const heads = await recordedHeads(page);
    console.log(
        `[C145 d1] « ${title} » reopened: ${heads.length} head(s) ${JSON.stringify(heads)}`
    );
    return heads;
}

test.describe('Aurora: a series rested on, then clicked, opens whole (C156 b); a sheet opened again is drawn whole and stays still (C145 d1)', () => {
    test('the grid stays while the answer asked ahead is on its way, 150 ms at most; a film and a series reopened, or opened before a restart, show TMDB at once, then nothing moves', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(420_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startGatedPortal();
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
                const rating = `★ ${TMDB_SCORE.toFixed(1)}`;

                await test.step('the grid stays while the answer asked ahead is on its way, 150 ms at most; a press alone opens at once', async () => {
                    // 0. A first series opened as usual: the sheet's code is
                    //    loaded, so an opening that does not wait shows at once.
                    {
                        const card = await seriesCard(page, 0);
                        await restOn(card, portal);
                        await card.click();
                        await expect(
                            page.locator('app-content-hero .details__title')
                        ).toBeVisible({ timeout: 20_000 });
                        await page.goBack();
                    }

                    // 1. Rested on, then clicked while its answer is held: the
                    //    grid stays OPENING_WAIT_MS — no head before —, then the
                    //    sheet opens « pending » as before (the route does not
                    //    wait for an answer that does not come), and TMDB's head
                    //    once the answer is let go. Asked once.
                    {
                        const card = await seriesCard(page, 1);
                        portal.hold();
                        const sheet = await restOn(card, portal);
                        await recordHeads(page);
                        await card.click();
                        await page.waitForTimeout(HELD_MS);
                        portal.release();
                        const heads = await watchedHeads(page, 'answer held');
                        expect(heads.length).toBeGreaterThan(0);
                        expect(heads[0].pending).toBe(true);
                        expect(heads[0].at).toBeGreaterThanOrEqual(
                            OPENING_WAIT_MS - 5
                        );
                        expect(heads[0].at).toBeLessThan(HELD_MS);
                        expectWholeAtOnce(heads.slice(-1));
                        expect(await pageAsks(page, sheet)).toBe(1);
                        await page.goBack();
                    }

                    // 2. Hugo's case: rested on, then clicked while its answer is
                    //    on its way, and the answer comes just after the click —
                    //    within the route's wait, stretched so that « within »
                    //    does not hang on the machine. The grid stays, then the
                    //    sheet shows TMDB's head from its first frame: one head.
                    {
                        const card = await seriesCard(page, 2);
                        portal.hold();
                        const sheet = await restOn(card, portal);
                        await recordHeads(page);
                        await stretchOpeningWaits(page);
                        await card.click();
                        portal.release();
                        expectWholeAtOnce(
                            await watchedHeads(
                                page,
                                'answer just after the click'
                            )
                        );
                        await ownOpeningWaits(page);
                        expect(await pageAsks(page, sheet)).toBe(1);
                        await page.goBack();
                    }

                    // 3. Pressed without resting: asked by the press, nothing was
                    //    on its way before it — the sheet opens « pending » as
                    //    before, while the answer is still held.
                    {
                        const card = await seriesCard(page, 3);
                        const box = await card.boundingBox();
                        if (!box) throw new Error('The card has no box');
                        const from = portal.asked.length;
                        portal.hold();
                        await recordHeads(page);
                        await page.mouse.move(
                            box.x + box.width / 2,
                            box.y + box.height / 2
                        );
                        await page.mouse.down();
                        await page.mouse.up();
                        await expect(
                            page.locator(
                                'app-content-hero [data-test-id="hero-pending-description"]'
                            )
                        ).toBeVisible({ timeout: 5_000 });
                        portal.release();
                        const heads = await watchedHeads(page, 'pressed alone');
                        expect(heads[0].pending).toBe(true);
                        expectWholeAtOnce(heads.slice(-1));
                        const sheet = await nextAsked(
                            portal.asked,
                            from,
                            'get_series_info'
                        );
                        expect(await pageAsks(page, sheet)).toBe(1);
                        await page.goBack();
                    }

                    // 4. The keyboard (Hugo, 27 Nov 2026 at 16:16: « 156B A »):
                    //    framed (focus-visible) until asked ahead, then Enter while
                    //    the answer is held — the grid stays OPENING_WAIT_MS, as for
                    //    the button, then « pending », then TMDB's head. Asked once.
                    {
                        const card = await seriesCard(page, 0, 'Noir & Neon');
                        portal.hold();
                        const from = portal.asked.length;
                        // The keyboard first (a modifier alone does not count),
                        // so that focusing the card frames it.
                        await page.keyboard.press('Tab');
                        await card.focus();
                        expect(
                            await card.evaluate((el) =>
                                el.matches(':focus-visible')
                            )
                        ).toBe(true);
                        const sheet = await nextAsked(
                            portal.asked,
                            from,
                            'get_series_info'
                        );
                        await recordHeads(page);
                        await page.keyboard.press('Enter');
                        await page.waitForTimeout(HELD_MS);
                        portal.release();
                        const heads = await watchedHeads(
                            page,
                            'framed, then Enter'
                        );
                        expect(heads.length).toBeGreaterThan(0);
                        expect(heads[0].pending).toBe(true);
                        expect(heads[0].at).toBeGreaterThanOrEqual(
                            OPENING_WAIT_MS - 5
                        );
                        expect(heads[0].at).toBeLessThan(HELD_MS);
                        expectWholeAtOnce(heads.slice(-1));
                        expect(await pageAsks(page, sheet)).toBe(1);
                    }
                });

                // Every sheet below is one the step above never opened.
                await test.step('a film and a series reopened show TMDB at once, then nothing moves', async () => {
                    portal.release();
                    tmdbDelayMs = TMDB_DELAY_MS;
                    for (const tab of ['movies', 'series'] as const) {
                        const title = await openCard(page, tab, 0);
                        const film = tab === 'movies';
                        if (film) await startOpenFilm(page);
                        const heads = await reopenedHeads(page, 0, title, film);
                        expect(heads).toHaveLength(1);
                        expect(heads[0].title).toContain(title);
                        expect(heads[0].description).toContain(
                            overviewOf(title)
                        );
                        expect(heads[0].rating).toBe(rating);
                        expect(heads[0].pending).toBe(false);
                        // C145 d5: a film already started has its bar at once.
                        expect(heads[0].progress).toBe(film);
                        if (tab === 'series')
                            expectRowsStill(await recordedRows(page), title);
                    }
                });

                // The same after a restart: the sheets opened before are kept
                // on disk (`xtream_detail_answers`), read back in the
                // background once the catalog shows, and drawn whole in their
                // first frame — before, each one opened after a restart drew
                // the provider's sheet, then TMDB's. Opened once only before
                // it: a film and a series never reopened.
                await test.step('a film and a series opened before a restart show TMDB at once after it', async () => {
                    const movie = await openCard(page, 'movies', 1);
                    await startOpenFilm(page);
                    const titles = {
                        movies: movie,
                        series: await openCard(page, 'series', 1),
                    };
                    await expectSeasonOnDisk(page);

                    app = await restartElectronApp(app, dataDir);
                    page = app.mainWindow;
                    await page.setViewportSize({ width: 1600, height: 900 });
                    await routeTmdb(page);
                    await openActiveAccount(page);
                    // A person opens a sheet a moment after the catalog shows.
                    // eslint-disable-next-line playwright/no-wait-for-timeout -- the kept answers are read back from the disk in the background: nothing on the page shows it
                    await page.waitForTimeout(1_000);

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
                            .nth(1);
                        await expect(card).toBeVisible({ timeout: 30_000 });
                        await expect
                            .poll(() => cardTitle(card))
                            .toContain(titles[tab]);
                        if (tab === 'movies') await expectCardStarted(card);
                        await recordHeads(page);
                        await card.click();
                        await page.evaluate(
                            (ms) =>
                                new Promise((resolve) =>
                                    setTimeout(resolve, ms)
                                ),
                            REOPENED_WATCH_MS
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
                });
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            portal.release();
            await portal.close();
        }
    });
});
