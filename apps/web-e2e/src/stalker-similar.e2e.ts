import { expect, test } from './fixtures';
import { setSwitch } from './e2e-helpers';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';

test.use({ serviceWorkers: 'block' });

const scenarios = [
    {
        media: 'movie',
        title: 'Fictional Harbor',
        similar: 'Fictional Crossing',
        from: 'catalog',
        sameCategory: false,
    },
    {
        media: 'movie',
        title: 'Fictional Harbor',
        similar: 'Fictional Crossing',
        from: 'catalog',
        sameCategory: true,
    },
    {
        media: 'tv',
        title: 'Fictional Station',
        similar: 'Fictional Platform',
        from: 'catalog',
        sameCategory: true,
    },
    {
        media: 'movie',
        title: 'Fictional Harbor',
        similar: 'Fictional Crossing',
        from: 'search',
        sameCategory: true,
    },
] as const;

/** What a part asks for, and what the portal and TMDB answer meanwhile. */
function prepare({
    media,
    title,
    similar,
    from,
    sameCategory,
}: (typeof scenarios)[number]) {
    const pagedCatalog = from === 'catalog' && media === 'movie';
    const scenario = pagedCatalog
        ? `catalog (${sameCategory ? 'same category' : 'another category'})`
        : from;
    const categoryId = '2001';
    const similarCategoryId = sameCategory ? categoryId : '2002';
    const row = (id: string, name: string, category = categoryId) => ({
        id,
        name,
        o_name: name,
        category_id: category,
        year: '2024',
        ...(media === 'tv' ? { is_series: '1' } : {}),
    });
    const searchPageOne = Array.from({ length: 40 }, (_, index) =>
        row(String(93000 + index), `Fictional search result ${index + 1}`)
    );
    return {
        media,
        title,
        similar,
        from,
        sameCategory,
        pagedCatalog,
        scenario,
        categoryId,
        similarCategoryId,
        row,
        searchPageOne,
    };
}

test('@stalker shows a trailer and opens a similar title, from a paged catalog (another category, the same one), from a series and from a search', async ({
    page,
}) => {
    test.setTimeout(150_000);
    // The part under way: the portal and TMDB answer for it.
    let current = prepare(scenarios[0]);
    let laterSearchPages = 0;
    let laterCatalogPages = 0;
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    await page.route('**/localhost:3000/stalker**', (route) => {
        const {
            title,
            similar,
            from,
            sameCategory,
            pagedCatalog,
            categoryId,
            similarCategoryId,
            row,
            searchPageOne,
        } = current;
        const params = new URL(route.request().url()).searchParams;
        if (
            pagedCatalog &&
            !sameCategory &&
            params.get('action') === 'get_categories' &&
            params.get('type') === 'vod'
        ) {
            return route.fulfill({
                json: {
                    payload: {
                        js: [
                            { id: categoryId, title: 'Fixture genre' },
                            { id: similarCategoryId, title: 'Other genre' },
                        ],
                    },
                },
            });
        }
        if (params.get('action') !== 'get_ordered_list') {
            return route.fallback();
        }
        const search = params.get('search');
        if (
            pagedCatalog &&
            !search &&
            !params.get('movie_id') &&
            params.get('category') === categoryId
        ) {
            const firstPage = params.get('p') === '1';
            if (!firstPage) laterCatalogPages++;
            const data = firstPage ? searchPageOne : [row('91001', title)];
            return route.fulfill({
                json: { payload: { js: { data, total_items: 41 } } },
            });
        }
        if (from === 'search' && search === title) {
            if (params.get('p') === '2') laterSearchPages++;
            const data =
                params.get('p') === '1' ? searchPageOne : [row('91001', title)];
            return route.fulfill({
                json: { payload: { js: { data, total_items: 41 } } },
            });
        }
        const data =
            params.get('type') !== 'vod' || params.get('movie_id')
                ? []
                : search === similar
                  ? [row('91002', similar, similarCategoryId)]
                  : search && search !== title
                    ? []
                    : [row('91001', title)];
        return route.fulfill({
            json: {
                payload: {
                    js: {
                        data,
                        total_items: data.length,
                        max_page_items: 20,
                    },
                },
            },
        });
    });
    await page.route('https://api.themoviedb.org/**', (route) => {
        const { media, title, similar } = current;
        const url = new URL(route.request().url());
        const item = (id: number, name: string) => ({
            id,
            ...(media === 'movie'
                ? {
                      title: name,
                      original_title: name,
                      release_date: '2024-05-06',
                  }
                : {
                      name,
                      original_name: name,
                      first_air_date: '2024-05-06',
                  }),
            original_language: 'en',
            overview: 'A fictional story.',
        });
        if (url.pathname.includes('/search/')) {
            return route.fulfill({
                json: {
                    results:
                        url.searchParams.get('query') === title
                            ? [item(91001, title)]
                            : [],
                },
            });
        }
        return route.fulfill({
            json: {
                ...item(91001, title),
                videos: {
                    results: [
                        {
                            key: 'FakeClip_01',
                            site: 'YouTube',
                            type: 'Trailer',
                            official: true,
                        },
                    ],
                },
                recommendations: {
                    results: [
                        item(91002, similar),
                        item(91003, 'Fictional Unavailable'),
                    ],
                },
            },
        });
    });
    // A player that says, on its page, that it was asked to play.
    let trailerLoads = 0;
    await page.route('https://www.youtube-nocookie.com/**', (route) => {
        trailerLoads++;
        return route.fulfill({
            contentType: 'text/html',
            body: `<title>Fictional trailer</title><script>
                addEventListener('message', ({ data }) => {
                    if (String(data).includes('playVideo'))
                        document.documentElement.dataset.asked = 'play';
                });
            </script>`,
        });
    });

    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page
        .locator('[data-test-id="tmdb-api-key"]')
        .fill('fictional-fixture-key');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(
        page.getByRole('button', { name: 'Save changes' })
    ).toBeHidden();
    await page.goto('/');
    await addStalkerPortal(page, {
        name: 'Fictional Portal',
        mac: '00:1A:79:7C:00:02',
    });
    const portalPath = new URL(page.url()).pathname;

    for (const part of scenarios) {
        current = prepare(part);
        laterSearchPages = 0;
        laterCatalogPages = 0;
        const {
            media,
            title,
            similar,
            from,
            pagedCatalog,
            scenario,
            categoryId,
            similarCategoryId,
        } = current;
        await test.step(`a similar ${media} from ${scenario}`, async () => {
            const origin = portalPath.replace(
                /\/vod(?:\/.*)?$/,
                from === 'catalog'
                    ? `/vod/${categoryId}`
                    : `/search?q=${encodeURIComponent(title)}`
            );
            await page.goto(origin);
            const results = page.locator(
                pagedCatalog
                    ? 'app-grid-list'
                    : 'app-search-layout .results-container'
            );
            if (from === 'search' || pagedCatalog) {
                await expect(
                    page.getByRole('button', {
                        name: 'Fictional search result 1',
                        exact: true,
                    })
                ).toBeVisible();
                await results.evaluate((element) => {
                    element.scrollTop = element.scrollHeight;
                });
            }
            await page
                .getByRole('button', { name: title, exact: true })
                .click();

            const trailer = page.getByTestId(
                media === 'movie' ? 'vod-trailer' : 'series-trailer'
            );
            // 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026): the player loads
            // while the pointer rests on the button; the modal takes it as it
            // is, never loaded again, and asks it to play.
            trailerLoads = 0;
            await trailer.hover();
            await expect.poll(() => trailerLoads).toBe(1);
            await expect(page.getByRole('dialog')).toBeHidden();
            await trailer.click();
            await expect(
                page
                    .getByRole('dialog')
                    .locator('iframe')
                    .contentFrame()
                    .locator('html')
            ).toHaveAttribute('data-asked', 'play');
            expect(trailerLoads).toBe(1);
            await page.keyboard.press('Escape');
            await expect(page.getByRole('dialog')).toBeHidden();

            // WebKit does not give a button keyboard focus on pointer click.
            await trailer.focus();
            await trailer.press('Enter');
            await expect(
                page.getByRole('dialog').locator('iframe')
            ).toHaveAttribute('src', /FakeClip_01/);
            await page.keyboard.press('Escape');
            await expect(page.getByRole('dialog')).toBeHidden();
            await expect(trailer).toBeFocused();

            const rail = page.locator('[data-test-id="tmdb-similar"]');
            await expect(rail).toBeVisible();
            await expect(
                rail.getByRole('button', { name: /Fictional Unavailable/ })
            ).toHaveCount(0);
            await rail
                .getByRole('button', { name: new RegExp(similar) })
                .click();
            await expect(
                page.getByRole('heading', { name: similar, exact: true })
            ).toBeVisible();
            if (pagedCatalog) {
                expect(
                    new URL(page.url()).pathname.endsWith(
                        `/vod/${similarCategoryId}`
                    )
                ).toBe(true);
            }
            await page
                .locator('[data-test-id="workspace-header-back"]')
                .click();
            await expect(
                page.getByRole('heading', { name: title, exact: true })
            ).toBeVisible();
            expect(
                decodeURI(
                    new URL(page.url()).pathname + new URL(page.url()).search
                )
            ).toBe(decodeURI(origin));
            if (from === 'search' || pagedCatalog) {
                await page
                    .locator('[data-test-id="workspace-header-back"]')
                    .click();
                await expect(
                    results.getByRole('button', { name: title, exact: true })
                ).toBeVisible();
                await expect
                    .poll(() =>
                        results.evaluate((element) => element.scrollTop)
                    )
                    .toBeGreaterThan(500);
                expect(
                    pagedCatalog ? laterCatalogPages : laterSearchPages
                ).toBe(1);
            }
        });
    }
});
