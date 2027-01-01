import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    leaveSettings,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

/**
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a film card whose poster
 * breaks, with no TMDB twin to try, takes the poster TMDB gave the French
 * names pass (C144 a) for that very film — after its own address, before its
 * letters. A local portal relays the Xtream mock and gives every film a dead
 * poster (`/dead/<n>.png`, answered 404, no TMDB file name); TMDB is answered
 * by `page.route()`, with a fictional key: nothing leaves the machine. Kept
 * in the profile: relaunched, the pass off, the poster comes back without a
 * TMDB search; « Vider le cache TMDB » takes it with the names.
 */
const POSTER_PATH = '/c161SyntheticPoster.jpg';
/** At the size the cards draw (5-AFFICHES-TAILLE-CARTE-PC-F8). */
const TMDB_POSTER = `https://image.tmdb.org/t/p/w342${POSTER_PATH}`;
const POSTER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450">' +
    '<rect width="300" height="450" fill="#2e5a7a"/></svg>';

/** Case, accents and punctuation aside, as the matcher compares names. */
function fold(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

async function createDeadPosterPortal() {
    const state = { broken: 0 };
    let origin = '';
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (incoming.pathname.startsWith('/dead/')) {
            state.broken += 1;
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
            if (incoming.searchParams.get('action') === 'get_vod_streams') {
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
                                      stream_icon: `${origin}/dead/${index}.png`,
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

/** From Settings back to the account, as Hugo would: the browser's Back. */
async function backToAccount(page: Page): Promise<void> {
    await leaveSettings(page);
    await expect(page).toHaveURL(/\/workspace\/xtreams\//);
}

test('@electron @tmdb C161 c: a dead film card wears the poster TMDB gave its French name, not its letters', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamVodFixture(request);
    const title = getXtreamTitle(fixture.items[0]);
    const other = getXtreamTitle(fixture.items[1]);
    expect(fold(title)).not.toBe(fold(other));
    const portal = await createDeadPosterPortal();

    const searched: string[] = [];
    const posters: string[] = [];
    const answerTmdb = async (page: Page) => {
        await page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            const query = url.searchParams.get('query') ?? '';
            if (url.pathname.includes('/search/')) searched.push(query);
            const found =
                url.pathname.endsWith('/search/movie') &&
                fold(query) === fold(title);
            return route.fulfill({
                json: {
                    results: found
                        ? [
                              {
                                  id: 4243,
                                  title: 'La Traversée Synthétique',
                                  original_title: query,
                                  release_date: '2021-03-04',
                                  poster_path: POSTER_PATH,
                              },
                          ]
                        : [],
                },
            });
        });
        await page.route('https://image.tmdb.org/**', (route) => {
            posters.push(route.request().url());
            return route.fulfill({
                status: 200,
                contentType: 'image/svg+xml',
                body: POSTER_SVG,
            });
        });
    };
    /** Each card of the category: its picture's address, drawn or not. */
    const cardsOf = (page: Page) =>
        page.locator('.category-content-layout mat-card').evaluateAll((cards) =>
            cards.map((card) => {
                const img =
                    card.querySelector<HTMLImageElement>('img.stream-icon');
                return {
                    name: card.querySelector('.title')?.textContent ?? '',
                    src: img?.getAttribute('src') ?? null,
                    drawn: !!img && img.complete && img.naturalWidth > 0,
                };
            })
        );
    const openFilms = async (page: Page) => {
        await openWorkspaceSection(page, 'Films');
        await clickCategoryByNameExact(page, fixture.categoryName);
    };

    let app = await launchElectronApp(dataDir, {
        env: { AURORA_TMDB_CARD_TITLES_START_MS: '0' },
    });
    try {
        let page = app.mainWindow;
        await answerTmdb(page);
        await addXtreamPortal(page, {
            name: 'Dead posters',
            serverUrl: portal.origin,
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await backToAccount(page);
        await openFilms(page);

        // The matched film draws TMDB's poster once its own one broke; the
        // films TMDB did not match keep their letters (no image drawn).
        const matched = (cards: Awaited<ReturnType<typeof cardsOf>>) =>
            cards.filter((card) => card.src === TMDB_POSTER && card.drawn);
        await expect
            .poll(async () => matched(await cardsOf(page)).length, {
                timeout: 40_000,
            })
            .toBe(1);
        const cards = await cardsOf(page);
        expect(matched(cards)[0].name).toContain('Traversée Synthétique');
        expect(
            cards.filter((card) =>
                card.src?.startsWith('https://image.tmdb.org')
            )
        ).toHaveLength(1);
        expect(portal.state.broken).toBeGreaterThan(0);
        expect(posters).toContain(TMDB_POSTER);

        // Relaunched, the pass off: the poster comes from the profile,
        // without a TMDB search.
        app = await restartElectronApp(app, dataDir, {
            env: { AURORA_TMDB_CARD_TITLES_START_MS: '-1' },
        });
        page = app.mainWindow;
        searched.length = 0;
        await answerTmdb(page);
        await openFilms(page);
        await expect
            .poll(async () => matched(await cardsOf(page)).length, {
                timeout: 30_000,
            })
            .toBe(1);
        expect(searched).toEqual([]);

        // « Vider le cache TMDB »: the poster goes with the names.
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await page.getByTestId('tmdb-clear-cache').click();
        // 4-18: the question first.
        await page.getByTestId('confirm-dialog-confirm').click();
        await expect(page.getByTestId('tmdb-clear-cache')).toBeDisabled({
            timeout: 10_000,
        });
        await backToAccount(page);
        await openFilms(page);
        await expect(
            page.locator('.category-content-layout mat-card').first()
        ).toBeVisible({ timeout: 20_000 });
        await expect
            .poll(
                async () =>
                    (await cardsOf(page)).filter((card) =>
                        card.src?.startsWith('https://image.tmdb.org')
                    ).length,
                { timeout: 10_000 }
            )
            .toBe(0);
    } finally {
        await closeElectronApp(app);
        await portal.close();
    }
});
