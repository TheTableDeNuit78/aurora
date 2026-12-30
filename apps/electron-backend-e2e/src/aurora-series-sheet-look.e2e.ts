import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { waitForSheetHeadSettled } from './support/sheet-head';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

// A series' sheet redrawn on the old Aurora (Hugo, 17 Nov 2026 at 13:46: « le
// visuel à 100% » ; 18 Nov at 02:45: « tu fais comme avec accueil »). No
// capture of the old sheet exists: its own markup and stylesheet were rendered
// at 1600 × 900 (notes/fenetre-5-fiche-serie/reference/rendre-serie.cjs), and
// these numbers are read from that render (mesures-reference.json) and from
// notes/ecrans-ancien/fiche-serie.md. `marketing` keeps fixed dates and the
// mock's own artwork; its first series is « Skyline Sentinels » (2025, three
// seasons of six episodes, « Urban Ensemble Drama », rated 8.5).

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

async function openSkylineSentinels(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-series').click();
    await expect(page).toHaveURL(/\/series/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    // « Urban Drama » (5301), the first category, sorts « The Aegis Club »
    // before it: the card is picked by its title.
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: 'Skyline Sentinels' })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(
        'Skyline Sentinels',
        { timeout: 20_000 }
    );
    // The head's entrance (the old `fadeUp`, 6 px over 220 ms) moves every
    // box while it runs, and boxes are read one after the other: measure
    // once it has finished (two runs read 9.4 and 10.2 px for 12), and the
    // glide of what came in after it (C145 d3).
    await waitForSheetHeadSettled(page);
    await page.mouse.move(1, 1);
}

// Every look of the sheet below starts the same way — `marketing`, 1600 ×
// 900, « Skyline Sentinels » opened — so they share one launch, every check
// kept, each step named after the test it was (the chasse aux essais, Hugo
// #189 and #2446, 21-22 Dec 2026). First what only reads, then what toggles
// and puts back (the favourite, the season, an episode marked watched), then
// what stays changed (the second season chosen), last the inline play that
// folds the head. The sheet that waits for a slow portal starts otherwise:
// its own launch, after.
test('@electron @aurora draws a series sheet like the old Aurora, from its head to its episodes, then folds it to play', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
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
        await openSkylineSentinels(page);

        // First, as it was read right after the sheet opened.
        await test.step('the head entrance leaves nothing behind: once played, the head paints as without it', async () => {
            // #33 (21 Nov 2026): a finished `both` entrance kept an identity
            // transform on the head, which paints it ~1 px apart from no
            // animation at its fractional left — the web capture
            // `fiche-serie` met one or the other depending on the load
            // (18 150 px apart in the head).
            const head = page
                .locator('app-content-hero .hero__content')
                .first();
            expect(
                await head.evaluate((element) => ({
                    animations: element.getAnimations().length,
                    transform: getComputedStyle(element).transform,
                    opacity: getComputedStyle(element).opacity,
                }))
            ).toEqual({ animations: 0, transform: 'none', opacity: '1' });
            // Nor anything of the glide inside it, nor the poster that gave
            // way (C145 d3: no fill either). Other animations kept on purpose
            // (the initials' delayed letters, D1200) are named in the log.
            const inside = await head.evaluate((element) =>
                element.getAnimations({ subtree: true }).map((animation) => ({
                    id: animation.id,
                    name:
                        (animation as CSSAnimation).animationName ??
                        animation.id,
                    state: animation.playState,
                }))
            );
            console.log(
                `[C145 d3] left in the head: ${JSON.stringify(inside)}`
            );
            expect(
                inside.filter((left) => left.id === 'aurora-head-glide')
            ).toEqual([]);
            await expect(page.getByTestId('hero-poster-leaving')).toHaveCount(
                0
            );

            const clip = await box(head);
            const played = await page.screenshot({ clip });
            // The style stays: taken off, it would start the entrance again;
            // the head it leaves is the one just proven to paint the same.
            await page.addStyleTag({
                content: '.hero__content { animation: none !important; }',
            });
            const without = await page.screenshot({ clip });
            expect(played.equals(without)).toBe(true);
        });

        await test.step('draws the head of a series sheet like the old Aurora', async () => {
            // `h1`: « Skyline Sentinels (2025) », the year beside the title
            // as on a movie's sheet, no longer a chip. The heading's own name
            // stays the title alone.
            const title = page.locator('app-content-hero .details__heading');
            await expect(title).toHaveText(/^Skyline Sentinels\s+\(2025\)\s*$/);
            await expect(
                page.getByRole('heading', {
                    level: 1,
                    name: 'Skyline Sentinels',
                    exact: true,
                })
            ).toBeVisible();

            // `.chips`: the old sheet's order — the genres in one chip,
            // « ★ 8.5 », « 3 saison(s) » — then IPTVnator's own (run time,
            // age, …).
            const chips = page.locator(
                'app-content-hero .details__tags app-meta-chip'
            );
            await expect(chips.first()).toBeVisible();
            const texts = (await chips.allInnerTexts()).map((text) =>
                text.replace(/\s+/g, ' ').trim()
            );
            expect(texts.slice(0, 3)).toEqual([
                'Urban Ensemble Drama',
                '★ 8.5',
                '3 seasons',
            ]);
            expect(texts).not.toContain('2025');

            // No credits in the head (the old series sheet had none); the
            // cast and crew row under the episodes keeps every name.
            await expect(
                page.locator('app-content-hero app-detail-credits')
            ).toHaveCount(0);
            const crew = page.locator('app-cast-crew-row');
            await expect(crew).toContainText('Ari Vale');
            await expect(crew).toContainText('Mara Sol');

            // 12 px under the title, the chips; 14 px under them, the
            // summary. The star no longer sits between them: « ☆ Favoris »
            // is in the row under the seasons (H26 4-5).
            await expect(
                page.locator(
                    'app-content-hero [data-testid="series-favorite-toggle"]'
                )
            ).toHaveCount(0);
            const titleBox = await box(title);
            const tagsBox = await box(
                page.locator('app-content-hero .details__tags')
            );
            expect(tagsBox.y - (titleBox.y + titleBox.height)).toBeCloseTo(
                12,
                0
            );
        });

        await test.step('keeps the seasons row of the old sheet: no title in sight, no count of watched episodes', async () => {
            const seasons = page.locator('app-season-container');
            await expect(seasons.getByRole('tab')).toHaveCount(3, {
                timeout: 20_000,
            });

            // The old `.seasonTabs` row had no « Episodes » title: kept for
            // screen readers (the section's name), 1 px, out of sight.
            const title = page.locator('[data-test-id="episodes-heading"]');
            await expect(title).toHaveText('Episodes');
            const titleBox = await box(title);
            expect(titleBox.width).toBeLessThanOrEqual(1);
            expect(titleBox.height).toBeLessThanOrEqual(1);
            // Each season says its size (« Season 1 6 »): no count beside
            // them, and never how many were watched (Hugo, 20 Nov 2026 at
            // 04:11).
            await expect(
                seasons.locator('.episodes-header .section-header__count')
            ).toHaveCount(0);
            // « ✓ Season watched » under the seasons (H26 4-5) is an action,
            // not a count: the rest of the container says nothing watched.
            await expect(
                seasons.locator(
                    '.season-actions [data-testid="toggle-season-watched"]'
                )
            ).toHaveText('Season watched');
            const withoutActions = await seasons.evaluate((container) => {
                const copy = container.cloneNode(true) as HTMLElement;
                copy.querySelector('.season-actions')?.remove();
                return copy.textContent ?? '';
            });
            expect(withoutActions).not.toMatch(/watched/i);
            // Nothing of this season is on the disk: no `.serieDisque`.
            await expect(
                seasons.locator('[data-testid="episodes-on-disk"]')
            ).toHaveCount(0);

            // Idea 23 (bf827974b) brought back the old « Chercher un
            // épisode » field: 8 px into the head's 28 px from the poster's
            // foot (the old `.catToolbar`, margin-top 8), 39 px high, and the
            // seasons' row 24 px under it — the old `.seasonTabs` margin-top
            // (--s6), which the toolbar's 16 px margin-bottom collapses into
            // (styles.css: 2457-2464, 4884-4890).
            const posterBox = await box(
                page.locator('app-content-hero .poster__image')
            );
            const search = await box(seasons.locator('.episode-search'));
            expect(search.y - (posterBox.y + posterBox.height)).toBeCloseTo(
                36,
                0
            );
            expect(search.height).toBeCloseTo(39, 0);
            const header = await box(seasons.locator('.episodes-header'));
            expect(header.y - (search.y + search.height)).toBeCloseTo(24, 0);
            expect(header.height).toBeCloseTo(34.2, 0);
        });

        await test.step('frames the episodes like the old sheet: the gutter, the dark card and its 101 px rows', async () => {
            // The old `ul.epList` (fiche-serie.md § 2.10): the page's gutter,
            // as wide as the head (no 1 400 px bound), #131318, radius 18.
            const list = page.locator('app-season-container .episodes-list');
            const rows = list.locator('app-episode-item');
            await expect(rows).toHaveCount(6, { timeout: 20_000 });
            const posterBox = await box(
                page.locator('app-content-hero .poster__image')
            );
            const headBox = await box(
                page.locator('app-content-hero .hero__content')
            );
            const listBox = await box(list);
            expect(listBox.x).toBeCloseTo(posterBox.x, 0);
            expect(listBox.x + listBox.width).toBeCloseTo(
                headBox.x + headBox.width,
                0
            );
            await expect(list).toHaveCSS('background-color', 'rgb(19, 19, 24)');
            await expect(list).toHaveCSS('border-top-left-radius', '18px');
            await expect(list).toHaveCSS('overflow', 'hidden');

            // A row: 8px 18px, 15 px between its parts, a 1 px line under it
            // (the last one too); 84 px of still plus 2 × 8 plus the line.
            const first = rows.first();
            await expect(first).toHaveCSS('padding', '8px 18px');
            await expect(first).toHaveCSS('column-gap', '15px');
            await expect(first).toHaveCSS('border-bottom-width', '1px');
            await expect(first).toHaveCSS(
                'border-bottom-color',
                'rgba(255, 255, 255, 0.06)'
            );
            await expect(rows.last()).toHaveCSS('border-bottom-width', '1px');
            const firstBox = await box(first);
            expect(firstBox.height).toBeCloseTo(101, 0);
            expect(firstBox.x).toBeCloseTo(listBox.x, 0);
            expect(firstBox.width).toBeCloseTo(listBox.width, 0);
            const still = first.locator('.episode-item__thumb');
            const stillBox = await box(still);
            expect(stillBox.width).toBeCloseTo(148, 0);
            expect(stillBox.height).toBeCloseTo(84, 0);
            await expect(still).toHaveCSS('border-top-left-radius', '8px');
            await expect(still).toHaveCSS(
                'background-color',
                'rgb(26, 26, 34)'
            );

            // The season's own synopsis (IPTVnator's, kept) starts over the
            // stills, past the row's start, its number column and their gap.
            const synopsisStart = await page
                .locator('[data-testid="season-description"]')
                .evaluate(
                    (element) =>
                        element.getBoundingClientRect().left +
                        parseFloat(getComputedStyle(element).paddingLeft)
                );
            expect(synopsisStart).toBeCloseTo(stillBox.x, 0);

            // Hovered: #24242e, and the content slides 4 px right (22 px).
            await first.hover();
            await expect(first).toHaveCSS(
                'background-color',
                'rgb(36, 36, 46)'
            );
            await expect(first).toHaveCSS('padding-left', '22px');
            await page.mouse.move(1, 1);
            await expect(first).toHaveCSS('padding-left', '18px');
        });

        await test.step('opens « Télécharger ▾ » beside the « ⋯ »', async () => {
            // `.serieActions`: the start, « Sur la télé », « ⬇ Télécharger ▾ »,
            // « ⋯ », 8 px apart.
            const row = page.locator('app-season-container .season-actions');
            const quickStart = row.locator(
                '[data-testid="series-quick-start"]'
            );
            const download = row.locator(
                '[data-testid="series-download-menu"]'
            );
            const more = row.locator('[data-testid="series-more-menu"]');
            await expect(download).toBeVisible({ timeout: 20_000 });
            // The row as he sees it, before it is judged.
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('fiche-serie-rangee.png'),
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
                'series-quick-start',
                // « Autre lecteur » (#3222), on the PC as on the phone.
                'series-other-player',
                // « Sur la télé » beside « Lire » (3R-TELE-EPISODES, 1 Dec.):
                // the desktop app always has the bridge
                // (`TvCastService.available`).
                'series-send-to-tv',
                // « Bande-annonce », on every sheet (3.57).
                'series-trailer',
                'series-download-menu',
                'series-favorite-toggle',
                // « Liste » (idea 122): his own lists.
                'series-lists',
                'toggle-season-watched',
                'series-more-menu',
            ]);

            // The old `.menuActions > .btn`: the raised ink, its 1 px line,
            // radius 9, 8px 10px around a 15 px icon, the word and a 14 px
            // chevron; 39 px high, like the start beside it.
            await expect(download).toHaveText(/^\s*Download\s*$/);
            const downloadBox = await box(download);
            const quickBox = await box(quickStart);
            const moreBox = await box(more);
            const tvBox = await box(
                row.locator('[data-testid="series-send-to-tv"]')
            );
            expect(downloadBox.height).toBeCloseTo(39, 0);
            const trailerBox = await box(
                row.locator('[data-testid="series-trailer"]')
            );
            const otherBox = await box(
                row.locator('[data-testid="series-other-player"]')
            );
            expect(otherBox.x - (quickBox.x + quickBox.width)).toBeCloseTo(
                8,
                0
            );
            expect(otherBox.height).toBeCloseTo(39, 0);
            expect(tvBox.x - (otherBox.x + otherBox.width)).toBeCloseTo(8, 0);
            expect(trailerBox.x - (tvBox.x + tvBox.width)).toBeCloseTo(8, 0);
            expect(
                downloadBox.x - (trailerBox.x + trailerBox.width)
            ).toBeCloseTo(8, 0);
            // Then « ☆ Favoris », « Liste » (idea 122) and « ✓ Saison vue »
            // (H26 4-5), 8 px apart too.
            const favoriteBox = await box(
                row.locator('[data-testid="series-favorite-toggle"]')
            );
            const listsBox = await box(
                row.locator('[data-testid="series-lists"]')
            );
            const seasonWatchedBox = await box(
                row.locator('[data-testid="toggle-season-watched"]')
            );
            expect(
                favoriteBox.x - (downloadBox.x + downloadBox.width)
            ).toBeCloseTo(8, 0);
            expect(
                listsBox.x - (favoriteBox.x + favoriteBox.width)
            ).toBeCloseTo(8, 0);
            expect(listsBox.height).toBeCloseTo(39, 0);
            expect(
                seasonWatchedBox.x - (listsBox.x + listsBox.width)
            ).toBeCloseTo(8, 0);
            expect(
                moreBox.x - (seasonWatchedBox.x + seasonWatchedBox.width)
            ).toBeCloseTo(8, 0);
            await expect(download).toHaveCSS(
                'background-color',
                'rgb(26, 26, 34)'
            );
            await expect(download).toHaveCSS(
                'border-top',
                '1px solid rgb(36, 36, 46)'
            );
            await expect(download).toHaveCSS('border-top-left-radius', '9px');
            await expect(download).toHaveCSS('padding', '8px 10px');
            await expect(download).toHaveCSS('font-size', '14px');
            await expect(download).toHaveCSS('font-weight', '400');
            await expect(download).toHaveCSS('color', 'rgb(238, 238, 242)');
            const icons = download.locator('mat-icon');
            await expect(icons).toHaveCount(2);
            await expect(icons.first()).toHaveAttribute(
                'data-mat-icon-name',
                'download'
            );
            await expect(icons.last()).toHaveAttribute(
                'data-mat-icon-name',
                'expand_more'
            );
            expect((await box(icons.first())).width).toBeCloseTo(15, 0);
            expect((await box(icons.last())).width).toBeCloseTo(14, 0);

            // Its list opens under it, left edges aligned, 4 px lower: the
            // season's download, out of the « ⋯ ».
            await download.click();
            const panel = page.locator('[data-test-id="vod-more-menu"]');
            await expect(panel).toBeVisible();
            // Measured once its 130 ms rise (the old `fadeUp`) has ended.
            await expect
                .poll(() =>
                    panel.evaluate((list) => list.getAnimations().length)
                )
                .toBe(0);
            const panelBox = await box(panel);
            expect(panelBox.x).toBeCloseTo(downloadBox.x, 0);
            expect(
                panelBox.y - (downloadBox.y + downloadBox.height)
            ).toBeCloseTo(4, 0);
            // The list as he sees it, before it is judged.
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('serie-entiere-menu.png'),
            });
            await expect(
                panel.locator('[data-test-id="download-season"]')
            ).toContainText(/Whole season \(6\)\s*about [\d.]+\s(MB|GB)/);
            // Idea 141: every season at once, under it.
            const series = panel.locator('[data-test-id="download-series"]');
            await expect(series).toContainText(
                /Whole series \(\d+\)\s*about [\d.]+\sGB/
            );
            await expect(download).toHaveAttribute('aria-expanded', 'true');
            // Asked first, with the disk's room; « Cancel » queues nothing.
            await series.click();
            await expect(panel).toBeHidden();
            const question = page.locator('mat-dialog-container');
            await expect(question).toContainText('Download the whole series?');
            await expect(question).toContainText(
                /\d+ episodes will download one after the other, about [\d.]+\sGB in all\. (Only )?[\d.]+\s[KMGT]B left on your disk/
            );
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('serie-entiere-question.png'),
            });
            await question
                .locator('[data-test-id="confirm-dialog-cancel"]')
                .click();
            await expect(question).toHaveCount(0);

            // The « ⋯ » keeps the rest, without the download.
            await more.click();
            await expect(panel).toBeVisible();
            await expect(
                panel.locator('[data-test-id="download-season"]')
            ).toHaveCount(0);
            await page.keyboard.press('Escape');
            // Put back as the sheet opened: no menu, the pointer away.
            await expect(panel).toBeHidden();
            await page.mouse.move(1, 1);
        });

        await test.step('puts the buttons, « Favoris » and « Saison vue » among them, under the seasons', async () => {
            // H26 4-5 (Hugo, 26 Nov 2026 at 23:48: « mettre en favoris je le
            // trouve pas […] mettre vu »): the old title star
            // (`.favBtn.titleFav`, a bare 30 px square under the title) left
            // the head (read in the head's step); « ☆ Favoris » and « ✓ Saison
            // vue » join the row under the seasons, each with its word, raised
            // like « Télécharger ».
            const row = page.locator('app-season-container .season-actions');
            const star = row.locator('[data-testid="series-favorite-toggle"]');
            const seasonWatched = row.locator(
                '[data-testid="toggle-season-watched"]'
            );
            await expect(star).toBeVisible();
            await expect(star).toHaveText(/^\s*Favorites\s*$/);
            await expect(star).toHaveAttribute(
                'aria-label',
                'Add to favorites'
            );
            await expect(star).toHaveAttribute('aria-pressed', 'false');
            await expect(star.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'star_border'
            );
            await expect(seasonWatched).toHaveText(/^\s*Season watched\s*$/);
            // A toggle named by the word it shows (WCAG 2.5.3, axe
            // `label-content-name-mismatch`); its action is its description.
            await expect(seasonWatched).toHaveAccessibleName('Season watched');
            await expect(seasonWatched).toHaveAccessibleDescription(
                'Mark season as watched (6)'
            );
            await expect(seasonWatched).toHaveAttribute(
                'aria-pressed',
                'false'
            );
            await expect(seasonWatched.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'check'
            );
            for (const toggle of [star, seasonWatched]) {
                expect((await box(toggle)).height).toBeCloseTo(39, 0);
                await expect(toggle).toHaveCSS(
                    'background-color',
                    'rgb(26, 26, 34)'
                );
                await expect(toggle).toHaveCSS(
                    'border-top',
                    '1px solid rgb(36, 36, 46)'
                );
                await expect(toggle).toHaveCSS('border-top-left-radius', '9px');
            }

            // No button left in the head: `.serieActions` sits under the
            // seasons, 12 px below them and 14 px above the list.
            await expect(
                page.locator('app-content-hero .action-buttons')
            ).toBeHidden();
            // The old plot keeps its 14 px below (`margin: 14px 0`) at the
            // foot of `.detailHead`: with no button after it, the text ends
            // 14 px above the poster's foot (533.5 against 547.5 on the
            // reference).
            const plotBox = await box(
                page.locator('app-content-hero .details__description')
            );
            const posterBox = await box(
                page.locator('app-content-hero .poster__image')
            );
            expect(
                posterBox.y + posterBox.height - (plotBox.y + plotBox.height)
            ).toBeCloseTo(14, 0);
            const quickStart = row.locator(
                '[data-testid="series-quick-start"]'
            );
            await expect(quickStart).toBeVisible();
            await expect(
                row.locator('[data-testid="series-more-menu"]')
            ).toBeVisible();
            // « ▶ Lire S01E01 » on one line, 39 px like the old `.btn`; the
            // episode's title in its tooltip.
            await expect(quickStart).toHaveText(/^\s*Play S01E01\s*$/);
            const quickBox = await box(quickStart);
            expect(quickBox.height).toBeCloseTo(39, 0);
            await quickStart.hover();
            // The star's own tooltip may still be fading out: read the shown
            // one.
            await expect(page.locator('.mat-mdc-tooltip-show')).toContainText(
                'S01E01 · The Dawn Shift'
            );
            await page.mouse.move(1, 1);
            const header = await box(
                page.locator('app-season-container .episodes-header')
            );
            const rowBox = await box(row);
            expect(rowBox.y - (header.y + header.height)).toBeCloseTo(12, 0);
            // 14 px to what follows: the old sheet's list, or here first the
            // season's synopsis IPTVnator keeps (the old sheet had none).
            const next = await box(
                page.locator('app-season-container .season-actions + *')
            );
            expect(next.y - (rowBox.y + rowBox.height)).toBeCloseTo(14, 0);

            // « Favoris » still toggles the favourite (IPTVnator's own
            // toggle): once on, the filled star in the old `.favBtn.on`
            // yellow, the word in the text ink, its name « Remove from
            // favorites ».
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            await expect(star).toHaveAttribute(
                'aria-label',
                'Remove from favorites'
            );
            await expect(star.locator('mat-icon')).toHaveCSS(
                'color',
                'rgb(255, 207, 74)'
            );
            await expect(star.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'star'
            );
            await expect(star).toHaveCSS('color', 'rgb(238, 238, 242)');
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'false');

            // « Saison vue » marks the whole season, then unmarks it: the
            // tick fills in the watched green.
            await seasonWatched.click();
            await expect(seasonWatched).toHaveAttribute(
                'aria-pressed',
                'true',
                {
                    timeout: 10_000,
                }
            );
            // On, the state is aria-pressed: the name stays the word.
            await expect(seasonWatched).toHaveAccessibleName('Season watched');
            await expect(seasonWatched).toHaveAccessibleDescription(
                'Mark season as unwatched'
            );
            await expect(seasonWatched.locator('mat-icon')).toHaveCSS(
                'color',
                'rgb(74, 222, 128)'
            );
            await seasonWatched.click();
            await expect(seasonWatched).toHaveAttribute(
                'aria-pressed',
                'false',
                { timeout: 10_000 }
            );
            await page.mouse.move(1, 1);
            // Its message (« Season marked as unwatched », 5 s, bottom right)
            // lies over the first episode's buttons, read in the next step.
            await expect(page.locator('mat-snack-bar-container')).toHaveCount(
                0,
                { timeout: 15_000 }
            );
            // Its inline play, which folds the head, is the last step.
        });

        await test.step('lays out an episode row like the old sheet: the still, « E01 », one line each, the state, the runtime, four buttons', async () => {
            const rows = page.locator(
                'app-season-container .episodes-list app-episode-item'
            );
            await expect(rows).toHaveCount(6, { timeout: 20_000 });
            const first = rows.first();
            const rowBox = await box(first);

            // The still opens the row (the old checkbox is no IPTVnator
            // function), then « E01 » 15 px on: 14 px, #8b8b94, tabular.
            const stillBox = await box(first.locator('.episode-item__thumb'));
            expect(stillBox.x).toBeCloseTo(rowBox.x + 18, 0);
            const number = first.locator('.episode-item__number');
            await expect(number).toHaveText('E01');
            await expect(number).toHaveCSS('font-size', '14px');
            await expect(number).toHaveCSS('font-weight', '400');
            await expect(number).toHaveCSS('color', 'rgb(139, 139, 148)');
            const numberBox = await box(number);
            expect(numberBox.x).toBeCloseTo(stillBox.x + 148 + 15, 0);

            // The text 12 px after it, centred on the still: the title on one
            // line (14 px / 21, #eeeef2), then 6 px, then the plot on one
            // line (12.5 px / 18.75, #9494a4), each cut by « … ».
            const text = first.locator('.episode-item__text');
            const textBox = await box(text);
            expect(textBox.x).toBeCloseTo(
                numberBox.x + numberBox.width + 12,
                0
            );
            expect(textBox.y + textBox.height / 2).toBeCloseTo(
                stillBox.y + stillBox.height / 2,
                0
            );
            const title = first.locator('.episode-item__title');
            await expect(title).toHaveCSS('font-size', '14px');
            await expect(title).toHaveCSS('line-height', '21px');
            await expect(title).toHaveCSS('font-weight', '400');
            await expect(title).toHaveCSS('color', 'rgb(238, 238, 242)');
            await expect(title).toHaveCSS('text-overflow', 'ellipsis');
            const titleBox = await box(title);
            expect(titleBox.height).toBeCloseTo(21, 0);
            const plot = first.locator('.episode-item__description');
            await expect(plot).toHaveCSS('font-size', '12.5px');
            await expect(plot).toHaveCSS('line-height', '18.75px');
            await expect(plot).toHaveCSS('color', 'rgb(148, 148, 164)');
            await expect(plot).toHaveCSS('white-space', 'nowrap');
            await expect(plot).toHaveCSS('text-overflow', 'ellipsis');
            const plotBox = await box(plot);
            expect(plotBox.height).toBeCloseTo(18.75, 0);
            expect(plotBox.y).toBeCloseTo(titleBox.y + titleBox.height + 6, 0);

            // Then the state (96 px), the runtime (58 px, 12 px #9494a4, on
            // the right) and the buttons, 15 px apart, the last 18 px from
            // the end.
            const state = first.locator('.episode-item__state');
            const stateBox = await box(state);
            expect(stateBox.width).toBeCloseTo(96, 0);
            expect(stateBox.x).toBeCloseTo(textBox.x + textBox.width + 15, 0);
            const time = first.locator('.episode-item__time');
            const timeBox = await box(time);
            expect(timeBox.width).toBeCloseTo(58, 0);
            expect(timeBox.x).toBeCloseTo(stateBox.x + 96 + 15, 0);
            await expect(time).toHaveCSS('font-size', '12px');
            await expect(time).toHaveCSS('color', 'rgb(148, 148, 164)');
            await expect(time).toHaveCSS('text-align', 'right');
            const actions = first.locator('.episode-item__actions');
            const actionsBox = await box(actions);
            expect(actionsBox.x).toBeCloseTo(timeBox.x + 58 + 15, 0);
            expect(actionsBox.x + actionsBox.width).toBeCloseTo(
                rowBox.x + rowBox.width - 18,
                0
            );

            // The buttons are always there, 10 px apart, each 35 × 27, radius
            // 9: « vu » a ghost, ▶ « Lire » on #1a1a22 inside #24242e.
            // « Lire » is the row's own play target seen through: a click on
            // it lands on that target (one « Play episode » button per row,
            // as before).
            await expect(actions).toHaveCSS('opacity', '1');
            await expect(actions).toHaveCSS('column-gap', '10px');
            const buttons = actions.locator(
                ':scope > button, :scope > [data-testid="episode-play-button"]'
            );
            const count = await buttons.count();
            expect(count).toBeGreaterThanOrEqual(3);
            for (let index = 0; index < count; index++) {
                const buttonBox = await box(buttons.nth(index));
                expect(buttonBox.width).toBeCloseTo(35, 0);
                expect(buttonBox.height).toBeCloseTo(27, 0);
                await expect(buttons.nth(index)).toHaveCSS(
                    'border-top-left-radius',
                    '9px'
                );
            }
            const watchedToggle = first.locator(
                '[data-testid="episode-watched-toggle"]'
            );
            const playButton = first.locator(
                '[data-testid="episode-play-button"]'
            );
            await expect(buttons.nth(0)).toHaveAttribute(
                'data-testid',
                'episode-watched-toggle'
            );
            await expect(buttons.nth(1)).toHaveAttribute(
                'data-testid',
                'episode-play-button'
            );
            await expect(watchedToggle).toHaveCSS(
                'background-color',
                'rgba(0, 0, 0, 0)'
            );
            await expect(playButton).toHaveCSS(
                'background-color',
                'rgb(26, 26, 34)'
            );
            await expect(playButton).toHaveCSS(
                'border-top-color',
                'rgb(36, 36, 46)'
            );
            const playBox = await box(playButton);
            expect(
                await page.evaluate(
                    ({ x, y }) =>
                        document
                            .elementFromPoint(x, y)
                            ?.getAttribute('data-testid') ?? null,
                    {
                        x: playBox.x + playBox.width / 2,
                        y: playBox.y + playBox.height / 2,
                    }
                )
            ).toBe('episode-play-target');

            // Hovered, the still's ▶: a rgba(14,14,18,.55) veil grown from .8
            // to 1, and a 14 px outlined triangle.
            const veil = first.locator('.episode-item__play');
            await expect(veil).toHaveCSS(
                'transform',
                'matrix(0.8, 0, 0, 0.8, 0, 0)'
            );
            // The row's target lies over the still: the pointer, not the
            // element, is what a hand moves there.
            const stillHover = await box(first.locator('.episode-item__thumb'));
            await page.mouse.move(
                stillHover.x + stillHover.width / 2,
                stillHover.y + stillHover.height / 2
            );
            await expect(veil).toHaveCSS('opacity', '1');
            await expect(veil).toHaveCSS(
                'background-color',
                'rgba(14, 14, 18, 0.55)'
            );
            await expect(veil).toHaveCSS(
                'transform',
                'matrix(1, 0, 0, 1, 0, 0)'
            );
            const glyph = veil.locator('.episode-item__play-glyph');
            await expect(glyph).toHaveCSS('width', '14px');
            await expect(glyph).toHaveCSS('height', '14px');

            // Marked watched: said once it is written, as the old sheet said
            // « Épisode marqué comme vu / non vu » (4.4 point 11, Hugo, 24
            // Nov 2026 at 20:23; SeriesDetailPage.tsx:607-627), one toast —
            // it was « marking one episode says so once it is written »
            // (aurora-series-episode-toast.e2e.ts; the chasse aux essais).
            // The container: Material gives `.mat-mdc-snack-bar-label` to two
            // nested divs of one snackbar.
            const toast = (text: string) =>
                page.locator('mat-snack-bar-container', { hasText: text });
            await watchedToggle.click();
            await expect(toast('Episode marked as watched')).toBeVisible();
            await expect(page.locator('mat-snack-bar-container')).toHaveCount(
                1
            );
            // The old round check, 20 px, rgba(0,0,0,.6), its 12 px tick in
            // #38d18a.
            const badge = first.locator(
                '[data-testid="episode-watched-badge"]'
            );
            await expect(badge).toBeVisible();
            const badgeBox = await box(badge);
            expect(badgeBox.width).toBeCloseTo(20, 0);
            expect(badgeBox.height).toBeCloseTo(20, 0);
            await expect(badge).toHaveCSS(
                'background-color',
                'rgba(0, 0, 0, 0.6)'
            );
            await expect(badge).toHaveCSS('color', 'rgb(56, 209, 138)');
            await expect(badge.locator('mat-icon')).toHaveCSS('width', '12px');
            // Unmarked, it says so too.
            await watchedToggle.click();
            await expect(toast('Episode marked as unwatched')).toBeVisible();
            await page.mouse.move(1, 1);
        });

        await test.step('draws the seasons as words over a sliding line', async () => {
            // The old `.seasonTabs .saisonsTrait .catBtn`: words, no surface,
            // 8px 12px, 14 px; the chosen one 600 in the text ink, the others
            // 400 in the dim ink, 6 px apart.
            const tabs = page.locator('app-season-container [role="tab"]');
            await expect(tabs).toHaveCount(3, { timeout: 20_000 });
            const [first, second] = [tabs.nth(0), tabs.nth(1)];
            await expect(first).toHaveAttribute('aria-selected', 'true');
            for (const tab of [first, second]) {
                await expect(tab).toHaveCSS(
                    'background-color',
                    'rgba(0, 0, 0, 0)'
                );
                await expect(tab).toHaveCSS('box-shadow', 'none');
                await expect(tab).toHaveCSS('padding', '8px 12px');
                await expect(tab).toHaveCSS('font-size', '14px');
                await expect(tab).toHaveCSS('border-top-left-radius', '999px');
            }
            await expect(first).toHaveCSS('font-weight', '600');
            await expect(first).toHaveCSS('color', 'rgb(238, 238, 242)');
            await expect(second).toHaveCSS('font-weight', '400');
            await expect(second).toHaveCSS('color', 'rgb(148, 148, 164)');
            const firstBox = await box(first);
            const secondBox = await box(second);
            expect(firstBox.height).toBeCloseTo(34.2, 0);
            expect(secondBox.x - (firstBox.x + firstBox.width)).toBeCloseTo(
                6,
                0
            );
            // The count after the name: the same size, at .55.
            const count = first.locator('[data-testid="season-tab-count"]');
            await expect(count).toHaveText('6');
            await expect(count).toHaveCSS('opacity', '0.55');
            await expect(count).toHaveCSS('font-size', '14px');

            // The line under the chosen one: between its 12 px insides, on
            // its last 3 px, the accent, radius 3; it slides in 300 ms.
            const line = page.locator(
                'app-season-container [data-testid="season-tabs-line"]'
            );
            await expect(line).toBeVisible();
            await expect(line).toHaveCSS(
                'background-color',
                'rgb(124, 92, 255)'
            );
            await expect(line).toHaveCSS('border-top-left-radius', '3px');
            await expect(line).toHaveCSS(
                'transition-property',
                'left, top, width'
            );
            // One duration and one curve for the three, as the old CSS wrote
            // it (measured there: « left, top, width 0.3s cubic-bezier(…) »).
            await expect(line).toHaveCSS('transition-duration', '0.3s');
            await expect(line).toHaveCSS(
                'transition-timing-function',
                'cubic-bezier(0.2, 0.7, 0.3, 1)'
            );
            const under = async (tab: Locator) => {
                const tabBox = await box(tab);
                await expect
                    .poll(async () => {
                        const lineBox = await box(line);
                        return [
                            Math.round(lineBox.x - tabBox.x),
                            Math.round(lineBox.width - tabBox.width),
                            Math.round(lineBox.y - (tabBox.y + tabBox.height)),
                            Math.round(lineBox.height),
                        ];
                    })
                    .toEqual([12, -24, -3, 3]);
            };
            await under(first);

            // Hovered, another season greys its pill and lights its word.
            await second.hover();
            await expect(second).toHaveCSS(
                'background-color',
                'rgb(36, 36, 46)'
            );
            await expect(second).toHaveCSS('color', 'rgb(238, 238, 242)');
            // Chosen, it drops the pill (even hovered) and the line follows.
            await second.click();
            await expect(second).toHaveAttribute('aria-selected', 'true');
            await expect(second).toHaveCSS(
                'background-color',
                'rgba(0, 0, 0, 0)'
            );
            await under(second);
            await page.mouse.move(1, 1);
            await expect(first).toHaveCSS('color', 'rgb(148, 148, 164)');
        });

        await test.step('playing an episode inline folds the head and the buttons under the seasons', async () => {
            // The play button is the series' own next episode, whichever
            // season is shown (`getSeriesQuickStartAction`): the row goes
            // with the head, as the head's buttons did.
            const row = page.locator('app-season-container .season-actions');
            await row.locator('[data-testid="series-quick-start"]').click();
            await expect(page.locator('app-portal-inline-player')).toBeVisible({
                timeout: 20_000,
            });
            await expect(row).toBeHidden();
        });
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @aurora waits for the episodes with six rows of the old sheet, then the rows land where they were', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    // The series' own details (`get_series_info`) held 6 s: the sheet waits.
    const portal = await startSlowXtreamPortal({ get_series_info: 6_000 });
    try {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-series').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .filter({ hasText: 'Skyline Sentinels' })
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            await page.mouse.move(0, 0);

            // Six rows (the old `SDP:44`) in the list's own card: radius
            // 18, #131318, each 8 + 84 + 8 px and its 1 px line, as a real row.
            const list = page.locator('app-episode-skeleton');
            const rows = list.locator('[data-testid="episode-skeleton"]');
            await expect(rows).toHaveCount(6);
            await expect(list).toHaveCSS('border-top-left-radius', '18px');
            await expect(list).toHaveCSS('background-color', 'rgb(19, 19, 24)');
            const frame = await box(list);
            const rowBoxes: Box[] = [];
            for (let index = 0; index < 6; index++) {
                rowBoxes.push(await box(rows.nth(index)));
            }
            expect(rowBoxes[0].y).toBeCloseTo(frame.y, 0);
            for (const [index, row] of rowBoxes.entries()) {
                expect(row.height).toBeCloseTo(101, 0);
                if (index > 0) {
                    const above = rowBoxes[index - 1];
                    expect(row.y).toBeCloseTo(above.y + above.height, 0);
                }
            }

            // The still 18 px in: 148 × 84, radius 8, a flat #1a1a22 (the
            // old `.epVignette` background overrode its shimmer).
            const first = rows.first();
            const still = first.locator('.episode-skeleton__thumb');
            const stillBox = await box(still);
            expect(stillBox.x).toBeCloseTo(rowBoxes[0].x + 18, 0);
            expect(stillBox.width).toBeCloseTo(148, 0);
            expect(stillBox.height).toBeCloseTo(84, 0);
            await expect(still).toHaveCSS('border-top-left-radius', '8px');
            await expect(still).toHaveCSS(
                'background-color',
                'rgb(26, 26, 34)'
            );
            await expect(still).toHaveCSS('background-image', 'none');

            // Then « E01 »'s place, 15 px on (28 × 11), and 12 px after it
            // two lines of 11 px, 8 px apart, 420 px at most, the second at
            // 55 %, centred on the still.
            const number = first.locator('.episode-skeleton__number');
            const numberBox = await box(number);
            expect(numberBox.x).toBeCloseTo(stillBox.x + 148 + 15, 0);
            expect(numberBox.width).toBeCloseTo(28, 0);
            expect(numberBox.height).toBeCloseTo(11, 0);
            const lines = first.locator('.episode-skeleton__line');
            await expect(lines).toHaveCount(2);
            const line = await box(lines.nth(0));
            const short = await box(lines.nth(1));
            expect(line.x).toBeCloseTo(numberBox.x + 28 + 12, 0);
            expect(line.height).toBeCloseTo(11, 0);
            expect(line.width).toBeCloseTo(420, 0);
            expect(short.y).toBeCloseTo(line.y + 11 + 8, 0);
            expect(short.width).toBeCloseTo(line.width * 0.55, 0);
            expect((line.y + short.y + short.height) / 2).toBeCloseTo(
                stillBox.y + stillBox.height / 2,
                0
            );

            // The old shimmer: #1a1a22 → #24242e → #1a1a22 over 400 %,
            // 1.3 s ease, radius 4.
            const bar = lines.nth(0);
            await expect(bar).toHaveCSS(
                'background-image',
                'linear-gradient(90deg, rgb(26, 26, 34) 25%, rgb(36, 36, 46) 37%, rgb(26, 26, 34) 63%)'
            );
            await expect(bar).toHaveCSS('background-size', '400% 100%');
            await expect(bar).toHaveCSS('animation-duration', '1.3s');
            await expect(bar).toHaveCSS('animation-timing-function', 'ease');
            await expect(bar).toHaveCSS('border-top-left-radius', '4px');

            // Above the rows, as on the real sheet: « Episodes » for screen
            // readers only, then the seasons' row and the buttons' row kept
            // empty (the old sheet's seasons, empty while it waited).
            const waiting = page.locator(
                '[data-test-id="episodes-skeleton-section"]'
            );
            await expect(waiting.locator('h3')).toHaveClass(
                /section-header__title--hidden/
            );
            // The « Chercher un épisode » field's room too (idea 23): kept
            // empty, so nothing below it jumps when the field arrives.
            const keptSearch = await box(
                waiting.locator('[data-test-id="episodes-skeleton-search"]')
            );
            const keptSeasons = await box(
                waiting.locator('[data-test-id="episodes-skeleton-seasons"]')
            );
            expect(keptSeasons.y).toBeCloseTo(
                keptSearch.y + keptSearch.height + 24,
                0
            );
            const keptActions = await box(
                waiting.locator('[data-test-id="episodes-skeleton-actions"]')
            );
            expect(keptActions.y).toBeCloseTo(
                keptSeasons.y + keptSeasons.height + 12,
                0
            );
            expect(frame.y).toBeCloseTo(
                keptActions.y + keptActions.height + 14,
                0
            );

            // The details land: the card keeps its place and width, each row
            // the placeholder's height, its still the placeholder's box.
            const real = page.locator(
                'app-season-container .episodes-list app-episode-item'
            );
            await expect(real).toHaveCount(6, { timeout: 20_000 });
            const realList = await box(
                page.locator('app-season-container .episodes-list')
            );
            expect(realList.x).toBeCloseTo(frame.x, 0);
            expect(realList.width).toBeCloseTo(frame.width, 0);
            // The seasons' row and the buttons' row took the room kept for
            // them, and the rows land where the placeholder rows were (seen
            // in the exe on 20 Nov 2026: 64 px lower, under an « Épisodes »
            // title the real sheet does not have). Only a season's
            // synopsis, unknown before the series arrives, pushes them
            // down: by its own box and the 24 px under it.
            const searchRow = await box(
                page.locator('app-season-container .episode-search')
            );
            expect(searchRow.y).toBeCloseTo(keptSearch.y, 0);
            expect(searchRow.height).toBeCloseTo(keptSearch.height, 0);
            const seasonsRow = await box(
                page.locator('app-season-container .episodes-header')
            );
            expect(seasonsRow.y).toBeCloseTo(keptSeasons.y, 0);
            expect(seasonsRow.height).toBeCloseTo(keptSeasons.height, 0);
            const buttonsRow = await box(
                page.locator('app-season-container .season-actions')
            );
            expect(buttonsRow.y).toBeCloseTo(keptActions.y, 0);
            expect(buttonsRow.height).toBeCloseTo(keptActions.height, 0);
            const synopsis = page.locator(
                'app-season-container .season-description'
            );
            const pushed = (await synopsis.count())
                ? (await box(synopsis)).height + 24
                : 0;
            expect(realList.y - pushed).toBeCloseTo(frame.y, 0);
            const realRow = await box(real.first());
            expect(realRow.height).toBeCloseTo(rowBoxes[0].height, 0);
            const realStill = await box(
                real.first().locator('.episode-item__thumb')
            );
            expect(realStill.x - realRow.x).toBeCloseTo(
                stillBox.x - rowBoxes[0].x,
                0
            );
            expect(realStill.y - realRow.y).toBeCloseTo(
                stillBox.y - rowBoxes[0].y,
                0
            );
            expect(realStill.width).toBeCloseTo(stillBox.width, 0);
            expect(realStill.height).toBeCloseTo(stillBox.height, 0);
        } finally {
            await closeElectronApp(app);
        }
    } finally {
        await portal.close();
    }
});
