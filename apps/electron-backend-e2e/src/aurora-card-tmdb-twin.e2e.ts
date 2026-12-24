import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restPointerOffTheCards,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

/**
 * C160 b, the card (Hugo, 27 Nov 2026 at 16:55: « C160 B »): a film whose
 * poster breaks, under a TMDB file name, draws the same file from
 * image.tmdb.org instead of its letters — 3 170 of Hugo's films point at a
 * site whose name no longer exists (`dino.proxytx.cloud`), with paths like
 * `/images/movies//4eovOD3B1W4EpPGFdLezjYesVfz.jpg`. A local portal relays the
 * marketing mock, gives every film such a poster (26 letters and digits, its
 * own) and answers it 404; `page.route()` serves TMDB (as
 * aurora-sheet-hero-backdrop does for the sheet).
 */
const SHOWN = 6;
const deadFile = (index: number) =>
    `${String(index).padStart(6, '0')}${'x'.repeat(20)}.jpg`;
/** At the size the cards draw (5-AFFICHES-TAILLE-CARTE-PC-F8). */
const TMDB = 'https://image.tmdb.org/t/p/w342/';

const POSTER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450">' +
    '<rect width="300" height="450" fill="#7a3b2e"/></svg>';

async function createDeadPosterPortal() {
    const state = { broken: [] as string[] };
    let origin = '';
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (incoming.pathname.startsWith('/images/movies/')) {
            state.broken.push(incoming.pathname);
            response.writeHead(404).end();
            return;
        }
        const upstream = new URL(xtreamMockServer);
        upstream.pathname = incoming.pathname;
        upstream.search = incoming.search;
        try {
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(30_000),
            });
            const action = incoming.searchParams.get('action') ?? '';
            if (action === 'get_vod_streams') {
                const items = await result.json();
                response
                    .writeHead(result.status, {
                        'content-type': 'application/json',
                    })
                    .end(
                        JSON.stringify(
                            Array.isArray(items)
                                ? items.map((item, index) => ({
                                      ...item,
                                      stream_icon: `${origin}/images/movies//${deadFile(index)}`,
                                  }))
                                : items
                        )
                    );
                return;
            }
            const payload = Buffer.from(await result.arrayBuffer());
            response
                .writeHead(result.status, {
                    'content-type':
                        result.headers.get('content-type') ??
                        'application/octet-stream',
                })
                .end(payload);
        } catch {
            // A relay still on its way when the test closed the portal
            // (closeAllConnections) must not throw into the next test.
            if (response.headersSent || response.destroyed) {
                response.destroy();
            } else {
                response.writeHead(502).end();
            }
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture port');
    origin = `http://127.0.0.1:${address.port}`;
    return {
        origin,
        state,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}

/** TMDB's answer, from `page.route()`; the addresses it was asked. */
async function serveTmdb(page: Page): Promise<string[]> {
    const asked: string[] = [];
    await page.route('https://image.tmdb.org/**', (route) => {
        asked.push(route.request().url());
        return route.fulfill({
            status: 200,
            contentType: 'image/svg+xml',
            body: POSTER_SVG,
        });
    });
    return asked;
}

test('@electron @aurora a film card whose poster breaks under a TMDB file name draws it from TMDB, not its letters', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createDeadPosterPortal();
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        const tmdb = await serveTmdb(page);
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            name: 'Dead posters',
            serverUrl: portal.origin,
            username: 'marketing',
            password: 'marketing',
        });
        await restPointerOffTheCards(page);
        await waitForXtreamWorkspaceReady(page);
        await page.getByTestId('bar-tab-movies').click();
        await expect(page).toHaveURL(/\/vod/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();

        const cards = page.locator('.category-content-layout mat-card');
        await expect(cards.first()).toBeVisible({ timeout: 30_000 });
        const shown = Math.min(SHOWN, await cards.count());
        expect(shown).toBeGreaterThan(0);

        // The first cards, all on screen: each poster broke at the dead site
        // (or its site was already dead), then TMDB's copy was drawn.
        const firstCards = () =>
            cards.evaluateAll(
                (all, count) =>
                    all.slice(0, count).map((card) => {
                        const img =
                            card.querySelector<HTMLImageElement>(
                                'img.stream-icon'
                            );
                        const initials = card.querySelector(
                            '.grid-poster-initials'
                        );
                        return {
                            src: img?.getAttribute('src') ?? null,
                            drawn:
                                !!img && img.complete && img.naturalWidth > 0,
                            lettersWritten:
                                !!initials &&
                                !initials.classList.contains(
                                    'grid-poster-initials--waiting'
                                ),
                        };
                    }),
                shown
            );
        await expect
            .poll(
                async () =>
                    (await firstCards()).every(
                        ({ src, drawn }) => !!src?.startsWith(TMDB) && drawn
                    ),
                { timeout: 20_000 }
            )
            .toBe(true);
        const cardsNow = await firstCards();
        // Their letters stay held back under the drawn poster.
        expect(cardsNow.filter((card) => card.lettersWritten)).toEqual([]);
        // Each card drew its own film's file from TMDB, and the dead site was
        // asked at least once (its posters first, until it counts as dead).
        for (const { src } of cardsNow) {
            const file = (src ?? '').slice(TMDB.length);
            expect(file).toMatch(/^\d{6}x{20}\.jpg$/);
            expect(tmdb).toContain(src);
        }
        expect(portal.state.broken.length).toBeGreaterThan(0);
    } finally {
        await closeElectronApp(app);
        await portal.close();
    }
});

// 5-AFFICHES-ATTENDENT-LE-PRINCIPAL-F7, a measure: it fails on purpose, its
// numbers in the message. Never to be taken.
const FILMS = 9_500;
const LISTENERS = [
    'onBeforeRequest',
    'onBeforeSendHeaders',
    'onCompleted',
    'onErrorOccurred',
] as const;

const middle = (values: readonly number[]) =>
    Math.round([...values].sort((a, b) => a - b)[values.length >> 1] ?? -1);
const most = (values: readonly number[]) => Math.round(Math.max(-1, ...values));

const MODES = ['today', 'hugo', 'bare'] as const;

/** Loaded before the app: the main process's holes, then who listens. */
const PROBE = `
const { app, session } = require('electron');
globalThis.__holes = [];
globalThis.__cut = 0;
let last = performance.now();
setInterval(() => {
    const now = performance.now();
    if (now - last > 25) globalThis.__holes.push([last, now - last]);
    last = now;
}, 5);
const mode = process.env.AURORA_PROBE_MODE;
if (mode !== 'today') {
    app.whenReady().then(() => {
        const requests = (globalThis.__requests = session.defaultSession.webRequest);
        const put = (name, value) =>
            Object.defineProperty(requests, name, { configurable: true, value });
        if (mode === 'bare') {
            for (const name of ${JSON.stringify(LISTENERS)})
                put(name, () => { globalThis.__cut += 1; });
            return;
        }
        // Hugo's moved pictures: each picture is asked of the main process.
        const own = requests.onBeforeRequest.bind(requests);
        put('onBeforeRequest', (filter, listener) => {
            if (!listener) return own(filter);
            own({ ...filter, types: [...filter.types, 'image'] }, (details, back) => {
                if (details.resourceType !== 'image') return listener(details, back);
                globalThis.__cut += 1;
                back({});
            });
        });
    });
}
`;

async function createBigPortal() {
    let origin = '';
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (incoming.pathname.startsWith('/p/')) {
            response
                .writeHead(200, {
                    'content-type': 'image/svg+xml',
                    'cache-control': 'max-age=86400',
                    'timing-allow-origin': '*',
                })
                .end(POSTER_SVG);
            return;
        }
        const upstream = new URL(xtreamMockServer);
        upstream.pathname = incoming.pathname;
        upstream.search = incoming.search;
        try {
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(30_000),
            });
            let payload = Buffer.from(await result.arrayBuffer());
            if (incoming.searchParams.get('action') === 'get_vod_streams') {
                const films = JSON.parse(payload.toString());
                payload = Buffer.from(
                    JSON.stringify(
                        Array.from({ length: FILMS }, (_, index) => ({
                            ...films[index % films.length],
                            num: index + 1,
                            stream_id: 500_000 + index,
                            name: `Film ${index} ${films[index % films.length].name}`,
                            added: String(1_700_000_000 + index),
                            stream_icon: `${origin}/p/${index}.svg`,
                        }))
                    )
                );
            }
            response
                .writeHead(result.status, {
                    'content-type':
                        result.headers.get('content-type') ??
                        'application/octet-stream',
                })
                .end(payload);
        } catch {
            response.destroy();
        }
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    origin = `http://127.0.0.1:${address.port}`;
    return {
        origin,
        close: () =>
            new Promise<void>((resolve) => {
                server.close(() => resolve());
                server.closeAllConnections();
            }),
    };
}

type Launched = Awaited<ReturnType<typeof launchElectronApp>>;

/** The main process's holes since the last call. */
const holes = (app: Launched) =>
    app.electronApp.evaluate(() => {
        const world = globalThis as unknown as { __holes: number[][] };
        return world.__holes.splice(0).map(([, length]) => length);
    });

/** How long each poster asked for since `from` took, once none comes any more. */
async function posters(page: Page, from: number): Promise<number[]> {
    const read = () =>
        page.evaluate(
            (since) =>
                performance
                    .getEntriesByType('resource')
                    .filter(
                        ({ name, startTime }) =>
                            name.includes('/p/') && startTime >= since
                    )
                    .map(({ duration }) => duration),
            from
        );
    let seen = await read();
    for (let quiet = 0; quiet < 3;) {
        await page.waitForTimeout(250);
        const now = await read();
        quiet = now.length === seen.length ? quiet + 1 : 0;
        seen = now;
    }
    return seen;
}

/** From the click on Films to its last visible poster, drawn. */
const openFilms = (page: Page) =>
    page.evaluate(
        () =>
            new Promise<{ ms: number; from: number; shown: number }>((done) => {
                const from = performance.now();
                document
                    .querySelector<HTMLElement>(
                        '[data-test-id="bar-tab-movies"]'
                    )
                    ?.click();
                const look = () => {
                    const shown = [
                        ...document.querySelectorAll<HTMLImageElement>(
                            'mat-card img.stream-icon'
                        ),
                    ].filter((img) => {
                        const { top, bottom } = img.getBoundingClientRect();
                        return bottom > 0 && top < innerHeight;
                    });
                    const drawn = shown.every(
                        (img) => img.complete && img.naturalWidth > 0
                    );
                    const ms = performance.now() - from;
                    if ((shown.length > 5 && drawn) || ms > 15_000)
                        done({ ms, from, shown: shown.length });
                    else requestAnimationFrame(look);
                };
                look();
            })
    );

test('@electron @aurora the posters and the main process, launch after launch', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(600_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createBigPortal();
    const probe = join(dataDir, 'probe.cjs');
    writeFileSync(probe, PROBE);
    const start = async (mode: (typeof MODES)[number]) => {
        const app = await launchElectronApp(dataDir, {
            args: ['-r', probe],
            env: { AURORA_PROBE_MODE: mode },
        });
        // Past 250 entries, the page keeps no more: the wheel would be lost.
        await app.mainWindow.evaluate(() =>
            performance.setResourceTimingBufferSize(20_000)
        );
        return app;
    };
    const seen = MODES.map(() => ({
        cut: 0,
        home: [] as number[],
        homeMost: [] as number[],
        homeHole: [] as number[],
        films: [] as number[],
        filmsMost: [] as number[],
        filmsHole: [] as number[],
        rollMiddle: [] as number[],
        rollMost: [] as number[],
        rollHole: [] as number[],
        count: [0, 0, 0],
    }));
    try {
        const first = await start('today');
        await first.mainWindow.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(first.mainWindow, {
            name: 'Big catalogue',
            serverUrl: portal.origin,
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(first.mainWindow);
        await openFilms(first.mainWindow);
        await closeElectronApp(first);

        // Each mode once in each place of a round, both ways.
        for (const side of [
            0, 1, 2, 2, 1, 0, 1, 2, 0, 0, 2, 1, 2, 0, 1, 1, 0, 2,
        ]) {
            const app = await start(MODES[side]);
            const page = app.mainWindow;
            const kept = seen[side];
            await page.setViewportSize({ width: 1600, height: 900 });
            const home = await posters(page, 0);
            kept.home.push(middle(home));
            kept.homeMost.push(most(home));
            kept.homeHole.push(most(await holes(app)));

            const films = await openFilms(page);
            kept.films.push(films.ms);
            const asked = await posters(page, films.from);
            kept.filmsMost.push(most(asked));
            kept.filmsHole.push(most(await holes(app)));

            const from = await page.evaluate(() => performance.now());
            await page.mouse.move(800, 600);
            for (let turn = 0; turn < 12; turn++) {
                await page.mouse.wheel(0, 500);
                await page.waitForTimeout(60);
            }
            const rolled = await posters(page, from);
            kept.rollMiddle.push(middle(rolled));
            kept.rollMost.push(most(rolled));
            kept.rollHole.push(most(await holes(app)));
            kept.count = [home.length, films.shown, rolled.length];
            kept.cut = await app.electronApp.evaluate(
                () => (globalThis as unknown as { __cut: number }).__cut
            );
            await closeElectronApp(app);
        }
    } finally {
        await portal.close();
    }
    const said = seen.map((kept, index) => {
        const each = (values: number[]) =>
            `${middle(values)} (${values.map(Math.round).join(' ')})`;
        return (
            `${MODES[index].toUpperCase()} vues ${kept.cut} n ${kept.count.join('/')} ; ` +
            `ACCUEIL mil ${middle(kept.home)} pire ${each(kept.homeMost)} trou ${each(kept.homeHole)} ; ` +
            `FILMS ${each(kept.films)} pire ${each(kept.filmsMost)} trou ${each(kept.filmsHole)} ; ` +
            `MOLETTE mil ${middle(kept.rollMiddle)} pire ${each(kept.rollMost)} trou ${each(kept.rollHole)}`
        );
    });
    expect(false, said.join(' || ')).toBe(true);
});
