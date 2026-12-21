import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';
import {
    armEmptyWatch,
    openPathInApp,
    readEmptyWatch,
} from './aurora-grid-gap-watch';

// ---------------------------------------------------------------------------
// R5 (C207 b, Hugo, 29 Nov 2026: « au plus une fois par 24 h par compte
// Xtream […] mise à jour par différence sur xtream_id dans le worker, numéros
// gardés ; aucune route, aucun écran de chargement »; C216 a, 20:52: the
// « Actualiser » button does the same). A relay in front of the mock changes
// the film list on demand: one film renamed, one added, the last one gone —
// or the whole list empty, or cut in half. Each case is checked in the
// database (the ids kept, so the favorites stay) and on screen.
// ---------------------------------------------------------------------------

const PORTAL = 'Daily update portal';
const ADDED_ID = 99_999;
const ADDED_NAME = 'Aurora R5 added film';
const RENAMED = 'Aurora R5 renamed film';
const DAY_MS = 24 * 60 * 60 * 1000;

type FilmRow = { stream_id: number; name: string; category_id: string };
type Mode = 'as-is' | 'changed' | 'empty' | 'half';

interface ChangingPortal {
    readonly origin: string;
    /** The film lists asked so far. */
    readonly filmLists: () => number;
    /** The film list the mock last sent, before any change. */
    readonly lastFilms: () => readonly FilmRow[];
    /** From now on, the film list is changed this way. */
    set(mode: Mode, renamedId?: number): void;
    close(): Promise<void>;
}

function changeFilms(
    films: FilmRow[],
    mode: Mode,
    renamedId: number | undefined
): FilmRow[] {
    if (mode === 'empty') return [];
    if (mode === 'half') return films.slice(0, Math.floor(films.length / 2));
    if (mode !== 'changed') return films;
    const kept = films
        .slice(0, -1)
        .map((film) =>
            film.stream_id === renamedId ? { ...film, name: RENAMED } : film
        );
    return [
        ...kept,
        {
            ...films[0],
            stream_id: ADDED_ID,
            name: ADDED_NAME,
        },
    ];
}

async function startChangingPortal(): Promise<ChangingPortal> {
    const upstream = new URL(xtreamMockServer);
    let mode: Mode = 'as-is';
    let renamedId: number | undefined;
    let lists = 0;
    let last: FilmRow[] = [];
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const films =
            url.searchParams.get('action') === 'get_vod_streams' &&
            !url.searchParams.get('category_id');
        if (films) lists += 1;
        const headers = { ...request.headers, host: upstream.host };
        if (films) delete headers['accept-encoding'];
        const forwarded = forwardRequest(
            {
                headers,
                hostname: upstream.hostname,
                method: request.method,
                path: request.url,
                port: upstream.port,
            },
            (answer) => {
                if (!films) {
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
                    last = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                    response.writeHead(200, {
                        'content-type': 'application/json',
                    });
                    response.end(
                        JSON.stringify(changeFilms(last, mode, renamedId))
                    );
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
        filmLists: () => lists,
        lastFilms: () => last,
        set: (next, id) => {
            mode = next;
            renamedId = id;
        },
        close: () =>
            new Promise<void>((resolve) => server.close(() => resolve())),
    };
}

/** The film a card shows: its provider id and its name. */
type ShownFilm = Pick<FilmRow, 'stream_id' | 'name'>;

/**
 * The film on the first card, read in the app's database: the card shows a
 * row of it, and the day's update matches the rows on their provider id
 * (R5), so this row's id is the one the changed list renames — whichever way
 * the import read the films. Read again until the card's text names a film
 * of the account: a card can be visible before its title. The longest title
 * the card holds is its own (a shorter one may sit inside it).
 */
async function filmOnFirstCard(
    page: Page,
    cards: Locator,
    playlistId: string,
    portal: ChangingPortal
): Promise<ShownFilm> {
    const found: { film?: ShownFilm } = {};
    await expect(async () => {
        const firstCard = (await cards.first().innerText()).trim();
        const films = await page.evaluate(
            (id) => window.electron.dbGetContent(id, 'movie'),
            playlistId
        );
        const named = films
            .filter((row) => !!row.title && firstCard.includes(row.title))
            .sort((a, b) => b.title.length - a.title.length)[0];
        found.film = named && {
            stream_id: Number(named.xtream_id),
            name: named.title,
        };
        expect(
            found.film,
            `1re carte « ${firstCard} » ; films connus : ${films.length} (dernière liste du faux portail : ${portal.lastFilms().length})`
        ).toBeDefined();
    }).toPass({ timeout: 10_000 });
    return found.film as ShownFilm;
}

/** A film's row in the app's database, or null. */
function filmRow(page: Page, playlistId: string, streamId: number) {
    return page.evaluate(
        ({ id, xtreamId }) =>
            window.electron.dbGetContentByXtreamId(xtreamId, id, 'movie'),
        { id: playlistId, xtreamId: streamId }
    );
}

/**
 * Samples the page until the button is idle again: never a dialog, never a
 * loading screen, never another section.
 */
async function watchUntilIdle(page: Page, button: Locator): Promise<void> {
    const dialogs = page.locator('mat-dialog-container');
    const loading = page.locator(
        '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
    );
    const start = page.url();
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        expect(await dialogs.count()).toBe(0);
        // eslint-disable-next-line playwright/prefer-web-first-assertions -- each sample, at once: the loading screen never shows, it is not awaited to go
        expect(await loading.isVisible()).toBe(false);
        expect(page.url()).toBe(start);
        if ((await button.getAttribute('aria-busy')) === 'false') return;
        await page.waitForTimeout(50);
    }
    throw new Error('refresh-still-busy');
}

const toast = (page: Page) => page.locator('.mat-mdc-snack-bar-label').last();

/** C221 c: the refusal's « Appliquer quand même », in English in these runs. */
const applyAnyway = (page: Page) =>
    page
        .locator('mat-snack-bar-container')
        .last()
        .getByRole('button', { name: 'Apply anyway' });

test.describe('Aurora: the catalog updates in place (R5)', () => {
    let portal: ChangingPortal;

    test.beforeEach(async ({ request }) => {
        await resetMockServers(request, ['xtream']);
        portal = await startChangingPortal();
    });
    test.afterEach(async () => portal.close());

    test('« Actualiser » updates Films in place: same screen, ids and favorites kept, the list read again', async ({
        dataDir,
    }) => {
        test.setTimeout(240_000);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                name: PORTAL,
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            const cards = page.locator(
                'app-category-content-view app-grid-list mat-card'
            );
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
            expect(playlistId).toBeTruthy();

            // The film on the first card is renamed; its favorite must stay.
            const shown = await filmOnFirstCard(
                page,
                cards,
                playlistId,
                portal
            );
            const before = await filmRow(page, playlistId, shown.stream_id);
            expect(before).not.toBeNull();
            await page.evaluate(
                ({ contentId, id }) =>
                    window.electron.dbAddFavorite(contentId, id),
                { contentId: before!.id, id: playlistId }
            );
            const gone = portal.lastFilms().at(-1)!.stream_id;
            const listsBefore = portal.filmLists();

            portal.set('changed', shown.stream_id);
            const button = page.locator('[data-test-id="catalog-refresh"]');
            await expect(button).toBeEnabled();
            await button.click();
            await watchUntilIdle(page, button);

            expect(portal.filmLists()).toBe(listsBefore + 1);
            // The changed list adds one film: the message says so (C322 A).
            await expect(toast(page)).toContainText(
                `${PORTAL} is up to date: 1 new movie`
            );
            const after = await filmRow(page, playlistId, shown.stream_id);
            expect(after?.id).toBe(before!.id);
            expect(after?.title).toBe(RENAMED);
            expect(await filmRow(page, playlistId, ADDED_ID)).not.toBeNull();
            expect(await filmRow(page, playlistId, gone)).toBeNull();
            const favorites = await page.evaluate(
                (id) => window.electron.dbGetFavorites(id),
                playlistId
            );
            expect(
                favorites.some(
                    (row) => Number(row.xtream_id) === shown.stream_id
                )
            ).toBe(true);
            // R5-cache: the open list shows the new name, without a relaunch.
            await expect(cards.filter({ hasText: RENAMED })).toHaveCount(1, {
                timeout: 15_000,
            });
            await expect(cards.filter({ hasText: shown.name })).toHaveCount(0);
            await page.screenshot({
                path: test.info().outputPath('actualiser-en-place.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('the day’s update runs at the launch, once the account is a day old: no screen, no route', async ({
        dataDir,
    }) => {
        test.setTimeout(240_000);
        let app = await launchElectronApp(dataDir);
        let playlistId = '';
        try {
            await addXtreamPortal(app.mainWindow, {
                name: PORTAL,
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            playlistId = xtreamPlaylistIdFromUrl(
                app.mainWindow.url()
            ) as string;
            expect(playlistId).toBeTruthy();
            await app.mainWindow.evaluate(
                ({ id, date }) =>
                    window.electron.dbUpdatePlaylist(id, { updateDate: date }),
                { id: playlistId, date: Date.now() - 2 * DAY_MS }
            );
        } finally {
            await closeElectronApp(app);
        }

        portal.set('changed');
        const listsBefore = portal.filmLists();
        const startedAt = Date.now();
        app = await launchElectronApp(dataDir, {
            env: { AURORA_XTREAM_DAILY_UPDATE_START_MS: '0' },
        });
        const page = app.mainWindow;
        try {
            const loading = page.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            );
            await expect
                .poll(
                    async () => {
                        // A throw here ends the poll: each sample, at once, the
                        // loading screen never shows (it is not awaited to go).
                        // eslint-disable-next-line playwright/prefer-web-first-assertions -- see above
                        expect(await loading.isVisible()).toBe(false);
                        return filmRow(page, playlistId, ADDED_ID);
                    },
                    { timeout: 60_000 }
                )
                .not.toBeNull();
            expect(portal.filmLists()).toBe(listsBefore + 1);
            expect(page.url()).not.toMatch(/\/workspace\/xtreams\//u);
            // The next launch waits a day again. The day is written once the
            // worker has answered, just after the rows: it is waited for.
            await expect
                .poll(
                    async () =>
                        Number(
                            await page.evaluate(
                                async (id) =>
                                    (
                                        await window.electron.dbGetAppPlaylists()
                                    ).find((row) => row._id === id)?.updateDate,
                                playlistId
                            )
                        ),
                    { timeout: 15_000 }
                )
                .toBeGreaterThanOrEqual(startedAt);
            // Read once: no second update in the same launch.
            expect(portal.filmLists()).toBe(listsBefore + 1);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('the day’s update that ends while Films is open changes its grid in place: never a skeleton, the new name shown (R5-cache-vide)', async ({
        dataDir,
    }) => {
        test.setTimeout(240_000);
        const cardsSelector =
            'app-category-content-view app-grid-list mat-card';
        let app = await launchElectronApp(dataDir);
        let playlistId: string;
        let filmsPath: string;
        try {
            await addXtreamPortal(app.mainWindow, {
                name: PORTAL,
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            playlistId = xtreamPlaylistIdFromUrl(
                app.mainWindow.url()
            ) as string;
            expect(playlistId).toBeTruthy();
            // The account's Films, its base included, as the app wrote it.
            const path = new URL(app.mainWindow.url()).pathname;
            const account = `/workspace/xtreams/${playlistId}`;
            filmsPath = `${path.slice(0, path.indexOf(account) + account.length)}/vod`;
            await app.mainWindow.evaluate(
                ({ id, date }) =>
                    window.electron.dbUpdatePlaylist(id, { updateDate: date }),
                { id: playlistId, date: Date.now() - 2 * DAY_MS }
            );
        } finally {
            await closeElectronApp(app);
        }

        const listsBefore = portal.filmLists();
        // Time to open Films before the day's update reads the lists.
        app = await launchElectronApp(dataDir, {
            env: { AURORA_XTREAM_DAILY_UPDATE_START_MS: '12000' },
        });
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await openPathInApp(page, filmsPath);
            const cards = page.locator(cardsSelector);
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            // Opened from the database: the update has not read a list yet.
            expect(portal.filmLists()).toBe(listsBefore);
            const shown = await filmOnFirstCard(
                page,
                cards,
                playlistId,
                portal
            );
            portal.set('changed', shown.stream_id);
            await armEmptyWatch(page, cardsSelector);

            // The day's update renames the first card, in place.
            await expect(cards.filter({ hasText: RENAMED })).toHaveCount(1, {
                timeout: 60_000,
            });
            await page.waitForTimeout(1_500);
            expect(await readEmptyWatch(page)).toEqual([]);
            expect(portal.filmLists()).toBe(listsBefore + 1);
            expect(new URL(page.url()).pathname).toBe(filmsPath);
            await page.screenshot({
                path: test.info().outputPath('jour-films-ouvert.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    for (const [mode, said] of [
        [
            'empty',
            `${PORTAL}: a list could not be read. Your catalog is kept as it is; try again later.`,
        ],
        [
            'half',
            `${PORTAL}: the provider sent a much shorter list than usual. Your catalog is kept as it is.`,
        ],
    ] as const) {
        test(`a film list that comes back ${mode} keeps the catalog, and says so`, async ({
            dataDir,
        }) => {
            test.setTimeout(240_000);
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await addXtreamPortal(page, {
                    name: PORTAL,
                    serverUrl: portal.origin,
                });
                await waitForXtreamWorkspaceReady(page);
                await page.getByTestId('bar-tab-movies').click();
                const button = page.locator('[data-test-id="catalog-refresh"]');
                await expect(button).toBeEnabled({ timeout: 30_000 });
                const playlistId = xtreamPlaylistIdFromUrl(
                    page.url()
                ) as string;
                const last = portal.lastFilms().at(-1)!.stream_id;

                portal.set(mode);
                await button.click();
                await watchUntilIdle(page, button);

                await expect(toast(page)).toContainText(said);
                expect(await filmRow(page, playlistId, last)).not.toBeNull();
                // C221 c: only a short list may be applied anyway, never an empty one.
                await expect(applyAnyway(page)).toHaveCount(
                    mode === 'half' ? 1 : 0
                );
            } finally {
                await closeElectronApp(app);
            }
        });
    }

    test('« Appliquer quand même » applies the short list only on Hugo’s click (C221 c)', async ({
        dataDir,
    }) => {
        test.setTimeout(240_000);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                name: PORTAL,
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            const button = page.locator('[data-test-id="catalog-refresh"]');
            await expect(button).toBeEnabled({ timeout: 30_000 });
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
            const films = portal.lastFilms();
            const kept = films[0]!.stream_id;
            const before = await filmRow(page, playlistId, kept);
            const last = films.at(-1)!.stream_id;
            const listsBefore = portal.filmLists();

            portal.set('half');
            await button.click();
            await watchUntilIdle(page, button);
            await expect(toast(page)).toContainText(
                'the provider sent a much shorter list than usual'
            );
            // Refused until he clicks: nothing changed yet.
            expect(await filmRow(page, playlistId, last)).not.toBeNull();
            expect(portal.filmLists()).toBe(listsBefore + 1);
            await page.screenshot({
                path: test.info().outputPath('appliquer-quand-meme.png'),
            });

            await applyAnyway(page).click();
            await expect(toast(page)).toContainText(
                `${PORTAL} is up to date.`,
                {
                    timeout: 60_000,
                }
            );
            await watchUntilIdle(page, button);

            expect(portal.filmLists()).toBe(listsBefore + 2);
            expect(await filmRow(page, playlistId, last)).toBeNull();
            // A film the short list keeps keeps its id, so its favorite and history.
            expect((await filmRow(page, playlistId, kept))?.id).toBe(
                before!.id
            );
            await expect(applyAnyway(page)).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // 4-15, idea 15 « Me prévenir quand il arrive » (Hugo, 17 Nov 2026 at
    // 12:27: « me prévenir quand il arrive à un titre attendu »): a search
    // that finds nothing is kept with its account; the update that brings
    // its film says it once « à jour » is gone, and « Voir » opens it.
    test('a search that finds nothing waits for its film: « Actualiser » brings it, « Arrivé » after « à jour », « Voir » opens it (4-15)', async ({
        dataDir,
    }) => {
        test.setTimeout(240_000);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        type Kept = {
            term: string;
            playlistId: string;
            arrived?: { title: string; count: number };
            seen?: boolean;
        };
        const waited = () =>
            page.evaluate((): Kept[] =>
                JSON.parse(
                    localStorage.getItem('aurora-waited-searches') ?? '[]'
                )
            );
        try {
            await page.setViewportSize({ width: 1280, height: 800 });
            await addXtreamPortal(page, {
                name: PORTAL,
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
            expect(playlistId).toBeTruthy();

            // The film the next list adds: not there yet.
            await fillWorkspaceSearch(page, '', { submit: true });
            await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
            await fillWorkspaceSearch(page, ADDED_NAME);
            const ask = page.getByTestId('search-wait-ask');
            await expect(ask).toHaveText('Tell me when it arrives', {
                timeout: 30_000,
            });
            await expect(page.getByTestId('search-wait')).toContainText(
                'Aurora runs this search again at each catalog update.'
            );
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('prevenir-aucun-resultat.png'),
            });

            await ask.click();
            await expect(toast(page)).toHaveText(
                `You will be told: “${ADDED_NAME}”, as soon as it arrives`
            );
            await expect(page.getByTestId('search-wait-waiting')).toHaveText(
                `You will be told as soon as “${ADDED_NAME}” arrives at your provider.`
            );
            await expect(page.getByTestId('search-wait-stop')).toHaveText(
                'Stop waiting'
            );
            const [kept] = await waited();
            expect(kept?.term).toBe(ADDED_NAME);
            expect(kept?.playlistId).toBe(playlistId);
            expect(kept?.arrived).toBeUndefined();
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('prevenir-attendu.png'),
            });

            // The field emptied: « Tu attends », its line and its day.
            await fillWorkspaceSearch(page, '');
            const row = page.getByTestId('search-waited-row');
            await expect(row).toHaveCount(1);
            await expect(page.locator('#search-waited-title')).toHaveText(
                'You are waiting for'
            );
            const line = row.getByTestId('search-waited-open');
            await expect(line).toContainText(`“${ADDED_NAME}”`);
            await expect(line).toContainText('since ');
            await expect(row.getByTestId('search-waited-arrived')).toHaveCount(
                0
            );
            await page.screenshot({
                path: test.info().outputPath('prevenir-tu-attends.png'),
            });

            // « Actualiser » on Films: the provider now lists it.
            portal.set('changed');
            await page.getByTestId('bar-tab-movies').click();
            const button = page.locator('[data-test-id="catalog-refresh"]');
            await expect(button).toBeEnabled({ timeout: 30_000 });
            await button.click();
            await watchUntilIdle(page, button);
            await expect(toast(page)).toContainText(
                `${PORTAL} is up to date: 1 new movie`
            );
            expect(await filmRow(page, playlistId, ADDED_ID)).not.toBeNull();

            // « à jour » first; once it is gone, the arrival, which stays.
            const arrival = page.getByTestId('xtream-new-titles-toast');
            await expect(arrival).toHaveText(
                `Arrived: ${ADDED_NAME} — you were waiting for “${ADDED_NAME}”`,
                { timeout: 30_000 }
            );
            await expect(
                page.locator('.mat-mdc-snack-bar-label', {
                    hasText: 'is up to date',
                })
            ).toHaveCount(0);
            const [arrived] = await waited();
            expect(arrived?.arrived?.title).toBe(ADDED_NAME);
            expect(arrived?.seen).toBe(false);
            await page.screenshot({
                path: test.info().outputPath('prevenir-arrive.png'),
            });

            // « Voir »: the account's search on the term, its film found;
            // seen, so never said again.
            await page.getByTestId('xtream-new-titles-toast-view').click();
            await expect(page).toHaveURL(
                (url) =>
                    url.pathname.endsWith(
                        `/workspace/xtreams/${playlistId}/search`
                    ) && url.searchParams.get('q') === ADDED_NAME
            );
            await expect(
                page.locator('app-search-layout app-content-card').first()
            ).toBeVisible({ timeout: 30_000 });
            await expect(page.getByTestId('search-wait')).toHaveCount(0);
            await expect.poll(async () => (await waited())[0]?.seen).toBe(true);

            // « Tu attends » shows it arrived; its cross: waited no more.
            await fillWorkspaceSearch(page, '');
            await expect(row.getByTestId('search-waited-arrived')).toHaveText(
                'Arrived'
            );
            await expect(line).toContainText(ADDED_NAME);
            await row.getByTestId('search-waited-remove').click();
            await expect(row).toHaveCount(0);
            expect(await waited()).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
