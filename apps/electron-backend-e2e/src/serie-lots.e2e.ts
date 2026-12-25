import type { CDPSession, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { announce, PROBE, WEB, withApp } from './ab-gestes';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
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
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 6, Dec 25): never on master. A series never opened, whose
// provider takes a moment and whose TMDB answers later still, in the
// production page. One build; the way its rows are built is chosen while it
// runs:
//   bloc    the rows the window shows, then every other one at once
//   lots12  then twelve an image; lots24, twenty-four
//   neuf12  the same, and another season starts over with the window's rows
// Then another season is chosen, and once the sheet is thrown to its bottom
// while its rows still come.
// ---------------------------------------------------------------------------

const WAYS = ['bloc', 'lots12', 'lots24', 'neuf12'] as const;
type Way = (typeof WAYS)[number];
const LENGTHS = [300, 24] as const;
const ROUNDS = 6;
const LAST_ROUND_ENDS_MS = 13 * 60_000;
const PROVIDER_MS = 300;
const TMDB_MS = 700;
const SHELVES = 8;
const PER_SHELF = 8;
const FIRST_SHELF = 97_001;
const FIRST_SERIES = 970_001;
const TITLE = 'app-content-hero .details__title';
const ROW = 'app-episode-item';
const WAITING_ROW = 'app-season-container [data-testid="episode-skeleton"]';
const CHIP = '[data-test-id="hero-pending-chip"]';
const PILL = '.season-tabs__pill';
/** The third season is a short one: from it to a long one, the rows are missing. */
const SEASONS = [1, 2, 3, 4];
const lengthOf = (season: number, length: number) =>
    season === 3 ? 24 : length;
const credentials = { username: 'marketing', password: 'marketing' };

const nameOf = (place: number) => `Muette ${String(place + 1).padStart(3, '0')}`;
const shelfOf = (place: number) => Math.floor(place / PER_SHELF);
const shelfName = (shelf: number) => `Rayon muet ${shelf + 1}`;
const PLACES = Array.from({ length: SHELVES * PER_SHELF }, (_, i) => i);

interface Times {
    /** From the click to the image with the sheet's head. */
    head: number;
    /** To the image without the waiting chip: the detail is drawn. */
    detail: number;
    /** The same image, on the machine's clock. */
    detailAt: number;
    /** Rows of both sorts in the page at that image. */
    waitingRows: number;
    /** To the image with its first real rows, and how many it has. */
    rows: number;
    built: number;
    /** To the image with them all. */
    whole: number;
    /** The longest the page stood still once the detail was there. */
    stall: number;
    /** The images with the place of a row to come in the window. */
    blank: number;
}
interface SeasonTimes {
    /** From the click to the image with the season's waiting rows, if any. */
    wait: number;
    /** To the image with its first real row, and how many rows it has. */
    first: number;
    built: number;
    whole: number;
    stall: number;
    blank: number;
}
interface Cost {
    script: number;
    style: number;
    layout: number;
}
type Opening = Times & Cost & { draw: number; seasons: SeasonTimes[] };
type Probe = Window & { __rows?: Way; __played?: Promise<Times> };
interface Reader {
    MARQUE: string;
    origines(web: string): unknown;
    resumer(gesture: Record<string, unknown>): unknown;
    dire(title: string, launches: unknown[]): string;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const middle = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** What a provider says of one of these series: no story, no picture. */
function detailOf(id: number, length: number) {
    const episode = (season: number) => (_: unknown, i: number) => ({
        added: '1700000000',
        container_extension: 'mp4',
        custom_sid: '',
        direct_source: '',
        episode_num: i + 1,
        id: String(id * 10_000 + season * 1000 + i + 1),
        info: { duration: '00:05:00', duration_secs: 300, movie_image: '', plot: '' },
        season,
        title: `Épisode ${i + 1} de la saison ${season}`,
    });
    const seasons = SEASONS;
    return {
        episodes: Object.fromEntries(
            seasons.map((season) => [
                String(season),
                Array.from({ length: lengthOf(season, length) }, episode(season)),
            ])
        ),
        info: {
            backdrop_path: [],
            cast: '',
            cover: '',
            director: '',
            episode_run_time: '5',
            genre: '',
            name: nameOf(id - FIRST_SERIES),
            plot: 'Une série fabriquée pour cette mesure.',
            rating: '',
            rating_5based: 0,
            releaseDate: '2026-01-01',
            tmdb: id,
            youtube_trailer: '',
        },
        seasons: seasons.map((season) => ({
            air_date: '',
            cover: '',
            episode_count: lengthOf(season, length),
            id: season,
            name: `Saison ${season}`,
            overview: '',
            season_number: season,
        })),
    };
}

/** The mock portal, with shelves of series nobody has opened. */
async function servePortal() {
    const state = { answeredAt: 0, asked: new Set<number>(), length: 24 };
    const server = createServer((request, response) => {
        const url = request.url ?? '/';
        const query = new URL(url, 'http://127.0.0.1').searchParams;
        const id = Number(query.get('series_id'));
        const json = (body: unknown) => {
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(JSON.stringify(body));
        };
        if (query.get('action') === 'get_series_info' && id >= FIRST_SERIES) {
            // The app asks again after 250 ms at first: the first answer counts.
            const first = !state.asked.has(id);
            state.asked.add(id);
            const body = detailOf(id, state.length);
            setTimeout(() => {
                if (first) state.answeredAt = Date.now();
                json(body);
            }, PROVIDER_MS);
            return;
        }
        void fetch(`${xtreamMockServer}${url}`)
            .then(async (answer) => {
                const body = Buffer.from(await answer.arrayBuffer());
                const action = query.get('action');
                if (action === 'get_series_categories')
                    return json([
                        ...(JSON.parse(body.toString('utf8')) as unknown[]),
                        ...Array.from({ length: SHELVES }, (_, shelf) => ({
                            category_id: String(FIRST_SHELF + shelf),
                            category_name: shelfName(shelf),
                            parent_id: 0,
                        })),
                    ]);
                if (action === 'get_series') {
                    const listed = JSON.parse(body.toString('utf8')) as Record<
                        string,
                        unknown
                    >[];
                    const only = query.get('category_id');
                    const model = (
                        (await (
                            await fetch(
                                `${xtreamMockServer}/player_api.php?username=marketing&password=marketing&action=get_series`
                            )
                        ).json()) as Record<string, unknown>[]
                    )[0];
                    return json([
                        ...listed,
                        ...PLACES.map((place) => ({
                            ...model,
                            category_id: String(FIRST_SHELF + shelfOf(place)),
                            category_ids: [FIRST_SHELF + shelfOf(place)],
                            cover: 'https://image.tmdb.org/t/p/w300/muette.png',
                            name: nameOf(place),
                            num: 9000 + place,
                            series_id: FIRST_SERIES + place,
                        })).filter(
                            (one) => !only || only === '0' || one.category_id === only
                        ),
                    ]);
                }
                response.writeHead(answer.status, {
                    'content-type':
                        answer.headers.get('content-type') ?? 'application/json',
                });
                response.end(body);
            })
            .catch(() => {
                response.writeHead(502);
                response.end();
            });
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, server, state };
}

/** TMDB: these series' own pages after a while, with a story and a still per episode. */
async function routeTmdb(page: Page, state: { length: number }): Promise<void> {
    const picture = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-192x192.png'
        )
    );
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ body: picture, contentType: 'image/png' })
    );
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const url = new URL(route.request().url());
        const [, own, season] =
            /\/tv\/(\d+)(?:\/season\/(\d+))?$/.exec(url.pathname) ?? [];
        const id = Number(own);
        if (id >= FIRST_SERIES && season) {
            return route.fulfill({
                json: {
                    episodes: Array.from({ length: lengthOf(Number(season), state.length) }, (_, i) => ({
                        air_date: '2026-01-01',
                        episode_number: i + 1,
                        name: `Nom ${season}-${i + 1}`,
                        overview: `Ce qui arrive dans l'épisode ${i + 1} de cette série, dit en une phrase assez longue pour prendre deux lignes de la fiche, ou presque.`,
                        season_number: Number(season),
                        still_path: `/image-${id}-${i + 1}.png`,
                    })),
                    id: id * 10 + Number(season),
                    overview: '',
                    season_number: Number(season),
                },
            });
        }
        const show = (one: number) => ({
            first_air_date: '2026-01-01',
            id: one,
            name: nameOf(one - FIRST_SERIES),
            original_name: nameOf(one - FIRST_SERIES),
        });
        if (id >= FIRST_SERIES) {
            await pause(TMDB_MS);
            return route.fulfill({
                json: {
                    ...show(id),
                    aggregate_credits: { cast: [], crew: [] },
                    credits: { cast: [], crew: [] },
                    genres: [],
                    overview: '',
                    recommendations: { results: [] },
                    seasons: [],
                },
            });
        }
        if (url.pathname.endsWith('/search/tv')) {
            const place = /^Muette (\d+)$/.exec(
                url.searchParams.get('query') ?? ''
            )?.[1];
            if (place) {
                await pause(TMDB_MS);
                return route.fulfill({
                    json: { results: [show(FIRST_SERIES + Number(place) - 1)] },
                });
            }
        }
        const answer = await fetch(
            `${xtreamMockServer}/tmdb${url.pathname}${url.search}`
        );
        return answer.ok
            ? route.fulfill({ json: await answer.json() })
            : route.fulfill({ json: { status_code: 34 }, status: 404 });
    });
}

const cardOf = (place: number) =>
    `.category-content-layout mat-card:has-text("${nameOf(place)}")`;

async function openShelf(page: Page, place: number): Promise<void> {
    await page.locator('[data-test-id="bar-tab-series"]').first().click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .filter({ hasText: shelfName(shelfOf(place)) })
        .first()
        .click({ timeout: 20_000 });
    await expect(page.locator(cardOf(place)).first()).toBeAttached({
        timeout: 20_000,
    });
    await page.mouse.move(2, 2);
    await pause(1200);
}

/** A dry click on a card never touched, timed in the page itself. */
async function play(
    page: Page,
    way: Way,
    place: number,
    length: number,
    deep = false
): Promise<Times> {
    await page.evaluate(
        ({ CHIP, deep, length, name, ROW, TITLE, WAITING_ROW, way }) => {
            const probe = window as Probe;
            probe.__rows = way;
            const count = (query: string) =>
                document.querySelectorAll(query).length;
            probe.__played = new Promise<Times>((done, fail) => {
                const start = () => {
                    const from = performance.now();
                    performance.mark('geste-t0');
                    const throwDown = () => {
                        let box = document.querySelector<HTMLElement>(ROW);
                        while (
                            box &&
                            !(
                                box.scrollHeight > box.clientHeight + 50 &&
                                /auto|scroll/.test(getComputedStyle(box).overflowY)
                            )
                        )
                            box = box.parentElement;
                        if (!box) throw new Error('nothing scrolls');
                        box.scrollTo({ behavior: 'instant', top: box.scrollHeight });
                    };
                    const times: Times = {
                        blank: 0,
                        built: 0,
                        detail: 0,
                        detailAt: 0,
                        head: 0,
                        rows: 0,
                        stall: 0,
                        waitingRows: 0,
                        whole: 0,
                    };
                    let last = 0;
                    // Read once the image is drawn.
                    const drawn = () => {
                        const now = performance.now() - from;
                        if (times.detail)
                            times.stall = Math.max(times.stall, now - last);
                        last = now;
                        const chip = count(CHIP);
                        const title =
                            document.querySelector(TITLE)?.textContent ?? '';
                        if (!times.head && chip && title.includes(name))
                            times.head = now;
                        if (times.head && !times.detail && !chip) {
                            times.detail = now;
                            times.detailAt =
                                performance.timeOrigin + from + now;
                            times.waitingRows = count(WAITING_ROW);
                        }
                        const rows = times.detail ? count(ROW) : 0;
                        if (rows && !times.rows) {
                            times.rows = now;
                            times.built = rows;
                            if (deep) throwDown();
                        }
                        const room = document
                            .querySelector('.episodes-room')
                            ?.getBoundingClientRect();
                        if (rows && room && room.top < innerHeight && room.bottom > 0)
                            times.blank++;
                        if (rows === length && !times.whole) times.whole = now;
                        if (times.whole && now > times.whole + 400) {
                            done(times);
                            return;
                        }
                        if (now > 12_000) {
                            fail(
                                new Error(
                                    `stopped: ${JSON.stringify(times)}, « ${title} », ${rows} rows, ${count(WAITING_ROW)} waiting`
                                )
                            );
                            return;
                        }
                        look();
                    };
                    const look = () =>
                        requestAnimationFrame(() => {
                            const { port1, port2 } = new MessageChannel();
                            port1.onmessage = drawn;
                            port2.postMessage(0);
                        });
                    look();
                };
                addEventListener('click', start, { capture: true, once: true });
            });
            // Read once the gesture is over: no unhandled rejection before.
            probe.__played.catch(() => undefined);
        },
        { CHIP, deep, length, name: nameOf(place), ROW, TITLE, WAITING_ROW, way }
    );
    await page
        .locator(cardOf(place))
        .first()
        .evaluate((card) => (card as HTMLElement).click());
    const times = await page.evaluate(() => (window as Probe).__played);
    if (!times) throw new Error('nothing timed');
    return times;
}

/** A dry click on another season's tab, timed in the page itself. */
function choose(page: Page, season: number, length: number): Promise<SeasonTimes> {
    return page.evaluate(
        ({ length, PILL, ROW, season, WAITING_ROW }) =>
            new Promise<SeasonTimes>((done, fail) => {
                const pill = document.querySelectorAll<HTMLElement>(PILL)[season - 1];
                if (!pill) {
                    fail(new Error(`no tab for season ${season}`));
                    return;
                }
                const mine = (row: Element | undefined) =>
                    Math.floor(
                        (Number(row?.getAttribute('data-episode-id')) % 10_000) / 1000
                    ) === season;
                const times: SeasonTimes = {
                    blank: 0,
                    built: 0,
                    first: 0,
                    stall: 0,
                    wait: 0,
                    whole: 0,
                };
                const from = performance.now();
                let last = 0;
                const drawn = () => {
                    const now = performance.now() - from;
                    if (!times.whole) times.stall = Math.max(times.stall, now - last);
                    last = now;
                    const rows = document.querySelectorAll(ROW);
                    const room = document
                        .querySelector('.episodes-room')
                        ?.getBoundingClientRect();
                    if (room && room.top < innerHeight && room.bottom > 0) times.blank++;
                    if (!times.wait && document.querySelector(WAITING_ROW)) times.wait = now;
                    if (!times.first && mine(rows[0])) {
                        times.first = now;
                        times.built = rows.length;
                    }
                    if (!times.whole && rows.length === length && mine(rows[length - 1]))
                        times.whole = now;
                    if (times.whole && now > times.whole + 300) {
                        done(times);
                        return;
                    }
                    if (now > 8000) {
                        fail(new Error(`season ${season} stopped: ${JSON.stringify(times)}, ${rows.length} rows`));
                        return;
                    }
                    look();
                };
                const look = () =>
                    requestAnimationFrame(() => {
                        const { port1, port2 } = new MessageChannel();
                        port1.onmessage = drawn;
                        port2.postMessage(0);
                    });
                look();
                pill.click();
            }),
        { length, PILL, ROW, season, WAITING_ROW }
    );
}

async function costs(session: CDPSession): Promise<Cost> {
    const { metrics } = await session.send('Performance.getMetrics');
    const of = (name: string) =>
        (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
    return {
        layout: of('LayoutDuration'),
        script: of('ScriptDuration'),
        style: of('RecalcStyleDuration'),
    };
}

/** The processor's profile and the trace around one gesture (window 3's reader). */
async function profiled(
    page: Page,
    session: CDPSession,
    reader: Reader,
    origins: unknown,
    gesture: () => Promise<Times>
): Promise<unknown> {
    const browser = page.context().browser();
    if (!browser) throw new Error('no browser behind the page');
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', { interval: 200 });
    await browser.startTracing(page, {
        categories: [
            '-*',
            'blink.user_timing',
            'devtools.timeline',
            'disabled-by-default-devtools.timeline',
            'disabled-by-default-devtools.timeline.stack',
            'toplevel',
        ],
    });
    await session.send('Profiler.start');
    const { detail, whole } = await gesture();
    const { profile } = await session.send('Profiler.stop');
    const { traceEvents } = JSON.parse(
        (await browser.stopTracing()).toString('utf8')
    ) as { traceEvents: unknown[] };
    return reader.resumer({
        apresImage: Math.round(detail),
        complet: Math.round(whole),
        contenu: Math.round(detail * 10) / 10,
        origine: origins,
        profil: profile,
        trace: traceEvents,
    });
}

test('@electron a long season: what the rows under its window cost', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(18 * 60_000);
    const started = Date.now();
    let stage = 'the portal';
    await resetMockServers(request, ['xtream']);
    const { origin, server, state } = await servePortal();
    const profiles: string[] = [];
    try {
        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=true',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        stage = 'the account';
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await routeTmdb(page, state);
            await openSettings(page);
            await openSettingsSection(page, 'tmdb');
            await setSwitch(
                page.getByTestId('tmdb-enabled').getByRole('switch'),
                true
            );
            await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
            await saveSettings(page);
            await goToDashboard(page);
            await addXtreamPortal(page, { ...credentials, serverUrl: origin });
            await waitForXtreamWorkspaceReady(page);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }

        await withApp(dataDir, 9463, async (page) => {
            // The measure's own window on the PC.
            await page.setViewportSize({ height: 681, width: 1264 });
            await routeTmdb(page, state);
            const session = await page.context().newCDPSession(page);
            await session.send('Performance.enable');
            const reader = require(join(PROBE, 'ab-profil.cjs')) as Reader;
            const origins = reader.origines(WEB);
            let place = 0;
            /** The next series, from its shelf; it must never have been asked. */
            const next = async (length: number) => {
                if (place >= PLACES.length) throw new Error('no series left');
                const mine = place++;
                state.length = length;
                await openShelf(page, mine);
                if (state.asked.has(FIRST_SERIES + mine))
                    throw new Error(`${nameOf(mine)} was asked before the click`);
                return mine;
            };
            const open = async (
                way: Way,
                length: number,
                deep = false
            ): Promise<Opening> => {
                const mine = await next(length);
                const before = await costs(session);
                const times = await play(page, way, mine, length, deep);
                const after = await costs(session);
                const seasons: SeasonTimes[] = [];
                for (const season of deep ? [] : SEASONS.slice(1))
                    seasons.push(await choose(page, season, lengthOf(season, length)));
                return {
                    ...times,
                    draw: times.detailAt - state.answeredAt,
                    layout: after.layout - before.layout,
                    script: after.script - before.script,
                    seasons,
                    style: after.style - before.style,
                };
            };

            stage = 'the first ones, not counted';
            await open('bloc', 24);
            await page.screenshot({
                path: test.info().outputPath('serie-lots-24.png'),
            });
            await open('lots12', 300);
            await page.screenshot({
                path: test.info().outputPath('serie-lots-300.png'),
            });

            stage = 'thrown to the bottom';
            const thrown: string[] = [];
            const deeps = new Map<Way, Opening[]>([
                ['bloc', []],
                ['lots12', []],
            ]);
            for (let i = 0; i < 4; i++)
                for (const way of i % 2 ? (['lots12', 'bloc'] as const) : (['bloc', 'lots12'] as const))
                    deeps.get(way)?.push(await open(way, 300, true));
            await page.screenshot({
                path: test.info().outputPath('serie-lots-bas.png'),
            });
            for (const [way, times] of deeps)
                thrown.push(
                    `${way} | images avec un vide ${times.map((one) => one.blank).join(' ')} ; page figée ${times.map((one) => Math.round(one.stall)).join(' ')} ; toutes à ${times.map((one) => Math.round(one.whole - one.rows)).join(' ')} ms des premières`
                );
            announce('SERIE LOTS tout en bas', thrown.join('\n'));

            for (const length of LENGTHS) {
                stage = `${length}, the rounds`;
                const lines = new Map<Way, Opening[]>(
                    WAYS.map((way) => [way, []])
                );
                let rounds = 0;
                for (; rounds < (length === 300 ? ROUNDS : 4); rounds++) {
                    if (Date.now() - started > LAST_ROUND_ENDS_MS) break;
                    // Each round starts one way further, every other one backwards.
                    const order = WAYS.map(
                        (_, i) => WAYS[(i + rounds) % WAYS.length]
                    );
                    if (rounds % 2) order.reverse();
                    for (const way of order)
                        lines.get(way)?.push(await open(way, length));
                }
                announce(
                    `SERIE LOTS ${length}`,
                    [
                        `${length} épisodes par saison, ${rounds} tours, ${Math.round((Date.now() - started) / 1000)} s`,
                        ...[...lines].map(([way, times]) => {
                            const all = (key: Exclude<keyof Opening, 'seasons'>) =>
                                times.map((one) => Math.round(one[key])).join(' ');
                            const mid = (key: Exclude<keyof Opening, 'seasons'>) =>
                                Math.round(middle(times.map((one) => one[key])));
                            return `${way} | réponse → détail ${all('draw')} (milieu ${mid('draw')}) ; détail ${mid('detail')} ; lignes d'attente ${mid('waitingRows')} ; vraies lignes ${mid('built')} à ${mid('rows')}, toutes à ${mid('whole')} ; page figée ${all('stall')} (milieu ${mid('stall')}) ; vides ${all('blank')} ; script ${mid('script')} style ${mid('style')} mise en page ${mid('layout')}` +
                                SEASONS.slice(1).map((season, at) => {
                                    const of = (key: keyof SeasonTimes) => {
                                        const values = times.map((one) => Math.round(one.seasons[at][key]));
                                        return `${values.join(' ')} (milieu ${middle(values)})`;
                                    };
                                    return `\n${way} saison ${season}, ${lengthOf(season, length)} épisodes | clic → première ligne ${of('first')} ; attente à ${of('wait')} ; lignes ${of('built')} ; toutes à ${of('whole')} ; page figée ${of('stall')} ; vides ${of('blank')}`;
                                }).join('');
                        }),
                    ].join('\n')
                );
            }

            for (const way of ['bloc', 'lots12'] as const) {
                stage = `the profile, ${way}`;
                if (Date.now() - started > LAST_ROUND_ENDS_MS) break;
                const read: unknown[] = [];
                for (let i = 0; i < 3; i++) {
                    const mine = await next(300);
                    read.push(
                        await profiled(page, session, reader, origins, () =>
                            play(page, way, mine, 300)
                        )
                    );
                }
                profiles.push(reader.dire(`300, ${way}`, read));
            }
        });
    } catch (error) {
        announce(
            'SERIE LOTS panne',
            `${stage}, ${Math.round((Date.now() - started) / 1000)} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        if (profiles.length) {
            const packed = gzipSync(profiles.join('\n'), { level: 9 }).toString(
                'base64'
            );
            const parts = Math.ceil(packed.length / 3800);
            for (let i = 0; i < Math.min(parts, 6); i++)
                announce(
                    `PROFIL serie-lots 1 ${i + 1}/${parts}`,
                    packed.slice(i * 3800, (i + 1) * 3800)
                );
        }
        server.closeAllConnections();
        server.close();
    }
});
