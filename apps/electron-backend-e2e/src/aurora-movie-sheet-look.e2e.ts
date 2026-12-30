import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    truncateSync,
} from 'fs';
import { join, parse } from 'path';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    leaveSettings,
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
import { chooseDownloadsTab } from './downloads-disk.helpers';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';
import { waitForSheetHeadSettled } from './support/sheet-head';
import {
    SUNK,
    box,
    css,
    expectOldMoreMenu,
    expectOldPageScrollbar,
    pressed,
} from './support/sheet-look';
import { openDownloads } from './workspace-bar.helpers';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';
import { waitForNativeXtreamSource } from './xtream-selection.e2e-support';

// A movie's sheet, in two journeys: without TMDB (its look, its « ⋯ », its
// buttons held, the file quality and the subtitles the provider lists, the
// film downloaded, then its own sheet on the disk), then with TMDB (its saga, « Similar titles », its words in
// French, and the films of his disk by saga). Each `test.step` was its own test, from the same start: ten
// launches of the app became two (Hugo, 22 Dec 2026 at 01:53: « les réduire
// au maximum, du coup les fusionner et mettre à jour »).
//
// Its look, redrawn on the old Aurora (Hugo, 17 Nov 2026 at 13:46: « le
// visuel à 100% » ; 18 Nov at 02:45: « tu fais comme avec accueil »). No
// capture of the old sheet exists: its own markup and stylesheet were rendered
// at 1600 × 900 (notes/fenetre-5-fiche-film/reference/rendre-fiche.cjs), and
// these numbers are read from that render (mesures-reference.json) and from
// notes/ecrans-ancien/fiche-film.md. `marketing` keeps fixed dates and the
// mock's own artwork; its first movie is « Black Harbor ».

const credentials = { username: 'marketing', password: 'marketing' };

/** The movie at `index` in the first category, opened from its card. */
async function openMovieCard(page: Page, index: number): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toBeVisible({
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
}

async function openBlackHarbor(page: Page): Promise<void> {
    await openMovieCard(page, 0);
    await expect(page.locator('.details__title')).toContainText(
        'Black Harbor',
        { timeout: 20_000 }
    );
}

function chipTexts(page: Page): Promise<string[]> {
    return page
        .locator('app-content-hero .details__tags app-meta-chip')
        .evaluateAll((elements) =>
            elements.map((element) =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            )
        );
}

async function vodRows(page: Page) {
    return page.evaluate(async () =>
        ((await window.electron?.downloadsGetList?.()) ?? [])
            .filter((row) => row.contentType === 'vod')
            .map((row) => ({
                id: row.id,
                status: row.status,
                filePath: row.filePath,
            }))
    );
}

// TMDB's French names end on « - Saga » (« Star Wars - Saga »): the row's
// title says it once (seen twice in the exe on 23 Nov 2026).
const SAGA = { id: 7_001, name: 'Harbor - Saga' };

/** TMDB's films; `saga: true` puts one in SAGA. */
const FILMS = [
    // The number its provider gives it too; the others', TMDB does not know.
    { id: 62_000, title: 'Black Harbor', day: '2026-01-01', saga: true },
    { id: 93_002, title: 'House of Tides', day: '2025-05-01', saga: true },
    { id: 93_003, title: 'White Room Six', day: '2026-02-01', saga: true },
    // No day at TMDB yet: last, as an announced film.
    { id: 93_004, title: 'Copper Rain', day: '', saga: true },
    // Not in the account: never shown.
    { id: 93_005, title: 'The Harbor Prequel', day: '2010-01-01', saga: true },
    { id: 93_006, title: 'Signal Nine', day: '2026-03-01', saga: false },
];

// S2-16, « Black Harbor » alone: TMDB's French answer keeps « Reality » in
// English, and its role words too.
const GENRES = [
    { id: 10_764, name: 'Reality' },
    { id: 18, name: 'Drama' },
];
const CAST = [
    {
        id: 501,
        name: 'Philippe Caubère',
        character: 'Uncle Jules',
        profile_path: null,
        order: 0,
    },
    {
        id: 502,
        name: 'Nathalie Roussel',
        character: 'Self (voice)',
        profile_path: null,
        order: 1,
    },
    {
        id: 503,
        name: 'Julien Ciamaca',
        character: 'Marcel',
        profile_path: null,
        order: 2,
    },
];

/**
 * What TMDB recommends beside a film. « Black Harbor »: « Signal Nine », and
 * a film of its saga, as TMDB does (S2-16): the saga row shows it, « Similar
 * titles » no more. « Signal Nine », in no saga: `similar`, whose release
 * dates give the cards their year line.
 */
function recommended(title: string, similar: readonly string[]) {
    if (title === 'Black Harbor') {
        return [
            {
                id: 93_002,
                title: 'House of Tides',
                release_date: '2025-05-01',
            },
            { id: 93_006, title: 'Signal Nine', release_date: '2026-03-01' },
        ];
    }
    if (title !== 'Signal Nine') return [];
    return similar.map((name, index) => ({
        id: 94_001 + index,
        title: name,
        release_date: `${2018 - index}-05-01`,
    }));
}

function tmdbFilm(film: (typeof FILMS)[number], similar: readonly string[]) {
    const harbor = film.title === 'Black Harbor';
    return {
        id: film.id,
        title: film.title,
        original_title: film.title,
        release_date: film.day,
        overview: '',
        genres: harbor ? GENRES : [],
        credits: { cast: harbor ? CAST : [], crew: [] },
        belongs_to_collection: film.saga
            ? { id: SAGA.id, name: SAGA.name, poster_path: null }
            : null,
        recommendations: { results: recommended(film.title, similar) },
    };
}

/** TMDB's answers; counts the `/collection/{id}` requests. */
async function routeTmdb(
    page: Page,
    similar: readonly string[]
): Promise<() => number> {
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
                    ).map((film) => tmdbFilm(film, similar)),
                },
            });
        }
        if (url.pathname.endsWith(`/collection/${SAGA.id}`)) {
            collectionRequests += 1;
            // TMDB's own order is not the order they came out.
            const order = [93_004, 93_003, 93_005, 62_000, 93_002];
            return route.fulfill({
                json: {
                    id: SAGA.id,
                    name: SAGA.name,
                    parts: order.flatMap((id) =>
                        FILMS.filter((item) => item.id === id).map((film) => ({
                            id: film.id,
                            title: film.title,
                            release_date: film.day,
                            poster_path: `/${film.id}.jpg`,
                        }))
                    ),
                },
            });
        }
        const film = FILMS.find((item) =>
            url.pathname.endsWith(`/movie/${item.id}`)
        );
        if (film) {
            return route.fulfill({ json: tmdbFilm(film, similar) });
        }
        // The provider's own `tmdb_id` (its stream id): unknown, so the
        // title search decides, as it does for a wrong provider id.
        return route.fulfill({ status: 404, json: { status_code: 34 } });
    });
    // A plain poster for the saga's films, each its own colour.
    await page.route('https://image.tmdb.org/**', (route) => {
        const film = FILMS.find((item) =>
            route.request().url().endsWith(`/${item.id}.jpg`)
        );
        if (!film) return route.fulfill({ status: 404, body: '' });
        const fill = `hsl(${(FILMS.indexOf(film) + 1) * 60}, 45%, 42%)`;
        return route.fulfill({
            contentType: 'image/svg+xml',
            body: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="${fill}"/></svg>`,
        });
    });
    return () => collectionRequests;
}

function cardTitles(rail: Locator): Promise<string[]> {
    return rail.locator('.similar-card__title').allInnerTexts();
}

test('@electron @aurora draws the top of a movie sheet like the old Aurora, with the file quality and the subtitles its provider lists, downloaded with the film', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const harbor = catalog.items.find((item) => item.name === 'Black Harbor');
    expect(harbor).toBeDefined();
    const subtitled = catalog.items.filter(
        (item) => item.category_id === harbor?.category_id
    )[1];
    expect(subtitled).toBeDefined();
    /** What the provider answers for a film. */
    const providerInfo = async (streamId: string | number | undefined) => {
        const vodInfo = await request.get(
            `${xtreamMockServer}/player_api.php?action=get_vod_info&username=marketing&password=marketing&vod_id=${streamId}`
        );
        expect(vodInfo.ok()).toBe(true);
        return vodInfo.json();
    };
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);
        await openBlackHarbor(page);

        // The old sheet is the whole page: no categories column beside it.
        await expect(
            page.locator('app-workspace-context-panel .category-item:visible')
        ).toHaveCount(0);

        // `.page`: the gutter, clamp(24px, 4.2vw, 100px) = 67.2 px here.
        // Measured once the 220 ms entrance (6 px up) has ended, and the
        // glide of the summary that came in (C145 d3).
        const head = page.locator('app-content-hero .hero__content');
        await waitForSheetHeadSettled(page);
        const headBox = await box(head);
        expect(headBox.x).toBeCloseTo(67.2, 0);
        // `.detailHead`: at least 400 px, the poster and the text at its foot.
        expect(headBox.height).toBeGreaterThanOrEqual(399.5);

        // `.detailPoster .poster`: 220 × 330, radius 14, `--shadow-2`.
        const poster = page.locator('app-content-hero .poster__image');
        const posterBox = await box(poster);
        expect(posterBox.width).toBeCloseTo(220, 0);
        expect(posterBox.height).toBeCloseTo(330, 0);
        expect(posterBox.x).toBeCloseTo(67.2, 0);
        expect(posterBox.y + posterBox.height).toBeCloseTo(
            headBox.y + headBox.height,
            0
        );
        expect(await css(poster, 'border-radius')).toBe('14px');
        expect(await css(poster, 'box-shadow')).toBe(
            'rgba(0, 0, 0, 0.6) 0px 18px 50px 0px'
        );

        // `h1`: 30 px, 700, -0.02em, line-height 1.1, the year beside it in
        // the dim text colour; 24 px right of the poster. The heading's own
        // name stays the title alone (e2e helpers find a sheet by it).
        const title = page.locator('app-content-hero .details__heading');
        await expect(title).toHaveText(/^Black Harbor\s+\(2026\)\s*$/);
        await expect(
            page.getByRole('heading', {
                level: 1,
                name: 'Black Harbor',
                exact: true,
            })
        ).toBeVisible();
        expect(await css(title, 'font-size')).toBe('30px');
        // 700 since C444 a: Familjen Grotesk, the theme's variable face,
        // stops at 700 — the old 800 already drew as 700.
        expect(await css(title, 'font-weight')).toBe('700');
        expect(await css(title, 'letter-spacing')).toBe('-0.6px');
        expect(await css(title, 'line-height')).toBe('33px');
        const titleBox = await box(title);
        expect(titleBox.x).toBeCloseTo(67.2 + 220 + 24, 0);
        expect(await css(page.locator('.details__year'), 'color')).toBe(
            'rgb(148, 148, 164)'
        );

        // No eyebrow above the title; screen readers still hear it.
        const eyebrow = page.getByTestId('detail-kind');
        await expect(eyebrow).toBeAttached();
        await expect(eyebrow).toHaveText(/./);
        expect(await eyebrow.evaluate((e) => e.getClientRects().length)).toBe(
            1
        );
        const eyebrowBox = await box(eyebrow);
        expect(eyebrowBox.width * eyebrowBox.height).toBeLessThanOrEqual(1);

        // 12 px under the title, the chips; 14 px under them, the summary.
        const tags = page.locator('app-content-hero .details__tags');
        const tagsBox = await box(tags);
        expect(tagsBox.y - (titleBox.y + titleBox.height)).toBeCloseTo(12, 0);
        const plot = page.locator('.details__description');
        const plotBox = await box(plot);
        expect(plotBox.y - (tagsBox.y + tagsBox.height)).toBeCloseTo(14, 0);

        // `.chips`, 8 px apart, and `.chip`: the raised ink, a 1 px border,
        // 3 × 10 px, 12 px / 18 px of plain text, 26 px high. The old order:
        // the genres, « ★ 8.2 » in the text colour, « 1 h 54 », « .mkv »
        // last (IPTVnator's age and countries before it).
        expect(await css(tags, 'column-gap')).toBe('8px');
        const chips = tags.locator('app-meta-chip');
        const chip = chips.first();
        expect(await css(chip, 'background-color')).toBe('rgb(26, 26, 34)');
        expect(await css(chip, 'border-top')).toBe('1px solid rgb(36, 36, 46)');
        expect(await css(chip, 'padding')).toBe('3px 10px');
        expect(await css(chip, 'font-size')).toBe('12px');
        expect(await css(chip, 'font-weight')).toBe('400');
        expect(await css(chip, 'line-height')).toBe('18px');
        expect(await css(chip, 'color')).toBe('rgb(238, 238, 242)');
        expect((await box(chip)).height).toBeCloseTo(26, 0);
        const texts = await chips.evaluateAll((elements) =>
            elements.map((element) =>
                (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            )
        );
        expect(texts.slice(0, 3)).toEqual([
            'Maritime Crime Thriller',
            '★ 8.2',
            '1 h 54',
        ]);
        expect(texts.at(-1)).toBe('.mkv');
        const rating = chips.nth(1);
        expect(await css(rating, 'color')).toBe('rgb(238, 238, 242)');
        expect(await css(rating, 'font-weight')).toBe('400');

        // `p.muted.small` under the summary: « Réalisation : … » 14 px down,
        // « Avec : … » 12 px lower, the buttons 16 px under it; 12 px / 18 px
        // in the grey #b6b6c4, with the soft shadow over the backdrop.
        const credits = page.locator(
            'app-content-hero .details__credits .credits__line'
        );
        expect(
            await credits.evaluateAll((elements) =>
                elements.map((element) =>
                    (element.textContent ?? '').replace(/\s+/g, ' ').trim()
                )
            )
        ).toEqual([
            'Directed by: Nadia Rook',
            'Starring: Mara Venn, Elias Shore, Tomas Bell and more',
        ]);
        const direction = credits.first();
        const directionBox = await box(direction);
        expect(directionBox.y - (plotBox.y + plotBox.height)).toBeCloseTo(
            14,
            0
        );
        expect(directionBox.height).toBeCloseTo(18, 0);
        expect(await css(direction, 'font-size')).toBe('12px');
        expect(await css(direction, 'line-height')).toBe('18px');
        expect(await css(direction, 'color')).toBe('rgb(182, 182, 196)');
        expect(await css(direction, 'text-shadow')).toBe(
            'rgba(10, 10, 14, 0.7) 0px 1px 8px'
        );
        const castBox = await box(credits.nth(1));
        expect(castBox.y - (directionBox.y + directionBox.height)).toBeCloseTo(
            12,
            0
        );
        const actionsBox = await box(
            page.locator('app-content-hero .action-buttons')
        );
        expect(actionsBox.y - (castBox.y + castBox.height)).toBeCloseTo(16, 0);

        // `.detailActions`: Lire · Télécharger · ☆ · ⋯ (IPTVnator's « watched »
        // kept before ⋯), 10 px apart, 39 px high. `.btn`: radius 9, 8px 13px,
        // 14 px of plain text; « Lire » alone (the duration is a chip) on the
        // prism with its violet shadow, which slides and grows when hovered;
        // « Télécharger » raised #1a1a22 with its #24242e border, and so are
        // « ☆ Favoris » and « ✓ Vu » (H26 4-5); « ⋯ » a ghost 38 × 34.
        const row = page.locator('app-content-hero .action-buttons');
        expect(actionsBox.height).toBeCloseTo(39, 0);
        expect(await css(row, 'column-gap')).toBe('10px');
        // The row as he sees it, before it is judged.
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('taille-film.png'),
        });
        expect(
            await row
                .locator('[data-testid]')
                .evaluateAll((elements) =>
                    elements.map((element) =>
                        element.getAttribute('data-testid')
                    )
                )
        ).toEqual([
            'vod-primary-action',
            // « Bande-annonce », on every sheet (3.57): this film has none,
            // YouTube looks for it.
            'vod-trailer',
            // « Autre lecteur » (#3222), on the PC as on the phone.
            'vod-other-player',
            // « Sur la télé » (C228 d), always offered in the app
            // (`TvCastService.available`: the bridge is there).
            'vod-send-to-tv',
            'vod-download-start',
            'vod-favorite-toggle',
            // « Liste » (idea 122): his own lists.
            'vod-lists',
            'vod-watched-toggle',
            'vod-more-menu',
        ]);
        // `getByTestId` reads `data-test-id` in this config: the row's
        // buttons carry `data-testid`.
        const button = (testId: string) =>
            row.locator(`[data-testid="${testId}"]`);
        const play = button('vod-primary-action');
        await expect(play).toHaveText('Play');
        const playBox = await box(play);
        expect(playBox.x).toBeCloseTo(titleBox.x, 0);
        expect(playBox.height).toBeCloseTo(39, 0);
        expect(await css(play, 'border-top-left-radius')).toBe('9px');
        expect(await css(play, 'padding')).toBe('8px 13px');
        expect(await css(play, 'font-size')).toBe('14px');
        expect(await css(play, 'font-weight')).toBe('400');
        expect(await css(play, 'color')).toBe('rgb(255, 255, 255)');
        expect(await css(play, 'background-image')).toBe(
            'linear-gradient(120deg, rgb(106, 92, 255) 0%, rgb(145, 79, 241) 48%, rgb(205, 61, 128) 100%)'
        );
        expect(await css(play, 'box-shadow')).toBe(
            'rgba(124, 92, 255, 0.45) 0px 10px 30px -6px'
        );
        expect((await box(play.locator('mat-icon'))).width).toBeCloseTo(16, 0);

        // « Bande-annonce » (3.57) beside « Lire », ready once the detail is
        // there; then « Autre lecteur » (#3222) and « Sur la télé » (C228 d)
        // before « Télécharger »: the row's 10 px on each side, as high as
        // their neighbours.
        const trailer = button('vod-trailer');
        await expect(trailer).toHaveText('Trailer');
        await expect(trailer).toBeEnabled();
        const trailerBox = await box(trailer);
        expect(trailerBox.x - (playBox.x + playBox.width)).toBeCloseTo(10, 0);
        expect(trailerBox.height).toBeCloseTo(39, 0);
        const otherBox = await box(button('vod-other-player'));
        expect(otherBox.x - (trailerBox.x + trailerBox.width)).toBeCloseTo(
            10,
            0
        );
        expect(otherBox.height).toBeCloseTo(39, 0);
        const tvBox = await box(button('vod-send-to-tv'));
        expect(tvBox.x - (otherBox.x + otherBox.width)).toBeCloseTo(10, 0);
        expect(tvBox.height).toBeCloseTo(39, 0);

        const download = button('vod-download-start');
        // Its size too (idea 133): the mock scanned its films.
        await expect(download).toHaveText(
            /^\s*Download · about [\d.]+\s(MB|GB)\s*$/
        );
        const downloadBox = await box(download);
        expect(downloadBox.x - (tvBox.x + tvBox.width)).toBeCloseTo(10, 0);
        expect(downloadBox.height).toBeCloseTo(39, 0);
        expect(await css(download, 'background-color')).toBe('rgb(26, 26, 34)');
        expect(await css(download, 'border-top')).toBe(
            '1px solid rgb(36, 36, 46)'
        );
        expect(await css(download, 'border-top-left-radius')).toBe('9px');
        expect(await css(download, 'padding')).toBe('8px 13px');
        expect(await css(download, 'font-weight')).toBe('400');

        // H26 4-5 (Hugo, 26 Nov 2026 at 23:48: « mettre en favoris je le
        // trouve pas […] mettre vu »): the star and the tick are no longer
        // bare 38 px squares but « Télécharger »'s `.btn`, each with its word;
        // their whole action stays their accessible name.
        const star = button('vod-favorite-toggle');
        await expect(star).toHaveText('Favorites');
        await expect(star).toHaveAttribute('aria-label', 'Add to favorites');
        await expect(star).toHaveAttribute('aria-pressed', 'false');
        const starBox = await box(star);
        expect(starBox.x - (downloadBox.x + downloadBox.width)).toBeCloseTo(
            10,
            0
        );
        expect(starBox.height).toBeCloseTo(39, 0);
        expect(await css(star, 'background-color')).toBe('rgb(26, 26, 34)');
        expect(await css(star, 'border-top')).toBe('1px solid rgb(36, 36, 46)');
        expect(await css(star, 'border-top-left-radius')).toBe('9px');
        expect(await css(star, 'padding')).toBe('8px 13px');
        await expect(star.locator('mat-icon')).toHaveAttribute(
            'data-mat-icon-name',
            'star_border'
        );
        expect((await box(star.locator('mat-icon'))).width).toBeCloseTo(16, 0);
        // Idea 122: « Liste », beside the star and drawn as it is.
        const lists = button('vod-lists');
        await expect(lists).toHaveText('List');
        await expect(lists).toHaveAttribute('aria-label', 'Add to a list');
        await expect(lists).toHaveAttribute('aria-pressed', 'false');
        await expect(lists.locator('mat-icon')).toHaveAttribute(
            'data-mat-icon-name',
            'bookmark_border'
        );
        const listsBox = await box(lists);
        expect(listsBox.x - (starBox.x + starBox.width)).toBeCloseTo(10, 0);
        expect(listsBox.height).toBeCloseTo(39, 0);
        const watchedButton = button('vod-watched-toggle');
        await expect(watchedButton).toHaveText('Watched');
        await expect(watchedButton).toHaveAttribute(
            'aria-label',
            // XTREAM.MARK_WATCHED, the name the icon button had before.
            'Mark as Watched'
        );
        const watched = await box(watchedButton);
        expect(watched.x - (listsBox.x + listsBox.width)).toBeCloseTo(10, 0);
        expect(watched.height).toBeCloseTo(39, 0);

        const more = button('vod-more-menu');
        const moreBox = await box(more);
        expect(moreBox.width).toBeCloseTo(38, 0);
        expect(moreBox.height).toBeCloseTo(34, 0);
        expect(await css(more, 'background-color')).toBe('rgba(0, 0, 0, 0)');
        expect(await css(more, 'padding')).toBe('8px 10px');
        expect(await css(more, 'border-top-left-radius')).toBe('9px');

        await play.hover();
        await expect
            .poll(() => css(play, 'background-position'))
            .toBe('100% 50%');
        await expect
            .poll(() => css(play, 'box-shadow'))
            .toBe('rgba(124, 92, 255, 0.45) 0px 12px 34px -6px');
        await page.mouse.move(1, 1);

        // `.backdrop`: 420 px from the top of the page, edge to edge, faded
        // out from 52 % down; the page's own ink under it. C263 a (Hugo,
        // 1 Dec 2026 at 03:31): the sheet runs under the top bar and the Back
        // pill, its band as much taller at its top, the fade as much lower —
        // what they cover, read from the head's clearance (20 px + the cover).
        const cover = await page
            .locator('app-content-hero .hero')
            .evaluate(
                (hero) => parseFloat(getComputedStyle(hero).paddingTop) - 20
            );
        expect(cover).toBeCloseTo(90 + 38, 0);
        const backdrop = page.locator('app-content-hero .hero__backdrop');
        const backdropBox = await box(backdrop);
        expect(backdropBox.height - cover).toBeCloseTo(420, 0);
        expect(backdropBox.x).toBeCloseTo(0, 0);
        expect(backdropBox.y).toBeCloseTo(0, 0);
        const fadeFrom = Number(
            /([\d.]+)px/.exec(await css(backdrop, 'mask-image'))?.[1]
        );
        expect((fadeFrom - cover) / 420).toBeCloseTo(0.52, 2);
        expect(backdropBox.y).toBeCloseTo(headBox.y - 20 - cover, 0);
        expect(
            await css(
                page.locator('app-content-hero .hero'),
                'background-color'
            )
        ).toBe('rgb(14, 14, 18)');

        // The rows start 28 px under the head (`.relatedRow`'s margin): the
        // cast row never touches the poster.
        const rows = await box(page.locator('.shell__extras'));
        expect(rows.y - (headBox.y + headBox.height)).toBeCloseTo(28, 0);

        await test.step('the sheet scrolls in the old page’s bar, 16px', () =>
            expectOldPageScrollbar(page));

        await test.step('its « ⋯ » list is the old sheet’s', () =>
            expectOldMoreMenu(page, 'vod-more-menu'));

        await test.step('its buttons sink 1 px while held', async () => {
            // 4.2 g — « Lire », « Télécharger » and « ⋯ ». The sheet's buttons
            // carry `data-testid` (detail-action-button.html:11,
            // vod-more-menu.html:12), not this suite's `data-test-id`.
            for (const id of [
                'vod-primary-action',
                // « Télécharger » (vod-details-route.component.html:122).
                'vod-download-start',
                'vod-more-menu',
            ]) {
                // read once: a gesture, its transform read while it is held
                expect(
                    await pressed(page, page.locator(`[data-testid="${id}"]`)),
                    id
                ).toBe(SUNK);
            }
            // h — the film's « Lire » keeps its 16 px icon (fiche-film.md:82).
            await expect
                .poll(() =>
                    css(
                        page.locator(
                            '[data-testid="vod-primary-action"] mat-icon'
                        ),
                        'font-size'
                    )
                )
                .toBe('16px');
        });

        // Idea 5 (CHOISIES.md:25; Hugo, 22 Nov 2026 at 14:45: « prend en
        // compte que le reste dans ton tableau c'est a faire »): a film's
        // sheet shows its file's real quality, from the provider's own scan,
        // as the old sheet's chips did (MediaChips.tsx:19-52) — « 4K »
        // (« 3840×1600 px »), « H.265 », the bit rate, « 23.98 i/s » (« fps »
        // in English), just before « .mkv ». `marketing`'s first movie,
        // « Black Harbor », carries an ffprobe scan; the others only the
        // codec, in a list, as most panels send it.
        await test.step('the file quality the provider scanned, and nothing it did not', async () => {
            // The bit rate the provider states, in kb/s.
            const kbps = Number(
                (await providerInfo(harbor?.stream_id)).info.bitrate
            );
            expect(kbps).toBeGreaterThan(1000);

            // « Black Harbor »: its scan, in the old order, « .mkv » last.
            const resolution = page.getByTestId('detail-resolution');
            await expect(resolution).toHaveText('4K');
            await expect(resolution).toHaveAttribute('title', '3840×1600 px');
            const texts = await chipTexts(page);
            expect(texts.slice(-5)).toEqual([
                '4K',
                'H.265',
                `${(kbps / 1000).toFixed(1)} Mb/s`,
                // The app runs in English here; French says « 23.98 i/s ».
                '23.98 fps',
                '.mkv',
            ]);
            // The plain `.chip`, as the old sheet drew them.
            await expect
                .poll(() =>
                    resolution.evaluate(
                        (element) => getComputedStyle(element).fontWeight
                    )
                )
                .toBe('400');

            // Another movie: the codec alone in a list, a bit rate, no sizes —
            // no resolution and no frame rate are made up.
            await openMovieCard(page, 1);
            await expect(page.locator('.details__title')).not.toContainText(
                'Black Harbor'
            );
            await expect(page.getByTestId('detail-codec')).toHaveText('H.264');
            await expect(page.getByTestId('detail-bitrate')).toHaveText(
                /^\d+\.\d Mb\/s$/
            );
            await expect(page.getByTestId('detail-resolution')).toHaveCount(0);
            await expect(page.getByTestId('detail-frame-rate')).toHaveCount(0);
            expect((await chipTexts(page)).at(-1)).toBe('.mkv');
        });

        // Idea 6 (CHOISIES.md:29; Hugo, 22 Nov 2026 at 14:45, the same
        // words): a film's sheet says which subtitles its provider lists, as
        // the old app read them (client.ts:1155-1170) — « Sous-titres :
        // français, anglais » (« Subtitles: French, English » in English, as
        // the e2e app runs), the whole list in its hint, just before
        // « .mkv ». `marketing` lists French and English for this movie, next
        // to « Black Harbor », whose sheet lists none and shows none.
        await test.step('the subtitles the provider lists, and none it does not', async () => {
            // What the provider answers for it: two tracks, French and English.
            const listed = (await providerInfo(subtitled?.stream_id)).movie_data
                ?.subtitles;
            expect(
                (listed as { language: string }[]).map(
                    (track) => track.language
                )
            ).toEqual(['fr', 'en']);

            // The movie next to « Black Harbor »: its two languages, named.
            await expect(page.locator('.details__title')).toContainText(
                String(subtitled?.name)
            );
            const chip = page.getByTestId('detail-subtitles');
            await expect(chip).toHaveText('Subtitles: French, English');
            await expect(chip).toHaveAttribute(
                'title',
                'Subtitles your provider lists: French, English'
            );
            // After the file's quality, just before its format.
            expect((await chipTexts(page)).slice(-2)).toEqual([
                'Subtitles: French, English',
                '.mkv',
            ]);

            // « Black Harbor » lists none: no chip is made up.
            await openBlackHarbor(page);
            await expect(page.getByTestId('detail-resolution')).toHaveText(
                '4K'
            );
            await expect(page.getByTestId('detail-subtitles')).toHaveCount(0);
            // Nor does its sheet say any would come with the film.
            await expect(
                page.getByTestId('vod-subtitles-download-note')
            ).toHaveCount(0);
        });

        // 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous
        // titre a part fait le faire alors ecrit le dans les md »): the
        // subtitles a provider sends apart from the film are downloaded with
        // it, beside it (`Film.fr.srt`, `Film.en.srt`), the sheet says so
        // before (« 2 subtitle tracks will be downloaded with the film. » in
        // English, as the e2e app runs), and « Supprimer du disque » takes
        // them away with the film. The mock serves them itself: nothing
        // leaves the machine.
        await test.step('the subtitles sent apart are downloaded with the film, and deleted with it', async () => {
            // This test's folder, chosen as a user would, before anything
            // starts.
            const folder = join(dataDir, 'e2e-subtitles-downloads');
            mkdirSync(folder, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, target) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [target] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, folder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-subtitles-downloads'
            );

            // The movie that lists two: the sheet says both will come.
            await openMovieCard(page, 1);
            await expect(page.locator('.details__title')).toContainText(
                String(subtitled?.name)
            );
            const note = page.getByTestId('vod-subtitles-download-note');
            await expect(note).toHaveText(
                '2 subtitle tracks will be downloaded with the film.'
            );
            // The sheet as he sees it, the line under its buttons (CAPTURE_PNG
            // puts it in notes/captures-cases/ for the passage).
            await page.screenshot({
                animations: 'disabled',
                path:
                    process.env['CAPTURE_PNG'] ||
                    test.info().outputPath('vod-subtitles-download-note.png'),
            });

            await page.locator('[data-testid="vod-download-start"]').click();
            await expect
                .poll(async () => (await vodRows(page))[0]?.status ?? null, {
                    timeout: 60_000,
                })
                .toBe('completed');
            const [row] = await vodRows(page);
            expect(row.filePath?.startsWith(folder)).toBe(true);
            const film = String(row.filePath);
            const { dir, name } = parse(film);
            const french = join(dir, `${name}.fr.srt`);
            const english = join(dir, `${name}.en.srt`);

            // Beside the film, each in its language, once the film is
            // complete.
            await expect.poll(() => existsSync(english)).toBe(true);
            expect(existsSync(french)).toBe(true);
            expect(readFileSync(french, 'utf8')).toContain('[fr] ');
            expect(readFileSync(english, 'utf8')).toContain('[en] ');
            expect(readFileSync(french, 'utf8')).toContain(
                '00:00:01,000 --> 00:00:04,000'
            );
            // Downloaded: the sheet no longer announces them.
            await expect(note).toHaveCount(0);

            // « Supprimer du disque »: the subtitles leave with the film.
            const removed = await page.evaluate(
                (id) => window.electron?.downloadsRemoveFile?.(id, 'permanent'),
                row.id
            );
            expect(removed).toBeTruthy();
            await expect.poll(() => existsSync(film)).toBe(false);
            expect(existsSync(french)).toBe(false);
            expect(existsSync(english)).toBe(false);
        });

        // Hugo, 25 Dec 2026 at 20:04: « me proposer sur ceux quej'ai dl si
        // meilleurs qualite dans l'app »; at 21:51: « fait ca mtn ». The
        // sheet of a film Aurora downloaded says what its file is, and offers
        // the better copy another account has — never the one it came from,
        // though both accounts give the film the same number. The language, a
        // setting, changes last.
        await test.step('a film it downloaded says its quality, and the better one another account has', async () => {
            // In the folder chosen above.
            await openBlackHarbor(page);
            await page.locator('[data-testid="vod-download-start"]').click();
            await expect
                .poll(
                    async () => (await vodRows(page)).map((row) => row.status),
                    { timeout: 60_000 }
                )
                .toEqual(['completed']);
            const [{ filePath, id }] = await vodRows(page);
            // The mock sends made-up bytes: a real picture, of 160 × 90.
            copyFileSync(
                join(
                    workspaceRoot,
                    'apps/xtream-mock-server/src/fixtures/episode.mkv'
                ),
                String(filePath)
            );

            // The account that has it too, there before the sheet opens: an
            // answer is kept five minutes.
            const other = { name: 'Second', username: 'marketing2' };
            await addXtreamPortal(page, { ...other, password: 'marketing2' });
            await waitForXtreamWorkspaceReady(page);
            const otherId = await waitForNativeXtreamSource(page, other.name);

            await openSettings(page);
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await navigateWithinWorkspace(page, '/workspace/downloads');
            await chooseDownloadsTab(page, 'disk');
            await page
                .getByTestId(`download-library-movie-${id}`)
                .locator('.download-library__title-button')
                .click();
            await expect(
                page.locator('[data-testid="offline-play"]')
            ).toBeVisible({ timeout: 20_000 });
            const sheet = new URL(page.url()).pathname;
            expect(sheet).toMatch(new RegExp(`/downloads/${id}$`));

            // Right after its size; the offer last, after the « ⋯ ».
            const better = page.locator('[data-testid="pc-library-better"]');
            await expect
                .soft(better)
                .toHaveText('En 4K chez ton fournisseur', { timeout: 30_000 });
            await expect
                .soft(
                    page.locator(
                        '[data-test-id="offline-file-size"] + [data-test-id="offline-quality"]'
                    )
                )
                .toHaveText('160×90');
            // The « saved » message of the language must not sit on the picture.
            await expect(
                page.locator('.mat-mdc-snack-bar-container')
            ).toHaveCount(0, { timeout: 15_000 });
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('sur-le-disque-fiche.png'),
                animations: 'disabled',
            });
            expect(test.info().errors).toHaveLength(0);
            const more = await box(
                page.locator('[data-testid="movie-overflow"]')
            );
            const offer = await box(better);
            expect(offer.x).toBeGreaterThan(more.x + more.width);
            expect(
                Math.abs(
                    offer.y + offer.height / 2 - (more.y + more.height / 2)
                )
            ).toBeLessThan(2);

            // The other account's sheet, and « Back » to his film's.
            await better.click();
            await page.waitForURL((url) =>
                url.pathname.includes(`/workspace/xtreams/${otherId}/vod/`)
            );
            await expect(page.locator('.details__title')).toContainText(
                'Black Harbor',
                { timeout: 20_000 }
            );
            await page.getByTestId('workspace-header-back').click();
            await page.waitForURL((url) => url.pathname === sheet);
            await expect(better).toHaveText('En 4K chez ton fournisseur');
        });
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @aurora @tmdb with TMDB, a movie sheet shows the other films of its saga, then « Titres similaires » like the old Aurora, and its words in French', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    // TMDB recommends, beside « Signal Nine », titles of the same catalog, as
    // many as the app keeps (12, `MAX_RECOMMENDATIONS`), enough to overflow
    // the row at 1600 px: the old row only kept the ones the account can play,
    // as IPTVnator's does.
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const titles = [
        'Black Harbor',
        ...catalog.items
            .map(getXtreamTitle)
            .filter((name) => !['Black Harbor', 'Signal Nine'].includes(name)),
    ].slice(0, 12);
    expect(titles.length).toBeGreaterThan(11);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        const collectionRequests = await routeTmdb(page, titles);
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);
        await openBlackHarbor(page);

        const saga = page.getByTestId('tmdb-saga');
        const similar = page.getByTestId('tmdb-similar');

        // Idea 20 (notes/comparaison-aurora/CHOISIES.md:94; Hugo, 22 Nov 2026
        // at 14:45: « prend en compte que le reste dans ton tableau c'est a
        // faire »): on a film's sheet, the other films of its saga, above
        // « Titres similaires », as the old Aurora's sheet put them
        // (MovieDetailPage.tsx:643-650) — in the order they came out, only
        // those the account has.
        await test.step('the other films of its saga, above « Similar titles »', async () => {
            await expect(saga.locator('.similar-card').first()).toBeVisible({
                timeout: 20_000,
            });
            await expect(saga.locator('.section-header__title')).toHaveText(
                'Collection — Harbor'
            );
            // In the order they came out, the open film out, the one the
            // account lacks out, the one with no day last.
            await expect
                .poll(() => cardTitles(saga))
                .toEqual(['House of Tides', 'White Room Six', 'Copper Rain']);
            await expect(saga.locator('.similar-card__year')).toHaveText([
                '2025',
                '2026',
            ]);

            // The first row under the head, then « Similar titles »: the old
            // sheet's order.
            // S2-16: « House of Tides » is the saga's, shown once, above; read
            // again until the saga lands, when its card leaves this row.
            await expect
                .poll(() => cardTitles(similar), { timeout: 20_000 })
                .toEqual(['Signal Nine']);
            const rows = page.locator('.shell__extras [detail-extras] > *');
            await expect(rows.nth(0).getByTestId('tmdb-saga')).toHaveCount(1);
            await expect(rows.nth(1).getByTestId('tmdb-similar')).toHaveCount(
                1
            );
            await page.screenshot({
                path: test.info().outputPath('saga-row.png'),
            });

            // 5-FICHE-DEPUIS-UNE-FICHE-AU-MILIEU-F4: one shell for both films,
            // so the next one opened where the last one had been scrolled.
            const shell = page.locator('app-portal-detail-shell');
            const scrolled = () => shell.evaluate((el) => el.scrollTop);
            const scrollDown = async () => {
                await shell.evaluate((el) => el.scrollTo(0, el.scrollHeight));
                expect(await scrolled()).toBeGreaterThan(0);
            };
            await scrollDown();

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
            expect(await scrolled()).toBe(0);

            // A film in no saga: no row, and nothing left of the last one.
            // Back to a film already seen: its page is as tall at once, the
            // very case that opened in its middle.
            await scrollDown();
            await page.goBack();
            await expect(page.locator('.details__title')).toContainText(
                'Black Harbor',
                { timeout: 20_000 }
            );
            await expect
                .poll(() => cardTitles(saga), { timeout: 20_000 })
                .toEqual(['House of Tides', 'White Room Six', 'Copper Rain']);
            expect(await scrolled()).toBe(0);
            await similar
                .locator('.similar-card')
                .filter({ hasText: 'Signal Nine' })
                .click();
            await expect(page.locator('.details__title')).toContainText(
                'Signal Nine',
                { timeout: 20_000 }
            );
            await expect(similar.locator('.similar-card').first()).toHaveText(
                /Black Harbor/,
                { timeout: 20_000 }
            );
            await expect(saga).toHaveCount(0);
        });

        await test.step('« Titres similaires » is the old row, right under the head', async () => {
            const rail = page.getByTestId('tmdb-similar');
            const cards = rail.locator('.similar-card');
            await expect(cards.first()).toBeVisible({ timeout: 20_000 });
            await expect(cards).toHaveCount(titles.length);

            // The first row under the head, 28 px below it, on the head's gutter
            // (67.2 px here): `.relatedRow` right after `.detailHead`.
            const head = page.locator('app-content-hero .hero__content');
            await waitForSheetHeadSettled(page);
            const headBox = await box(head);
            const extras = page.locator('.shell__extras [detail-extras]');
            expect(
                await extras.evaluate((element) =>
                    element.firstElementChild?.tagName.toLowerCase()
                )
            ).toBe('app-similar-rail');
            const heading = rail.locator('.section-header__title');
            await expect(heading).toHaveText('Similar titles');
            const headingBox = await box(heading);
            expect(headingBox.x).toBeCloseTo(67.2, 0);
            // This row overflows: its 30 px arrows, IPTVnator's, make its line
            // taller than the 22.5 px title, centred on it. The old gaps (28 px
            // above, 12 px below) are the line's.
            const line = await box(rail.locator('app-detail-section-header'));
            expect(line.height).toBeCloseTo(30, 0);
            expect(line.y - (headBox.y + headBox.height)).toBeCloseTo(28, 0);
            expect(headingBox.y + headingBox.height / 2).toBeCloseTo(
                line.y + line.height / 2,
                0
            );
            // `.sectionTitle`: 15 px, 600, -0.01em, the text ink; 22.5 px high.
            expect(headingBox.height).toBeCloseTo(22.5, 0);
            expect(await css(heading, 'font-size')).toBe('15px');
            expect(await css(heading, 'font-weight')).toBe('600');
            expect(await css(heading, 'letter-spacing')).toBe('-0.15px');
            expect(await css(heading, 'color')).toBe('rgb(238, 238, 242)');

            // `.rowItem`: 132 px, 14 px apart, 12 px under the title's line.
            const first = await box(cards.nth(0));
            const second = await box(cards.nth(1));
            expect(first.x).toBeCloseTo(67.2, 0);
            expect(first.width).toBeCloseTo(132, 0);
            expect(second.x - first.x).toBeCloseTo(146, 0);
            expect(first.y - (line.y + line.height)).toBeCloseTo(12, 0);

            // `.poster`: 132 × 198, radius 14, the #24242e line, no shadow.
            const poster = cards.nth(0).locator('.similar-card__poster');
            const posterBox = await box(poster);
            expect(posterBox.width).toBeCloseTo(132, 0);
            expect(posterBox.height).toBeCloseTo(198, 0);
            expect(await css(poster, 'border-top-left-radius')).toBe('14px');
            expect(await css(poster, 'border-top')).toBe(
                '1px solid rgb(36, 36, 46)'
            );
            expect(await css(poster, 'box-shadow')).toBe('none');

            // `.mediaTitle` right under the poster: 13 px, 1.35, two lines at
            // most; `.muted.small`: 12 px in the dim ink.
            const cardTitle = cards.nth(0).locator('.similar-card__title');
            const cardTitleBox = await box(cardTitle);
            expect(cardTitleBox.y).toBeCloseTo(
                posterBox.y + posterBox.height,
                0
            );
            expect(await css(cardTitle, 'font-size')).toBe('13px');
            expect(await css(cardTitle, 'line-height')).toBe('17.55px');
            expect(await css(cardTitle, '-webkit-line-clamp')).toBe('2');
            expect(await css(cardTitle, 'color')).toBe('rgb(238, 238, 242)');
            const year = cards.nth(0).locator('.similar-card__year');
            await expect(year).toHaveText('2018');
            expect(await css(year, 'font-size')).toBe('12px');
            expect(await css(year, 'color')).toBe('rgb(148, 148, 164)');

            // Hovered, the title takes the iris text colour; the poster stays.
            await cards.nth(0).hover();
            await expect
                .poll(() => css(cardTitle, 'color'))
                .toBe('rgb(149, 123, 255)');
            expect(await css(poster, 'transform')).toBe('none');
            await page.mouse.move(1, 1);
        });

        // 4.2 f (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »): a
        // sheet's rows (« Titres similaires », the cast) scrolled sideways
        // with no bar at all, IPTVnator's `scrollbar-width: none`; the old row
        // (`.relatedRow .rowScroll`, styles.css:3129-3135) kept a thin one,
        // and set no `scrollbar-color` (styles.css:421): the system's thin
        // bar.
        await test.step('its row overflows, with the old thin bar', async () => {
            const scroller = similar.locator('.rail__scroller');
            await expect
                .poll(() => css(scroller, 'scrollbar-width'))
                .toBe('thin');
            await expect
                .poll(() => css(scroller, 'scrollbar-color'))
                .toBe('auto');
            const bar = await scroller.evaluate((element: HTMLElement) => ({
                overflows: element.scrollWidth > element.clientWidth,
                height: element.offsetHeight - element.clientHeight,
            }));
            expect(bar.overflows).toBe(true);
            // The engine's thin bar, measured on 25 Nov 2026 (10 px; 0 while
            // IPTVnator hid it). The old app's own 16 px bar
            // (styles.css:423-426) never drew here: a `scrollbar-width` drops
            // the `::-webkit-scrollbar` rules (Chromium 121+; the old Electron
            // 44, ours 43).
            expect(bar.height).toBe(10);
        });

        // S2-16: in a French app, a film's sheet showed English words — a
        // genre (« Reality », which TMDB leaves untranslated in French, as
        // providers write their own genres) and TMDB's role words (« Uncle
        // Jules », « Aunt Rose » on « Le Château de ma mère »; the exe, 23 Nov
        // 2026). They are French-worded now; a character's name stays as TMDB
        // wrote it. The language, a setting, changes last.
        await test.step('in French, its genres and TMDB’s role words are French, the names kept', async () => {
            await openSettings(page);
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await leaveSettings(page);
            await expect(page).toHaveURL(/\/workspace\/xtreams\//);
            await openBlackHarbor(page);

            // TMDB's genres, French-worded: « Reality » no more.
            const genres = page
                .locator('app-meta-chip .meta-chip__list')
                .filter({ hasText: 'Drame' });
            await expect(genres).toHaveText('Téléréalité, Drame', {
                timeout: 20_000,
            });

            // TMDB's role words in French, the character's name as written —
            // read person by person: the provider's director may come first.
            const cast = page.getByTestId('detail-cast-crew');
            const roleOf = (name: string) =>
                cast
                    .locator('.person')
                    .filter({
                        has: page.locator('.person__name', { hasText: name }),
                    })
                    .locator('.person__role');
            await expect(roleOf('Philippe Caubère')).toHaveText('Oncle Jules', {
                timeout: 20_000,
            });
            await expect(roleOf('Nathalie Roussel')).toHaveText(
                'Dans son propre rôle (voix)'
            );
            await expect(roleOf('Julien Ciamaca')).toHaveText('Marcel');
            await cast.scrollIntoViewIfNeeded();
            await page.screenshot({
                path: test.info().outputPath('fiche-mots-francais.png'),
            });
        });

        // Hugo, 25 Dec 2026 at 20:04: « me proposer sur ceux quej'ai dl […] ou
        // la suite […] pareil avoir les sagas ect dedans? »; at 21:51: « fait
        // ca mtn ». The saga of a film of « Mes fichiers »: his files, the
        // film he lacks that his account has, and the one nobody has.
        await test.step('« Mes fichiers » by saga, with the film he lacks and his account has', async () => {
            const folder = join(dataDir, 'e2e-films-par-saga');
            mkdirSync(folder);
            for (const name of ['Black Harbor', 'White Room Six']) {
                const video = join(folder, `${name} (2026).mkv`);
                // A real picture, of 160 × 90.
                copyFileSync(
                    join(
                        workspaceRoot,
                        'apps/xtream-mock-server/src/fixtures/episode.mkv'
                    ),
                    video
                );
                // Any smaller, a video is not a film.
                truncateSync(video, 11 * 1024 * 1024);
            }
            await app.electronApp.evaluate(({ dialog }, chosen) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [chosen],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, folder);
            await navigateWithinWorkspace(page, '/workspace/downloads');
            await page.getByTestId('downloads-tab-files').click();
            await page
                .getByTestId('downloads-files-no-folder')
                .getByTestId('downloads-files-add')
                .click();
            const cards = page
                .getByTestId('downloads-files')
                .locator('mat-card');
            await expect(cards).toHaveText([/Black Harbor/, /White Room Six/], {
                timeout: 20_000,
            });
            await page.screenshot({
                path: test.info().outputPath('mes-fichiers-films.png'),
                animations: 'disabled',
            });

            // At the foot of a film's sheet: only what he can open.
            await cards.first().click();
            await expect(
                page.locator('[data-testid="pc-library-play"]')
            ).toBeVisible();
            // Its provider states a picture of 3840 × 1600: offered, after
            // the « ⋯ », without moving it.
            const better = page.locator('[data-testid="pc-library-better"]');
            await expect
                .soft(better)
                .toHaveText('En 4K chez ton fournisseur', { timeout: 30_000 });
            await expect
                .soft(page.locator('[data-testid="pc-library-quality"]'))
                .toHaveText('160×90');
            const around = page.getByTestId('pc-library-saga');
            await expect
                .soft(around.locator('.similar-card__title'))
                .toHaveText(['House of Tides', 'White Room Six'], {
                    timeout: 20_000,
                });
            await page.screenshot({
                path: test.info().outputPath('mes-fichiers-fiche-saga.png'),
                animations: 'disabled',
            });
            const more = await box(
                page.locator('[data-testid="pc-library-more"]')
            );
            const offer = await box(better);
            expect(offer.x).toBeGreaterThan(more.x + more.width);
            expect(
                Math.abs(
                    offer.y + offer.height / 2 - (more.y + more.height / 2)
                )
            ).toBeLessThan(2);

            // His provider's sheet, and « Back » to his file's.
            const back = page.getByTestId('workspace-header-back');
            await better.click();
            await expect(page).toHaveURL(/\/workspace\/xtreams\/.+\/vod\//);
            await expect(page.locator('.details__title')).toContainText(
                'Black Harbor',
                { timeout: 20_000 }
            );
            await back.click();
            await expect(page).toHaveURL(/\/downloads\/files\//);
            await back.click();
            // What the sheet learned, on its card.
            await expect
                .soft(cards.first().getByTestId('grid-card-tags'))
                .toHaveText('4K dispo');
            await expect
                .soft(cards.last().getByTestId('grid-card-tags'))
                .toHaveCount(0);
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('mes-fichiers-dispo.png'),
                animations: 'disabled',
            });
            await page.getByTestId('downloads-files-kind-sagas').click();
            const row = page.getByTestId('downloads-files-saga');
            const heading = row.locator('.section-header__title');
            await expect(heading).toHaveText('Harbor');
            // In the order they came out; the announced one, with no day, out.
            await expect(row.locator('.similar-card__title')).toHaveText([
                'The Harbor Prequel',
                'House of Tides',
                'Black Harbor',
                'White Room Six',
            ]);
            await expect(row.locator('.similar-card__where')).toHaveText(
                ['Pas dans ton IPTV', 'Dans ton IPTV'],
                { timeout: 20_000 }
            );
            await expect(page.getByTestId('downloads-files-status')).toHaveText(
                ''
            );
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('mes-fichiers-sagas.png'),
                animations: 'disabled',
            });
            // The whole badge on the poster, and the row under the pills.
            const badges = await row
                .locator('.similar-card__where')
                .evaluateAll((elements) =>
                    elements.map(
                        (element) => element.scrollWidth <= element.clientWidth
                    )
                );
            expect(badges).toEqual([true, true]);
            const pill = page.getByTestId('downloads-files-kind-films');
            expect((await box(heading)).x).toBeCloseTo((await box(pill)).x, 0);

            // The account's sheet of the missing one, and « Back » to his files,
            // still by saga.
            await row
                .locator('.similar-card')
                .filter({ hasText: 'House of Tides' })
                .click();
            await expect(page).toHaveURL(/\/workspace\/xtreams\/.+\/vod\//);
            await expect(page.locator('.details__title')).toContainText(
                'House of Tides',
                { timeout: 20_000 }
            );
            await back.click();
            await expect(row.locator('.similar-card')).toHaveCount(4, {
                timeout: 20_000,
            });
        });

        // « ceux quej'ai dl » are also the films Aurora downloaded, in « Sur le
        // disque »: one is his in « Sagas », and its own sheet ends on its
        // saga, as those of « Mes fichiers » do.
        await test.step('a film it downloaded is his in « Sagas », and its sheet ends on its saga', async () => {
            // This test's folder, before anything starts.
            const folder = join(dataDir, 'e2e-saga-downloads');
            mkdirSync(folder);
            await app.electronApp.evaluate(({ dialog }, chosen) => {
                dialog.showOpenDialog = async () =>
                    ({
                        canceled: false,
                        filePaths: [chosen],
                    }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
            }, folder);
            await page.getByTestId('downloads-tab-disk').click();
            await page.getByTestId('downloads-change-folder').click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-saga-downloads'
            );

            const row = page.getByTestId('downloads-files-saga');
            const card = row
                .locator('.similar-card')
                .filter({ hasText: 'House of Tides' });
            const where = row.locator('.similar-card__where');
            await page.getByTestId('downloads-tab-files').click();
            await page.getByTestId('downloads-files-kind-sagas').click();
            await expect(where).toHaveText(
                ['Pas dans ton IPTV', 'Dans ton IPTV'],
                { timeout: 20_000 }
            );
            await card.click();
            await expect(page.locator('.details__title')).toContainText(
                'House of Tides',
                { timeout: 20_000 }
            );
            await page.locator('[data-testid="vod-download-start"]').click();
            await expect
                .poll(
                    async () =>
                        (await vodRows(page)).map((film) => film.status),
                    { timeout: 60_000 }
                )
                .toEqual(['completed']);
            const [{ id }] = await vodRows(page);
            await page.getByTestId('workspace-header-back').click();
            await expect(where).toHaveText(['Pas dans ton IPTV'], {
                timeout: 20_000,
            });

            // Its card opens the file's own sheet, not the account's.
            await card.click();
            await expect(page).toHaveURL(
                new RegExp(`/workspace/downloads/${id}$`)
            );
            await expect(
                page.locator('[data-testid="offline-play"]')
            ).toBeVisible({ timeout: 20_000 });
            await expect
                .soft(
                    page
                        .getByTestId('pc-library-saga')
                        .locator('.similar-card__title')
                )
                .toHaveText(['Black Harbor', 'White Room Six'], {
                    timeout: 20_000,
                });
            await page
                .locator('app-portal-detail-shell')
                .evaluate((shell) => shell.scrollTo(0, shell.scrollHeight));
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('sur-le-disque-saga.png'),
                animations: 'disabled',
            });
            expect(test.info().errors).toHaveLength(0);
        });
    } finally {
        await closeElectronApp(app);
    }
});
