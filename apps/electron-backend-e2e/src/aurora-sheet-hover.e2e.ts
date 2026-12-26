import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    goToDashboard,
    launchElectronApp,
    openGlobalFavorites,
    openSettings,
    openSettingsSection,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    setSwitch,
    switchUnifiedCollectionContent,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { pageAsks } from './page-asks.helpers';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect » ; 20:42: « on peut aller plus vite »): a card the pointer rests on for
// 0.15 s asks for its sheet before the click, at once when its button goes
// down; the click then draws the sheet whole — the provider's answer with
// TMDB's merge — without asking the provider again. A relay in front of the
// mock answers the details late and without a plot or a rating, so a sheet
// opened cold shows « pending » first, then TMDB's head: two heads where one
// is wanted.
// ---------------------------------------------------------------------------

/** The provider's details, late enough for a click to beat them. */
const PROVIDER_DELAY_MS = 600;
/** Under the ~300 ms an opening waits for TMDB once the provider answered. */
const TMDB_DELAY_MS = 150;
/** How long an opened head is watched, frame by frame. */
const WATCH_MS = 2_000;
const overviewOf = (title: string) => `TMDB overview of ${title}.`;

/** The database's row of one account. */
const ACCOUNT_ROW = 'DB_GET_APP_PLAYLIST';

const DETAIL_ACTIONS = ['get_vod_info', 'get_series_info'] as const;

/**
 * Each request and gesture from the first card rested on, timed, in the
 * report: what a failure needs (the catalogue's own TMDB pass, before, is
 * left out).
 */
let started = 0;
const trace = (what: string): void => {
    if (started) console.log(`[C145 d2] +${Date.now() - started} ms ${what}`);
};

interface CountingPortal {
    readonly origin: string;
    /** Each detail asked so far, as `action:id`, in order. */
    readonly asked: readonly string[];
    /** Each detail's name as the provider answered it, by its `action:id`. */
    readonly titles: ReadonlyMap<string, string>;
    /**
     * A film's `tmdb_id` as the provider answered it, by its `action:id`:
     * its sheet asks TMDB for that id, even when the category's own pass
     * searched its title before and got another one.
     */
    readonly tmdbIds: ReadonlyMap<string, number>;
    close(): Promise<void>;
}

/** How many times `key` was asked in `log`. */
const timesAsked = (log: readonly string[], key: string): number =>
    log.filter((asked) => asked === key).length;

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

/** A film's sheet asks TMDB for the provider's `tmdb_id` first. */
const providerTmdbIds = new Map<number, { title: string; day: string }>();
/** A title is searched without its year: TMDB gives it the provider's. */
const providerDays = new Map<string, string>();

/** A film's list name as Hugo's provider writes it: « FR - Un bon avocat ». */
const frenchListName = (name: unknown): unknown =>
    typeof name === 'string' && !/^FR - /.test(name) ? `FR - ${name}` : name;

/**
 * Hugo's lists, as his provider writes them (H26 4-1, his profile read on
 * 27 Nov 2026): « FR - Un bon avocat (2026) » in « VOD - RÉCEMMENT AJOUTER
 * [FR] ». Each rewrites one row of the list its action answers.
 */
const FRENCH_LIST_ROWS: Readonly<
    Record<string, (row: Record<string, unknown>) => void>
> = {
    get_vod_streams: (film) => {
        film['name'] = frenchListName(film['name']);
    },
    get_vod_categories: (category) => {
        category['category_name'] =
            `VOD - ${String(category['category_name'])} [FR]`;
    },
};

/**
 * H26 4-2: what the details of a film its provider sends almost nothing for
 * lose (« Avengers Endgame Encore (2026) », seen in the exe on 26 Nov 2026):
 * all but the name, year and poster; its `movie_data` stays, as his.
 */
const SPARSE_INFO_DROPPED = [
    'genre',
    'director',
    'actors',
    'cast',
    'country',
    'duration',
    'duration_secs',
    'episode_run_time',
    'age',
    'mpaa_rating',
    'backdrop_path',
    'video',
    'audio',
    'bitrate',
    'youtube_trailer',
] as const;

/**
 * Forwards to the Xtream mock, counting the details and answering them late.
 * `frenchListNames` (H26 4-1): the films' list names, and the detail's
 * `movie_data.name`, wear « FR - » while the detail's `info.name` does not,
 * and the films' categories end on « [FR] » — the shape of Hugo's provider
 * (his 7 films kept, read on 27 Nov 2026). `sparseFilms`: each film's
 * details lose `SPARSE_INFO_DROPPED`.
 */
async function startCountingPortal(
    options: {
        readonly frenchListNames?: boolean;
        readonly sparseFilms?: boolean;
    } = {}
): Promise<CountingPortal> {
    const upstream = new URL(xtreamMockServer);
    const asked: string[] = [];
    const titles = new Map<string, string>();
    const tmdbIds = new Map<string, number>();
    // A silent provider is asked again (askAgainWhileSilent): while one is on
    // its way, the same detail is kept once. `asked` tells what was asked, and
    // when; how many times, the page does (`pageAsks`).
    const onTheWay = new Map<string, number>();
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const action = url.searchParams.get('action') ?? '';
        const detail = (DETAIL_ACTIONS as readonly string[]).includes(action);
        const rewriteRow = options.frenchListNames
            ? FRENCH_LIST_ROWS[action]
            : undefined;
        const renamed = rewriteRow !== undefined;
        const idParam = action === 'get_vod_info' ? 'vod_id' : 'series_id';
        const key = `${action}:${url.searchParams.get(idParam)}`;
        if (detail) {
            const already = onTheWay.get(key) ?? 0;
            onTheWay.set(key, already + 1);
            response.once('close', () =>
                onTheWay.set(key, (onTheWay.get(key) ?? 1) - 1)
            );
            if (!already) asked.push(key);
            trace(`provider ${key}${already ? ' (again)' : ''}`);
        }
        const headers = { ...request.headers, host: upstream.host };
        if (detail || renamed) delete headers['accept-encoding'];
        const forwarded = forwardRequest(
            {
                headers,
                hostname: upstream.hostname,
                method: request.method,
                path: request.url,
                port: upstream.port,
            },
            (answer) => {
                if (rewriteRow) {
                    const chunks: Buffer[] = [];
                    answer.on('data', (chunk: Buffer) => chunks.push(chunk));
                    answer.on('end', () => {
                        const rows = JSON.parse(
                            Buffer.concat(chunks).toString('utf8')
                        );
                        for (const row of Array.isArray(rows) ? rows : []) {
                            rewriteRow(row);
                        }
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        });
                        response.end(JSON.stringify(rows));
                    });
                    return;
                }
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
                    const film = action === 'get_vod_info';
                    const day = String(
                        info.releasedate ?? info.releaseDate ?? ''
                    );
                    if (typeof info.name === 'string') {
                        titles.set(key, info.name);
                    }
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
                    if (film && tmdbId > 0) tmdbIds.set(key, tmdbId);
                    if (film && tmdbId > 0 && typeof info.name === 'string') {
                        providerTmdbIds.set(tmdbId, { title: info.name, day });
                    }
                    if (film && options.frenchListNames && body.movie_data) {
                        body.movie_data.name = frenchListName(
                            body.movie_data.name
                        );
                    }
                    if (film && options.sparseFilms) {
                        for (const key of SPARSE_INFO_DROPPED) delete info[key];
                    }
                    setTimeout(() => {
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        });
                        response.end(JSON.stringify(body));
                    }, PROVIDER_DELAY_MS);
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
        titles,
        tmdbIds,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

/** TMDB's details asked so far, as `movie:id` or `tv:id`, searches left out. */
const tmdbAsked: string[] = [];
/** The title each key of `tmdbAsked` was asked for. */
const tmdbTitles = new Map<string, string>();
/** The keys of `tmdbAsked` TMDB has answered, in order. */
const tmdbAnswered: string[] = [];

/** A title as the app asks TMDB for it: no « FR - », no year, any case. */
const plainTitle = (title: string): string =>
    title
        .replace(/^[A-Z]{2,3}\s*[-|:]\s*/, '')
        .replace(/\s*\(?\d{4}\)?\s*$/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

/**
 * The TMDB detail (`movie:` or `tv:`) asked after `from` for the title the
 * provider gave `sheet` (3R-E2E-AURORA-SHEET-HOVER-INSTABLE-F4): under load,
 * the category's own TMDB pass still asks for its neighbours while a card is
 * rested on, and the first `movie:` after the hover was one of them (G1's
 * passage, 17 Dec 2026: a neighbour at +137 ms, « Black Harbor » at +841 ms)
 * — the click then beat TMDB's answer for the card, whose sheet showed
 * « pending » first. A film the provider gives a `tmdb_id` is asked by that
 * id: its title may have been searched by the category's pass before, under
 * another id (« Black Harbor » found as 993001, its sheet asking 62000 —
 * sheet-hover's race made certain, 18 Dec 2026 at 00:41).
 */
async function nextTmdbOf(
    portal: CountingPortal,
    sheet: string,
    from: number,
    show: 'movie:' | 'tv:'
): Promise<string> {
    const find = () => {
        // The provider's answer first: its name and its `tmdb_id` are kept
        // together, so the id is known (or known absent) once the name is.
        const title = portal.titles.get(sheet);
        if (title === undefined) return '';
        const id = show === 'movie:' ? portal.tmdbIds.get(sheet) : undefined;
        if (id !== undefined) {
            const key = `${show}${id}`;
            return tmdbAsked.slice(from).includes(key) ? key : '';
        }
        return (
            tmdbAsked
                .slice(from)
                .find(
                    (key) =>
                        key.startsWith(show) &&
                        plainTitle(tmdbTitles.get(key) ?? '') ===
                            plainTitle(title)
                ) ?? ''
        );
    };
    await expect.poll(find, { timeout: 5_000 }).not.toBe('');
    return find();
}

/**
 * Until TMDB has answered every ask of each key (an answer the Node side may
 * send late under load), then the time the app takes to keep its merge.
 */
async function tmdbAnswers(page: Page, ...keys: string[]): Promise<void> {
    await expect
        .poll(
            () =>
                keys.every(
                    (key) =>
                        timesAsked(tmdbAnswered, key) >=
                        timesAsked(tmdbAsked, key)
                ),
            { timeout: 5_000 }
        )
        .toBe(true);
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the merge is kept in memory while the card is rested on: nothing on the page shows it
    await page.waitForTimeout(400);
}

/**
 * TMDB finds every title searched; its details come TMDB_DELAY_MS late.
 * `findsNothing` (H26 4-2): TMDB knows none of them, as « Avengers Endgame
 * Encore (2026) » in Hugo's profile (its 4 lookups kept empty, read on 27 Nov
 * 2026).
 */
async function routeTmdb(page: Page, findsNothing = false): Promise<void> {
    const found = new Map<number, { title: string; day: string }>();
    const ids = new Map<string, number>();
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const url = new URL(route.request().url());
        if (findsNothing) {
            trace(`TMDB asked ${url.pathname}: nothing`);
            await new Promise((resolve) => setTimeout(resolve, TMDB_DELAY_MS));
            return /\/search\//.test(url.pathname)
                ? route.fulfill({
                      json: { page: 1, total_pages: 0, results: [] },
                  })
                : route.fulfill({ status: 404, json: { status_code: 34 } });
        }
        if (!/\/movie\/\d+$/.test(url.pathname)) {
            trace(
                `TMDB asked ${url.pathname} ${url.searchParams.get('query') ?? ''}`
            );
        }
        const tv = url.pathname.endsWith('/search/tv');
        if (tv || url.pathname.endsWith('/search/movie')) {
            const kind = tv ? 'tv' : 'movie';
            const title = url.searchParams.get('query') ?? '';
            const key = `${kind}:${title.toLowerCase()}`;
            const id = ids.get(key) ?? 993_001 + ids.size;
            ids.set(key, id);
            const year =
                url.searchParams.get('year') ??
                url.searchParams.get('first_air_date_year');
            const day = year
                ? `${year}-01-01`
                : (providerDays.get(`${kind}:${title}`) ?? '');
            found.set(id, { title, day });
            const hit = tv
                ? { id, name: title, original_name: title, first_air_date: day }
                : { id, title, original_title: title, release_date: day };
            return route.fulfill({
                json: { page: 1, total_pages: 1, results: [hit] },
            });
        }
        // A series' sheet shows a season's episodes, named by TMDB.
        const season = url.pathname.match(/\/tv\/(\d+)\/season\/(\d+)$/);
        const show = season ? found.get(Number(season[1])) : undefined;
        if (season && show) {
            await new Promise((resolve) => setTimeout(resolve, TMDB_DELAY_MS));
            const number = Number(season[2]);
            return route.fulfill({
                json: {
                    id: Number(season[1]) * 100 + number,
                    season_number: number,
                    name: `Season ${number}`,
                    overview: `TMDB season ${number} of ${show.title}.`,
                    episodes: Array.from({ length: 10 }, (_, index) => ({
                        episode_number: index + 1,
                        season_number: number,
                        name: `TMDB chapter ${number}.${index + 1}`,
                        overview: `TMDB story ${number}.${index + 1}.`,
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
        const { title, day } = hit;
        // The sheet's merge asks the details with their appended parts; a
        // bare call (no append_to_response: the next episode's line, idea 9)
        // is another one, kept apart.
        const bare = url.searchParams.has('append_to_response') ? '' : 'bare:';
        const asked = `${bare}${match[1]}:${id}`;
        tmdbAsked.push(asked);
        tmdbTitles.set(asked, title);
        trace(`TMDB ${url.pathname}${url.search.replace(/api_key=[^&]*/, '')}`);
        await new Promise((resolve) => setTimeout(resolve, TMDB_DELAY_MS));
        const common = {
            id,
            overview: overviewOf(title),
            genres: [],
            vote_average: 6.6,
            vote_count: 240,
            credits: { cast: [], crew: [] },
            // What the real client always asks (tmdb-api-client.ts): without
            // it, a kept answer is « legacy » and asked again
            // (tmdb-metadata-client.ts:250-262).
            textless_backdrop_path: null,
        };
        await route.fulfill({
            json:
                match[1] === 'tv'
                    ? {
                          ...common,
                          name: title,
                          original_name: title,
                          first_air_date: day,
                          number_of_seasons: 1,
                          content_ratings: { results: [] },
                      }
                    : {
                          ...common,
                          title,
                          original_title: title,
                          release_date: day,
                          release_dates: { results: [] },
                      },
        });
        tmdbAnswered.push(asked);
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
}

interface Head {
    readonly title: string;
    readonly description: string;
    readonly pending: boolean;
    /** The language chip in front of the chips (« FR »), or ''. */
    readonly language: string;
    /** H26 4-R9: the resume bar under the title; a late one pushes the column up. */
    readonly progress: boolean;
    /** `whole` heads (H26 4-2): every chip, in order (« FR · .mp4 »). */
    readonly chips?: string;
    /** `whole` heads: the title's top, in px — a title that slides moves it. */
    readonly y?: number;
    /** Ms from the pointer going down to the frame that showed this head. */
    at?: number;
}

/**
 * From now on, keeps each distinct head the sheet shows, frame by frame, and
 * when it showed. `whole` (H26 4-2) weighs the chips and the title's place
 * too: what a late catalog row changes.
 */
async function recordHeads(page: Page, whole = false): Promise<void> {
    await page.evaluate((whole) => {
        const w = window as unknown as {
            e2eHeads: string[];
            e2eHeadsAt: number[];
            e2ePressedAt: number;
            e2eRecording: boolean;
            e2eGreyFrames: number;
        };
        w.e2eGreyFrames = 0;
        w.e2eHeads = [];
        w.e2eHeadsAt = [];
        w.e2ePressedAt = 0;
        w.e2eRecording = true;
        document.addEventListener(
            'pointerdown',
            () => (w.e2ePressedAt = performance.now()),
            { capture: true, once: true }
        );
        const text = (hero: ParentNode, selector: string) =>
            (hero.querySelector(selector)?.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
        const tick = () => {
            if (!w.e2eRecording) return;
            if (document.querySelector('[data-test-id="hero-skeleton"]')) {
                w.e2eGreyFrames += 1;
            }
            const hero = document.querySelector('app-content-hero');
            const title = hero?.querySelector('.details__title');
            const head = hero
                ? JSON.stringify({
                      title: text(hero, '.details__title'),
                      description: text(hero, '.details__description'),
                      pending:
                          hero.querySelector(
                              '[data-test-id="hero-pending-description"]'
                          ) !== null,
                      // H26 4-1: a chip that lands late moves the head too.
                      language: text(
                          document,
                          '[data-test-id="detail-language"]'
                      ),
                      progress:
                          hero.querySelector(
                              '[data-test-id="detail-progress"]'
                          ) !== null,
                      ...(whole
                          ? {
                                chips: [
                                    ...document.querySelectorAll(
                                        'app-meta-chip'
                                    ),
                                ]
                                    .map((chip) =>
                                        (chip.textContent ?? '')
                                            .replace(/\s+/g, ' ')
                                            .trim()
                                    )
                                    .join(' · '),
                                y: title
                                    ? Math.round(
                                          title.getBoundingClientRect().top
                                      )
                                    : -1,
                            }
                          : {}),
                  })
                : '';
            if (w.e2eHeads[w.e2eHeads.length - 1] !== head) {
                w.e2eHeads.push(head);
                w.e2eHeadsAt.push(performance.now());
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }, whole);
}

/** Watches the opened sheet WATCH_MS; the heads that showed a title, in order. */
async function watchedHeads(page: Page, label: string): Promise<Head[]> {
    await page.evaluate(
        (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        WATCH_MS
    );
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
    const shown = heads
        .map((head, index) =>
            head
                ? {
                      ...(JSON.parse(head) as Head),
                      ...(pressedAt
                          ? { at: Math.round(at[index] - pressedAt) }
                          : {}),
                  }
                : null
        )
        .filter((head): head is Head => head !== null && head.title !== '');
    console.log(
        `[C145 d2] ${label}: ${shown.length} head(s) ${JSON.stringify(shown)}`
    );
    return shown;
}

/** The frames since `recordHeads` that showed a grey sheet. */
function greyFrames(page: Page): Promise<number> {
    return page.evaluate(
        () => (window as unknown as { e2eGreyFrames: number }).e2eGreyFrames
    );
}

/** One head, TMDB's, from its first frame: nothing pending, nothing moved. */
function expectWholeAtOnce(heads: readonly Head[]): void {
    expect(heads).toHaveLength(1);
    expect(heads[0].pending).toBe(false);
    expect(heads[0].description).toMatch(/TMDB overview of .+\./);
}

/** The card at `rank` in the tab's first category, on screen. */
async function categoryCard(
    page: Page,
    tab: 'movies' | 'series',
    rank: number
): Promise<Locator> {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').nth(rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    // The category's cards can still land under the pointer: let them settle.
    await page.waitForTimeout(500);
    return card;
}

test.describe('Aurora: a card rested on or pressed has its sheet ready (C145 d2)', () => {
    test('rested on, pressed, or a channel: one request, one head, or none', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startCountingPortal();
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
                // The pointer stays where the dialog's button was: a card
                // the opening space lands under it is rested on, and asked
                // ahead (« House of Tides », the card pressed in 2, asked
                // before any hover: 3R-E2E-SHEET-HOVER-ROUGE-MASTER-F4, the
                // 5's diag of 12 Dec 2026, 18:53). Off the grid, only this
                // test's own hovers and presses ask.
                await page.mouse.move(1, 1);
                await waitForXtreamWorkspaceReady(page);

                // 1. Rested on, then clicked: the provider and TMDB were
                //    asked while resting; the click asks neither again for
                //    that title and draws TMDB's head at once. (A similar
                //    title that the sheet brings under the still pointer may
                //    be asked ahead too: it is another title.)
                for (const [tab, action, show] of [
                    ['movies', 'get_vod_info', 'movie:'],
                    ['series', 'get_series_info', 'tv:'],
                ] as const) {
                    const card = await categoryCard(page, tab, 0);
                    const from = portal.asked.length;
                    const tmdbFrom = tmdbAsked.length;
                    started ||= Date.now();
                    trace(`${tab}: hover`);
                    await card.hover();
                    const sheet = await nextAsked(portal.asked, from, action);
                    const tmdb = await nextTmdbOf(
                        portal,
                        sheet,
                        tmdbFrom,
                        show
                    );
                    // A series' next episode is asked while resting too.
                    const airing = `bare:${tmdb}`;
                    await nextAsked(
                        tmdbAsked,
                        tmdbFrom,
                        tab === 'series' ? airing : tmdb
                    );
                    // TMDB answers, and its merge is kept: asked once.
                    await tmdbAnswers(
                        page,
                        ...(tab === 'series' ? [tmdb, airing] : [tmdb])
                    );
                    expect(timesAsked(tmdbAsked.slice(tmdbFrom), tmdb)).toBe(1);
                    await recordHeads(page);
                    trace(`${tab}: click`);
                    await card.click();
                    expectWholeAtOnce(
                        await watchedHeads(page, `${tab} rested on`)
                    );
                    // Neither the provider nor TMDB is asked again.
                    expect(await pageAsks(page, sheet)).toBe(1);
                    expect(timesAsked(tmdbAsked.slice(tmdbFrom), tmdb)).toBe(1);
                    expect(timesAsked(tmdbAsked.slice(tmdbFrom), airing)).toBe(
                        tab === 'series' ? 1 : 0
                    );
                    await page.goBack();
                }

                // 2. Pressed: the provider is asked before the button is
                //    released, and the click, while that answer is on its
                //    way, waits for it instead of asking again. The provider
                //    takes longer here (600 ms) than a press: the sheet opens
                //    « pending », as a first opening does, then shows TMDB's
                //    head — sooner by the press, and no head in between.
                {
                    const card = await categoryCard(page, 'movies', 1);
                    const from = portal.asked.length;
                    const tmdbFrom = tmdbAsked.length;
                    const box = await card.boundingBox();
                    if (!box) throw new Error('The card has no box');
                    await recordHeads(page);
                    await page.mouse.move(
                        box.x + box.width / 2,
                        box.y + box.height / 2
                    );
                    trace('film: press');
                    await page.mouse.down();
                    const sheet = await nextAsked(
                        portal.asked,
                        from,
                        'get_vod_info'
                    );
                    trace('film: release');
                    await page.mouse.up();
                    const heads = await watchedHeads(page, 'film pressed');
                    expect(heads.length).toBeGreaterThan(0);
                    expect(heads.length).toBeLessThanOrEqual(2);
                    expectWholeAtOnce(heads.slice(-1));
                    expect(
                        heads.slice(0, -1).every((head) => head.pending)
                    ).toBe(true);
                    // The opening waited for the press's TMDB answer.
                    const tmdb = await nextTmdbOf(
                        portal,
                        sheet,
                        tmdbFrom,
                        'movie:'
                    );
                    expect(timesAsked(tmdbAsked.slice(tmdbFrom), tmdb)).toBe(1);
                    expect(await pageAsks(page, sheet)).toBe(1);
                    await page.goBack();
                }

                // 3. A channel rested on asks for no film or series sheet.
                {
                    await page.getByTestId('bar-tab-live').click();
                    await expect(page).toHaveURL(/\/live(\?|$)/);
                    const tile = page
                        .locator('app-grid-list.live-all-items-grid mat-card')
                        .first();
                    await expect(tile).toBeVisible({ timeout: 30_000 });
                    const from = portal.asked.length;
                    await tile.hover();
                    await page.waitForTimeout(1_000);
                    expect(portal.asked.slice(from)).toEqual([]);
                }
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });

    // Outside the Xtream catalogue too: a home page card (« Nouveautés »), a
    // search result, a global favourite — before, nothing there asked a sheet
    // ahead, and a title first met there opened « pending », then TMDB's head.
    // The search is the account's, reached from the bar's field (R3, Hugo,
    // 29 Nov 2026 at 20:15: the global search left « ⋯ »); its results are
    // the same cards.
    test('a home page, account search or global favourite card rested on: one request, before the click, and one head', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startCountingPortal();
        try {
            const app = await launchElectronWithChannelHolds(dataDir, [
                ACCOUNT_ROW,
            ]);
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
                await goToDashboard(page);

                const rail = page.getByTestId(
                    'dashboard-xtream-recently-added-rail'
                );
                const card = rail.locator('.rail__card-link').nth(1);
                await expect(card).toBeVisible({ timeout: 30_000 });
                await page.mouse.move(1, 1);
                await page.waitForTimeout(500);
                const from = portal.asked.length;
                const tmdbFrom = tmdbAsked.length;
                started ||= Date.now();
                trace('home: hover');
                await card.hover();
                const sheet = await nextAsked(
                    portal.asked,
                    from,
                    'get_vod_info'
                );
                const tmdb = await nextTmdbOf(
                    portal,
                    sheet,
                    tmdbFrom,
                    'movie:'
                );
                await tmdbAnswers(page, tmdb);
                // Still on the home page: asked from there, before any click.
                await expect(page).toHaveURL(/\/workspace\/dashboard/);
                await expect.poll(() => pageAsks(page, sheet)).toBe(1);
                expect(timesAsked(tmdbAsked.slice(tmdbFrom), tmdb)).toBe(1);

                await recordHeads(page);
                trace('home: click');
                await card.click();
                await expect(page).toHaveURL(/\/workspace\/xtreams\/.+\/vod\//);
                expectWholeAtOnce(await watchedHeads(page, 'home rested on'));
                expect(await pageAsks(page, sheet)).toBe(1);
                expect(timesAsked(tmdbAsked.slice(tmdbFrom), tmdb)).toBe(1);

                // The account's search and the global favourites: two films
                // never shown yet, one of them made a favourite.
                const playlistId = xtreamPlaylistIdFromUrl(page.url());
                if (!playlistId) throw new Error('No Xtream playlist route');
                // Not the home card's film: its sheet is already kept.
                const homeId = /\/vod\/[^/]+\/([^/?#]+)/.exec(page.url())?.[1];
                const [searched, saved] = await page.evaluate(
                    async ({ id, homeId }) => {
                        const films = await window.electron.dbGetContent(
                            id,
                            'movie'
                        );
                        const plain = films.filter(
                            (film) =>
                                String(film.xtream_id) !== homeId &&
                                !/^[A-Z]{2,3}\s*[-|:]/.test(
                                    String(film.title)
                                ) &&
                                String(film.title).trim().length > 3
                        );
                        const chosen = plain.slice(-2);
                        if (chosen.length < 2) {
                            throw new Error('Two films needed');
                        }
                        await window.electron.dbAddFavorite(chosen[1].id, id);
                        return chosen.map((film) => String(film.title).trim());
                    },
                    { id: playlistId, homeId }
                );
                const exactly = (name: string) =>
                    new RegExp(
                        `^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
                        'u'
                    );
                const restOn = async (
                    target: Locator,
                    label: string,
                    stays: RegExp,
                    beforeClick?: () => Promise<void>
                ) => {
                    await expect(target).toBeVisible({ timeout: 30_000 });
                    await page.mouse.move(1, 1);
                    await page.waitForTimeout(500);
                    const asked = portal.asked.length;
                    const tmdbFrom = tmdbAsked.length;
                    trace(`${label}: hover`);
                    await target.hover();
                    const key = await nextAsked(
                        portal.asked,
                        asked,
                        'get_vod_info'
                    );
                    // This card's TMDB answer, not a fixed wait: under load
                    // its ask leaves 0.6 to 0.8 s after the hover, and the
                    // click beat its answer once in 100 (the essai of
                    // 18 Dec 2026 at 01:49, « Square City Sonata » pending).
                    const tmdb = await nextTmdbOf(
                        portal,
                        key,
                        tmdbFrom,
                        'movie:'
                    );
                    await tmdbAnswers(page, tmdb);
                    await expect(page).toHaveURL(stays);
                    await beforeClick?.();
                    await recordHeads(page);
                    trace(`${label}: click`);
                    await target.click();
                    const heads = await watchedHeads(page, label);
                    await page.screenshot({
                        path: testInfo.outputPath(
                            `${label.split(' ')[0]}-sheet.png`
                        ),
                    });
                    expect(await greyFrames(page), label).toBe(0);
                    expectWholeAtOnce(heads);
                    expect(await pageAsks(page, key)).toBe(1);
                };

                // From the home card's sheet, the bar looks through the
                // whole account: Enter opens its search with the term.
                await fillWorkspaceSearch(page, searched, { submit: true });
                await expect(page).toHaveURL(
                    /\/workspace\/xtreams\/[^/]+\/search\?/
                );
                await restOn(
                    page
                        .locator(
                            'app-search-results .results-grid app-content-card'
                        )
                        .filter({
                            has: page.locator('h3', {
                                hasText: exactly(searched),
                            }),
                        })
                        .first(),
                    'search rested on',
                    /\/workspace\/xtreams\/[^/]+\/search/
                );

                // 5-HISTORIQUE-FAVORIS-FICHE-GRISE-F3: this sheet waited
                // for its account's row, grey 40 to 50 ms. The row is held
                // back here: the sheet is whole without it, and no frame is
                // grey. History opens its titles the same way.
                await openGlobalFavorites(page);
                await switchUnifiedCollectionContent(page, 'Movies');
                let row!: Awaited<ReturnType<typeof holdIpcChannel>>;
                await restOn(
                    page
                        .locator('app-content-card')
                        .filter({
                            has: page.locator('h3', {
                                hasText: exactly(saved),
                            }),
                        })
                        .first(),
                    'favourite rested on',
                    /\/workspace\/global-favorites/,
                    async () => {
                        row = await holdIpcChannel(app, ACCOUNT_ROW);
                    }
                );
                await row.waitUntilHeld();
                await row.release();
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });

    // The first sheet, then the same film started: each on the home page an
    // app just started shows, its card rested on 2 s, then clicked.
    test('the home page after a start: its first sheet has its « FR » chip, a started film its resume bar, both from the first frame', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startCountingPortal({ frenchListNames: true });
        try {
            let app = await launchElectronApp(dataDir);
            /** Starts the app again on its home page; its first new film. */
            const firstCardAfterStart = async () => {
                app = await restartElectronApp(app, dataDir);
                const page = app.mainWindow;
                await page.setViewportSize({ width: 1600, height: 900 });
                await expect(page).toHaveURL(/\/workspace\/dashboard$/, {
                    timeout: 30_000,
                });
                const card = page
                    .getByTestId('dashboard-xtream-recently-added-rail')
                    .locator('.rail__card-link')
                    .first();
                await expect(card).toBeVisible({ timeout: 30_000 });
                await page.mouse.move(1, 1);
                await page.waitForTimeout(500);
                return { page, card };
            };
            try {
                await app.mainWindow.setViewportSize({
                    width: 1600,
                    height: 900,
                });
                await addXtreamPortal(app.mainWindow, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                await waitForXtreamWorkspaceReady(app.mainWindow);
                // The home page as the last view, whatever the start shows.
                await goToDashboard(app.mainWindow);

                // H26 4-1 (Hugo, 26 Nov 2026 at 23:48; the home page's first
                // sheet, « Un bon avocat », rested on 2 s, then opened): the
                // app has just started and read nothing of the Xtream
                // workspace. His provider names the detail without the list's
                // « FR - »: the chip waited for the category, and came 357 ms
                // after the sheet.
                const vodId =
                    await test.step('the first sheet: its « FR » chip', async () => {
                        const { page, card } = await firstCardAfterStart();
                        const from = portal.asked.length;
                        started ||= Date.now();
                        trace('home, first sheet: hover');
                        await card.hover();
                        await nextAsked(portal.asked, from, 'get_vod_info');
                        // Hugo's rest: 2 s on the card.
                        await page.waitForTimeout(2_000);
                        await recordHeads(page);
                        trace('home, first sheet: click');
                        await card.click();
                        await expect(page).toHaveURL(
                            /\/workspace\/xtreams\/.+\/vod\//
                        );
                        const heads = await watchedHeads(
                            page,
                            'home, first sheet'
                        );
                        expect(heads.length).toBeGreaterThan(0);
                        // Every head the sheet showed wears « FR », its first
                        // one too.
                        expect(heads.map((head) => head.language)).toEqual(
                            heads.map(() => 'FR')
                        );

                        // Left at 20 of its 90 minutes, as a player would have
                        // saved it.
                        const url = page.url();
                        const playlistId = xtreamPlaylistIdFromUrl(url);
                        const vod = Number(
                            /\/vod\/[^/?#]+\/(\d+)/.exec(url)?.[1]
                        );
                        if (!playlistId || !vod) {
                            throw new Error(`No film in ${url}`);
                        }
                        await page.evaluate(
                            ({ id, vod }) =>
                                window.electron.dbSavePlaybackPosition(id, {
                                    contentXtreamId: vod,
                                    contentType: 'vod',
                                    positionSeconds: 1_200,
                                    durationSeconds: 5_400,
                                }),
                            { id: playlistId, vod }
                        );
                        await goToDashboard(page);
                        return vod;
                    });

                // H26 4-R9 (window 1, 27 Nov 2026 at 11:47, the exe of 11:08:
                // « Un bon avocat », started, rested on 2 s from the home
                // page, then opened): the catalog's positions are not read for
                // its playlist there, so the sheet drew without its resume
                // bar, which came a frame later (56 ms against 39) and pushed
                // the text column up about 26 px. Its hover reads the film's
                // position now: the bar is in its first frame.
                await test.step('the same film, started: its resume bar', async () => {
                    const { page, card } = await firstCardAfterStart();
                    trace('home, started film: hover');
                    await card.hover();
                    // Hugo's rest: 2 s on the card.
                    await page.waitForTimeout(2_000);
                    await recordHeads(page);
                    trace('home, started film: click');
                    await card.click();
                    await expect(page).toHaveURL(
                        new RegExp(`/workspace/xtreams/.+/vod/[^/]+/${vodId}`)
                    );
                    const heads = await watchedHeads(
                        page,
                        'home, started film'
                    );
                    expect(heads.length).toBeGreaterThan(0);
                    // Every head the sheet showed has its bar, its first one
                    // too.
                    expect(heads.map((head) => head.progress)).toEqual(
                        heads.map(() => true)
                    );
                });
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });

    // H26 4-2 (Hugo, 26 Nov 2026 at 23:48; seen by the 1st window in the exe
    // at 09:24, `cases-final-home/home-1-2000.txt`): a film its provider sends
    // almost nothing for, and TMDB knows nothing of, opened from the home page
    // after a hover of 2 s. Its press planned TMDB's pass again (nothing was
    // kept to draw), and its opening waited for it behind the list's head:
    // grey lines, then the sheet 33 to 103 ms later, its title gliding ~100 px
    // (traced on 27 Nov 2026, `notes/fenetre-4-travail/h26/e2e-4-2-trace2.txt`).
    // Now: one head from its first frame, nothing grey, the title still but
    // for the head's own 6 px entry (`content-hero.component.scss:683`). After
    // a start, and after Films (its catalog in memory: the list's head).
    test('a film its provider sends almost nothing for and TMDB knows nothing of, from the home page: one whole draw', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startCountingPortal({ sparseFilms: true });
        try {
            let app = await launchElectronApp(dataDir);
            try {
                await app.mainWindow.setViewportSize({
                    width: 1600,
                    height: 900,
                });
                await routeTmdb(app.mainWindow, true);
                await openSettings(app.mainWindow);
                await openSettingsSection(app.mainWindow, 'tmdb');
                await setSwitch(
                    app.mainWindow
                        .getByTestId('tmdb-enabled')
                        .getByRole('switch'),
                    true
                );
                await app.mainWindow
                    .getByTestId('tmdb-api-key')
                    .fill('fictional-e2e-key');
                await saveSettings(app.mainWindow);
                await goToDashboard(app.mainWindow);
                await addXtreamPortal(app.mainWindow, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                await waitForXtreamWorkspaceReady(app.mainWindow);
                await goToDashboard(app.mainWindow);

                const openFromHome = async (
                    rank: number,
                    label: string,
                    filmsFirst = false
                ) => {
                    app = await restartElectronApp(app, dataDir);
                    const page = app.mainWindow;
                    await routeTmdb(page, true);
                    await page.setViewportSize({ width: 1600, height: 900 });
                    await expect(page).toHaveURL(/\/workspace\/dashboard$/, {
                        timeout: 30_000,
                    });
                    if (filmsFirst) {
                        await categoryCard(page, 'movies', 0);
                        await goToDashboard(page);
                    }
                    const card = page
                        .getByTestId('dashboard-xtream-recently-added-rail')
                        .locator('.rail__card-link')
                        .nth(rank);
                    await expect(card).toBeVisible({ timeout: 30_000 });
                    await page.mouse.move(1, 1);
                    await page.waitForTimeout(500);
                    const from = portal.asked.length;
                    started ||= Date.now();
                    trace(`${label}: hover`);
                    await card.hover();
                    await nextAsked(portal.asked, from, 'get_vod_info');
                    await page.waitForTimeout(2_000);
                    await recordHeads(page, true);
                    trace(`${label}: click`);
                    await card.click();
                    await expect(page).toHaveURL(
                        /\/workspace\/xtreams\/.+\/vod\//
                    );
                    const heads = await watchedHeads(page, label);
                    return heads;
                };

                const cold = await openFromHome(0, 'sparse, home cold');
                const warm = await openFromHome(1, 'sparse, after Films', true);
                for (const [label, heads] of [
                    ['home cold', cold],
                    ['after Films', warm],
                ] as const) {
                    // The measure (H26 4-2, before and after): the first
                    // frame with the sheet's last content, nothing grey; the
                    // last frame that changed anything (its title still).
                    const content = (head: Head) =>
                        JSON.stringify([
                            head.title,
                            head.description,
                            head.language,
                            head.chips,
                        ]);
                    const last = heads[heads.length - 1];
                    const whole = heads.find(
                        (head) =>
                            !head.pending && content(head) === content(last)
                    );
                    console.log(
                        `[H26 4-2] ${label}: press → whole ${whole?.at ?? '?'} ms, still ${last?.at ?? '?'} ms`
                    );
                    expect(heads.length, label).toBeGreaterThan(0);
                    expect(
                        heads.filter((head) => head.pending),
                        label
                    ).toEqual([]);
                    expect(
                        [...new Set(heads.map(content))],
                        label
                    ).toHaveLength(1);
                    const ys = heads.map((head) => head.y ?? -1);
                    expect(
                        Math.max(...ys) - Math.min(...ys),
                        label
                    ).toBeLessThanOrEqual(7);
                }
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
