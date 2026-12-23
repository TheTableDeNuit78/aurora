import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { setSwitch } from './e2e-helpers';
import { m3uChannel } from './m3u-channels.helpers';
import { configureMockProviderBackend } from './provider-target-route';
import { waitForSheetHeadSettled } from './sheet-head.helpers';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';
import { expectActiveSource, openAddPlaylist } from './workspace-bar.helpers';

/**
 * The old Aurora had one movie sheet and one series sheet, whatever the
 * source (notes/ecrans-ancien/fiche-film.md, fiche-serie.md). The Stalker
 * sheets (and the M3U movie's) say the same things in the same places as the
 * Xtream ones (aurora-movie-sheet-look, aurora-series-sheet-look): the year
 * beside the title, the language first among the chips, the star, the credits
 * under the summary, a series' buttons under its seasons.
 */
test.use({ serviceWorkers: 'block', viewport: { width: 1600, height: 900 } });

const CATEGORY_ID = '2001';
const MOVIE = 'FR - Fictional Harbor (2024)';
const SERIES = 'FR - Fictional Station (2024)';

const IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#1b3a5c"/><stop offset="1" stop-color="#5c1b3a"/></linearGradient></defs><rect width="500" height="750" fill="url(#g)"/></svg>`;

async function serveTmdb(page: Page, media: 'movie' | 'tv'): Promise<void> {
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: IMAGE })
    );
    await page.route('https://api.themoviedb.org/**', (route) => {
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
            overview: 'A fictional story, told in one short summary.',
            vote_count: 900,
            vote_average: 7.455,
            poster_path: '/poster.jpg',
            backdrop_path: '/backdrop.jpg',
        });
        if (url.pathname.includes('/search/')) {
            return route.fulfill({
                json: {
                    results: [
                        item(
                            91001,
                            media === 'movie'
                                ? 'Fictional Harbor'
                                : 'Fictional Station'
                        ),
                    ],
                },
            });
        }
        if (url.pathname.includes('/season/')) {
            return route.fulfill({ json: { season_number: 1, episodes: [] } });
        }
        return route.fulfill({
            json: {
                ...item(
                    91001,
                    media === 'movie' ? 'Fictional Harbor' : 'Fictional Station'
                ),
                runtime: 112,
                status: media === 'movie' ? 'Released' : 'Ended',
                genres: [
                    { id: 18, name: 'Drama' },
                    { id: 53, name: 'Thriller' },
                ],
                origin_country: ['IT'],
                production_countries: [{ iso_3166_1: 'IT', name: 'Italy' }],
                credits: {
                    cast: ['Mara Venn', 'Elias Shore', 'Tomas Bell'].map(
                        (name, order) => ({ id: order + 1, name, order })
                    ),
                    crew: [{ id: 9, name: 'Nadia Rook', job: 'Director' }],
                },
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
                    results: [item(91002, 'Fictional Crossing')],
                },
            },
        });
    });
}

async function enableTmdb(page: Page): Promise<void> {
    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page
        .locator('[data-test-id="tmdb-api-key"]')
        .fill('fictional-fixture-key');
    const save = page.getByRole('button', { name: 'Save changes' });
    await save.click();
    await expect(save).toBeHidden();
    await page.goto('/');
}

/** One movie and one series with two seasons, as a portal sends them. */
async function serveStalkerRows(page: Page): Promise<void> {
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    const row = (id: string, name: string, extra: object = {}) => ({
        id,
        name,
        o_name: name,
        category_id: CATEGORY_ID,
        year: '2024',
        screenshot_uri: 'https://image.tmdb.org/t/p/w500/poster.jpg',
        description: 'A fictional story, told in one short summary.',
        director: 'Nadia Rook',
        actors: 'Mara Venn, Elias Shore, Tomas Bell',
        genres_str: 'Drama, Thriller',
        rating_imdb: '7.455',
        ...extra,
    });
    await page.route('**/localhost:3000/stalker**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
            params.get('action') !== 'get_ordered_list' ||
            params.get('type') !== 'vod'
        ) {
            return route.fallback();
        }
        const movieId = params.get('movie_id');
        const search = params.get('search');
        const rows = !movieId
            ? search && search !== 'Fictional Crossing'
                ? []
                : search
                  ? [row('91002', 'Fictional Crossing (2024)')]
                  : [
                        row('91001', MOVIE),
                        row('91003', SERIES, { is_series: '1' }),
                    ]
            : params.has('season_id')
              ? [1, 2].map((number) => ({
                    id: `episode-${params.get('season_id')}-${number}`,
                    is_episode: true,
                    series_number: number,
                    name: `Episode ${number}`,
                }))
              : [1, 2].map((number) => ({
                    id: `season-${number}`,
                    video_id: movieId,
                    name: `Season ${number}`,
                    season_number: String(number),
                    is_season: true,
                }));
        return route.fulfill({
            json: {
                payload: {
                    js: {
                        data: rows,
                        total_items: rows.length,
                        max_page_items: 20,
                    },
                },
            },
        });
    });
}

async function openStalkerSheet(page: Page, name: RegExp): Promise<void> {
    await addStalkerPortal(page, {
        name: 'Fictional Portal',
        mac: '00:1A:79:7C:00:0A',
    });
    await page.goto(
        new URL(page.url()).pathname.replace(
            /\/vod(?:\/.*)?$/,
            `/vod/${CATEGORY_ID}`
        )
    );
    await page.getByRole('button', { name }).first().click();
    await expect(
        page.locator('app-content-hero .details__heading')
    ).toBeVisible();
    // TMDB's answer (its countries are nowhere else) has been merged.
    await expect(
        page
            .locator('app-content-hero .details__tags app-meta-chip')
            .filter({ hasText: 'Italy' })
    ).toBeVisible();
}

/** As read on screen (`innerText`), runs of spaces folded into one: the
 * genres and the countries are plain text since Discover left (C169 b). */
const chipTexts = (page: Page) =>
    page
        .locator('app-content-hero .details__tags app-meta-chip')
        .evaluateAll((elements) =>
            elements.map((element) =>
                (element as HTMLElement).innerText.replace(/\s+/g, ' ').trim()
            )
        );

const testIds = (scope: Locator) =>
    scope
        .locator('[data-testid]')
        .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute('data-testid'))
        );

async function bottom(locator: Locator): Promise<number> {
    const box = await locator.boundingBox();
    if (!box) throw new Error('no box');
    return box.y + box.height;
}

async function top(locator: Locator): Promise<number> {
    const box = await locator.boundingBox();
    if (!box) throw new Error('no box');
    return box.y;
}

/** The year on the title's line, dim; the name in front of it alone. */
async function expectHeading(page: Page, name: string): Promise<void> {
    const title = page.locator('app-content-hero .details__heading');
    await expect(title).toHaveText(
        new RegExp(`^\\s*${name}\\s+\\(2024\\)\\s*$`)
    );
    await expect(
        page.getByRole('heading', { level: 1, name, exact: true })
    ).toBeVisible();
    await expect(page.locator('app-content-hero .details__year')).toHaveCSS(
        'color',
        'rgb(148, 148, 164)'
    );
}

test('@web @stalker @aurora a Stalker movie sheet reads like the Xtream one', async ({
    page,
}, testInfo) => {
    await serveTmdb(page, 'movie');
    await serveStalkerRows(page);
    await enableTmdb(page);
    await openStalkerSheet(page, /Fictional Harbor/);
    await expect(page.locator('[data-testid="vod-trailer"]')).toBeVisible();
    await page.screenshot({
        path: testInfo.outputPath('stalker-film.png'),
        fullPage: true,
    });

    await expectHeading(page, 'Fictional Harbor');
    // The language, the genres in one chip, the note on one decimal, TMDB's
    // duration, the country; no year among them.
    expect(await chipTexts(page)).toEqual([
        'FR',
        'Drama, Thriller',
        '★ 7.5',
        '1 h 52',
        'Italy',
    ]);

    // Lire · Bande-annonce · ☆ Favoris · ✓ Vu · ⋯ (« Télécharger » is
    // Electron's); the two toggles carry their word (H26 4-5).
    const row = page.locator('app-content-hero .action-buttons');
    expect(await testIds(row)).toEqual([
        'vod-primary-action',
        'vod-trailer',
        'vod-favorite-toggle',
        'vod-watched-toggle',
        'vod-more-menu',
    ]);
    const star = row.locator('[data-testid="vod-favorite-toggle"] mat-icon');
    await expect(star).toHaveAttribute('data-mat-icon-name', 'star_border');
    await expect(row.locator('[data-testid="vod-favorite-toggle"]')).toHaveText(
        /^\s*Favorites\s*$/
    );
    await expect(row.locator('[data-testid="vod-watched-toggle"]')).toHaveText(
        /^\s*Watched\s*$/
    );
    await expect(row.locator('[data-testid="vod-primary-action"]')).toHaveText(
        /^\s*Play\s*$/
    );

    // « Réalisation » / « Avec » under the summary, the buttons after them.
    const credits = page.locator('app-content-hero .details__credits');
    await expect(credits).toContainText('Nadia Rook');
    // The places as they stay, not mid-glide (C145 d3).
    await waitForSheetHeadSettled(page);
    expect(await top(credits)).toBeGreaterThanOrEqual(
        await bottom(page.locator('app-content-hero .details__description'))
    );
    expect(await top(row)).toBeGreaterThanOrEqual(await bottom(credits));

    // « Titres similaires » right under the head, the cast after it.
    const similar = page.locator('[data-test-id="tmdb-similar"]');
    await expect(similar).toBeVisible();
    expect(
        await top(page.locator('app-cast-crew-row #detail-cast-crew'))
    ).toBeGreaterThan(await top(similar));

    await star.click();
    await expect(star).toHaveAttribute('data-mat-icon-name', 'star');

    // The sheet is the whole page; the categories come back with the grid.
    const categories = page.locator('.context-panel .category-item').first();
    await expect(categories).toBeHidden();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(
        page.getByRole('button', { name: /Fictional Harbor/ }).first()
    ).toBeVisible();
    await expect(categories).toBeVisible();
});

test('@web @stalker @aurora a Stalker series sheet reads like the Xtream one', async ({
    page,
}, testInfo) => {
    await serveTmdb(page, 'tv');
    await serveStalkerRows(page);
    await enableTmdb(page);
    await openStalkerSheet(page, /Fictional Station/);
    await expect(
        page.getByRole('heading', { name: 'Episode 1', exact: true })
    ).toBeVisible();
    await page.screenshot({
        path: testInfo.outputPath('stalker-serie.png'),
        fullPage: true,
    });

    await expectHeading(page, 'Fictional Station');
    expect(await chipTexts(page)).toEqual([
        'FR',
        'Drama, Thriller',
        '★ 7.5',
        '2 seasons',
        'Ended',
        'Italy',
    ]);

    // No button and no credits in the head: the title star left it for
    // « ☆ Favoris » in the row under the seasons (H26 4-5).
    const head = page.locator('app-content-hero');
    await expect(
        head.locator('[data-testid="series-favorite-toggle"]')
    ).toHaveCount(0);
    await expect(head.locator('app-detail-action-button')).toHaveCount(0);
    await expect(head.locator('app-detail-credits')).toHaveCount(0);

    // « ▶ Lire S01E01 » on one line, the trailer, « ☆ Favoris », ⋯ under
    // the seasons.
    const seasons = page.locator('app-season-container');
    const favorite = seasons.locator('[data-testid="series-favorite-toggle"]');
    await expect(favorite).toHaveText(/^\s*Favorites\s*$/);
    const star = favorite.locator('mat-icon');
    await expect(star).toHaveAttribute('data-mat-icon-name', 'star_border');
    const play = seasons.locator('[data-testid="series-quick-start"]');
    await expect(play).toHaveText(/^\s*Play S01E01\s*$/);
    await expect(
        seasons.locator('[data-testid="series-trailer"]')
    ).toBeVisible();
    await expect(
        seasons.locator('[data-testid="series-more-menu"]')
    ).toBeVisible();
    expect(await top(play)).toBeGreaterThan(
        await bottom(seasons.locator('.season-tabs').first())
    );

    await star.click();
    await expect(star).toHaveAttribute('data-mat-icon-name', 'star');
    await expect(
        page.locator('.context-panel .category-item').first()
    ).toBeHidden();
});

const FIXTURE_HOST = 'https://m3u-movie-fixture.local';

test('@web @m3u @aurora an M3U movie sheet reads like the Xtream one', async ({
    page,
}, testInfo) => {
    await serveTmdb(page, 'movie');
    await enableTmdb(page);
    await page.route(`${FIXTURE_HOST}/**`, (route) =>
        route.fulfill({
            contentType: 'video/webm',
            body: readFileSync(
                join(__dirname, 'fixtures/playback/episode.webm')
            ),
        })
    );
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog
        .getByLabel('Insert m3u(8) playlist as text')
        .fill(
            [
                '#EXTM3U',
                '#EXTINF:-1 group-title="Movies",FR - Fictional Harbor (2024)',
                `${FIXTURE_HOST}/harbor.mp4`,
            ].join('\n')
        );
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);
    await expectActiveSource(page, { detail: '1 channel' });
    await m3uChannel(page, 'Fictional Harbor').click();
    await expect(
        page.locator('app-m3u-vod-detail app-portal-inline-player video')
    ).toBeVisible();
    // The sheet itself: the player closed. While it played, « Lire » was gone
    // and its row, `:empty`, had no box: it fades in at its place. Before, it
    // flew from the head's top, 380 px down across the title and the credits
    // in 0.13 s (sonde of 26 Nov 2026 at 08:15): its top, read at each frame
    // until 0.4 s after it is back (a glide lasts 0.2 s), stays within the
    // head's 6 px entrance of its place.
    await page.keyboard.press('Escape');
    const rowTops = await page.evaluate(
        () =>
            new Promise<number[]>((resolve) => {
                const tops: number[] = [];
                const start = performance.now();
                let back = 0;
                const read = () => {
                    const now = performance.now();
                    const shown = document.querySelector(
                        'app-content-hero .action-buttons'
                    );
                    if (shown?.getClientRects().length) {
                        back ||= now;
                        tops.push(shown.getBoundingClientRect().top);
                    }
                    const done = back ? now - back > 400 : now - start > 3000;
                    if (!done) {
                        requestAnimationFrame(read);
                    } else {
                        resolve(tops);
                    }
                };
                requestAnimationFrame(read);
            })
    );
    const row = page.locator('app-content-hero .action-buttons');
    await expect(row.locator('[data-testid="m3u-vod-play"]')).toBeVisible();
    await page.screenshot({
        path: testInfo.outputPath('m3u-film.png'),
        fullPage: true,
    });
    // « Bande-annonce » beside it, on every sheet (3.57).
    await expect(row.locator('[data-testid="m3u-vod-trailer"]')).toHaveText(
        /^\s*Trailer\s*$/
    );

    await expectHeading(page, 'Fictional Harbor');
    expect(await chipTexts(page)).toEqual([
        'FR',
        'Drama, Thriller',
        '★ 7.5',
        '1 h 52',
    ]);
    await expect(row.locator('[data-testid="m3u-vod-play"]')).toHaveText(
        /^\s*Play\s*$/
    );
    const credits = page.locator('app-content-hero .details__credits');
    await expect(credits).toContainText('Nadia Rook');
    // The places as they stay, not mid-glide (C145 d3).
    await waitForSheetHeadSettled(page);
    expect(await top(row)).toBeGreaterThanOrEqual(await bottom(credits));
    const rowTop = await top(row);
    expect(rowTops.length).toBeGreaterThan(0);
    expect(
        Math.max(...rowTops.map((seen) => Math.abs(seen - rowTop)))
    ).toBeLessThanOrEqual(7);
});
