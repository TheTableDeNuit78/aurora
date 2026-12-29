import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import {
    addXtreamPortal,
    clickFirstGridListCard,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    brightestPoint,
    clickOnTheWay,
    frameLines,
    hoveredCard,
    motionsUnderTheWheel,
} from './card-hover.helpers';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { sql } from './support/app-database';

// ---------------------------------------------------------------------------
// The old Aurora's Films page (Hugo, 17 Nov 2026 at 13:22: "films on garde
// comme l'ancien avec la vitrine"; notes/ecrans-ancien/films.md § 2.1): the
// home page's showcase edge to edge under the bar, the title "Films", then
// the categories beside the header and the cards. The categories start below
// the title and rise with the page until the bar, where they stay with the
// header.
// ---------------------------------------------------------------------------

/** What the showcase asks the database. */
const NEWEST_QUESTION = 'DB_GET_GLOBAL_RECENTLY_ADDED';

/** A wide image at TMDB, the only one the showcase draws for its next visit. */
const WIDE_IMAGE = 'https://image.tmdb.org/t/p/original/e2e-wide.jpg';

/** Serves it, all blue; how often it was read apart from the page's images. */
async function serveWideImage(page: Page): Promise<() => number> {
    const body = await sharp({
        create: { width: 1920, height: 1080, channels: 3, background: 'blue' },
    })
        .png()
        .toBuffer();
    let readApart = 0;
    await page.route('https://image.tmdb.org/**', (route) => {
        if (route.request().resourceType() === 'fetch') readApart++;
        return route.fulfill({ contentType: 'image/png', body });
    });
    return () => readApart;
}

/** What each title of the showcase has in its frame, the first one first. */
const framesOf = (lead: Locator) =>
    lead.locator('.hero__backdrop').evaluateAll((slides) =>
        slides.map((slide) => {
            const images = slide.querySelectorAll('img.hero__backdrop-image');
            const drawing = slide.querySelector('canvas');
            if (!drawing) return `${images.length} image`;
            const middle = drawing
                .getContext('2d')
                ?.getImageData(drawing.width / 2, drawing.height / 2, 1, 1);
            const { width } = drawing.getBoundingClientRect();
            const wide = width > 1500 ? 'wide' : `${width}px`;
            return `${images.length} image, drawn ${wide} in ${middle?.data}`;
        })
    );

/** The bar's band (barre.md § 1.5). */
const BAR_BAND = 90;

async function frames(page: Page) {
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );
}

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

/** Anything laid over the page for a flight, from now on. */
async function watchForCopies(page: Page): Promise<void> {
    await page.evaluate(() => {
        const state = { copies: 0 };
        Object.assign(window, { __copies: state });
        const isCopy = (node: Node) =>
            node instanceof HTMLElement &&
            (node.getAttribute('data-test-id') === 'poster-flight' ||
                node.classList.contains('poster-flight'));
        new MutationObserver((records) => {
            for (const record of records)
                for (const node of record.addedNodes)
                    if (isCopy(node)) state.copies++;
        }).observe(document.body, { childList: true, subtree: true });
    });
}

const copiesSeen = (page: Page) =>
    page.evaluate(
        () =>
            (window as unknown as { __copies: { copies: number } }).__copies
                .copies
    );

test.describe("Films as the old Aurora's", () => {
    test('opens on the showcase and the title, the categories starting below them; then the old toolbar over the cards: the sort list, the watch status, Refresh, Categories, the count at the far right', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);

            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            const lead = page.getByTestId('catalog-showcase-lead');
            const header = page.locator('.catalog-showcase-header');
            const column = page.locator(
                '.workspace-shell.catalog-showcase app-workspace-shell-context-sidebar'
            );
            // The home page's showcase, with this account's newest films.
            await expect(
                lead.getByTestId('catalog-hero').getByTestId('dashboard-hero')
            ).toBeVisible({ timeout: 30_000 });
            await expect(lead.locator('.hero__title').first()).not.toBeEmpty();
            await expect(lead.locator('h1.catalog-page-title')).toBeVisible();
            // IPTVnator's featured title gives way to it.
            await expect(page.getByTestId('catalog-featured')).toHaveCount(0);
            // The bar goes clear over it, as on the home page.
            await expect(page.locator('.is-over-showcase')).toHaveCount(1);
            await frames(page);

            // Edge to edge from the window's top.
            const leadBox = await box(lead);
            const heroBox = await box(lead.getByTestId('dashboard-hero'));
            expect(heroBox.y).toBeLessThanOrEqual(1);
            expect(heroBox.width).toBeGreaterThan(1500);

            // The categories start below the title, beside the header.
            const columnBox = await box(column);
            const headerBox = await box(header);
            const leadFoot = leadBox.y + leadBox.height;
            expect(Math.abs(columnBox.y - leadFoot)).toBeLessThanOrEqual(2);
            expect(Math.abs(headerBox.y - leadFoot)).toBeLessThanOrEqual(2);
            expect(headerBox.x).toBeGreaterThanOrEqual(
                columnBox.x + columnBox.width
            );
            const firstCard = await box(grid.locator('mat-card').first());
            expect(firstCard.x).toBeGreaterThanOrEqual(
                columnBox.x + columnBox.width
            );

            // Scrolled down: the categories and the header stay under the bar.
            await grid.evaluate((element) =>
                element.scrollTo({ top: 1_200, behavior: 'instant' })
            );
            await frames(page);
            expect(await grid.evaluate((element) => element.scrollTop)).toBe(
                1_200
            );
            const scrolledColumn = await box(column);
            const scrolledHeader = await box(header);
            expect(Math.abs(scrolledColumn.y - BAR_BAND)).toBeLessThanOrEqual(
                2
            );
            expect(Math.abs(scrolledHeader.y - BAR_BAND)).toBeLessThanOrEqual(
                2
            );
            await expect(page.locator('.is-over-showcase')).toHaveCount(0);

            // Back up: the categories go back below the title.
            await grid.evaluate((element) =>
                element.scrollTo({ top: 0, behavior: 'instant' })
            );
            await frames(page);
            expect(
                Math.abs((await box(column)).y - leadFoot)
            ).toBeLessThanOrEqual(2);

            // 3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4 and
            // 3R-COLONNE-CATEGORIES-UNE-IMAGE-EN-RETARD-F5: what runs above
            // the categories changes height (its skeleton leaving, a start
            // that reopens Films). Read in the frame of the page's own
            // measure — an observer made after the page's is called after
            // it, before that frame is painted — the categories already start
            // below the new foot; they waited for the next detection.
            const grown = await lead.evaluate(
                (element) =>
                    new Promise<{ foot: number; column: number }>((done) => {
                        const target = element as HTMLElement;
                        const categories = document.querySelector(
                            '.workspace-shell.catalog-showcase app-workspace-shell-context-sidebar'
                        );
                        requestAnimationFrame(() => {
                            target.style.minHeight = `${target.offsetHeight + 120}px`;
                            const observer = new ResizeObserver(() => {
                                observer.disconnect();
                                done({
                                    foot: target.getBoundingClientRect().bottom,
                                    column:
                                        categories?.getBoundingClientRect()
                                            .top ?? Number.NaN,
                                });
                            });
                            observer.observe(target);
                        });
                    })
            );
            expect(grown.foot).toBeGreaterThan(leadFoot + 100);
            expect(Math.abs(grown.column - grown.foot)).toBeLessThanOrEqual(2);
            await lead.evaluate((element) => {
                (element as HTMLElement).style.minHeight = '';
            });
            await frames(page);
            expect(
                Math.abs((await box(column)).y - leadFoot)
            ).toBeLessThanOrEqual(2);

            // T7a F4 (films.md § 2.2, § 5.4, § 5 bis; capture 125202): the
            // old `.catToolbar` over the cards, on IPTVnator's functions
            // (it was its own test, from the same start).
            const toolbar = page.locator(
                '.catalog-showcase-header .category-content-header.catalog-toolbar'
            );
            const sort = toolbar.getByTestId('catalog-sort-select');
            const watch = toolbar.getByTestId('catalog-watch-select');
            const refresh = toolbar.getByTestId('catalog-refresh');
            const categories = toolbar.getByTestId('catalog-manage-categories');
            const count = toolbar.getByTestId('catalog-result-count');
            await expect(sort).toBeVisible({ timeout: 30_000 });
            await expect(count).toHaveText(/^\s*\d[\d\s,.]* result\(s\)\s*$/);
            await expect(categories).toBeEnabled({ timeout: 20_000 });
            await frames(page);

            // One row, left to right, the count against the right edge: the
            // grid / list pill after "Categories", then the four sizes, as
            // the old ones (C61 2 B), and « Sans doublons » after them. The
            // watch status sits beside the sort list, where « Refine » left
            // (C170 a), 12px apart too.
            const boxes = [
                await box(sort),
                await box(watch),
                await box(refresh),
                await box(categories),
                await box(toolbar.getByTestId('catalog-view-toggle')),
                await box(toolbar.getByTestId('catalog-size-toggle')),
                await box(toolbar.getByTestId('catalog-merge-duplicates')),
            ];
            const middle = (b: { y: number; height: number }) =>
                b.y + b.height / 2;
            for (let i = 1; i < boxes.length; i++) {
                expect(
                    Math.abs(
                        boxes[i].x - (boxes[i - 1].x + boxes[i - 1].width) - 12
                    )
                ).toBeLessThanOrEqual(1);
                expect(
                    Math.abs(middle(boxes[i]) - middle(boxes[0]))
                ).toBeLessThanOrEqual(2);
            }
            const toolbarBox = await box(toolbar);
            const countBox = await box(count);
            expect(
                Math.abs(
                    countBox.x +
                        countBox.width -
                        (toolbarBox.x + toolbarBox.width)
                )
            ).toBeLessThanOrEqual(2);

            // The old `.btn.small`, `select` and `.count`; no border under.
            const look = await page.evaluate(() => {
                const style = (selector: string) =>
                    getComputedStyle(document.querySelector(selector)!);
                const button = style('[data-test-id="catalog-refresh"]');
                const select = style('[data-test-id="catalog-sort-select"]');
                const bar = style('.category-content-header.catalog-toolbar');
                const tally = style('[data-test-id="catalog-result-count"]');
                return {
                    button: [
                        button.fontSize,
                        button.paddingTop,
                        button.paddingLeft,
                        button.borderTopLeftRadius,
                    ],
                    select: [
                        select.paddingTop,
                        select.paddingLeft,
                        select.minWidth,
                    ],
                    bar: [bar.borderBottomWidth, bar.paddingBottom],
                    count: tally.fontSize,
                };
            });
            expect(look).toEqual({
                button: ['13px', '5px', '9px', '9px'],
                select: ['8px', '10px', '150px'],
                bar: ['0px', '16px'],
                count: '12px',
            });
            // "Manage" left the column's field for this button.
            await expect(
                page.getByTestId('context-manage-categories')
            ).toHaveCount(0);

            // The list sorts the cards: A→Z (the names alone, not the ★ note).
            const firstTitles = () =>
                grid
                    .locator('mat-card .title')
                    .evaluateAll((titles) =>
                        titles
                            .slice(0, 5)
                            .map((title) => title.textContent?.trim() ?? '')
                    );
            const newestFirst = await firstTitles();
            expect(newestFirst).toHaveLength(5);
            await sort.selectOption('name-asc');
            await expect
                .poll(async () => {
                    const titles = await firstTitles();
                    return (
                        titles.length === 5 &&
                        titles.join('|') !== newestFirst.join('|') &&
                        titles.every(
                            (title, i) =>
                                i === 0 ||
                                titles[i - 1].localeCompare(title) <= 0
                        )
                    );
                })
                .toBe(true);
            await expect(sort).toHaveValue('name-asc');

            // "Categories" opens the column's manage dialog.
            await categories.click();
            const dialog = page.locator('mat-dialog-container').last();
            await expect(dialog).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(dialog).toBeHidden();

            // "Refresh" updates the catalog in place since R5 (1f4054351,
            // C207 b): no question, the same page. aurora-refresh-stays.e2e.ts
            // proves the rest (no empty grid, the catalog kept whole).
            await expect(refresh).toBeEnabled();
            const before = page.url();
            await refresh.click();
            await expect(
                page.locator('.mat-mdc-snack-bar-label').last()
            ).toContainText('is up to date.', { timeout: 30_000 });
            await expect(page.locator('mat-dialog-container')).toHaveCount(0);
            expect(page.url()).toBe(before);
        } finally {
            await closeElectronApp(app);
        }
    });

    // The old `MediaCard` (films.md § 6.2, § 7; Hugo's capture 125202.png).
    test('draws the old cards: the framed poster, the name on the left, the lift and the veil on hover; then « VU » in an ink every theme reads, on the same green pill; a scrolled grid back at its place, nothing flying; and the badge of a started series', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronWithChannelHolds(dataDir, [
            NEWEST_QUESTION,
        ]);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            // The account opens on Films. Away from it, its films get a wide
            // image, one for all, as two versions of a film have.
            const wideImageReadApart = await serveWideImage(page);
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            await sql(
                app,
                dataDir,
                `UPDATE content SET backdrop_url = '${WIDE_IMAGE}' WHERE type = 'movie'`
            );
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);

            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            await expect(grid).toHaveClass(/grid-list--aurora/);
            const cards = grid.locator('mat-card');
            // A film's, no longer a series' (it never hands its poster).
            await expect(
                grid.locator('mat-card[data-poster-flight]').first()
            ).toBeVisible({ timeout: 30_000 });
            // The first row 24px under the toolbar, stuck under the bar.
            await grid.evaluate((element, band) => {
                const header = element.querySelector(
                    '.catalog-showcase-header'
                ) as HTMLElement;
                const card = element.querySelector('mat-card') as HTMLElement;
                element.scrollTop +=
                    card.getBoundingClientRect().top -
                    (band + header.getBoundingClientRect().height + 24);
            }, BAR_BAND);
            await page.mouse.move(5, 880);
            // No poster still lifted or sinking back from a hover on the way
            // (seen 08:56: one half-way, its gap read 8.6px).
            await expect
                .poll(() =>
                    cards.evaluateAll((all) =>
                        all.every((card) => {
                            const poster = card.querySelector(
                                '.card-thumbnail-container'
                            ) as HTMLElement;
                            const veil = card.querySelector(
                                '.grid-card-overlay'
                            ) as HTMLElement;
                            return (
                                getComputedStyle(poster).transform === 'none' &&
                                getComputedStyle(veil).opacity === '0'
                            );
                        })
                    )
                )
                .toBe(true);
            await frames(page);

            const row = await cards.evaluateAll((all) => {
                const top = all[0].getBoundingClientRect().top;
                return all
                    .filter(
                        (card) =>
                            Math.abs(card.getBoundingClientRect().top - top) < 1
                    )
                    .map((card) => {
                        const poster = card.querySelector(
                            '.card-thumbnail-container'
                        ) as HTMLElement;
                        const title = card.querySelector(
                            '.title'
                        ) as HTMLElement;
                        const c = card.getBoundingClientRect();
                        const p = poster.getBoundingClientRect();
                        const t = title.getBoundingClientRect();
                        const ps = getComputedStyle(poster);
                        const ts = getComputedStyle(title);
                        return {
                            card: { x: c.x, width: c.width },
                            poster: { x: p.x, y: p.y, w: p.width, h: p.height },
                            title: { x: t.x, y: t.y },
                            frame: `${ps.borderTopWidth} ${ps.borderTopStyle} ${ps.borderTopLeftRadius}`,
                            text: [ts.fontSize, ts.lineHeight, ts.textAlign],
                            lines: ts.webkitLineClamp,
                        };
                    });
            });
            // 1600px, the column and the gutters: at least six 172px columns.
            expect(row.length).toBeGreaterThanOrEqual(6);
            for (const [index, card] of row.entries()) {
                expect(card.card.width).toBeGreaterThanOrEqual(172);
                expect(card.poster.w / card.poster.h).toBeCloseTo(2 / 3, 2);
                expect(card.frame).toBe('1px solid 14px');
                expect(card.text).toEqual(['13px', '17.55px', 'start']);
                expect(card.lines).toBe('2');
                // The name starts at the poster's left edge, 6px under it.
                expect(Math.abs(card.title.x - card.poster.x)).toBeLessThan(1);
                expect(
                    Math.abs(card.title.y - (card.poster.y + card.poster.h) - 6)
                ).toBeLessThan(1);
                if (index > 0) {
                    const previous = row[index - 1].card;
                    expect(
                        Math.abs(
                            card.card.x - (previous.x + previous.width) - 16
                        )
                    ).toBeLessThan(1);
                }
            }

            // « NOUVEAU » when the provider added the title in the last two
            // weeks (the mock draws `added` at random: none is possible).
            const fresh = grid.locator('[data-test-id="grid-card-new"]');
            if (await fresh.count()) {
                const badge = await fresh.first().evaluate((element) => {
                    const card = element.closest('mat-card') as HTMLElement;
                    const b = element.getBoundingClientRect();
                    const c = card.getBoundingClientRect();
                    const s = getComputedStyle(element);
                    return {
                        at: [b.x - c.x, b.y - c.y],
                        look: [s.fontSize, s.fontWeight, s.backgroundColor],
                    };
                });
                // On the card, not the poster: it stays put on hover.
                expect(badge.at[0]).toBeCloseTo(6, 0);
                expect(badge.at[1]).toBeCloseTo(6, 0);
                expect(badge.look).toEqual([
                    '10px',
                    '700',
                    'rgba(0, 0, 0, 0.72)',
                ]);
            }

            // Hover: the poster lifts 4px, the veil and its 46px round come,
            // and the shadow paints past the card into the gap.
            const first = cards.first();
            const poster = await box(
                first.locator('.card-thumbnail-container')
            );
            const gap = {
                x: Math.round(poster.x + poster.width + 3),
                y: Math.round(poster.y + 30),
                width: 10,
                height: Math.round(poster.height - 60),
            };
            const gapBefore = await page.screenshot({ clip: gap });
            const name = first.locator('.title');
            const inkAtRest = await brightestPoint(name);
            await first.hover();
            await expect
                .poll(() =>
                    first
                        .locator('.card-thumbnail-container')
                        .evaluate(
                            (element) => getComputedStyle(element).transform
                        )
                )
                .toBe('matrix(1, 0, 0, 1, 0, -4)');
            await expect
                .poll(() =>
                    first
                        .locator('.grid-card-overlay')
                        .evaluate(
                            (element) => getComputedStyle(element).opacity
                        )
                )
                .toBe('1');
            await expect
                .poll(async () =>
                    Math.round(
                        (await box(first.locator('.grid-card-play'))).width
                    )
                )
                .toBe(46);
            // Aurora's round wears the old accent gradient (`--accent-grad`).
            expect(
                await first
                    .locator('.grid-card-play')
                    .evaluate(
                        (element) => getComputedStyle(element).backgroundImage
                    )
            ).toMatch(/^linear-gradient\(120deg/);
            await page.waitForTimeout(300);
            const gapAfter = await page.screenshot({ clip: gap });
            expect(gapAfter.equals(gapBefore)).toBe(false);
            await page.screenshot({
                path: test.info().outputPath('films-sous-la-souris.png'),
            });
            // DEFAUT-FAVORIS-TITRE-NOIRCI-SOURIS (choice C677 B, 24 Dec 2026):
            // neither the veil nor the shadow darkens the name of the film
            // pointed at; the round stays at the card's middle.
            expect(await brightestPoint(name)).toBeGreaterThan(
                inkAtRest * 0.95
            );
            const pointed = await hoveredCard(first, {
                veil: '.grid-card-overlay',
                poster: '.card-thumbnail-container',
                round: '.grid-card-play',
            });
            expect(pointed.veil).toEqual(pointed.poster);
            expect(pointed.round).toEqual([0, 0]);
            // Lifted, the first row's poster keeps its top line: the header
            // stuck over the grid is not painted down to it.
            const frame = await frameLines(
                first.locator('.card-thumbnail-container')
            );
            expect(frame.side).toBeGreaterThan(100);
            expect(frame.top).toBeGreaterThan(frame.side * 0.9);

            // The list on the move, the mouse still over it: no card that
            // passes under it moves nor lights up on the way, though each
            // hears a click (5-MOLETTE-SANS-MOUVEMENT-DE-SURVOL-F8, then
            // 5-MOLETTE-AUCUN-SURVOL-EN-ROUTE-F8); at rest the one under it
            // does, and they lift as before. Down, then back to its place.
            const wheel = await motionsUnderTheWheel(
                grid,
                {
                    parts: '.card-thumbnail-container, .grid-card-overlay, .grid-card-play, .grid-card-fav-zone, .grid-card-fav',
                    veil: 'mat-card:hover .grid-card-overlay',
                    notches: [100, 100, 100, 100, -100, -100, -100, -100],
                },
                () => cards.nth(1)
            );
            expect(wheel.went).toBeGreaterThan(200);
            expect(wheel.onTheWay).toEqual([]);
            expect(await clickOnTheWay(grid, 100)).toEqual({
                moving: true,
                card: true,
            });
            expect(wheel.veilsOnTheWay).toEqual(['0']);
            expect(wheel.veilAtRest).toBe('1');
            expect(wheel.atRest).toEqual(
                expect.arrayContaining([
                    'card-thumbnail-container transform',
                    'grid-card-overlay opacity',
                    'grid-card-play transform',
                ])
            );
            await first.hover();

            // Elsewhere the round takes the theme's action colour, its arrow
            // the ink IPTVnator sets on it: at least 3:1 (white on dark's
            // #78adff read 2.28:1). The light preset is no longer checked: the
            // app never puts it (3R-THEME-CLAIR-BOUCLES-E2E-F2).
            const ratio = await first
                .locator('.grid-card-play')
                .evaluate((element) => {
                    document.body.dataset['appTheme'] = 'dark';
                    document.body.classList.add('dark-theme');
                    const s = getComputedStyle(element);
                    const lum = (css: string) => {
                        const [r, g, b] = (css.match(/[\d.]+/g) ?? []).map(
                            (v) => {
                                const c = Number(v) / 255;
                                return c <= 0.03928
                                    ? c / 12.92
                                    : ((c + 0.055) / 1.055) ** 2.4;
                            }
                        );
                        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    };
                    const [hi, lo] = [
                        lum(s.color),
                        lum(s.backgroundColor),
                    ].sort((x, y) => y - x);
                    return {
                        image: s.backgroundImage,
                        value: (hi + 0.05) / (lo + 0.05),
                    };
                });
            expect(ratio.image).toBe('none');
            expect(ratio.value).toBeGreaterThanOrEqual(3);

            // Choice C62 B (Hugo, 18 Nov 2026 at 12:55): « VU » keeps the old
            // green pill, its letters and its ✓ in a dark ink where white read
            // 1.97:1 (Aurora) and 1.74:1 (dark); the light themes keep their
            // white. It was its own test, from the same start: Aurora is put
            // back first.
            await page.evaluate(() => {
                document.body.dataset['appTheme'] = 'aurora';
            });
            await expect(first).toBeVisible({ timeout: 30_000 });

            // The showcase drew its first title's image for the next visit.
            await expect
                .poll(wideImageReadApart, { timeout: 30_000 })
                .toBeGreaterThan(0);

            // Watched from its page, then back on Films.
            await first.click();
            const toggle = page.locator('[data-testid="vod-watched-toggle"]');
            await toggle.click();
            await expect(toggle).toHaveAttribute('aria-pressed', 'true', {
                timeout: 15_000,
            });
            // The showcase has the titles it had, the database not answering
            // yet: it came back as a skeleton and waited for it
            // (5-FILMS-REVENU-GRANDE-IMAGE-DES-LA-1RE-IMAGE-F4).
            const newest = await holdIpcChannel(app, NEWEST_QUESTION);
            await page.goBack();
            await newest.waitUntilHeld();
            const lead = page.getByTestId('catalog-showcase-lead');
            await expect(lead.locator('.hero__title').first()).not.toBeEmpty();
            await expect(
                lead.getByTestId('dashboard-hero-skeleton')
            ).toHaveCount(0);
            // And its first title that drawing, nothing to decode; one frame
            // only can hold it: the others with this image keep their own
            // (5-VITRINE-FILMS-SERIES-REDECODEE-AU-RETOUR-F4).
            expect(await framesOf(lead)).toEqual([
                '0 image, drawn wide in 0,0,255,255',
                ...Array(4).fill('1 image'),
            ]);
            // The list came back where it was left: up again, for the picture.
            await lead.scrollIntoViewIfNeeded();
            await page.screenshot({
                path: test.info().outputPath('films-vitrine-revenue.png'),
            });
            await newest.release();
            const seen = grid.getByTestId('grid-card-seen').first();
            await expect(seen).toBeVisible({ timeout: 30_000 });

            const ink = 'rgb(14, 14, 18)';
            const darkGreen = 'rgb(74, 222, 128)';
            // Cream, Mocha, Night Owl and Black OLED left the stylesheet (4 b):
            // Aurora is the only preset the app puts (C99 A); the light one is
            // no longer checked (3R-THEME-CLAIR-BOUCLES-E2E-F2).
            for (const [theme, green, letters] of [
                ['dark', darkGreen, ink],
                ['aurora', 'rgb(56, 209, 138)', ink],
            ] as const) {
                const look = await seen.evaluate((element, name) => {
                    document.body.dataset['appTheme'] = name;
                    document.body.classList.add('dark-theme');
                    const s = getComputedStyle(element);
                    const icon = element.querySelector('mat-icon');
                    const lum = (css: string) => {
                        const [r, g, b] = (css.match(/[\d.]+/g) ?? []).map(
                            (v) => {
                                const c = Number(v) / 255;
                                return c <= 0.03928
                                    ? c / 12.92
                                    : ((c + 0.055) / 1.055) ** 2.4;
                            }
                        );
                        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    };
                    const [hi, lo] = [
                        lum(s.color),
                        lum(s.backgroundColor),
                    ].sort((x, y) => y - x);
                    return {
                        background: s.backgroundColor,
                        letters: s.color,
                        tick: icon ? getComputedStyle(icon).color : '',
                        ratio: (hi + 0.05) / (lo + 0.05),
                    };
                }, theme);
                expect(look, theme).toMatchObject({
                    background: green,
                    letters,
                    tick: letters,
                });
                // A 10px text asks 4.5:1 (WCAG 2, AA).
                expect(look.ratio, theme).toBeGreaterThanOrEqual(4.5);
            }

            // Back from a film page to a scrolled grid (case 6 of TESTS.md,
            // seen by the 5 on Hugo's profile, 22 Nov 2026 at 00:11). The grid
            // puts its scroll back a frame or two after its first render
            // (`category-content-view`: two frames, then its restore). D604
            // flew a copy of the poster back onto its card; C150 c (Hugo,
            // 27 Nov 2026 at 02:12: « le fait que la fiche glisse vers sa
            // position, je kiffais pas trop ») took the flight away, both
            // ways. What stays: the grid back where it was, the card where it
            // was clicked, shown.
            await test.step('the grid scrolls back to its place and shows the card, and no copy flies either way', async () => {
                // Scrolled as on Hugo's profile (354 px), then a card on screen.
                // The pointer left on a card since the way back lifts it 4px.
                await page.mouse.move(5, 5);
                await expect
                    .poll(() =>
                        cards.evaluateAll((all) =>
                            all.every(
                                (card) =>
                                    getComputedStyle(
                                        card.querySelector(
                                            '.card-thumbnail-container'
                                        ) as HTMLElement
                                    ).transform === 'none'
                            )
                        )
                    )
                    .toBe(true);
                await grid.evaluate((element) =>
                    element.scrollTo({ top: 354, behavior: 'instant' })
                );
                await frames(page);
                await expect
                    .poll(() => grid.evaluate((element) => element.scrollTop))
                    .toBeGreaterThan(300);
                const scrolled = await grid.evaluate(
                    (element) => element.scrollTop
                );
                // The first card whose poster starts below the grid's top edge, a
                // film never opened yet (the one above is « VU »).
                const key = await grid.evaluate((element) => {
                    const top = element.getBoundingClientRect().top;
                    const found = [
                        ...element.querySelectorAll<HTMLElement>(
                            'mat-card[data-poster-flight]'
                        ),
                    ].find(
                        (candidate) =>
                            !candidate.querySelector(
                                '[data-test-id="grid-card-seen"]'
                            ) &&
                            (candidate
                                .querySelector('.card-thumbnail-container')
                                ?.getBoundingClientRect().top ?? -1) >= top
                    );
                    return found?.getAttribute('data-poster-flight') ?? null;
                });
                expect(key).toBeTruthy();
                const opened = grid.locator(
                    `mat-card[data-poster-flight=${JSON.stringify(key)}]`
                );
                const poster = opened.locator('.card-thumbnail-container');
                const before = await poster.boundingBox();

                // The way there: no copy laid over the page.
                await watchForCopies(page);
                await opened.click();
                await expect(
                    page.locator('app-content-hero .poster').first()
                ).toBeVisible({ timeout: 30_000 });
                await expect.poll(() => copiesSeen(page)).toBe(0);

                // The grid puts its scroll back late, as on Hugo's profile (its
                // big catalog still loading): its first restoring scrollTo waits
                // 150 ms (the mock's 40 films are back within a frame).
                await page.evaluate((delay) => {
                    const original = Element.prototype.scrollTo;
                    let delayed = false;
                    Element.prototype.scrollTo = function (
                        this: Element,
                        ...args: unknown[]
                    ) {
                        const top =
                            typeof args[0] === 'object' && args[0] !== null
                                ? ((args[0] as ScrollToOptions).top ?? 0)
                                : Number(args[1] ?? 0);
                        if (
                            !delayed &&
                            top > 0 &&
                            this.matches(
                                'app-grid-list.category-content-grid--showcase'
                            )
                        ) {
                            delayed = true;
                            setTimeout(
                                () => Reflect.apply(original, this, args),
                                delay
                            );
                            return;
                        }
                        Reflect.apply(original, this, args);
                    } as typeof Element.prototype.scrollTo;
                }, 150);
                // Off the card: a hovered poster lifts 4px (as before the click).
                await page.mouse.move(5, 5);
                await page.keyboard.press('Escape');

                // The grid scrolled back to where it was…
                await expect
                    .poll(() => grid.evaluate((element) => element.scrollTop), {
                        timeout: 10_000,
                    })
                    .toBeGreaterThan(scrolled - 3);
                await expect
                    .poll(async () =>
                        Math.abs(
                            (await grid.evaluate(
                                (element) => element.scrollTop
                            )) - scrolled
                        )
                    )
                    .toBeLessThanOrEqual(2);
                // …the card is back where it was clicked, and shown…
                await expect
                    .poll(async () => (await poster.boundingBox())?.y ?? -1)
                    .toBeCloseTo(before?.y ?? 0, 0);
                const after = await poster.boundingBox();
                expect(after).not.toBeNull();
                expect(before).not.toBeNull();
                expect(
                    Math.abs((after?.y ?? 0) - (before?.y ?? 0))
                ).toBeLessThanOrEqual(2);
                expect(
                    Math.abs((after?.x ?? 0) - (before?.x ?? 0))
                ).toBeLessThanOrEqual(2);
                await expect
                    .poll(() =>
                        poster.evaluate(
                            (element) => getComputedStyle(element).visibility
                        )
                    )
                    .toBe('visible');
                // …and nothing flew back onto it.
                await expect.poll(() => copiesSeen(page)).toBe(0);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('affiche-retour-grille-defilee.png'),
                });
            });

            // The old card's badge (series.md; `badgeDeLaSerie`, D33): a
            // series whose last episode played is finished reads « À SUIVRE »,
            // its hint how far — never a « next » number nothing here can
            // check.
            await test.step('writes where a started series stands on its card, its hint on hover', async () => {
                await page.getByTestId('bar-tab-series').click();
                await expect(page).toHaveURL(/\/series/);
                // Films' cards are gone (a series' never hands its poster).
                await expect(
                    grid.locator('mat-card[data-poster-flight]')
                ).toHaveCount(0);
                await expect(grid.locator('mat-card').first()).toBeVisible({
                    timeout: 30_000,
                });
                // Nothing played yet: no series badge anywhere.
                await expect(grid.getByTestId('grid-card-series')).toHaveCount(
                    0
                );

                // Season 1 marked watched from the series' detail (the mock's
                // series have 8 episodes a season).
                const title = await clickFirstGridListCard(page);
                await page.waitForURL(/\/series\/[^/]+\/[^/]+$/);
                // « ✓ Saison vue », in the row under the seasons (H26 4-5).
                const season = page.locator(
                    'app-season-container .season-actions [data-testid="toggle-season-watched"]'
                );
                await expect(season).toBeVisible({ timeout: 20_000 });
                await season.click();
                await expect(
                    page.locator('.episode-item--watched')
                ).toHaveCount(8, { timeout: 15_000 });

                await page.getByTestId('bar-tab-series').click();
                await expect(page).toHaveURL(/\/series(\?.*)?$/);
                const card = grid
                    .locator('mat-card')
                    .filter({ has: page.locator('.title', { hasText: title }) })
                    .first();
                const badge = card.getByTestId('grid-card-series');
                await expect(badge).toHaveText('UP NEXT', { timeout: 20_000 });
                await expect(card.getByTestId('grid-card-new')).toHaveCount(0);
                await expect(card.getByTestId('grid-card-seen')).toHaveCount(0);
                await expect(card.locator('app-watched-badge')).toHaveCount(0);
                // The old `.cardBadge`: top left of the card, white on black 72 %.
                const look = await badge.evaluate((element) => {
                    const owner = element.closest('mat-card') as HTMLElement;
                    const b = element.getBoundingClientRect();
                    const c = owner.getBoundingClientRect();
                    const s = getComputedStyle(element);
                    return {
                        at: [Math.round(b.x - c.x), Math.round(b.y - c.y)],
                        look: [
                            s.fontSize,
                            s.fontWeight,
                            s.color,
                            s.backgroundColor,
                            s.borderTopLeftRadius,
                        ],
                        pointer: s.pointerEvents,
                    };
                });
                expect(look).toEqual({
                    at: [6, 6],
                    look: [
                        '10px',
                        '700',
                        'rgb(255, 255, 255)',
                        'rgba(0, 0, 0, 0.72)',
                        '5px',
                    ],
                    pointer: 'auto',
                });
                // Its hint on hover says how far: the season's 8 episodes saved
                // in one second, the last of them.
                await badge.hover();
                await expect(
                    page.locator('.mat-mdc-tooltip').last()
                ).toHaveText(
                    /^\s*Watched up to S01E08 — open the details for what comes next\s*$/,
                    { timeout: 10_000 }
                );
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
