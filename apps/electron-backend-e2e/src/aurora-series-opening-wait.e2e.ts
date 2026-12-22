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
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »; his case:
// « Films, puis Séries › garde la souris 1 s sur un titre jamais ouvert, puis
// clique-le » → the whole sheet at once). A series card rested on asks for its
// sheet ahead; clicked while that answer is still on its way, the grid stays
// on screen until the sheet can be drawn whole, 150 ms at most
// (`serial-opening-wait.resolver.ts`), instead of opening « pending » and then
// changing its head. A relay in front of the mock holds the series' details
// until the test lets them go: no fixed delay decides what is « on its way ».
// ---------------------------------------------------------------------------

/** What the route waits for at most (`XTREAM_SERIES_OPENING_WAIT_MS`). */
const OPENING_WAIT_MS = 150;
/** How long a held answer stays held: far past the route's wait. */
const HELD_MS = 1_200;
/** How long an opened head is watched, frame by frame. */
const WATCH_MS = 2_000;
const overviewOf = (title: string) => `TMDB overview of ${title}.`;

/**
 * Each series' first day, as its provider gives it: TMDB's hit carries it, as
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
 * Forwards to the Xtream mock; a series' details lose their plot and rating
 * (the sheet's head is then TMDB's, told apart from « pending »), and wait,
 * while held, for `release()`.
 */
async function startGatedPortal(): Promise<GatedPortal> {
    const upstream = new URL(xtreamMockServer);
    const asked: string[] = [];
    let holding = false;
    let held: (() => void)[] = [];
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const detail = url.searchParams.get('action') === 'get_series_info';
        if (detail) {
            asked.push(`get_series_info:${url.searchParams.get('series_id')}`);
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
                        providerDays.set(info.name, day);
                    }
                    delete info.plot;
                    delete info.description;
                    delete info.rating_imdb;
                    delete info.rating_kinopoisk;
                    info.rating = '';
                    info.rating_5based = 0;
                    const send = () => {
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        });
                        response.end(JSON.stringify(body));
                    };
                    if (holding) held.push(send);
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

/** TMDB's series details asked so far (`tv:id`), searches left out. */
const tmdbAsked: string[] = [];

/** TMDB finds every series searched and answers at once. */
async function routeTmdb(page: Page): Promise<void> {
    const found = new Map<number, { title: string; day: string }>();
    const ids = new Map<string, number>();
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const url = new URL(route.request().url());
        const tv = url.pathname.endsWith('/search/tv');
        if (tv || url.pathname.endsWith('/search/movie')) {
            const title = url.searchParams.get('query') ?? '';
            const key = `${tv ? 'tv' : 'movie'}:${title.toLowerCase()}`;
            const id = ids.get(key) ?? 994_001 + ids.size;
            ids.set(key, id);
            const year =
                url.searchParams.get('year') ??
                url.searchParams.get('first_air_date_year');
            const day = year
                ? `${year}-01-01`
                : (providerDays.get(title) ?? '');
            found.set(id, { title, day });
            const hit = tv
                ? { id, name: title, original_name: title, first_air_date: day }
                : { id, title, original_title: title, release_date: day };
            return route.fulfill({
                json: { page: 1, total_pages: 1, results: [hit] },
            });
        }
        const season = url.pathname.match(/\/tv\/(\d+)\/season\/(\d+)$/);
        const show = season ? found.get(Number(season[1])) : undefined;
        if (season && show) {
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
        const hit = found.get(id);
        if (!match || !hit) {
            return route.fulfill({ status: 404, json: { status_code: 34 } });
        }
        const { title, day } = hit;
        if (url.searchParams.has('append_to_response')) {
            tmdbAsked.push(`${match[1]}:${id}`);
        }
        const common = {
            id,
            overview: overviewOf(title),
            genres: [],
            vote_average: 6.6,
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
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
}

interface Head {
    readonly title: string;
    readonly description: string;
    readonly pending: boolean;
    /** Ms from the pointer going down to the frame that showed this head. */
    readonly at: number;
}

/** From now on, keeps each distinct head the sheet shows, frame by frame. */
async function recordHeads(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as {
            e2eHeads: string[];
            e2eHeadsAt: number[];
            e2ePressedAt: number;
            e2eRecording: boolean;
        };
        w.e2eHeads = [];
        w.e2eHeadsAt = [];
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
        const text = (hero: ParentNode, selector: string) =>
            (hero.querySelector(selector)?.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
        const tick = () => {
            if (!w.e2eRecording) return;
            const hero = document.querySelector('app-content-hero');
            const head = hero
                ? JSON.stringify({
                      title: text(hero, '.details__title'),
                      description: text(hero, '.details__description'),
                      pending:
                          hero.querySelector(
                              '[data-test-id="hero-pending-description"]'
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

/** Watches the opened sheet WATCH_MS; the heads that showed a title, in order. */
async function watchedHeads(page: Page, label: string): Promise<Head[]> {
    await page.waitForTimeout(WATCH_MS);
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
                      ...(JSON.parse(head) as Omit<Head, 'at'>),
                      at: Math.round(at[index] - pressedAt),
                  }
                : null
        )
        .filter((head): head is Head => head !== null && head.title !== '');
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

/** Rests the pointer on `card` until its details are asked ahead. */
async function restOn(
    card: Locator,
    portal: GatedPortal
): Promise<{ from: number; sheet: string }> {
    const from = portal.asked.length;
    await card.hover();
    const sheet = await nextAsked(portal.asked, from, 'get_series_info');
    return { from, sheet };
}

const timesAsked = (log: readonly string[], key: string): number =>
    log.filter((asked) => asked === key).length;

test.describe('Aurora: a series rested on, then clicked, opens whole (C156 b)', () => {
    test('the grid stays while the answer asked ahead is on its way, 150 ms at most; a press alone opens at once', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startGatedPortal();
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
                    const { from, sheet } = await restOn(card, portal);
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
                    expect(timesAsked(portal.asked.slice(from), sheet)).toBe(1);
                    await page.goBack();
                }

                // 2. Hugo's case: rested on, then clicked while its answer is
                //    on its way, and the answer comes just after the click —
                //    within the route's wait. The grid stays, then the sheet
                //    shows TMDB's head from its first frame: one head.
                {
                    const card = await seriesCard(page, 2);
                    portal.hold();
                    const { from, sheet } = await restOn(card, portal);
                    await recordHeads(page);
                    await card.click();
                    portal.release();
                    expectWholeAtOnce(
                        await watchedHeads(page, 'answer just after the click')
                    );
                    expect(timesAsked(portal.asked.slice(from), sheet)).toBe(1);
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
                    expect(timesAsked(portal.asked.slice(from), sheet)).toBe(1);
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
                    expect(timesAsked(portal.asked.slice(from), sheet)).toBe(1);
                }
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            portal.release();
            await portal.close();
        }
    });
});
