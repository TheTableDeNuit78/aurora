import type { CDPSession, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
// THROWAWAY (window 4, Dec 25): never on master. A sheet opened from its card
// as on the PC (measure.cjs, « fiche-survol » and « fiche-survol-serie »): the
// mouse over the card for 1.2 s, then a real click, in the production page.
// Each launch opens two films, then two series: the first sheet of a kind
// against the next one, a series against a film.
//   today  the launch's functions named to V8 (the app on the Desktop)
//   pile   those of each screen's first opening too (window 7)
//   kept   both, and a sheet's code handed over at once when it is here
// One launch does one way: the first sheet of a session exists only once.
// ---------------------------------------------------------------------------

/** Three machines time the same rounds, each in its own order; the fourth reads the profiles. */
const MACHINE: number = 4;
const WAYS = ['today', 'pile', 'kept'] as const;
type Way = (typeof WAYS)[number];
const ROUNDS = MACHINE === 4 ? 0 : 4;
const LAST_ROUND_ENDS_MS = 13 * 60_000;
const LAST_PROFILE_STARTS_MS = 16 * 60_000;
const EPISODES = 10;
const PEOPLE = 150;
const TITLES = {
    films: ['Crimson Skylark', 'The Voltage Guard'],
    series: ['Alley Mask', 'Neon Sparrow'],
} as const;
const GESTURES = ['film 1', 'film 2', 'série 1', 'série 2'] as const;
type Gesture = (typeof GESTURES)[number];
const TITLE = 'app-content-hero .details__title';
const credentials = { username: 'marketing', password: 'marketing' };

interface Listed {
    name: string;
    series_id?: number;
    stream_id?: number;
}
interface Times {
    /** From the pointer down to the frame with the title in the page, as the PC's measure counts. */
    content: number;
    /** To that image, drawn. */
    image: number;
    people: number;
    rows: number;
}
interface Cost {
    compile: number;
    layout: number;
    script: number;
    style: number;
}
type Line = Times & Cost;
type Probe = Window & { __import?: boolean; __played?: Promise<Times> };
interface Reader {
    origines(web: string): unknown;
    resumer(gesture: Record<string, unknown>): unknown;
    dire(title: string, launches: unknown[]): string;
}

interface Frame {
    columnNumber: number;
    functionName: string;
    lineNumber: number;
    url: string;
}
type Screens = ReadonlyMap<string, string>;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const middle = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The page's files as the package holds them: the launch's functions named, then every list. */
function nameTheCode(): Screens[] {
    const { hintScreens, readLists } = require(
        join(workspaceRoot, 'tools/packaging/electron-before-pack.cjs')
    ) as {
        hintScreens(
            web: string,
            lists: Set<string>[]
        ): { files: number; functions: number; shares: number[] };
        readLists(): Set<string>[];
    };
    const lists = readLists();
    return [lists.slice(0, 1), lists].map((some) => {
        const { files, functions, shares } = hintScreens(WEB, some);
        announce(
            `CODE NOMMÉ ${MACHINE}, ${some.length} liste(s)`,
            `${functions} fonctions dans ${files} fichiers ; retrouvées : ${shares.map((share) => `${Math.round(share * 100)} %`).join(', ')}`
        );
        return new Map(
            readdirSync(WEB)
                .filter((name) =>
                    /^(main|chunk|polyfills)-[\w-]+\.js$/.test(name)
                )
                .map((name) => [name, readFileSync(join(WEB, name), 'utf8')])
        );
    });
}

/** The mock portal, each season with as many episodes as the series measured on the PC. */
async function servePortal(series: readonly Listed[]) {
    const server = createServer((request, response) => {
        const url = request.url ?? '/';
        void fetch(`${xtreamMockServer}${url}`)
            .then(async (answer) => {
                let body = Buffer.from(await answer.arrayBuffer());
                const asked = Number(/[?&]series_id=(\d+)/.exec(url)?.[1]);
                const name = series.find(
                    (one) => Number(one.series_id) === asked
                )?.name;
                if (/action=get_series_info(&|$)/.test(url) && name) {
                    const info = JSON.parse(body.toString('utf8')) as {
                        episodes: Record<string, { id: string | number }[]>;
                    };
                    for (const [season, list] of Object.entries(info.episodes))
                        info.episodes[season] = Array.from(
                            { length: EPISODES },
                            (_, i) => {
                                const one = list[i % list.length];
                                const id =
                                    Number(one.id) +
                                    10_000_000 * Math.floor(i / list.length);
                                return {
                                    ...one,
                                    episode_num: i + 1,
                                    id:
                                        typeof one.id === 'string'
                                            ? `${id}`
                                            : id,
                                    title: `${name} - S${season.padStart(2, '0')}E${String(i + 1).padStart(2, '0')}`,
                                };
                            }
                        );
                    body = Buffer.from(JSON.stringify(info));
                }
                response.writeHead(answer.status, {
                    'content-type':
                        answer.headers.get('content-type') ??
                        'application/json',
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

/** The mock's TMDB: a whole cast for some, similar titles for all, a name and a still for each episode. */
async function routeTmdb(
    page: Page,
    films: readonly Listed[],
    series: readonly Listed[],
    crowded: ReadonlySet<number>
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
            const [, id, number] = season.map(Number);
            return route.fulfill({
                json: {
                    episodes: Array.from({ length: EPISODES }, (_, i) => ({
                        air_date: '2026-01-01',
                        episode_number: i + 1,
                        name: `Nom ${id}-${i + 1}.`,
                        overview: `Ce qui arrive dans l'épisode ${i + 1} de cette série, dit en une phrase assez longue pour prendre deux lignes à l'écran.`,
                        season_number: number,
                        still_path: `/image-${id}-${i + 1}.png`,
                    })),
                    id: id * 10 + number,
                    overview: '',
                    season_number: number,
                },
            });
        }
        const answer = await fetch(
            `${xtreamMockServer}/tmdb${url.pathname}${url.search}`
        );
        if (!answer.ok)
            return route.fulfill({ json: { status_code: 34 }, status: 404 });
        const body = (await answer.json()) as Record<string, unknown>;
        const [, kind, own] = /\/(tv|movie)\/(\d+)$/.exec(url.pathname) ?? [];
        if (!own) return route.fulfill({ json: body });
        const id = Number(own);
        if (crowded.has(id)) {
            const people = Array.from({ length: PEOPLE }, (_, i) => ({
                character: `Rôle ${i + 1}`,
                id: id * 1000 + i,
                name: `Personne ${id}-${i + 1}`,
                order: i,
                profile_path: `/personne-${id}-${i + 1}.png`,
                roles: [{ character: `Rôle ${i + 1}`, episode_count: 3 }],
                total_episode_count: 3,
            }));
            if (kind === 'tv')
                body['aggregate_credits'] = { cast: people, crew: [] };
            else
                body['credits'] = {
                    ...(body['credits'] as Record<string, unknown>),
                    cast: people,
                };
        }
        body['recommendations'] = {
            results: (kind === 'tv' ? series : films)
                .map((one) => ({
                    id: Number(one.series_id ?? one.stream_id),
                    name: one.name,
                    original_name: one.name,
                    original_title: one.name,
                    title: one.name,
                }))
                .filter((one) => one.id !== id)
                .slice(0, 11),
        };
        return route.fulfill({ json: body });
    });
}

async function costs(session: CDPSession): Promise<Cost> {
    const { metrics } = await session.send('Performance.getMetrics');
    const of = (name: string) =>
        (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
    return {
        compile: of('V8CompileDuration'),
        layout: of('LayoutDuration'),
        script: of('ScriptDuration'),
        style: of('RecalcStyleDuration'),
    };
}

const cardNamed = (page: Page, name: string) =>
    page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: name })
        .first();

/** The grid with this title's card, the mouse away from the cards. */
async function showCard(
    page: Page,
    kind: 'movies' | 'series',
    name: string,
    known: Map<string, number>
): Promise<void> {
    await page.locator(`[data-test-id="bar-tab-${kind}"]`).first().click();
    const categories = page.locator(
        'app-workspace-context-panel .category-item:visible'
    );
    await expect(categories.first()).toBeVisible({ timeout: 20_000 });
    const card = cardNamed(page, name);
    const count = await categories.count();
    const order = [...Array(count).keys()];
    const last = known.get(name);
    if (last !== undefined) order.unshift(last);
    for (const place of order) {
        await categories.nth(place).click();
        const there = await card.waitFor({ timeout: 3000 }).then(
            () => true,
            () => false
        );
        if (!there) continue;
        known.set(name, place);
        break;
    }
    await expect(card).toBeVisible({ timeout: 5000 });
    await page.mouse.move(1, 1);
    await pause(1000);
}

/** The mouse over the card for 1.2 s, then a real click; timed in the page itself. */
async function hoverThenClick(
    page: Page,
    name: string,
    way: Way
): Promise<Times> {
    const card = cardNamed(page, name);
    await card.hover();
    await pause(1200);
    await page.evaluate(
        ({ name, TITLE, way }) => {
            const probe = window as Probe;
            probe.__import = way !== 'kept';
            probe.__played = new Promise<Times>((done, fail) => {
                const start = (event: PointerEvent) => {
                    const from = event.timeStamp;
                    performance.mark('geste-t0');
                    let content = 0;
                    let image = 0;
                    let people = 0;
                    let rows = 0;
                    const look = () => {
                        const now = performance.now() - from;
                        const title = document.querySelector(TITLE);
                        if (
                            !content &&
                            /\/(vod|series)\/[^/]+\/[^/]+\/?$/.test(
                                location.pathname
                            ) &&
                            title?.textContent?.includes(name) &&
                            title.getBoundingClientRect().height > 0
                        ) {
                            content = now;
                            const count = (query: string) =>
                                document.querySelectorAll(query).length;
                            people = count(
                                '[data-test-id="detail-cast-crew"] .person'
                            );
                            rows = count('app-episode-item');
                            const { port1, port2 } = new MessageChannel();
                            port1.onmessage = () =>
                                (image = performance.now() - from);
                            port2.postMessage(0);
                        }
                        if (image && now > 1000) {
                            done({ content, image, people, rows });
                            return;
                        }
                        if (now > 6000) {
                            fail(
                                new Error(
                                    `« ${name} » never there: ${location.pathname.slice(-60)}, « ${title?.textContent} »`
                                )
                            );
                            return;
                        }
                        requestAnimationFrame(look);
                    };
                    requestAnimationFrame(look);
                };
                addEventListener('pointerdown', start, {
                    capture: true,
                    once: true,
                });
            });
            // Read once the gesture is over: no unhandled rejection before.
            probe.__played.catch(() => undefined);
        },
        { name, TITLE, way }
    );
    await card.click();
    const times = await page.evaluate(() => (window as Probe).__played);
    if (!times) throw new Error('nothing timed');
    return times;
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
            'disabled-by-default-v8.compile',
            'toplevel',
        ],
    });
    await session.send('Profiler.start');
    const times = await gesture();
    const { profile } = await session.send('Profiler.stop');
    const { traceEvents } = JSON.parse(
        (await browser.stopTracing()).toString('utf8')
    ) as { traceEvents: unknown[] };
    return reader.resumer({
        apresImage: Math.round(times.image),
        complet: Math.round(times.image),
        contenu: Math.round(times.image * 10) / 10,
        origine: origins,
        profil: profile,
        trace: traceEvents,
    });
}

test('@electron a sheet opened from its card: a series against a film, the first against the next', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    let stage = 'the portal';
    await resetMockServers(request, ['xtream']);
    const ask = async (action: string) =>
        (await (
            await fetch(
                `${xtreamMockServer}/player_api.php?username=marketing&password=marketing&action=${action}`
            )
        ).json()) as Listed[];
    const [films, series] = await Promise.all([
        ask('get_vod_streams'),
        ask('get_series'),
    ]);
    const idIn = (list: readonly Listed[], name: string) => {
        const found = list.find((one) => one.name === name);
        if (!found) throw new Error(`no title « ${name} »`);
        return Number(found.series_id ?? found.stream_id);
    };
    const crowded = new Set([
        ...TITLES.films.map((name) => idIn(films, name)),
        ...TITLES.series.map((name) => idIn(series, name)),
    ]);
    const { origin, server } = await servePortal(series);
    const known = new Map<string, number>();
    const lines = new Map<Way, Map<Gesture, Line[]>>(
        WAYS.map((way) => [way, new Map(GESTURES.map((one) => [one, []]))])
    );
    const missed: string[] = [];
    let screens: Screens[] = [];
    const profiles: string[] = [];

    /** One launch: two films, then two series, each hovered then clicked. */
    const launch = async (
        way: Way,
        play: (
            gesture: Gesture,
            page: Page,
            session: CDPSession,
            open: () => Promise<Times>
        ) => Promise<void>
    ) => {
        for (const [name, code] of screens[way === 'today' ? 0 : 1])
            writeFileSync(join(WEB, name), code);
        await withApp(dataDir, 9461, async (page) => {
            await page.setViewportSize({ height: 1009, width: 1920 });
            await routeTmdb(page, films, series, crowded);
            const session = await page.context().newCDPSession(page);
            await session.send('Performance.enable');
            const steps = [
                ['film 1', 'movies', TITLES.films[0]],
                ['film 2', 'movies', TITLES.films[1]],
                ['série 1', 'series', TITLES.series[0]],
                ['série 2', 'series', TITLES.series[1]],
            ] as const;
            for (const [gesture, kind, name] of steps) {
                stage = `${way}, ${gesture}`;
                await showCard(page, kind, name, known);
                await play(gesture, page, session, () =>
                    hoverThenClick(page, name, way)
                );
                await pause(500);
            }
        });
    };

    try {
        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=true',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        stage = 'the code named to V8';
        screens = nameTheCode();
        stage = 'the account';
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await routeTmdb(page, films, series, crowded);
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

        // Every sheet read once: what TMDB answered is kept, as in his profile.
        await launch('kept', async (gesture, page, _session, open) => {
            const { people } = await open();
            const row = page.locator(
                '[data-test-id="detail-cast-crew"] .person'
            );
            await expect(row.nth(PEOPLE - 1))
                .toBeAttached({ timeout: 20_000 })
                .catch((error: Error) => {
                    throw new Error(
                        `${gesture} : ${people} people at the image ; ${error.message.split('\n')[0]}`
                    );
                });
            await pause(1500);
            if (gesture === 'série 1')
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath(`premiere-fiche-${MACHINE}.png`),
                });
        });

        let rounds = 0;
        for (; rounds < ROUNDS; rounds++) {
            if (elapsed() > LAST_ROUND_ENDS_MS || missed.length > 3) break;
            // Each round starts one way further, every other one backwards.
            const order = WAYS.map(
                (_, i) => WAYS[(i + rounds + MACHINE) % WAYS.length]
            );
            if (rounds % 2) order.reverse();
            for (const way of order) {
                if (elapsed() > LAST_ROUND_ENDS_MS) break;
                await launch(way, async (gesture, _page, session, open) => {
                    const before = await costs(session);
                    const times = await open();
                    const after = await costs(session);
                    lines
                        .get(way)
                        ?.get(gesture)
                        ?.push({
                            ...times,
                            compile: after.compile - before.compile,
                            layout: after.layout - before.layout,
                            script: after.script - before.script,
                            style: after.style - before.style,
                        });
                }).catch((error: Error) => {
                    missed.push(
                        `tour ${rounds}, ${stage} : ${error.message.split('\n')[0].slice(0, 400)}`
                    );
                });
            }
        }
        const say = (times: Line[]) => {
            if (!times.length) return 'aucun';
            const of = (key: keyof Line) =>
                Math.round(middle(times.map((one) => one[key])));
            return `contenu ${times.map((one) => Math.round(one.content)).join(' ')} (milieu ${of('content')}) ; image ${of('image')} ; ${of('people')} gens, ${of('rows')} épisodes ; JS ${of('script')}, compilé ${of('compile')}, style ${of('style')}, mise en page ${of('layout')}`;
        };
        announce(
            `OUVRIR UNE FICHE ${MACHINE}`,
            [
                `${rounds} tours, ${Math.round(elapsed() / 1000)} s ; de l'appui au titre dans la page, ms`,
                ...[...lines].flatMap(([way, gestures]) =>
                    [...gestures].map(
                        ([gesture, times]) =>
                            `${way} | ${gesture} | ${say(times)}`
                    )
                ),
                ...missed,
            ].join('\n')
        );

        // The profile: the correction's way, or today's.
        const reader = require(join(PROBE, 'ab-profil.cjs')) as Reader;
        // The list named to V8 is one more line at the head of a file.
        const plain = reader.origines(WEB) as (frame: Frame) => unknown;
        const origins = (frame: Frame) =>
            plain(
                screens[1]
                    ?.get(frame.url.split('/').pop() ?? '')
                    ?.startsWith('//# functionsCalledOnLoad=')
                    ? { ...frame, lineNumber: frame.lineNumber - 1 }
                    : frame
            );
        const reads = new Map<string, unknown[]>();
        for (let i = 0; i < (MACHINE === 4 ? 6 : 0); i++) {
            const way: Way = i % 2 ? 'pile' : 'kept';
            if (elapsed() > LAST_PROFILE_STARTS_MS) break;
            await launch(way, async (gesture, page, session, open) => {
                if (!gesture.startsWith('série')) {
                    await open();
                    return;
                }
                const read = await profiled(
                    page,
                    session,
                    reader,
                    origins,
                    open
                );
                const key = `${way}, ${gesture}`;
                reads.set(key, [...(reads.get(key) ?? []), read]);
            });
        }
        for (const [key, launches] of reads)
            if (key !== 'pile, série 2')
                profiles.push(reader.dire(key, launches));
    } catch (error) {
        announce(
            `OUVRIR UNE FICHE ${MACHINE} panne`,
            `${stage}, ${Math.round(elapsed() / 1000)} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        if (profiles.length) {
            const packed = gzipSync(profiles.join('\n'), { level: 9 }).toString(
                'base64'
            );
            const parts = Math.ceil(packed.length / 3800);
            for (let i = 0; i < Math.min(parts, 8); i++)
                announce(
                    `PROFIL premiere-fiche ${MACHINE} ${i + 1}/${parts}`,
                    packed.slice(i * 3800, (i + 1) * 3800)
                );
        }
        server.closeAllConnections();
        server.close();
    }
});
