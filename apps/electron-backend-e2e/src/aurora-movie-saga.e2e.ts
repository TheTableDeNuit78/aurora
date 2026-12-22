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
} from './electron-test-fixtures';

// Idea 20 (notes/comparaison-aurora/CHOISIES.md:94; Hugo, 22 Nov 2026 at
// 14:45: « prend en compte que le reste dans ton tableau c'est a faire »): on
// a film's sheet, the other films of its saga, above « Titres similaires », as
// the old Aurora's sheet put them (MovieDetailPage.tsx:643-650) — in the order
// they came out, only those the account has. The `marketing` portal's first
// category opens on « Black Harbor »; TMDB is answered here.

// TMDB's French names end on « - Saga » (« Star Wars - Saga »): the row's
// title says it once (seen twice in the exe on 23 Nov 2026).
const SAGA = { id: 7_001, name: 'Harbor - Saga' };

/** TMDB's films; `saga: true` puts one in SAGA. */
const FILMS = [
    { id: 93_001, title: 'Black Harbor', day: '2026-01-01', saga: true },
    { id: 93_002, title: 'House of Tides', day: '2025-05-01', saga: true },
    { id: 93_003, title: 'White Room Six', day: '2026-02-01', saga: true },
    // No day at TMDB yet: last, as an announced film.
    { id: 93_004, title: 'Copper Rain', day: '', saga: true },
    // Not in the account: never shown.
    { id: 93_005, title: 'The Harbor Prequel', day: '2010-01-01', saga: true },
    { id: 93_006, title: 'Signal Nine', day: '2026-03-01', saga: false },
];

function tmdbFilm(film: (typeof FILMS)[number]) {
    return {
        id: film.id,
        title: film.title,
        original_title: film.title,
        release_date: film.day,
        overview: '',
        genres: [],
        credits: { cast: [], crew: [] },
        belongs_to_collection: film.saga
            ? { id: SAGA.id, name: SAGA.name, poster_path: null }
            : null,
        // « Signal Nine », similar to « Black Harbor », opens a sheet with no
        // saga; its own similar row says its details have landed. TMDB also
        // recommends a film of the saga, as it does (S2-16): the saga row
        // shows it, « Similar titles » no more.
        recommendations: {
            results:
                film.title === 'Black Harbor'
                    ? [
                          {
                              id: 93_002,
                              title: 'House of Tides',
                              release_date: '2025-05-01',
                          },
                          {
                              id: 93_006,
                              title: 'Signal Nine',
                              release_date: '2026-03-01',
                          },
                      ]
                    : film.title === 'Signal Nine'
                      ? [
                            {
                                id: 93_001,
                                title: 'Black Harbor',
                                release_date: '2026-01-01',
                            },
                        ]
                      : [],
        },
    };
}

/** TMDB's answers; counts the `/collection/{id}` requests. */
async function routeTmdb(page: Page): Promise<() => number> {
    let collectionRequests = 0;
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/search/movie')) {
            const query = (url.searchParams.get('query') ?? '').toLowerCase();
            return route.fulfill({
                json: {
                    page: 1,
                    total_pages: 1,
                    results: FILMS.filter(
                        (film) => film.title.toLowerCase() === query
                    ).map(tmdbFilm),
                },
            });
        }
        if (url.pathname.endsWith(`/collection/${SAGA.id}`)) {
            collectionRequests += 1;
            // TMDB's own order is not the order they came out.
            const order = [93_004, 93_003, 93_005, 93_001, 93_002];
            return route.fulfill({
                json: {
                    id: SAGA.id,
                    name: SAGA.name,
                    parts: order.flatMap((id) =>
                        FILMS.filter((item) => item.id === id).map((film) => ({
                            id: film.id,
                            title: film.title,
                            release_date: film.day,
                            poster_path: null,
                        }))
                    ),
                },
            });
        }
        const film = FILMS.find((item) =>
            url.pathname.endsWith(`/movie/${item.id}`)
        );
        if (film) {
            return route.fulfill({ json: tmdbFilm(film) });
        }
        // The provider's own `tmdb_id` (its stream id): unknown, so the
        // title search decides, as it does for a wrong provider id.
        return route.fulfill({ status: 404, json: { status_code: 34 } });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
    return () => collectionRequests;
}

async function openBlackHarbor(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: 'Black Harbor' })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(
        'Black Harbor',
        { timeout: 20_000 }
    );
}

function cardTitles(rail: Locator): Promise<string[]> {
    return rail.locator('.similar-card__title').allInnerTexts();
}

test('@electron @aurora shows the other films of its saga above « Similar titles »', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        const collectionRequests = await routeTmdb(page);
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await openBlackHarbor(page);

        const saga = page.getByTestId('tmdb-saga');
        await expect(saga.locator('.similar-card').first()).toBeVisible({
            timeout: 20_000,
        });
        await expect(saga.locator('.section-header__title')).toHaveText(
            'Collection — Harbor'
        );
        // In the order they came out, the open film out, the one the account
        // lacks out, the one with no day last.
        expect(await cardTitles(saga)).toEqual([
            'House of Tides',
            'White Room Six',
            'Copper Rain',
        ]);
        await expect(saga.locator('.similar-card__year')).toHaveText([
            '2025',
            '2026',
        ]);

        // The first row under the head, then « Similar titles »: the old
        // sheet's order.
        const similar = page.getByTestId('tmdb-similar');
        // S2-16: « House of Tides » is the saga's, shown once, above; read
        // again until the saga lands, when its card leaves this row.
        await expect
            .poll(() => cardTitles(similar), { timeout: 20_000 })
            .toEqual(['Signal Nine']);
        const rows = page.locator('.shell__extras [detail-extras] > *');
        await expect(rows.nth(0).getByTestId('tmdb-saga')).toHaveCount(1);
        await expect(rows.nth(1).getByTestId('tmdb-similar')).toHaveCount(1);
        await page.screenshot({
            path: test.info().outputPath('saga-row.png'),
        });

        // A card opens its film, whose own saga row comes from the cache.
        await saga
            .locator('.similar-card')
            .filter({ hasText: 'White Room Six' })
            .click();
        await expect(page.locator('.details__title')).toContainText(
            'White Room Six',
            { timeout: 20_000 }
        );
        await expect
            .poll(() => cardTitles(saga), { timeout: 20_000 })
            .toEqual(['House of Tides', 'Black Harbor', 'Copper Rain']);
        expect(collectionRequests()).toBe(1);

        // A film in no saga: no row, and nothing left of the last one.
        await page.goBack();
        await expect(page.locator('.details__title')).toContainText(
            'Black Harbor',
            { timeout: 20_000 }
        );
        await similar
            .locator('.similar-card')
            .filter({ hasText: 'Signal Nine' })
            .click();
        await expect(page.locator('.details__title')).toContainText(
            'Signal Nine',
            { timeout: 20_000 }
        );
        await expect(similar.locator('.similar-card')).toHaveText(
            /Black Harbor/,
            { timeout: 20_000 }
        );
        await expect(saga).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
