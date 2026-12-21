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

// C154 a (Hugo, 27 Nov 2026 at 02:21: « Ça serait bien de voir tous les
// acteurs qui sont dans ce film » ; 02:25: « Ouais, tout les acteurs. sans se
// trompe sur les acteurs. »): the « Cast & crew » row shows the whole cast
// TMDB gives, in billing order, each person once. It used to stop at ten.

// Route mocks must stay authoritative across reloads of the production PWA.
test.use({ serviceWorkers: 'block' });

const params = { username: DEFAULT_USERNAME, password: DEFAULT_PASSWORD };
const RELEASE_DATE = '2024-05-03';

interface Person {
    id: number;
    name: string;
    character?: string;
    order: number;
}

const actors = (count: number, from: number, label: string): Person[] =>
    Array.from({ length: count }, (_, index) => ({
        id: from + index,
        name: `${label} ${String(index + 1).padStart(2, '0')}`,
        character: `Role ${index + 1}`,
        order: index,
    }));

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

/** The provider's title renamed, without a TMDB id: the match goes by search. */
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
            if (idKey === 'stream_id') payload.info.releasedate = RELEASE_DATE;
            else payload.info.releaseDate = RELEASE_DATE;
            if (payload.movie_data) payload.movie_data.name = name;
        }
        await route.fulfill({ response, json: body });
    });
}

/** TMDB matching the provider's name, with the credits given. */
async function routeTmdb(
    page: Page,
    providerName: string,
    credits: Record<string, unknown>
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
        if (path.includes('/person/'))
            return route.fulfill({ json: { id: 1, name: 'Person' } });
        return route.fulfill({
            json: {
                id: Number(path.split('/').pop()),
                title: providerName,
                name: providerName,
                overview: 'Le résumé venu de TMDB.',
                ...credits,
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

const rowNames = (page: Page) =>
    page.locator('[data-test-id="detail-cast-crew"] .person__name');

test('@full-cast a film shows its whole cast, in billing order, each once', async ({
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
    const providerName = 'Synthetic Movie Full Cast';
    const cast = actors(40, 7000, 'Example Actor');
    // TMDB lists an actor who plays two parts twice: one card, both parts.
    const twin = { ...cast[4], character: 'Role 5 bis', order: 41 };
    await renameAtProvider(page, 'stream_id', movie.stream_id, providerName);
    await routeTmdb(page, providerName, {
        credits: {
            cast: [...cast].reverse().concat(twin),
            crew: [{ id: 6999, name: 'Example Director', job: 'Director' }],
        },
    });
    await enableTmdb(page);
    await page.goto('/');
    await addXtreamPortal(page);
    await page
        .locator(`[data-category-id="${movie.category_id}"]`)
        .first()
        .click();
    await page.getByText(providerName, { exact: true }).first().click();

    await expect(rowNames(page)).toHaveText([
        'Example Director',
        ...cast.map((person) => person.name),
    ]);
    await expect(
        page
            .locator('[data-test-id="detail-cast-crew"] .person')
            .filter({ hasText: 'Example Actor 05' })
            .locator('.person__role')
    ).toHaveText('Role 5 / Role 5 bis');
    // The head of the sheet keeps its three names and « and more ».
    await expect(
        page.locator('[data-test-id="detail-credits-cast"]')
    ).toContainText('Example Actor 01, Example Actor 02, Example Actor 03');
    await expect(
        page.locator('[data-test-id="detail-credits-cast"] .credits__more')
    ).toBeVisible();
    await page.screenshot({
        path: testInfo.outputPath('fiche-40-acteurs.png'),
    });
});

/**
 * In the page, from the click on the film's card: the title in place
 * (« contenu ») and the row with all its people (« rangee »), frame by frame.
 */
function openSheetInPage({
    name,
    people,
}: {
    name: string;
    people: number;
}): Promise<{ contenu: number | null; rangee: number | null }> {
    const visible = (element: Element | null) => {
        if (!element?.isConnected) return false;
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
    };
    const label = [
        ...document.querySelectorAll('app-grid-list mat-card *'),
    ].find(
        (element) =>
            element.children.length === 0 &&
            element.textContent?.trim() === name &&
            visible(element)
    ) as HTMLElement | undefined;
    if (!label) return Promise.resolve({ contenu: null, rangee: null });
    return new Promise((done) => {
        const start = performance.now();
        label.click();
        const result = {
            contenu: null as number | null,
            rangee: null as number | null,
        };
        const frame = () => {
            const elapsed = Math.round(performance.now() - start);
            const title = document.querySelector('h1.details__title');
            if (
                result.contenu === null &&
                visible(title) &&
                title?.textContent?.trim()
            )
                result.contenu = elapsed;
            const row = document.querySelectorAll(
                '[data-test-id="detail-cast-crew"] .person'
            );
            if (result.rangee === null && row.length >= people)
                result.rangee = elapsed;
            if (
                (result.contenu !== null && result.rangee !== null) ||
                elapsed > 15_000
            )
                done(result);
            else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    });
}

// The cost of the whole cast, measured (C154 a): 10 against 80 actors,
// alternated, 3 passes, with and without animations. Only on
// AURORA_MESURE_1J=1, one worker: `--workers=1 --grep @full-cast-mesure`.
// AURORA_MESURE_1J_CV=1: every pass with content-visibility (see below);
// =ab: each pass twice, without then with it, alternated in one build.
const contentVisibilityVariants =
    process.env['AURORA_MESURE_1J_CV'] === 'ab'
        ? [false, true]
        : [process.env['AURORA_MESURE_1J_CV'] === '1'];
for (const reduced of [false, true]) {
    for (const pass of [1, 2, 3]) {
        for (const count of [10, 80]) {
            for (const contentVisibility of contentVisibilityVariants) {
                test(`@full-cast-mesure ${count} actors, pass ${pass}${reduced ? ', reduced motion' : ''}${contentVisibility ? ', content-visibility' : ''}`, async ({
                    page,
                    request,
                }) => {
                    test.skip(
                        process.env['AURORA_MESURE_1J'] !== '1',
                        'a measure, on AURORA_MESURE_1J=1 only'
                    );
                    test.setTimeout(120_000);
                    if (reduced)
                        await page.emulateMedia({ reducedMotion: 'reduce' });
                    await configureMockProviderBackend(page);
                    await interceptXtreamRequests(page);
                    const movie = await firstOf<{
                        stream_id: number;
                        category_id: string;
                    }>(request, 'get_vod_streams');
                    const providerName = 'Synthetic Movie Measured';
                    await renameAtProvider(
                        page,
                        'stream_id',
                        movie.stream_id,
                        providerName
                    );
                    await routeTmdb(page, providerName, {
                        credits: {
                            cast: actors(count, 7000, 'Example Actor'),
                            crew: [
                                {
                                    id: 6999,
                                    name: 'Example Director',
                                    job: 'Director',
                                },
                            ],
                        },
                    });
                    await enableTmdb(page);
                    await page.goto('/');
                    // AURORA_MESURE_1J_CV (window 1, 27 Nov 2026, 06:55): the
                    // same measure with the people off screen skipped by
                    // content-visibility, injected here — the app is untouched.
                    // It tells whether the +6 ms of 80 actors (warm, reduced
                    // motion) is style and layout, which this would cut, or
                    // Angular creating the people, which it would not.
                    if (contentVisibility)
                        await page.addStyleTag({
                            content:
                                '[data-test-id="detail-cast-crew"] .person { content-visibility: auto; contain-intrinsic-size: auto 96px 140px; }',
                        });
                    await addXtreamPortal(page);
                    await page
                        .locator(`[data-category-id="${movie.category_id}"]`)
                        .first()
                        .click();
                    const card = page
                        .getByText(providerName, { exact: true })
                        .first();
                    await card.waitFor();
                    await page.waitForTimeout(1000);
                    const people = count + 1;
                    const froid = await page.evaluate(openSheetInPage, {
                        name: providerName,
                        people,
                    });
                    await page.waitForTimeout(1000);
                    await page.goBack();
                    await card.waitFor();
                    await page.waitForTimeout(1000);
                    // Chromium's own counters around the warm open: where the
                    // time goes (script, style, layout), in ms.
                    const cdp = await page.context().newCDPSession(page);
                    await cdp.send('Performance.enable');
                    const counters = async () =>
                        Object.fromEntries(
                            (
                                await cdp.send('Performance.getMetrics')
                            ).metrics.map((m) => [m.name, m.value])
                        ) as Record<string, number>;
                    const before = await counters();
                    const chaud = await page.evaluate(openSheetInPage, {
                        name: providerName,
                        people,
                    });
                    const after = await counters();
                    const spent = (name: string) =>
                        Math.round(
                            ((after[name] ?? 0) - (before[name] ?? 0)) * 10000
                        ) / 10;
                    const cout = {
                        script: spent('ScriptDuration'),
                        style: spent('RecalcStyleDuration'),
                        layout: spent('LayoutDuration'),
                        taches: spent('TaskDuration'),
                    };
                    const rangeeHaut = await page
                        .locator('[data-test-id="detail-cast-crew"]')
                        .evaluate((row) =>
                            Math.round(row.getBoundingClientRect().height)
                        );
                    console.log(
                        `MESURE-1J ${JSON.stringify({ count, pass, reduced, contentVisibility, froid, chaud, cout, rangeeHaut })}`
                    );
                    expect(froid.rangee).not.toBeNull();
                    expect(chaud.rangee).not.toBeNull();
                });
            }
        }
    }
}

test('@full-cast a series shows its whole run, then the newest arrivals', async ({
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
    const providerName = 'Synthetic Series Full Cast';
    const regulars = actors(14, 8000, 'Example Regular');
    const arrivals = actors(3, 8100, 'Example Arrival');
    await renameAtProvider(page, 'series_id', series.series_id, providerName);
    await routeTmdb(page, providerName, {
        aggregate_credits: {
            cast: regulars.map(({ character, ...person }) => ({
                ...person,
                roles: [{ character, episode_count: 8 }],
            })),
        },
        credits: { cast: [regulars[0], ...arrivals], crew: [] },
        created_by: [{ id: 7999, name: 'Example Creator' }],
    });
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

    await expect(rowNames(page)).toHaveText([
        'Example Creator',
        ...regulars.map((person) => person.name),
        ...arrivals.map((person) => person.name),
    ]);
});
