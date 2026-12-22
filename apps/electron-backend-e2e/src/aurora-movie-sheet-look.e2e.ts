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
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';
import { waitForSheetHeadSettled } from './support/sheet-head';

// A movie's sheet redrawn on the old Aurora (Hugo, 17 Nov 2026 at 13:46: « le
// visuel à 100% » ; 18 Nov at 02:45: « tu fais comme avec accueil »). No
// capture of the old sheet exists: its own markup and stylesheet were rendered
// at 1600 × 900 (notes/fenetre-5-fiche-film/reference/rendre-fiche.cjs), and
// these numbers are read from that render (mesures-reference.json) and from
// notes/ecrans-ancien/fiche-film.md. `marketing` keeps fixed dates and the
// mock's own artwork; its first movie is « Black Harbor ».

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

async function openBlackHarbor(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(
        'Black Harbor',
        { timeout: 20_000 }
    );
    await page.mouse.move(1, 1);
}

test('@electron @aurora draws the top of a movie sheet like the old Aurora', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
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
            // « Sur la télé » (C228 d), always offered in the app
            // (`TvCastService.available`: the bridge is there).
            'vod-send-to-tv',
            'vod-download-start',
            'vod-favorite-toggle',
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
            'linear-gradient(120deg, rgb(106, 92, 255) 0%, rgb(157, 92, 255) 48%, rgb(255, 108, 171) 100%)'
        );
        expect(await css(play, 'box-shadow')).toBe(
            'rgba(124, 92, 255, 0.45) 0px 10px 30px -6px'
        );
        expect((await box(play.locator('mat-icon'))).width).toBeCloseTo(16, 0);

        // « Sur la télé » (C228 d) sits between « Lire » and « Télécharger »,
        // the row's 10 px on each side, as high as its neighbours.
        const tvBox = await box(button('vod-send-to-tv'));
        expect(tvBox.x - (playBox.x + playBox.width)).toBeCloseTo(10, 0);
        expect(tvBox.height).toBeCloseTo(39, 0);

        const download = button('vod-download-start');
        await expect(download).toHaveText('Download');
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
        const watchedButton = button('vod-watched-toggle');
        await expect(watchedButton).toHaveText('Watched');
        await expect(watchedButton).toHaveAttribute(
            'aria-label',
            // XTREAM.MARK_WATCHED, the name the icon button had before.
            'Mark as Watched'
        );
        const watched = await box(watchedButton);
        expect(watched.x - (starBox.x + starBox.width)).toBeCloseTo(10, 0);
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
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @aurora draws « Titres similaires » like the old Aurora', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const credentials = { username: 'marketing', password: 'marketing' };
    // TMDB recommends six titles of the same catalog: the old row only kept
    // the ones the account can play, as IPTVnator's does.
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const titles = catalog.items
        .map(getXtreamTitle)
        .filter((name) => name !== 'Black Harbor')
        .slice(0, 6);
    expect(titles.length).toBeGreaterThan(1);
    const movie = {
        id: 93001,
        title: 'Black Harbor',
        original_title: 'Black Harbor',
        release_date: '2026-01-01',
    };
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.route('https://api.themoviedb.org/**', (route) => {
            const path = new URL(route.request().url()).pathname;
            return route.fulfill({
                json: path.includes('/search/')
                    ? { results: [movie] }
                    : {
                          ...movie,
                          recommendations: {
                              // A release date gives the card its year line.
                              results: titles.map((title, index) => ({
                                  id: 93002 + index,
                                  title,
                                  release_date: `${2018 + index}-05-01`,
                              })),
                          },
                      },
            });
        });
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
        expect(headingBox.y - (headBox.y + headBox.height)).toBeCloseTo(28, 0);
        // `.sectionTitle`: 15 px, 600, -0.01em, the text ink; 22.5 px high.
        expect(headingBox.height).toBeCloseTo(22.5, 0);
        expect(await css(heading, 'font-size')).toBe('15px');
        expect(await css(heading, 'font-weight')).toBe('600');
        expect(await css(heading, 'letter-spacing')).toBe('-0.15px');
        expect(await css(heading, 'color')).toBe('rgb(238, 238, 242)');

        // `.rowItem`: 132 px, 14 px apart, 12 px under the title.
        const first = await box(cards.nth(0));
        const second = await box(cards.nth(1));
        expect(first.x).toBeCloseTo(67.2, 0);
        expect(first.width).toBeCloseTo(132, 0);
        expect(second.x - first.x).toBeCloseTo(146, 0);
        expect(first.y - (headingBox.y + headingBox.height)).toBeCloseTo(12, 0);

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
        expect(cardTitleBox.y).toBeCloseTo(posterBox.y + posterBox.height, 0);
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
    } finally {
        await closeElectronApp(app);
    }
});
