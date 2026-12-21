import type { APIRequestContext, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { setSwitch } from './e2e-helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    DEFAULT_USERNAME,
    DEFAULT_PASSWORD,
} from './xtream-series-playback.fixture';

// The old Aurora's sheet titled a film or a series with TMDB's title, the
// provider's name only without one (MovieDetailPage.tsx:275,
// SeriesDetailPage.tsx:729). Hugo, 21 Nov 2026 at 23:00 (« fait les 2 »):
// TMDB's title once enrichment matched, the provider's name as the hint.

// Route mocks must stay authoritative across reloads of the production PWA.
test.use({ serviceWorkers: 'block' });

const params = { username: DEFAULT_USERNAME, password: DEFAULT_PASSWORD };

/** One release date on both sides: `pickConfidentMatch` weighs the year. */
const RELEASE_DATE = '2024-05-03';

/** TMDB on, with a key, as a user turns it on in the settings. */
async function enableTmdb(page: Page): Promise<void> {
    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page.locator('[data-test-id="tmdb-api-key"]').fill('fixture-key');
    const save = page.getByRole('button', { name: 'Save changes' });
    await save.click();
    await expect(save).toBeHidden();
}

/**
 * The mock provider's answers with one title renamed, and no TMDB id of its
 * own: the match goes through TMDB's search, as for most provider titles.
 */
async function renameAtProvider(
    page: Page,
    idKey: 'stream_id' | 'series_id',
    id: number,
    name: string
): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route: Route) => {
        const original = new URL(route.request().url());
        const action = original.searchParams.get('action') ?? '';
        if (!/^get_(vod_streams|vod_info|series|series_info)$/.test(action))
            return route.fallback();
        const url = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        const payload = body.payload;
        if (Array.isArray(payload)) {
            for (const item of payload)
                if (Number(item[idKey]) === id) item.name = name;
        } else if (payload?.info && !Array.isArray(payload.info)) {
            payload.info.name = name;
            delete payload.info.tmdb_id;
            // The year TMDB's answer states too: a confident match needs it.
            if (idKey === 'stream_id') payload.info.releasedate = RELEASE_DATE;
            else payload.info.releaseDate = RELEASE_DATE;
            if (payload.movie_data) payload.movie_data.name = name;
        }
        await route.fulfill({ response, json: body });
    });
}

/** TMDB answering the provider's name with a French title of its own. */
async function routeTmdb(
    page: Page,
    providerName: string,
    frenchTitle: string
): Promise<void> {
    await page.route('https://api.themoviedb.org/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.includes('/season/'))
            return route.fulfill({ json: { episodes: [] } });
        if (path.includes('/search/'))
            return route.fulfill({
                json: {
                    results: [
                        {
                            id: 999,
                            title: providerName,
                            original_title: providerName,
                            name: providerName,
                            original_name: providerName,
                            release_date: RELEASE_DATE,
                            first_air_date: RELEASE_DATE,
                        },
                    ],
                },
            });
        return route.fulfill({
            json: {
                id: Number(path.split('/').pop()),
                title: frenchTitle,
                name: frenchTitle,
                overview: 'Le résumé venu de TMDB.',
                credits: { cast: [], crew: [] },
            },
        });
    });
}

async function firstOf<T>(
    request: APIRequestContext,
    action: string,
    extra: Record<string, string> = {}
): Promise<T> {
    const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
        params: { ...params, action, ...extra },
    });
    return (await response.json())[0] as T;
}

test("@tmdb-title a film's sheet takes TMDB's title, the provider's name on hover", async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    const movie = await firstOf<{ stream_id: number; category_id: string }>(
        request,
        'get_vod_streams'
    );
    const providerName = 'Synthetic Movie Alpha';
    await renameAtProvider(page, 'stream_id', movie.stream_id, providerName);
    await routeTmdb(page, providerName, 'Le Film Alpha');
    await enableTmdb(page);
    await page.goto('/');
    await addXtreamPortal(page);
    await page
        .locator(`[data-category-id="${movie.category_id}"]`)
        .first()
        .click();
    await page.getByText(providerName, { exact: true }).first().click();

    const title = page.locator('h1.details__title');
    await expect(title).toHaveText('Le Film Alpha');
    await expect(title).toHaveAttribute('title', providerName);
    await page.screenshot({
        path: testInfo.outputPath('fiche-titre-tmdb.png'),
    });

    // « Provider data » in the match dialog: the provider's name again.
    await page.getByTestId('vod-more-menu').click();
    await page.locator('[data-test-id="tmdb-match-menu"]').click();
    const dialog = page.getByRole('dialog');
    await dialog
        .getByRole('button', { name: 'Provider data', exact: true })
        .click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(title).toHaveText(providerName);
    await expect(title).not.toHaveAttribute('title', /.+/);
    await page.screenshot({
        path: testInfo.outputPath('fiche-nom-fournisseur.png'),
    });
});

test("@tmdb-title a series' sheet takes TMDB's name, the provider's on hover", async ({
    page,
    request,
}) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    const category = await firstOf<{
        category_id: string;
        category_name: string;
    }>(request, 'get_series_categories');
    const series = await firstOf<{ series_id: number }>(request, 'get_series', {
        category_id: category.category_id,
    });
    const providerName = 'Synthetic Series Beta';
    await renameAtProvider(page, 'series_id', series.series_id, providerName);
    await routeTmdb(page, providerName, 'La Série Bêta');
    await enableTmdb(page);
    await page.goto('/');
    await addXtreamPortal(page);
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: category.category_name })
        .first()
        .click();
    await page
        .locator('app-grid-list mat-card')
        .filter({ hasText: providerName })
        .first()
        .click();

    const title = page.locator('h1.details__title');
    await expect(title).toHaveText('La Série Bêta');
    await expect(title).toHaveAttribute('title', providerName);
});
