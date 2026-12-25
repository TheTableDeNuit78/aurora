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
// THROWAWAY (window 6, Dec 25): never on master. From one series' sheet to
// another's (« Similaires », then Escape), both sheets already read, in the
// production page: what the rows under the window cost before the title
// changes. One build; the way its rows are built is chosen while it runs:
//   now    the whole season, as today
//   again  the rows the window shows, the others right after the first image
//   none   the rows the window shows, never the others (the most to be won)
// The cast row follows the same way: its first people, then the others.
// ---------------------------------------------------------------------------

const WAYS = ['now', 'again', 'none'] as const;
type Way = (typeof WAYS)[number];
const ROUNDS = 5;
const LAST_ROUND_ENDS_MS = 14 * 60_000;
/** Two sheets with so many rows a season and so many people. */
const PAIRS = [
    { people: 4, rows: 12, names: ['Skyline Sentinels', 'The Aegis Club'] },
    { people: 150, rows: 12, names: ['Alley Mask', 'Neon Sparrow'] },
    { people: 4, rows: 30, names: ['Starfall Academy', 'Tomorrow Bureau'] },
] as const;
const TITLE = 'app-content-hero .details__title';
const ROW = 'app-episode-item';
const credentials = { username: 'marketing', password: 'marketing' };

interface Series {
    series_id: number;
    name: string;
}
interface Times {
    /** From the click to the image with the other title, drawn. */
    title: number;
    /** To the image with its last row; null: never drawn. */
    whole: number | null;
    /** Rows in the page at the title's image. */
    rows: number;
}
interface Cost {
    script: number;
    style: number;
    layout: number;
}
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

/** The mock portal with seasons as long as asked. */
async function servePortal(
    rowsOf: ReadonlyMap<number, number>,
    series: readonly Series[]
) {
    const server = createServer((request, response) => {
        const url = request.url ?? '/';
        void fetch(`${xtreamMockServer}${url}`)
            .then(async (answer) => {
                let body = Buffer.from(await answer.arrayBuffer());
                const asked = Number(/[?&]series_id=(\d+)/.exec(url)?.[1]);
                const rows = rowsOf.get(asked);
                const name = series.find(
                    (one) => Number(one.series_id) === asked
                )?.name;
                if (/action=get_series_info(&|$)/.test(url) && rows) {
                    const info = JSON.parse(body.toString('utf8')) as {
                        episodes: Record<string, { id: string | number }[]>;
                    };
                    for (const [season, list] of Object.entries(info.episodes))
                        info.episodes[season] = Array.from(
                            { length: rows },
                            (_, i) => {
                                const one = list[i % list.length];
                                const id =
                                    Number(one.id) +
                                    10_000_000 * Math.floor(i / list.length);
                                return {
                                    ...one,
                                    episode_num: i + 1,
                                    id: typeof one.id === 'string' ? `${id}` : id,
                                    // As a real provider says it: TMDB's name is the one shown.
                                    title: `${name} - S${season.padStart(2, '0')}E${String(i + 1).padStart(2, '0')}`,
                                };
                            }
                        );
                    body = Buffer.from(JSON.stringify(info));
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
    return { origin, server };
}

/** The name of a row: its series, then its place. */
const rowName = (series: number, place: number) => `Nom ${series}-${place}.`;

/** The mock's TMDB, each series with the others as similar ones and a name, a summary and a still for each row. */
async function routeTmdb(
    page: Page,
    series: readonly Series[],
    rowsOf: ReadonlyMap<number, number>,
    peopleOf: ReadonlyMap<number, number>
): Promise<void> {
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
        const season = /\/tv\/(\d+)\/season\/(\d+)$/.exec(url.pathname);
        if (season) {
            const id = Number(season[1]);
            return route.fulfill({
                json: {
                    episodes: Array.from(
                        { length: rowsOf.get(id) ?? 6 },
                        (_, i) => ({
                            air_date: '2026-01-01',
                            episode_number: i + 1,
                            name: rowName(id, i + 1),
                            overview: `Ce qui arrive dans l'épisode ${i + 1} de cette série, dit en une phrase assez longue pour prendre deux lignes à l'écran.`,
                            season_number: Number(season[2]),
                            still_path: `/image-${id}-${i + 1}.png`,
                        })
                    ),
                    id: id * 10 + Number(season[2]),
                    overview: '',
                    season_number: Number(season[2]),
                },
            });
        }
        const answer = await fetch(
            `${xtreamMockServer}/tmdb${url.pathname}${url.search}`
        );
        if (!answer.ok)
            return route.fulfill({ json: { status_code: 34 }, status: 404 });
        const body = (await answer.json()) as Record<string, unknown>;
        const own = /\/tv\/(\d+)$/.exec(url.pathname)?.[1];
        const people = peopleOf.get(Number(own)) ?? 0;
        // As TMDB says a real series' cast: everyone, over every season.
        if (people > 4)
            body['aggregate_credits'] = {
                cast: Array.from({ length: people }, (_, i) => ({
                    id: Number(own) * 1000 + i,
                    name: `Personne ${own}-${i + 1}`,
                    order: i,
                    profile_path: `/personne-${own}-${i + 1}.png`,
                    roles: [{ character: `Rôle ${i + 1}`, episode_count: 3 }],
                    total_episode_count: 3,
                })),
                crew: [],
            };
        if (own)
            body['recommendations'] = {
                results: series
                    .filter(({ series_id }) => series_id !== Number(own))
                    .map(({ name, series_id }) => ({
                        id: series_id,
                        name,
                        original_name: name,
                    })),
            };
        return route.fulfill({ json: body });
    });
}

/** One way from a sheet to the other, timed in the page itself. */
async function play(
    page: Page,
    way: Way,
    to: { back: boolean; id: number; name: string; rows: number }
): Promise<Times> {
    const similar = '[data-test-id="tmdb-similar"] .similar-card';
    await page.evaluate(
        ({ back, last, name, ROW, similar, TITLE, way }) => {
            const probe = window as Probe;
            probe.__rows = way;
            const said = () => document.querySelector(TITLE)?.textContent ?? '';
            const drawn = (then: () => void) => {
                const { port1, port2 } = new MessageChannel();
                port1.onmessage = then;
                port2.postMessage(0);
            };
            probe.__played = new Promise<Times>((done, fail) => {
                const start = () => {
                    const from = performance.now();
                    performance.mark('geste-t0');
                    let title = 0;
                    let rows = 0;
                    const look = () => {
                        const now = performance.now() - from;
                        const all = document.querySelectorAll(ROW);
                        if (!rows && said().includes(name)) {
                            rows = all.length;
                            drawn(() => (title = performance.now() - from));
                        }
                        if (
                            rows &&
                            all.item(all.length - 1)?.textContent?.includes(last)
                        ) {
                            drawn(() =>
                                done({
                                    rows,
                                    title,
                                    whole: performance.now() - from,
                                })
                            );
                            return;
                        }
                        if (title && now > 1500) {
                            done({ rows, title, whole: null });
                            return;
                        }
                        if (now > 4000) {
                            fail(new Error(`still « ${said()} »`));
                            return;
                        }
                        requestAnimationFrame(look);
                    };
                    requestAnimationFrame(look);
                };
                addEventListener(back ? 'keydown' : 'click', start, {
                    capture: true,
                    once: true,
                });
            });
            // Read once the gesture is over: no unhandled rejection before.
            probe.__played.catch(() => undefined);
            if (back)
                document
                    .querySelector<HTMLElement>('app-portal-detail-shell')
                    ?.focus({ preventScroll: true });
            else
                [...document.querySelectorAll(similar)]
                    .find((card) => card.textContent?.includes(name))
                    ?.scrollIntoView({ block: 'center' });
        },
        {
            back: to.back,
            last: rowName(to.id, to.rows),
            name: to.name,
            ROW,
            similar,
            TITLE,
            way,
        }
    );
    await pause(500);
    if (to.back) await page.keyboard.press('Escape');
    else
        await page.evaluate(
            ({ name, similar }) => {
                const card = [
                    ...document.querySelectorAll<HTMLElement>(similar),
                ].find((one) => one.textContent?.includes(name));
                if (!card) throw new Error(`no similar card « ${name} »`);
                (card.querySelector<HTMLElement>('button, a') ?? card).click();
            },
            { name: to.name, similar }
        );
    const times = await page.evaluate(() => (window as Probe).__played);
    if (!times) throw new Error('nothing timed');
    await pause(400);
    return times;
}

/** Where the page is when a title never came, and whether it still comes. */
async function whereNow(page: Page, name: string): Promise<string> {
    const seen = await page.evaluate((TITLE) => {
        const has = (query: string) => !!document.querySelector(query);
        const text = (query: string) =>
            [...document.querySelectorAll(query)]
                .map((one) => one.textContent?.trim().slice(0, 60))
                .slice(0, 4)
                .join(' / ');
        return [
            location.href.slice(-90),
            `title « ${document.querySelector(TITLE)?.textContent ?? 'none'} »`,
            `shell ${has('app-portal-detail-shell')}`,
            `waiting ${has('[data-test-id="episodes-skeleton-section"]')}`,
            `failed ${has('[data-testid="series-detail-failure-retry"]')}`,
            `list ${has('.category-content-layout mat-card')}`,
            `headings ${text('h1, h2')}`,
            `dialog ${text('mat-dialog-container, .cdk-overlay-pane')}`,
        ].join(' ; ');
    }, TITLE);
    const from = Date.now();
    const came = await page
        .locator(TITLE)
        .filter({ hasText: name })
        .waitFor({ timeout: 8000 })
        .then(() => `came ${Date.now() - from} ms later`)
        .catch(() => 'never came in 8 s more');
    return `${seen} ; ${came}`;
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
    const { title, whole } = await gesture();
    const { profile } = await session.send('Profiler.stop');
    const { traceEvents } = JSON.parse(
        (await browser.stopTracing()).toString('utf8')
    ) as { traceEvents: unknown[] };
    return reader.resumer({
        apresImage: Math.round(title),
        complet: whole === null ? null : Math.round(whole),
        contenu: Math.round(title * 10) / 10,
        origine: origins,
        profil: profile,
        trace: traceEvents,
    });
}

async function openFromGrid(page: Page, name: string): Promise<void> {
    await page.locator('[data-test-id="bar-tab-series"]').first().click();
    const categories = page.locator(
        'app-workspace-context-panel .category-item:visible'
    );
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: name })
        .first();
    await expect(categories.first()).toBeVisible({ timeout: 20_000 });
    for (let i = 0; i < (await categories.count()); i++) {
        await categories.nth(i).click();
        const there = await card
            .waitFor({ timeout: 3000 })
            .then(() => true, () => false);
        if (there) break;
    }
    await card.click({ timeout: 20_000 });
    await expect(page.locator(TITLE)).toContainText(name, { timeout: 20_000 });
}

test('@electron from one series to another: what the rows under the window cost', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    let stage = 'the portal';
    await resetMockServers(request, ['xtream']);
    const listed = (await (
        await fetch(
            `${xtreamMockServer}/player_api.php?username=marketing&password=marketing&action=get_series`
        )
    ).json()) as Series[];
    const idOf = (name: string) => {
        const found = listed.find((one) => one.name === name);
        if (!found) throw new Error(`no series « ${name} »`);
        return Number(found.series_id);
    };
    const rowsOf = new Map(
        PAIRS.flatMap(({ names, rows }) =>
            names.map((name) => [idOf(name), rows] as const)
        )
    );
    const peopleOf = new Map(
        PAIRS.flatMap(({ names, people }) =>
            names.map((name) => [idOf(name), people] as const)
        )
    );
    const { origin, server } = await servePortal(rowsOf, listed);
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
            await routeTmdb(page, listed, rowsOf, peopleOf);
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

        await withApp(dataDir, 9461, async (page) => {
            await page.setViewportSize({ height: 1009, width: 1920 });
            await routeTmdb(page, listed, rowsOf, peopleOf);
            const session = await page.context().newCDPSession(page);
            await session.send('Performance.enable');
            const reader = require(join(PROBE, 'ab-profil.cjs')) as Reader;
            const origins = reader.origines(WEB);
            const wrong: string[] = [];
            page.on('pageerror', (error) =>
                wrong.push(
                    `error ${(error.stack ?? String(error)).slice(0, 400)}`
                )
            );
            page.on('console', (message) => {
                if (message.type() === 'error')
                    wrong.push(`console ${message.text().slice(0, 300)}`);
            });

            for (const { names, people, rows } of PAIRS) {
                const pair = `${rows}-${people}`;
                stage = `${pair}, the two sheets`;
                const [first, second] = names;
                const to = (name: string, back: boolean) => ({
                    back,
                    id: idOf(name),
                    name,
                    rows,
                });
                const next = (way: Way) => play(page, way, to(second, false));
                const back = (way: Way) => play(page, way, to(first, true));
                // The pair before leaves its own way on.
                await page.evaluate(() => {
                    (window as Probe).__rows = 'now';
                });
                await openFromGrid(page, first);
                await expect(
                    page
                        .locator('[data-test-id="tmdb-similar"] .similar-card')
                        .filter({ hasText: second })
                ).toHaveCount(1, { timeout: 20_000 });
                await expect(page.locator(ROW)).toHaveCount(rows, {
                    timeout: 20_000,
                });
                // Everyone, whoever made it beside them.
                await expect(
                    page
                        .locator('[data-test-id="detail-cast-crew"] .person')
                        .nth(people - 1)
                ).toBeAttached({ timeout: 20_000 });
                await pause(3000);
                // The other sheet read once, and its rows with their names.
                await next('now');
                await expect(page.locator(ROW).last()).toContainText(
                    rowName(idOf(second), rows),
                    { timeout: 20_000 }
                );
                await pause(3000);
                await back('now');

                stage = `${pair}, the rounds`;
                type Line = Record<'next' | 'back', (Times & Cost)[]>;
                const lines = new Map<Way, Line>(
                    WAYS.map((way) => [way, { back: [], next: [] }])
                );
                const timed = async (gesture: () => Promise<Times>) => {
                    const before = await costs(session);
                    const times = await gesture();
                    const after = await costs(session);
                    return {
                        ...times,
                        layout: after.layout - before.layout,
                        script: after.script - before.script,
                        style: after.style - before.style,
                    };
                };
                let rounds = 0;
                const missed: string[] = [];
                for (; rounds < ROUNDS; rounds++) {
                    if (Date.now() - started > LAST_ROUND_ENDS_MS) break;
                    // Each round starts one way further, every other one backwards.
                    const order = WAYS.map(
                        (_, i) => WAYS[(i + rounds) % WAYS.length]
                    );
                    if (rounds % 2) order.reverse();
                    for (const way of order) {
                        if (missed.length > 3) break;
                        let step = 'next 1';
                        try {
                            await next(way);
                            step = 'back 1';
                            await back(way);
                            step = 'next 2';
                            const there = await timed(() => next(way));
                            step = 'back 2';
                            const home = await timed(() => back(way));
                            lines.get(way)?.next.push(there);
                            lines.get(way)?.back.push(home);
                        } catch (error) {
                            if (!missed.length)
                                await page.screenshot({
                                    path: test
                                        .info()
                                        .outputPath(`serie-a-serie-${pair}.png`),
                                });
                            const said = (error as Error).message.split('\n')[0];
                            const where = await whereNow(
                                page,
                                step.startsWith('next') ? second : first
                            );
                            missed.push(
                                `round ${rounds}, ${way}, ${step} : ${said} ; ${where} ; ${wrong.splice(0).slice(0, 4).join(' | ')}`
                            );
                            await openFromGrid(page, first);
                            await expect(page.locator(ROW).first()).toBeVisible({
                                timeout: 20_000,
                            });
                            await pause(3000);
                        }
                    }
                }
                if (missed.length)
                    announce(
                        `SERIE A SERIE manques ${pair}`,
                        missed.join('\n').slice(0, 3800)
                    );
                const say = (times: (Times & Cost)[]) => {
                    if (!times.length) return 'aucun';
                    const of = (key: keyof (Times & Cost)) =>
                        middle(times.map((one) => Number(one[key] ?? -1)));
                    return `titre ${times.map((one) => Math.round(one.title)).join(' ')} (milieu ${Math.round(of('title'))}) ; tout ${Math.round(of('whole'))} ; lignes au titre ${of('rows')} ; JS ${Math.round(of('script'))}, style ${Math.round(of('style'))}, mise en page ${Math.round(of('layout'))}`;
                };
                announce(
                    `SERIE A SERIE ${pair}`,
                    [
                        `${rows} épisodes par saison, ${people} acteurs, ${rounds} tours, ${Math.round((Date.now() - started) / 1000)} s`,
                        ...[...lines].flatMap(([way, { back, next }]) => [
                            `${way} | aller | ${say(next)}`,
                            `${way} | retour | ${say(back)}`,
                        ]),
                    ].join('\n')
                );
                if (!missed.length)
                    await page.screenshot({
                        path: test.info().outputPath(`serie-a-serie-${pair}.png`),
                    });
                if (missed.length > 3) continue;

                stage = `${pair}, the profile`;
                if (Date.now() - started > LAST_ROUND_ENDS_MS) continue;
                for (const way of ['now'] as const) {
                    await next(way);
                    await back(way);
                    const read: Record<'next' | 'back', unknown[]> = {
                        back: [],
                        next: [],
                    };
                    for (let i = 0; i < 3; i++) {
                        const during = (gesture: () => Promise<Times>) =>
                            profiled(page, session, reader, origins, gesture);
                        read.next.push(await during(() => next(way)));
                        read.back.push(await during(() => back(way)));
                    }
                    for (const [name, times] of Object.entries(read))
                        profiles.push(
                            reader.dire(`${pair}, ${way}, ${name}`, times)
                        );
                }
            }
        });
    } catch (error) {
        announce(
            'SERIE A SERIE panne',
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
                    `PROFIL serie-a-serie 1 ${i + 1}/${parts}`,
                    packed.slice(i * 3800, (i + 1) * 3800)
                );
        }
        server.closeAllConnections();
        server.close();
    }
});
