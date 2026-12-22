import type { Locator, Page } from '@playwright/test';
import { closePlayingDetail } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    clickCategoryById,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restPointerOffTheCards,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

// ---------------------------------------------------------------------------
// A sheet opened from its card, the provider slowed down (the local mock
// answers before anything could be seen). What was four files, on one account:
//
// - C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): a sheet draws at once
//   what the list knows — the title, the rating, the poster —, the rest grey,
//   and the provider's detail then fills the same head, nothing entering
//   twice. « Lire » pressed meanwhile reads « Ouverture… », greyed, and the
//   film starts with the detail (the old sheet's, MovieDetailPage.tsx:103-109,
//   510-550). A sheet opened again in the session shows at once, from the
//   kept answer.
// - S1-11, seen in the exe on 25 Nov 2026 at 20:26, on Hugo's provider: a
//   film never opened drew « Malfaisante » ★ 5.8 from its card, then, once the
//   provider's detail came, « Other Mommy » with no rating at all — that
//   detail names the film by another title and gives its rating as `rating`
//   alone, no `rating_imdb` — and « Malfaisante » again with TMDB. The head
//   drawn from the list keeps the card's name and its rating when the detail
//   lands. Here the detail is rewritten the same way.
// - H26 4-8 (27 Nov 2026): under Electron, a series sheet drew its backdrop
//   only once the provider's detail came, though the series' list had sent it
//   (`backdrop_path` in `get_series`; the web app's sheet showed it at once).
//   The import now keeps it on the series' row, and the sheet reads that row
//   when it opens. The backdrop awaited is the one the list sent for this
//   series (the account's catalogue names the mock's own images, which decode
//   and show).
// - C145 d3 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
//   ect »): what arrives after the click glides instead of jumping. A film
//   sheet opened before its detail draws its head from the card, set on the
//   band's foot; the summary that comes then pushed the title up at once — 47
//   to 161 px, measured on Hugo's provider. Now the title glides there in
//   0.2 s; with less motion asked, it jumps, as before. The title's top is
//   read at every frame around the detail's arrival.
// ---------------------------------------------------------------------------

const ACCOUNT = { username: 'marketing', password: 'marketing' };
/** What is drawn sooner than this comes from the list (or the kept answer). */
const SOONER_MS = 3_000;
const OTHER_TITLE = 'Other Mommy';

/** « Action & Mystery » and « Urban Drama », each tab's first category. */
const FIRST_CATEGORY = { movies: '5201', series: '5301' };

/**
 * The card of that rank in the tab's first category, once it is drawn; the
 * category by its number: the other tab's may still be there. The film opened
 * is the first to ask its detail, held: no card may be hovered, and asked
 * ahead, under the pointer left on the category or on the sheet.
 */
async function cardOf(
    page: Page,
    tab: 'movies' | 'series',
    rank: number
): Promise<Locator> {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await clickCategoryById(page, FIRST_CATEGORY[tab]);
    await restPointerOffTheCards(page);
    const card = page.locator('.category-content-layout mat-card').nth(rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    return card;
}

/** The name written on a card. */
async function nameOn(card: Locator): Promise<string> {
    const name = card.locator('.title');
    await expect(name).not.toBeEmpty();
    return (await name.innerText()).trim();
}

/** Marks the head, so a head that entered again is told apart. */
async function markHead(page: Page): Promise<void> {
    await page
        .locator('app-content-hero .hero__content')
        .evaluate((head) => head.setAttribute('data-e2e-head', 'first'));
}

/** The first non-empty backdrop a list item names, as the import keeps it. */
function firstBackdrop(value: unknown): string | undefined {
    for (const address of Array.isArray(value) ? value : [value]) {
        const trimmed = typeof address === 'string' ? address.trim() : '';
        if (trimmed) return trimmed;
    }
    return undefined;
}

interface Shift {
    readonly value: number;
    readonly at: number;
    readonly input: boolean;
}

/**
 * What moves in the page from now on: the year comes with a series' detail (a
 * list's year is not kept, see `seriesListBackdrop`), beside the title.
 */
async function watchShifts(page: Page): Promise<void> {
    await page.evaluate(() => {
        const shifts: Shift[] = [];
        Object.assign(window, { __shifts: shifts });
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as unknown as {
                value: number;
                startTime: number;
                hadRecentInput: boolean;
            }[]) {
                shifts.push({
                    value: entry.value,
                    at: Math.round(entry.startTime),
                    input: entry.hadRecentInput,
                });
            }
        }).observe({ type: 'layout-shift' });
    });
}

async function shiftsSeen(page: Page): Promise<string> {
    const shifts = await page.evaluate(
        () => (window as unknown as { __shifts: Shift[] }).__shifts
    );
    const total = shifts
        .filter((shift) => !shift.input)
        .reduce((sum, shift) => sum + shift.value, 0);
    return `layout shifts without input ${total.toFixed(4)} ${JSON.stringify(shifts)}`;
}

interface Frame {
    readonly t: number;
    readonly top: number;
    readonly pending: boolean;
}

/**
 * The title's top at each frame as painted, from now until the detail has
 * settled. A frame's `requestAnimationFrame` runs before its layout, and
 * Angular may render the detail in a callback of its own after this one: the
 * place and the grey lines read there may be the ones before (or a layout
 * forced before the head's ResizeObserver has started the glide — a place
 * never painted, two runs out of three read it). So each frame is read again
 * from a ResizeObserver on the details column, made after the head's own and
 * so called after it, right before the paint.
 */
async function framesAroundTheDetail(page: Page): Promise<Frame[]> {
    return page.evaluate(
        () =>
            new Promise<Frame[]>((resolve) => {
                const frames: Frame[] = [];
                const start = performance.now();
                let landedAt: number | null = null;
                const details = document.querySelector(
                    'app-content-hero .details'
                );
                const painted = new ResizeObserver(() => {
                    const title = document.querySelector('.details__title');
                    const last = frames[frames.length - 1];
                    if (title && last) {
                        frames[frames.length - 1] = {
                            t: last.t,
                            top: title.getBoundingClientRect().top,
                            pending: !!document.querySelector(
                                '[data-test-id="hero-pending-description"]'
                            ),
                        };
                    }
                });
                if (details) painted.observe(details);
                const step = () => {
                    const t = performance.now() - start;
                    const title = document.querySelector('.details__title');
                    const pending = !!document.querySelector(
                        '[data-test-id="hero-pending-description"]'
                    );
                    if (title) {
                        frames.push({
                            t,
                            top: title.getBoundingClientRect().top,
                            pending,
                        });
                    }
                    if (!pending && landedAt === null) landedAt = t;
                    // 800 ms after the detail, or 12 s at most.
                    if (
                        (landedAt !== null && t - landedAt > 800) ||
                        t > 12_000
                    ) {
                        painted.disconnect();
                        resolve(frames);
                        return;
                    }
                    requestAnimationFrame(step);
                };
                requestAnimationFrame(step);
            })
    );
}

/**
 * The tops seen from the detail's arrival on, rounded to the pixel, and the
 * longest wait between two frames meanwhile (ms): a glide that made the
 * sheet lag would show there.
 */
function afterTheDetail(frames: readonly Frame[]): {
    before: number;
    after: number[];
    longestFrameMs: number;
} {
    const landed = frames.findIndex((frame) => !frame.pending);
    expect(landed).toBeGreaterThan(0);
    const settled = frames.slice(landed - 1);
    let longestFrameMs = 0;
    for (let i = 1; i < settled.length; i++) {
        longestFrameMs = Math.max(
            longestFrameMs,
            settled[i].t - settled[i - 1].t
        );
    }
    return {
        before: Math.round(frames[landed - 1].top),
        after: frames.slice(landed).map((frame) => Math.round(frame.top)),
        longestFrameMs: Math.round(longestFrameMs),
    };
}

function describeTops(label: string, seen: ReturnType<typeof afterTheDetail>) {
    console.log(
        `[C145 d3] ${label}: ${seen.before} px, then ${seen.after.slice(0, 16).join(' ')}… (${seen.after.length} frames; longest frame ${seen.longestFrameMs} ms)`
    );
}

/** Opens a film never opened yet, its detail held that long. */
async function openFilm(
    page: Page,
    rank: number,
    heldMs: number
): Promise<void> {
    const card = await cardOf(page, 'movies', rank);
    await card.click();
    await restPointerOffTheCards(page);
    await expect(
        page.locator('[data-test-id="hero-pending-description"]')
    ).toBeVisible({ timeout: heldMs - 500 });
}

/** Nothing of the glide is left on the head once it has played (#33). */
async function headAtRest(page: Page): Promise<void> {
    const left = await page.evaluate(() =>
        Array.from(
            document.querySelectorAll<HTMLElement>(
                'app-content-hero .poster, app-content-hero .details > *'
            )
        ).map((part) => ({
            animations: part.getAnimations().length,
            transform: getComputedStyle(part).transform,
            opacity: getComputedStyle(part).opacity,
        }))
    );
    for (const part of left) {
        expect(part.animations).toBe(0);
        expect(part.transform).toBe('none');
        expect(part.opacity).toBe('1');
    }
}

test.describe('Aurora: a sheet drawn from its card before the provider’s detail (C141 a, S1-11, H26 4-8, C145 d3)', () => {
    test('the head at once, with the list’s name, rating and backdrop, then the same head filled; the title glides up as the summary comes in, and jumps with less motion', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startSlowXtreamPortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            const pending = page.locator(
                '[data-test-id="hero-pending-description"]'
            );
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    ...ACCOUNT,
                });
                // The grid comes in under the pointer left on the dialog's
                // « Add »: a film resting there would be asked ahead before
                // its detail is held, and would open finished.
                await restPointerOffTheCards(page);
                await waitForXtreamWorkspaceReady(page);

                // For each step, a sheet never opened yet: the answer of one
                // opened before is kept, and drawn at once.
                await test.step('a film: the head at once, « Lire » waits for the detail, then starts; reopened at once', async () => {
                    // Long enough to press « Lire » before the detail lands.
                    const DETAIL_DELAY_MS = 5_000;
                    portal.setDelays({ get_vod_info: DETAIL_DELAY_MS });

                    const card = await cardOf(page, 'movies', 0);
                    const opened = Date.now();
                    await card.click();
                    const title = page.locator('.details__title');
                    await expect(title).toContainText('Black Harbor', {
                        timeout: SOONER_MS,
                    });
                    const drawnAfter = Date.now() - opened;
                    await expect(
                        page.locator(
                            '[data-test-id="hero-pending-description"]'
                        )
                    ).toBeVisible();
                    await expect(
                        page.locator('[data-test-id="hero-skeleton"]')
                    ).toHaveCount(0);
                    await markHead(page);

                    const primary = page.locator(
                        '[data-testid="vod-primary-action"]'
                    );
                    await expect(primary).toBeEnabled();
                    await primary.click();
                    await expect(primary).toBeDisabled();
                    await expect(primary).toContainText('Opening…');

                    // The detail arrives and the film starts by itself — the
                    // player folds the head away (watch state) — in the same
                    // head, now filled.
                    await expect(
                        page.locator(
                            'app-portal-inline-player app-web-player-view'
                        )
                    ).toBeVisible({ timeout: DETAIL_DELAY_MS + 30_000 });
                    await expect(
                        page.locator('app-content-hero .details__description')
                    ).toBeAttached();
                    await expect(
                        page.locator(
                            '[data-test-id="hero-pending-description"]'
                        )
                    ).toHaveCount(0);
                    await expect(
                        page.locator('app-content-hero .hero__content')
                    ).toHaveAttribute('data-e2e-head', 'first');
                    console.log(
                        `[C141 a] film head drawn after ${drawnAfter} ms`
                    );

                    // Reopened in the session: the kept answer, at once. The
                    // sheet's Back closes the player first (S2-3b), as a real
                    // return does: left while it plays, the film would go on in
                    // the PC's mini over the list (4b-1).
                    await closePlayingDetail(page);
                    await page.goBack();
                    await expect(
                        page
                            .locator('.category-content-layout mat-card')
                            .first()
                    ).toBeVisible({ timeout: 30_000 });
                    const reopened = Date.now();
                    await page
                        .locator('.category-content-layout mat-card')
                        .first()
                        .click();
                    await expect(
                        page.locator('app-content-hero .details__description')
                    ).toBeVisible({ timeout: SOONER_MS });
                    console.log(
                        `[C141 a] film reopened whole after ${Date.now() - reopened} ms`
                    );
                });

                await test.step('another title and a lone `rating` in the detail change neither the name nor the rating', async () => {
                    const DETAIL_DELAY_MS = 3_000;
                    portal.setDelays({ get_vod_info: DETAIL_DELAY_MS });
                    portal.rewrite('get_vod_info', ({ info }) => {
                        info['name'] = OTHER_TITLE;
                        info['o_name'] = OTHER_TITLE;
                        delete info['rating_imdb'];
                        delete info['rating_kinopoisk'];
                    });
                    try {
                        const card = await cardOf(page, 'movies', 2);
                        const name = await nameOn(card);
                        await card.click();

                        const title = page.locator('.details__title');
                        const rating = page.locator(
                            'app-content-hero app-meta-chip[variant="rating"]'
                        );
                        // From the list, before the detail.
                        await expect(title).toContainText(name, {
                            timeout: DETAIL_DELAY_MS - 500,
                        });
                        await expect(pending).toBeVisible();
                        await expect(rating).toBeVisible();
                        const listRating = (await rating.innerText()).trim();
                        expect(listRating).toMatch(/^★ \d+\.\d$/);

                        // The detail lands: the summary fills, the head stays.
                        await expect(pending).toHaveCount(0, {
                            timeout: DETAIL_DELAY_MS + 30_000,
                        });
                        await expect(
                            page.locator(
                                'app-content-hero .details__description'
                            )
                        ).toBeVisible();
                        await expect(title).toContainText(name);
                        await expect(title).not.toContainText(OTHER_TITLE);
                        await expect(rating).toHaveText(listRating);
                        console.log(
                            `[S1-11] head kept: « ${name} » ${listRating} after the detail`
                        );
                    } finally {
                        portal.rewrite('get_vod_info', null);
                    }
                });

                // The same opening for this step and the next one.
                const SERIES_DELAY_MS = 6_000;
                await test.step('a series: the head at once, the episodes grey, over the backdrop the list sent', async () => {
                    portal.setDelays({ get_series_info: SERIES_DELAY_MS });
                    const card = await cardOf(page, 'series', 0);
                    // The list as the provider sends it, read before the click.
                    const listed = (await (
                        await request.get(
                            `${portal.origin}/player_api.php?username=${ACCOUNT.username}&password=${ACCOUNT.password}&action=get_series`
                        )
                    ).json()) as {
                        series_id: number | string;
                        backdrop_path?: unknown;
                    }[];
                    await watchShifts(page);
                    const opened = Date.now();
                    await card.click();
                    await expect(page).toHaveURL(/\/series\/[^/]+\/\d+/);
                    const serialId = /\/series\/[^/]+\/(\d+)/.exec(
                        page.url()
                    )?.[1];
                    expect(serialId).toBeTruthy();
                    const backdrop = firstBackdrop(
                        listed.find(
                            (item) => String(item.series_id) === serialId
                        )?.backdrop_path
                    );
                    expect(
                        backdrop,
                        `the list's backdrop of ${serialId}`
                    ).toBeTruthy();

                    await expect(page.locator('.details__title')).not.toBeEmpty(
                        {
                            timeout: SOONER_MS,
                        }
                    );
                    await expect(
                        page.locator(
                            '[data-test-id="hero-pending-description"]'
                        )
                    ).toBeVisible({ timeout: SOONER_MS });
                    await expect(
                        page.locator(
                            '[data-test-id="episodes-skeleton-section"]'
                        )
                    ).toBeVisible();
                    await expect(
                        page.locator('[data-test-id="hero-skeleton"]')
                    ).toHaveCount(0);
                    await markHead(page);

                    // H26 4-8: the backdrop is there while the detail is
                    // still on its way.
                    await expect(
                        page.locator('[data-test-id="hero-backdrop"] img')
                    ).toHaveAttribute('src', backdrop as string, {
                        timeout: SOONER_MS,
                    });
                    await expect(
                        page.locator('.hero__backdrop-image--shown')
                    ).toBeVisible({ timeout: SOONER_MS });
                    const shownAfter = Date.now() - opened;
                    // Still before the detail: the head is the list's.
                    await expect(
                        page.locator(
                            '[data-test-id="hero-pending-description"]'
                        )
                    ).toBeVisible();
                    expect(shownAfter).toBeLessThan(SERIES_DELAY_MS);
                    console.log(
                        `[H26 4-8] series backdrop shown after ${shownAfter} ms, the detail held ${SERIES_DELAY_MS} ms`
                    );
                });

                await test.step('then the detail: the same head filled, the episodes in the place of the grey', async () => {
                    const heading = page.locator('.details__heading');
                    const headingBefore = await heading.innerText();
                    await expect(
                        page.locator('app-season-container')
                    ).toBeVisible({
                        timeout: SERIES_DELAY_MS + 15_000,
                    });
                    await expect(
                        page.locator(
                            '[data-test-id="hero-pending-description"]'
                        )
                    ).toBeHidden({ timeout: SERIES_DELAY_MS + 15_000 });
                    await expect(
                        page.locator('app-content-hero .hero__content')
                    ).toHaveAttribute('data-e2e-head', 'first');
                    await expect(
                        page.locator(
                            '[data-test-id="episodes-skeleton-section"]'
                        )
                    ).toHaveCount(0);
                    console.log(
                        `[H26 4-8] heading before the detail ${JSON.stringify(headingBefore)}, after ${JSON.stringify(await heading.innerText())}; ${await shiftsSeen(page)}`
                    );
                });

                // Last: the less-motion setting stays on the page.
                await test.step('the title glides up when the summary comes in; it jumps with less motion', async () => {
                    const DETAIL_DELAY_MS = 2_500;
                    portal.setDelays({ get_vod_info: DETAIL_DELAY_MS });

                    // Motion allowed: from where it was to its place, in between.
                    await openFilm(page, 1, DETAIL_DELAY_MS);
                    const glide = afterTheDetail(
                        await framesAroundTheDetail(page)
                    );
                    describeTops('motion', glide);
                    const end = glide.after[glide.after.length - 1];
                    const moved = glide.before - end;
                    expect(Math.abs(moved)).toBeGreaterThan(20);
                    // The first frame with the summary still shows the title
                    // where it was, give or take a step.
                    expect(
                        Math.abs(glide.after[0] - glide.before)
                    ).toBeLessThan(Math.abs(moved) / 2);
                    const between = new Set(
                        glide.after.filter(
                            (top) =>
                                Math.min(glide.before, end) < top &&
                                top < Math.max(glide.before, end)
                        )
                    );
                    expect(between.size).toBeGreaterThanOrEqual(3);
                    await page.waitForTimeout(400);
                    await headAtRest(page);

                    // Less motion asked: at its place at once, as before.
                    await page.emulateMedia({ reducedMotion: 'reduce' });
                    await openFilm(page, 3, DETAIL_DELAY_MS);
                    const jump = afterTheDetail(
                        await framesAroundTheDetail(page)
                    );
                    describeTops('less motion', jump);
                    const jumpEnd = jump.after[jump.after.length - 1];
                    expect(Math.abs(jump.before - jumpEnd)).toBeGreaterThan(20);
                    expect(jump.after.every((top) => top === jumpEnd)).toBe(
                        true
                    );
                    await headAtRest(page);
                    console.log(
                        `[C145 d3] glide ${glide.before} → ${end} px through ${between.size} places in ${glide.after.length} frames; less motion: ${jump.before} → ${jumpEnd} at once`
                    );
                });
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
