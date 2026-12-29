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
import {
    type Box,
    SUNK,
    css,
    expectOldMoreMenu,
    expectOldPageScrollbar,
    pressed,
} from './support/sheet-look';

// Idea 9 (notes/comparaison-aurora/CHOISIES.md:41; Hugo, 22 Nov 2026 at
// 14:45: « prend en compte que le reste dans ton tableau c'est a faire »):
// under a series' title, « Prochain épisode : S03E07, demain (États-Unis) »,
// read from TMDB's `next_episode_to_air`, as the old Aurora's sheet said it
// (ProchainEpisode.tsx, styles.css:4614-4620). The `marketing` portal gives
// each series three seasons of six episodes; TMDB is answered here, its days
// computed at launch so the test never ages.

/**
 * The sheet's title, next-episode line and first chip, read together once
 * the head rests. Its entrance (`fadeInUp`, 220 ms) and the C145 d3 glides
 * (`aurora-head-glide`, 200 ms) move its parts; three boxes asked one after
 * the other while one glides are read at three instants, and their gaps are
 * not the page's: 2.0 to 2.5 px off the 12 px, 3 runs in 8 of the whole
 * suite, the 3 quickest (26 to 28 Nov 2026,
 * notes/fenetre-5-outils/next-episode-184/LECTURE.md). Nothing moving, it
 * reads at once; still moving after `HEAD_REST_MS`, it says what moves.
 */
const HEAD_REST_MS = 10_000;

async function headBoxes(
    page: Page
): Promise<{ heading: Box; lineBox: Box; chip: Box }> {
    const hero = page.locator('app-content-hero', {
        has: page.getByTestId('series-next-episode'),
    });
    return hero.evaluate(async (element, restMs) => {
        const name = (animation: Animation) =>
            animation.id || (animation as CSSAnimation).animationName || '?';
        const moving = () =>
            element.getAnimations({ subtree: true }).filter(
                (animation) =>
                    animation.playState === 'running' &&
                    (animation.id === 'aurora-head-glide' ||
                        // Angular scopes a component's keyframes:
                        // `_ngcontent-…_fadeInUp`.
                        /(^|_)fadeInUp$/.test(
                            (animation as CSSAnimation).animationName ?? ''
                        ))
            );
        const until = performance.now() + restMs;
        for (let left = moving(); left.length > 0; left = moving()) {
            const rest = until - performance.now();
            if (rest <= 0) {
                throw new Error(
                    `the head still moves after ${restMs} ms: ${left.map(name).join(', ')}`
                );
            }
            // A glide cut short by the next one rejects: the next is waited.
            await Promise.race([
                Promise.all(
                    left.map((animation) =>
                        animation.finished.catch(() => undefined)
                    )
                ),
                new Promise((done) => setTimeout(done, rest)),
            ]);
        }
        const read = (selector: string): Box => {
            const part = element.querySelector(selector);
            if (!part) throw new Error(`${selector} is not in the head`);
            const { x, y, width, height } = part.getBoundingClientRect();
            return { x, y, width, height };
        };
        return {
            heading: read('.details__heading'),
            lineBox: read('[data-test-id="series-next-episode"]'),
            chip: read('.details__tags app-meta-chip'),
        };
    }, HEAD_REST_MS);
}

/** A local day `offset` days from now, as TMDB writes days. */
function dayFromToday(offset: number): string {
    const day = new Date();
    day.setDate(day.getDate() + offset);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

const SHOWS = [
    {
        id: 77_001,
        name: 'Skyline Sentinels',
        firstAirDate: '2025-09-01',
        // One further than the provider's last (S03E06): announced.
        next: {
            season_number: 3,
            episode_number: 7,
            air_date: dayFromToday(1),
        },
    },
    {
        id: 77_002,
        name: 'The Aegis Club',
        firstAirDate: '2024-09-01',
        // The provider has it already: nothing left to announce.
        next: {
            season_number: 3,
            episode_number: 6,
            air_date: dayFromToday(3),
        },
    },
];

function tmdbShow(show: (typeof SHOWS)[number]) {
    return {
        id: show.id,
        name: show.name,
        original_name: show.name,
        first_air_date: show.firstAirDate,
        overview: '',
        genres: [],
        number_of_seasons: 3,
        origin_country: ['US'],
        next_episode_to_air: show.next,
        credits: { cast: [], crew: [] },
    };
}

/** TMDB's answers; counts the sheet's light `/tv/{id}` requests per show. */
async function routeTmdb(page: Page): Promise<Map<number, number>> {
    const airingRequests = new Map<number, number>();
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/search/tv')) {
            const query = (url.searchParams.get('query') ?? '').toLowerCase();
            return route.fulfill({
                json: {
                    page: 1,
                    total_pages: 1,
                    results: SHOWS.filter(
                        (show) => show.name.toLowerCase() === query
                    ).map(tmdbShow),
                },
            });
        }
        const show = SHOWS.find((item) =>
            url.pathname.endsWith(`/tv/${item.id}`)
        );
        if (show) {
            if (!url.searchParams.has('append_to_response')) {
                airingRequests.set(
                    show.id,
                    (airingRequests.get(show.id) ?? 0) + 1
                );
            }
            return route.fulfill({ json: tmdbShow(show) });
        }
        return route.fulfill({ status: 404, json: { status_code: 34 } });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
    return airingRequests;
}

async function seriesCard(page: Page, name: string): Promise<Locator> {
    await page.getByTestId('bar-tab-series').click();
    await expect(page).toHaveURL(/\/series/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: name })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    return card;
}

/** Each frame's title and next-episode line, from now on (`aurora-sheet-reopen-still.e2e.ts`). */
async function recordFrames(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as {
            e2eFrames: string[];
            e2eRecording: boolean;
        };
        w.e2eFrames = [];
        w.e2eRecording = true;
        const text = (selector: string) =>
            (document.querySelector(selector)?.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
        const tick = () => {
            if (!w.e2eRecording) return;
            const frame = JSON.stringify({
                title: text('app-content-hero .details__title'),
                line: text('[data-test-id="series-next-episode"]'),
            });
            if (w.e2eFrames[w.e2eFrames.length - 1] !== frame)
                w.e2eFrames.push(frame);
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

async function recordedFrames(
    page: Page
): Promise<{ title: string; line: string }[]> {
    const frames = await page.evaluate(() => {
        const w = window as unknown as {
            e2eFrames: string[];
            e2eRecording: boolean;
        };
        w.e2eRecording = false;
        return w.e2eFrames;
    });
    return frames.map(
        (frame) => JSON.parse(frame) as { title: string; line: string }
    );
}

async function openSeries(page: Page, name: string): Promise<void> {
    const card = await seriesCard(page, name);
    await card.click();
    await expect(page.locator('.details__title')).toContainText(name, {
        timeout: 20_000,
    });
}

test('@electron @aurora announces the next episode under a series title, on a sheet drawn like the old Aurora, and finds an episode of any season', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        const airingRequests = await routeTmdb(page);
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

        // C145 d2: the card rested on asks the line ahead, with its sheet;
        // clicked, the sheet's first frame with its title has it already.
        const card = await seriesCard(page, 'Skyline Sentinels');
        await card.hover();
        await expect
            .poll(() => airingRequests.get(77_001) ?? 0, { timeout: 20_000 })
            .toBe(1);
        await recordFrames(page);
        await card.click();
        await expect(page.locator('.details__title')).toContainText(
            'Skyline Sentinels',
            { timeout: 20_000 }
        );
        const frames = await recordedFrames(page);
        const first = frames.find((frame) =>
            frame.title.includes('Skyline Sentinels')
        );
        expect(first?.line).toBe(
            'Next episode: S03E07, tomorrow (United States)'
        );
        const line = page.getByTestId('series-next-episode');
        await expect(line).toHaveText(
            'Next episode: S03E07, tomorrow (United States)',
            { timeout: 20_000 }
        );
        await expect(line).toHaveAttribute(
            'title',
            'The day it first airs in its country of origin, according to TMDB. Your provider adds it afterwards.'
        );
        // The old `.prochainEp`: `--text-dim`, 13.5 px, weight 600.
        expect(
            await line.evaluate((element) => {
                const style = getComputedStyle(element);
                return [style.color, style.fontSize, style.fontWeight];
            })
        ).toEqual(['rgb(148, 148, 164)', '13.5px', '600']);

        // Its own line under the title, the chips 12 px under it, as the
        // old `margin: -6px 0 12px` set them — read once the head rests.
        const { heading, lineBox, chip } = await headBoxes(page);
        expect(lineBox.y).toBeGreaterThanOrEqual(heading.y + heading.height);
        expect(Math.abs(lineBox.x - chip.x)).toBeLessThanOrEqual(1);
        expect(
            Math.abs(chip.y - (lineBox.y + lineBox.height) - 12)
        ).toBeLessThanOrEqual(1.5);
        await page.screenshot({
            path: test.info().outputPath('next-episode-line.png'),
        });

        // Opened again within six hours: the line comes back from the cache,
        // with no second request.
        expect(airingRequests.get(77_001)).toBe(1);
        await page.goBack();
        await openSeries(page, 'Skyline Sentinels');
        await expect(line).toHaveText(
            'Next episode: S03E07, tomorrow (United States)',
            { timeout: 20_000 }
        );
        expect(airingRequests.get(77_001)).toBe(1);

        // The same sheet, then what each of its own tests checked from the
        // same start (Hugo, 22 Dec 2026 at 01:53: « les réduire au maximum, du
        // coup les fusionner et mettre à jour »).
        await test.step('the sheet scrolls in the old page’s bar, 16px', () =>
            expectOldPageScrollbar(page));

        await test.step('its « ⋯ » list is the old sheet’s', () =>
            expectOldMoreMenu(page, 'series-more-menu'));

        await test.step('its season’s buttons sink 1 px while held', async () => {
            await expect(page.locator('app-episode-item').first()).toBeVisible({
                timeout: 20_000,
            });
            await page.mouse.move(1, 1);
            // The season's row (the old `.serieActions`, fiche-serie.md:47-55):
            // « Lire S01E01 » / « Reprendre E04 », « Télécharger ▾ », « ⋯ ».
            const quickStart = page.locator(
                '[data-testid="series-quick-start"]'
            );
            await expect(quickStart).toBeEnabled({ timeout: 20_000 });

            // 4.2 g — each sinks 1 px while held.
            for (const id of [
                'series-quick-start',
                'series-download-menu',
                'series-more-menu',
            ]) {
                // read once: a gesture, its transform read while it is held
                expect(
                    await pressed(page, page.locator(`[data-testid="${id}"]`)),
                    id
                ).toBe(SUNK);
            }

            // h — its `play` icon is 15 px (fiche-serie.md:49, 313;
            // SDP:868-874), 6 px from the words; the download menu's is
            // already 15 (vod-more-menu.component.scss:72-75).
            const icon = quickStart.locator('mat-icon');
            for (const property of ['width', 'height', 'font-size']) {
                await expect
                    .poll(() => css(icon, property), property)
                    .toBe('15px');
            }
            await expect.poll(() => css(quickStart, 'column-gap')).toBe('6px');
            const menuIcon = page.locator(
                '[data-testid="series-download-menu"] .more-trigger__icon'
            );
            await expect.poll(() => css(menuIcon, 'font-size')).toBe('15px');
        });

        // Idea 23 (CHOISIES.md:108; Hugo, 22 Nov 2026 at 14:45: « prend en
        // compte que le reste dans ton tableau c'est a faire »): the old
        // sheet's « Chercher un épisode (titre, S02E04)… » above its seasons
        // (SeriesDetailPage.tsx:294-328, 787-796). « Skyline Sentinels » has
        // three seasons of six episodes (marketing-stories.ts): « Night
        // Ferry » is S02E05.
        await test.step('finds an episode of any season by its code or a word of its title', async () => {
            const container = page.locator('app-season-container');
            const field = container.getByTestId('episode-search');
            const tabs = container.locator('[role="tab"]');
            const rows = container.locator('app-episode-item');
            const codes = container.locator(
                'app-episode-item .episode-item__number'
            );
            await expect(tabs).toHaveCount(3, { timeout: 20_000 });
            await expect(rows).toHaveCount(6);

            // The old `.searchBox`: the placeholder, 39 px high, 320 px at most,
            // the 15 px magnifier inside; above the seasons.
            await expect(field).toHaveAttribute(
                'placeholder',
                'Search for an episode (title, S02E04)…'
            );
            const fieldBox = await field.boundingBox();
            const tabsBox = await tabs.first().boundingBox();
            expect(fieldBox && tabsBox).toBeTruthy();
            expect(fieldBox?.height).toBeCloseTo(39, 0);
            expect(fieldBox?.width).toBeLessThanOrEqual(320);
            expect((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0)).toBeLessThan(
                tabsBox?.y ?? 0
            );

            // A code: that episode alone, its season written before it, the
            // seasons and their actions away.
            await field.fill('s2e4');
            await expect(codes).toHaveText(['S02E04']);
            await expect(rows.first()).toContainText('The Silent Floor');
            await expect(tabs).toHaveCount(0);
            await expect(container.getByTestId('season-actions')).toBeHidden();

            // A number: that episode in every season.
            await field.fill('e01');
            await expect(codes).toHaveText(['S01E01', 'S02E01', 'S03E01']);

            // A word of the title, case ignored.
            await field.fill('FERRY');
            await expect(codes).toHaveText(['S02E05']);
            await expect(rows.first()).toContainText('Night Ferry');
            await page.screenshot({
                path: test.info().outputPath('episode-search.png'),
            });

            // Nothing: said so. Escape: the seasons as they were.
            await field.fill('nowhere at all');
            await expect(rows).toHaveCount(0);
            await expect(
                container.getByTestId('episode-search-none')
            ).toHaveText('No episode matches.');
            await field.press('Escape');
            await expect(field).toHaveValue('');
            await expect(tabs).toHaveCount(3);
            await expect(rows).toHaveCount(6);
        });

        // An episode the provider already has is not announced.
        await page.goBack();
        await openSeries(page, 'The Aegis Club');
        await expect.poll(() => airingRequests.get(77_002) ?? 0).toBe(1);
        // Its episodes listed: the sheet has its details, the line may speak.
        await expect(
            page.locator('app-season-container app-episode-item').first()
        ).toBeVisible({ timeout: 20_000 });
        // The answer counted is still on its way to the sheet: give it the
        // time to land, then nothing may be there.
        await page.waitForTimeout(1_000);
        await expect(line).toHaveCount(0);

        // Idea 77 (IDEES-DEC-2026.md:806): « Cette semaine dans tes séries »,
        // on the home page. The two series starred, the days asked while he is
        // there show at his next visit: no row comes in under his eyes.
        await test.step('the home page has the week’s episodes of his series, by day, at the next visit', async () => {
            const star = page.locator(
                'app-season-container [data-testid="series-favorite-toggle"]'
            );
            const rail = page.getByTestId('dashboard-upcoming-rail');
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            await page.goBack();
            await openSeries(page, 'Skyline Sentinels');
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');

            await goToDashboard(page);
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            () =>
                                Object.keys(
                                    JSON.parse(
                                        localStorage.getItem(
                                            'aurora:dashboard-upcoming-episodes'
                                        ) ?? '{}'
                                    )
                                ).length
                        ),
                    { timeout: 20_000 }
                )
                .toBe(2);
            await expect(
                page.getByTestId('dashboard-favorite-vod-rail')
            ).toBeVisible();
            await expect(rail).toHaveCount(0);
            await page.screenshot({
                path: test.info().outputPath('cette-semaine-avant.png'),
            });

            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            await goToDashboard(page);
            const cards = page.getByTestId('dashboard-upcoming-rail-card');
            await expect(cards).toHaveCount(2);
            await expect(rail).toContainText('This week in your series');
            await expect(cards.nth(0)).toContainText('Skyline Sentinels');
            await expect(cards.nth(0)).toContainText('S3·E7');
            await expect(cards.nth(0)).toContainText('Tomorrow');
            await expect(cards.nth(1)).toContainText('The Aegis Club');
            await expect(cards.nth(1)).toContainText('S3·E6');
            await page.screenshot({
                path: test.info().outputPath('cette-semaine-apres.png'),
            });

            await cards.nth(0).click();
            await expect(page.locator('.details__title')).toContainText(
                'Skyline Sentinels',
                { timeout: 20_000 }
            );
        });
    } finally {
        await closeElectronApp(app);
    }
});
