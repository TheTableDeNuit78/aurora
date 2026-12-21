import type { Locator, Page, TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import sharp = require('sharp');
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickFirstGridListCard,
    clickGridListCardByTitle,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    goToDashboard,
    LaunchedElectronApp,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamLiveFixture,
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';
import { measureBackdropTextContrast } from './theme-contrast';
import {
    addCurrentDetailToFavorites,
    goBackFromDetail,
    toggleFavoriteForChannel,
} from './dashboard-e2e-flows';

// ---------------------------------------------------------------------------
// The dashboard hero's text must stay legible over any artwork, in Aurora
// (the only theme) and in the narrow layout where the slide spans the whole width.
// Every mock image is replaced by a black-and-white checkerboard, the worst
// case for Aurora's scrim; series images fail, so the favourited
// series falls back to the generated gradient. Each slide kind (16:9
// backdrop, blurred poster, no artwork) is measured from the screen at a
// wide and a narrow content width: the poster and no-artwork kinds while the
// wide images do not fill every place, then the 16:9 one, once five films
// have one (Hugo's choice C529 B, 12 Dec 2026 at 13:35; never a poster
// beside a wide image: 17 Nov 2026 at 22:12). One exception, Hugo's choice
// C45 B (17 Nov 2026 at 17:40, « pour la vitrine tu fais comme l'ancie
// projet »): the title over a 16:9 image has no shade behind it, as in the
// old Aurora; there its two shadows are checked instead of the ratio.
// ---------------------------------------------------------------------------

type SlideKind = 'backdrop' | 'poster' | 'fallback' | 'live';

const widths = { wide: 1280, narrow: 760 } as const;
const minimumContrast = 4.5;
const xtreamCredentials = {
    username: defaultXtreamUsername,
    password: defaultXtreamPassword,
};
/** A full TMDB slide has a rating and a two-line overview; the mock has no
 * TMDB, so the measurement adds both, styled by the hero's own rules. */
const sampleOverview =
    'A long synopsis that wraps onto a second line, so the body text of a ' +
    'fully enriched slide is measured where it really sits over the artwork.';

async function busyArtwork(): Promise<Buffer> {
    const width = 1280;
    const height = 720;
    const square = 40;
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const white =
                (Math.floor(x / square) + Math.floor(y / square)) % 2 === 0;
            pixels.fill(
                white ? 255 : 0,
                (y * width + x) * 3,
                (y * width + x) * 3 + 3
            );
        }
    }
    return sharp(pixels, { raw: { width, height, channels: 3 } })
        .png()
        .toBuffer();
}

/** Serves the checkerboard for every mock image except series artwork,
 * which fails: an image the page has already shown is reused from memory,
 * so the failure has to be in place before the series is first opened. */
async function routeArtwork(page: Page): Promise<void> {
    const image = await busyArtwork();
    await page.route(
        (url) => url.hostname === 'picsum.photos',
        (route) =>
            /\/seed\/series-/.test(route.request().url())
                ? route.fulfill({ status: 404, body: '' })
                : route.fulfill({
                      status: 200,
                      contentType: 'image/png',
                      body: image,
                  })
    );
}

async function slideKinds(page: Page): Promise<SlideKind[]> {
    return page.locator('.hero__backdrop').evaluateAll((backdrops) =>
        backdrops.map((backdrop): SlideKind => {
            if (backdrop.classList.contains('hero__backdrop--live')) {
                return 'live';
            }
            if (!backdrop.querySelector('.hero__backdrop-image')) {
                return 'fallback';
            }
            return backdrop.classList.contains('hero__backdrop--poster')
                ? 'poster'
                : 'backdrop';
        })
    );
}

/**
 * A showcase with both kinds to measure: films (posters) and series (no
 * artwork). Its five titles are drawn by lot among the newest films and
 * series, once per launch (`dashboard-hero-draw.ts`): now and then films
 * alone, or series alone (19 Dec 2026, five films). A reload is a launch: it
 * draws again, and puts the titles just shown last. Anything else than one
 * kind alone is a defect, and so is one kind alone four times in a row.
 */
async function drawFilmsAndSeries(
    app: LaunchedElectronApp,
    page: Page,
    results: string[]
): Promise<void> {
    const kinds = async () => [...new Set(await slideKinds(page))].sort();
    for (let draw = 1; ; draw++) {
        try {
            await expect
                .poll(kinds, { timeout: 20_000 })
                .toEqual(['fallback', 'poster']);
            return;
        } catch (error) {
            const drawn = await kinds();
            results.push(`draw ${draw}: ${drawn.join(', ')} alone`);
            if (draw === 4 || drawn.length !== 1) {
                throw error;
            }
        }
        // Not page.reload(): the packaged renderer is a routed file:// page, so
        // it ends in ERR_FILE_NOT_FOUND (the passage of 20 Dec 2026, 09:26).
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(page, /\/workspace\/dashboard/);
        await goToDashboard(page);
        await expect(page.getByTestId('dashboard-hero')).toBeVisible({
            timeout: 20_000,
        });
    }
}

async function showSlide(page: Page, index: number): Promise<Locator> {
    const dots = page.getByTestId('dashboard-hero-dot');
    // A showcase of one title has no dots: that title is the one shown.
    if ((await dots.count()) > 0) {
        const dot = dots.nth(index);
        await dot.click();
        await expect(dot).toHaveAttribute('aria-current', 'true');
    }
    // The backdrop crossfade and the slide's entrance have finished (not the
    // image's slow zoom, which never changes what is under the text).
    await expect
        .poll(() =>
            page.evaluate(() =>
                [
                    document.querySelector('.hero__backdrop--active'),
                    document.querySelector(
                        '[data-test-id=dashboard-hero-slide]'
                    ),
                ].every(
                    (element) =>
                        element &&
                        element
                            .getAnimations()
                            .every(
                                (animation) => animation.playState !== 'running'
                            )
                )
            )
        )
        .toBe(true);
    return page.getByTestId('dashboard-hero-slide');
}

interface RotationShift {
    /** Sum of the non-input layout-shift scores. */
    score: number;
    /** What moved and by how much, e.g. `LIB-DASHBOARD-RAIL 0,7`. */
    sources: string[];
}

/** Non-input layout shifts while the hero runs through every slide on its
 * own, at a shortened interval. */
async function rotationLayoutShift(page: Page): Promise<RotationShift> {
    const hero = page.getByTestId('dashboard-hero');
    const dots = page.getByTestId('dashboard-hero-dot');
    const count = await dots.count();
    await page.mouse.move(1, 1);
    await hero.evaluate((element) => {
        (element as HTMLElement).style.setProperty(
            '--hero-rotation-ms',
            '600ms'
        );
        const shifts: RotationShift = { score: 0, sources: [] };
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as (PerformanceEntry & {
                value: number;
                hadRecentInput: boolean;
                sources: {
                    node: Node | null;
                    previousRect: DOMRectReadOnly;
                    currentRect: DOMRectReadOnly;
                }[];
            })[]) {
                if (entry.hadRecentInput) {
                    continue;
                }
                shifts.score += entry.value;
                for (const {
                    node,
                    previousRect,
                    currentRect,
                } of entry.sources) {
                    const name =
                        node instanceof Element
                            ? [node.nodeName, ...node.classList].join('.')
                            : (node?.nodeName ?? 'removed');
                    const dx = Math.round(currentRect.x - previousRect.x);
                    const dy = Math.round(currentRect.y - previousRect.y);
                    shifts.sources.push(`${name} ${dx},${dy}`);
                }
            }
        }).observe({ type: 'layout-shift' });
        (window as unknown as { __heroShifts: RotationShift }).__heroShifts =
            shifts;
    });
    // Back to the first slide after one full cycle, then a quiet moment.
    const first = await dots.evaluateAll((all) =>
        all.findIndex((dot) => dot.getAttribute('aria-current') === 'true')
    );
    for (let step = 1; step <= count; step++) {
        await expect(dots.nth((first + step) % count)).toHaveAttribute(
            'aria-current',
            'true',
            { timeout: 5_000 }
        );
    }
    await page.waitForTimeout(500);
    return page.evaluate(
        () =>
            (window as unknown as { __heroShifts: RotationShift }).__heroShifts
    );
}

/** One unattended rotation moves next to nothing on the page, and nothing
 * at all inside the hero. */
async function expectStableRotation(
    page: Page,
    label: string,
    results: string[]
): Promise<void> {
    const shift = await rotationLayoutShift(page);
    const sources = shift.sources.join('; ');
    results.push(
        `${label} rotation layout shift ${shift.score.toFixed(5)} [${sources}]`
    );
    expect(shift.score, `${label}: ${sources}`).toBeLessThan(0.001);
    expect(
        shift.sources.filter((source) => source.includes('hero__')),
        `${label}: nothing in the hero moves`
    ).toEqual([]);
}

/** Adds what a TMDB-enriched slide shows: a rating chip and an overview.
 * Once per slide: a slide keeps its content while another one is shown. */
async function enrichSlide(slide: Locator): Promise<void> {
    await slide.evaluate((content, overview) => {
        const chip = content.querySelector('.hero__pill');
        if (chip && !content.querySelector('.meta-chip--rating')) {
            const rating = chip.cloneNode() as HTMLElement;
            rating.classList.add('meta-chip--rating');
            rating.textContent = '★ 7.4';
            chip.before(rating);
        }
        // The overview takes the title's view encapsulation attribute, so the
        // hero's `.hero__description` rule styles it.
        const title = content.querySelector('.hero__title');
        const scope = Array.from(title?.attributes ?? []).find((attribute) =>
            attribute.name.startsWith('_ngcontent')
        );
        const actions = content.querySelector('.hero__actions');
        if (scope && actions && !content.querySelector('.hero__description')) {
            const description = document.createElement('p');
            description.setAttribute(scope.name, '');
            description.className = 'hero__description';
            description.textContent = overview;
            actions.before(description);
        }
    }, sampleOverview);
    const description = slide.locator('.hero__description');
    await expect(description).toHaveCount(1);
    // The old Aurora's showcase shows no overview (Hugo, 17 Nov 2026: its
    // look at 100 %): screen readers still read it, nothing is drawn. The
    // mock's own overview stays where a slide already has one.
    await expect(description).toHaveText(/\S/);
    expect(
        await description.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return box.width <= 1 && box.height <= 1;
        })
    ).toBe(true);
}

/**
 * A slide without a 16:9 backdrop stands its poster, sharp, beside the text
 * (Hugo, 17 Nov 2026: "jamais rognée, jamais agrandie"): measured on
 * screen, it is whole inside the hero, at its own ratio, no larger than the
 * image itself, and clear of the slide's text. The narrow layout, where the
 * slide spans the whole width, leaves only its blurred wash.
 */
async function expectWholePoster(
    page: Page,
    slide: Locator,
    narrow: boolean
): Promise<void> {
    const poster = page.locator('.hero__poster--active .hero__poster-image');
    if (narrow) {
        await expect(poster).toBeHidden();
        return;
    }
    await expect(poster).toBeVisible();
    await expect
        .poll(() =>
            poster.evaluate((image: HTMLImageElement) => image.complete)
        )
        .toBe(true);
    const geometry = await poster.evaluate((image: HTMLImageElement) => {
        const box = image.getBoundingClientRect();
        const hero = image
            .closest('[data-test-id=dashboard-hero]')
            ?.getBoundingClientRect();
        return {
            box: { l: box.left, r: box.right, t: box.top, b: box.bottom },
            hero: hero
                ? { l: hero.left, r: hero.right, t: hero.top, b: hero.bottom }
                : null,
            natural: { w: image.naturalWidth, h: image.naturalHeight },
            // Its own size, without the backdrop's slow zoom (1 → 1.06) that
            // its layer shares, as the old poster did inside its backdrop.
            laidOut: { w: image.offsetWidth, h: image.offsetHeight },
        };
    });
    const { box, hero, natural, laidOut } = geometry;
    const width = laidOut.w;
    const height = laidOut.h;
    expect(hero).not.toBeNull();
    expect(natural.w).toBeGreaterThan(0);
    // Whole: nothing of it falls outside the hero.
    expect(box.l).toBeGreaterThanOrEqual((hero?.l ?? 0) - 0.5);
    expect(box.r).toBeLessThanOrEqual((hero?.r ?? 0) + 0.5);
    expect(box.t).toBeGreaterThanOrEqual((hero?.t ?? 0) - 0.5);
    expect(box.b).toBeLessThanOrEqual((hero?.b ?? 0) + 0.5);
    // Never enlarged, never stretched.
    expect(width).toBeLessThanOrEqual(natural.w + 0.5);
    expect(height).toBeLessThanOrEqual(natural.h + 0.5);
    expect(Math.abs(width / height - natural.w / natural.h)).toBeLessThan(0.02);
    expect(width).toBeGreaterThan(40);
    // On screen it grows with the backdrop, as the old one: its layer runs
    // the same slow zoom, and it is never more than 1.06 times its size.
    const zooms = await page
        .locator('.hero__poster-layer--active')
        .evaluate((layer) =>
            layer
                .getAnimations()
                .map((animation) => (animation as CSSAnimation).animationName)
        );
    expect(zooms.some((name) => name.endsWith('hero-poster-zoom'))).toBe(true);
    const shown = (box.r - box.l) / width;
    expect(shown).toBeGreaterThanOrEqual(0.995);
    expect(shown).toBeLessThanOrEqual(1.065);
    // Beside the text, never under it.
    const textRight = await slide.evaluate((content) =>
        Math.max(
            ...Array.from(
                content.children,
                (child) => child.getBoundingClientRect().right
            )
        )
    );
    expect(box.l).toBeGreaterThanOrEqual(textRight);
}

/** Every piece of slide text a viewer reads, one element per colour. */
/** The old showcase's title: two dark shadows, a close one and a wide one
 * (`dashboard-hero.component.scss`, `.hero__title`). */
async function expectTitleShadows(title: Locator, name: string): Promise<void> {
    const shadows = await title.evaluate(
        (element) =>
            getComputedStyle(element).textShadow.match(/rgba?\([^)]*\)/g) ?? []
    );
    expect.soft(shadows, `${name} title shadows`).toHaveLength(2);
    for (const shadow of shadows) {
        const [r, g, b] = shadow.match(/[\d.]+/g)?.map(Number) ?? [];
        expect.soft(Math.max(r, g, b), `${name} dark shadow`).toBeLessThan(40);
    }
}

/** Every slide's text, in Aurora and at both widths, measured from the
 * screen; a poster slide's poster is checked whole beside the text. */
async function measureEverySlide(
    page: Page,
    kinds: readonly SlideKind[],
    results: string[],
    testInfo: TestInfo
): Promise<void> {
    for (const [layout, width] of Object.entries(widths)) {
        await page.setViewportSize({ width, height: 800 });
        // The narrow layout is the dashboard container's ≤720px query,
        // not the window width.
        const narrow = await page
            .getByTestId('dashboard-hero-slide')
            .evaluate(
                (content) => getComputedStyle(content).maxWidth === 'none'
            );
        expect(narrow).toBe(layout === 'narrow');
        for (const [index, kind] of kinds.entries()) {
            const slide = await showSlide(page, index);
            await enrichSlide(slide);
            await page.mouse.move(1, 1);
            if (kind === 'poster') {
                await expectWholePoster(page, slide, narrow);
            }
            const name = `aurora-${layout}-${kind}`;
            const shot = testInfo.outputPath(`hero-${name}.png`);
            await page.getByTestId('dashboard-hero').screenshot({ path: shot });
            await testInfo.attach(name, {
                path: shot,
                contentType: 'image/png',
            });
            for (const [part, texts] of Object.entries(slideTexts(slide))) {
                for (const text of await texts.all()) {
                    const ratio = await measureBackdropTextContrast(page, text);
                    results.push(`${name} ${part} ${ratio.toFixed(2)}`);
                    if (kind === 'backdrop' && part === 'title') {
                        // The old Aurora's showcase (Hugo's choice C45
                        // B, 17 Nov 2026 at 17:40): no shade behind the
                        // title over a 16:9 image, which holds by its
                        // double shadow alone. A white square under it
                        // leaves pixels the shadow never covers, as the
                        // choice said; the ratio stays in the results.
                        await expectTitleShadows(text, name);
                        continue;
                    }
                    expect
                        .soft(ratio, `${name} ${part}`)
                        .toBeGreaterThanOrEqual(minimumContrast);
                }
            }
        }
    }
}

function slideTexts(slide: Locator): Record<string, Locator> {
    return {
        // The plate: its badge, then the framed language and the technical
        // line (Hugo's choice C51 A, 17 Nov 2026).
        eyebrow: slide.locator(
            '.hero__eyebrow > span, .hero__language, .hero__technical'
        ),
        title: slide.locator('.hero__title'),
        pill: slide.locator('.hero__pill'),
        programme: slide.locator('.hero__programme'),
        button: slide.locator('.hero__button > span'),
    };
}

test.describe('Dashboard hero legibility', () => {
    test('keeps slide text at 4.5:1 over any artwork in Aurora at both widths', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const live = await fetchXtreamLiveFixture(request, xtreamCredentials);
        const vod = await fetchXtreamVodFixture(request, xtreamCredentials);
        const series = await fetchXtreamSeriesFixture(
            request,
            xtreamCredentials
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const results: string[] = [];

        try {
            await routeArtwork(page);
            await page.setViewportSize({ width: widths.wide, height: 800 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            // Live slide: a favourite channel with a programme on air.
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, live.categoryName);
            await toggleFavoriteForChannel(page, getXtreamTitle(live.items[0]));
            // No-artwork slide: series images fail, poster and backdrop.
            await page
                .getByRole('link', { name: 'Series', exact: true })
                .click();
            await clickCategoryByNameExact(page, series.categoryName);
            await clickFirstGridListCard(page);
            await addCurrentDetailToFavorites(page);
            await goBackFromDetail(page);

            await goToDashboard(page);
            await expect(page.getByTestId('dashboard-hero')).toBeVisible({
                timeout: 20_000,
            });
            // The showcase draws films and series among the newest additions,
            // as the old Aurora's did (Hugo, 17 Nov 2026 at 20:22 and 20:33).
            // The mock lists posters only and has no TMDB, and the favourite
            // series' wide image fails: no title has a wide image, so the
            // showcase keeps the posters (whole, beside the text) and the
            // generated stage rather than vanish. The favourite channel never
            // features.
            await drawFilmsAndSeries(app, page, results);

            // One stable page heading; the rotating slide title is an h2.
            await expect(page.locator('h1')).toHaveCount(1);
            await expect(page.getByTestId('dashboard-page-heading')).toHaveText(
                'Dashboard'
            );
            await expect(
                page
                    .getByTestId('dashboard-hero-slide')
                    .locator('h2.hero__title')
            ).toHaveCount(1);

            // An unattended rotation, counted like the launch journey's
            // settled layout-shift counter (non-input shifts only), moves
            // nothing. The hero lays out every slide and is as tall as the
            // tallest; with only the shown slide in flow, slides of different
            // heights resized it and moved every rail below by 7px (a score
            // of 0.005). Every rotation dot keeps its width, so the active
            // one no longer pushes its neighbours either.
            await expectStableRotation(page, 'wide', results);

            const pause = page.getByTestId('dashboard-hero-pause');
            await pause.click();
            await measureEverySlide(
                page,
                await slideKinds(page),
                results,
                testInfo
            );

            // Again at the narrow width, where slides wrap the most, now that
            // every slide also carries a rating and a two-line overview.
            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'false');
            await expectStableRotation(page, 'narrow enriched', results);

            // Backdrop slides: favouriting from the detail page stores the
            // movie's 16:9 backdrop. The posters stay until the wide images
            // fill every place (Hugo's choice C529 B, 12 Dec 2026 at 13:35),
            // and never a poster beside a wide image (17 Nov 2026 at 22:12:
            // « il y a certaines affiches où ils sont en vertical. Et du
            // coup, ils prennent pas toute la vitrine »): one film keeps the
            // posters, five fill the showcase with wide images alone.
            await page.setViewportSize({ width: widths.wide, height: 800 });
            const places = (await slideKinds(page)).length;
            expect(vod.items.length).toBeGreaterThanOrEqual(5);
            for (const [index, film] of vod.items.slice(0, 5).entries()) {
                await page
                    .getByRole('link', { name: 'Movies', exact: true })
                    .click();
                await clickCategoryByNameExact(page, vod.categoryName);
                await clickGridListCardByTitle(page, getXtreamTitle(film));
                // Favorite is available before optional provider details
                // arrive. This fixture needs a real backdrop, rather than the
                // initial catalog poster.
                await expect(
                    page.locator(
                        'app-content-hero .hero__backdrop:not(.hero__backdrop--blurred) .hero__backdrop-image'
                    )
                ).toBeVisible();
                await addCurrentDetailToFavorites(page);
                await goBackFromDetail(page);
                if (index === 0) {
                    await goToDashboard(page);
                    // Five readings over two seconds: one wide image among
                    // the posters never turns the showcase to it alone.
                    for (let reading = 0; reading < 5; reading++) {
                        const kinds = await slideKinds(page);
                        expect(
                            kinds,
                            `one film, reading ${reading}`
                        ).toHaveLength(places);
                        expect(kinds).not.toContain('backdrop');
                        await page.waitForTimeout(500);
                    }
                }
            }
            await goToDashboard(page);
            await expect
                .poll(() => slideKinds(page), { timeout: 20_000 })
                .toEqual(Array(5).fill('backdrop'));
            await expect(page.locator('.hero__backdrop--poster')).toHaveCount(
                0
            );
            // Still while measured: the showcase turns again on its return.
            if ((await pause.getAttribute('aria-pressed')) !== 'true') {
                await pause.click();
            }
            await expect(pause).toHaveAttribute('aria-pressed', 'true');
            await measureEverySlide(page, ['backdrop'], results, testInfo);
        } finally {
            const report = testInfo.outputPath('contrast.txt');
            writeFileSync(report, results.join('\n'));
            await testInfo.attach('contrast', {
                path: report,
                contentType: 'text/plain',
            });
            await closeElectronApp(app);
        }
    });
});
