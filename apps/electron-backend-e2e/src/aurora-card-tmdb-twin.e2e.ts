import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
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

async function createDeadPosterPortal(logoOf?: (index: number) => string) {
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
            if (action === 'get_live_streams' && logoOf) {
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
                                      stream_icon: logoOf(index),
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

/** A site of pictures of its own; a silent one takes the call and never answers. */
async function createPictureSite(silent: boolean) {
    const server = createServer((_request, response) => {
        if (silent) return;
        response
            .writeHead(200, { 'content-type': 'image/svg+xml' })
            .end(POSTER_SVG);
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture port');
    return {
        origin: `http://127.0.0.1:${address.port}`,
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

// 5-LOGOS-SERVEUR-MUET-RETIENT-LES-AUTRES-F3: Chromium asks for 10 pictures at
// once, 6 a site, and a site that no longer answers keeps its places. Two of
// them held all ten: do the logos of the site that answers still come?
test('@electron @aurora the logos of Direct come while two sites of logos stay silent', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const sites = [
        await createPictureSite(true),
        await createPictureSite(true),
        await createPictureSite(false),
    ];
    const alive = sites[2].origin;
    const portal = await createDeadPosterPortal(
        (index) => `${sites[index % 3].origin}/${index}.svg`
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            name: 'Silent logos',
            serverUrl: portal.origin,
            username: 'user1',
            password: 'pass1',
        });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Live TV');
        const tiles = page.locator(
            'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
        );
        await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
        /** On screen now: how many logos of the live site, and how many drawn. */
        const logos = () =>
            tiles.evaluateAll((all, origin) => {
                const shown = all
                    .filter((tile) => {
                        const { top, bottom } = tile.getBoundingClientRect();
                        return bottom > 0 && top < innerHeight;
                    })
                    .flatMap((tile) => [
                        ...tile.querySelectorAll<HTMLImageElement>(
                            '.channel-tile-logo img'
                        ),
                    ]);
                const wanted = shown.filter((img) =>
                    img.src.startsWith(origin)
                );
                return {
                    silent: shown.length - wanted.length,
                    wanted: wanted.length,
                    drawn: wanted.filter((img) => img.naturalWidth > 0).length,
                };
            }, alive);
        const allCame = async (where: string) => {
            const start = Date.now();
            await expect
                .poll(
                    async () => {
                        const { wanted, drawn } = await logos();
                        return wanted > 0 && drawn === wanted;
                    },
                    { message: where, timeout: 8_000, intervals: [50] }
                )
                .toBe(true);
            const seen = JSON.stringify(await logos());
            console.log(`LOGOS ${where} ${seen} ${Date.now() - start} ms`);
        };
        await allCame('at the top');
        expect((await logos()).silent).toBeGreaterThan(11);
        // Further down, the logos were asked for before they were on screen.
        await tiles.first().hover();
        for (let turn = 0; turn < 8; turn++) {
            await page.mouse.wheel(0, 400);
            await page.waitForTimeout(100);
        }
        await allCame('further down');
    } finally {
        await closeElectronApp(app);
        await portal.close();
        await Promise.all(sites.map((site) => site.close()));
    }
});
