import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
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
// C145 d3 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): what arrives after the click glides instead of jumping. A film
// sheet opened before its detail draws its head from the card (C141 a), set
// on the band's foot; the summary that comes then pushed the title up at
// once — 47 to 161 px, measured on Hugo's provider. Now the title glides
// there in 0.2 s; with less motion asked, it jumps, as before. Here the
// detail is held 2.5 s, and the title's top is read at every frame around
// its arrival.
// ---------------------------------------------------------------------------

const DETAIL_DELAY_MS = 2_500;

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

async function openFilm(page: Page, rank: number): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    // The film opened is the first to ask its detail, held 2.5 s: no card may
    // be hovered, and asked ahead, under the pointer left on the category or
    // on the sheet (the less-motion film would come in finished).
    await restPointerOffTheCards(page);
    const card = page.locator('.category-content-layout mat-card').nth(rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.click();
    await restPointerOffTheCards(page);
    await expect(
        page.locator('[data-test-id="hero-pending-description"]')
    ).toBeVisible({ timeout: DETAIL_DELAY_MS - 500 });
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

test.describe('Aurora: the sheet head glides instead of jumping (C145 d3)', () => {
    test('the title glides up when the summary comes in; it jumps with less motion', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startSlowXtreamPortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                // The grid comes in under the pointer left on the dialog's
                // « Add »: a film resting there would be asked ahead before
                // its detail is held, and would open finished.
                await restPointerOffTheCards(page);
                await waitForXtreamWorkspaceReady(page);
                portal.setDelays({ get_vod_info: DETAIL_DELAY_MS });

                // Motion allowed: from where it was to its place, in between.
                await openFilm(page, 0);
                const glide = afterTheDetail(await framesAroundTheDetail(page));
                describeTops('motion', glide);
                const end = glide.after[glide.after.length - 1];
                const moved = glide.before - end;
                expect(Math.abs(moved)).toBeGreaterThan(20);
                // The first frame with the summary still shows the title
                // where it was, give or take a step.
                expect(Math.abs(glide.after[0] - glide.before)).toBeLessThan(
                    Math.abs(moved) / 2
                );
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
                await openFilm(page, 1);
                const jump = afterTheDetail(await framesAroundTheDetail(page));
                describeTops('less motion', jump);
                const jumpEnd = jump.after[jump.after.length - 1];
                expect(Math.abs(jump.before - jumpEnd)).toBeGreaterThan(20);
                expect(jump.after.every((top) => top === jumpEnd)).toBe(true);
                await headAtRest(page);
                console.log(
                    `[C145 d3] glide ${glide.before} → ${end} px through ${between.size} places in ${glide.after.length} frames; less motion: ${jump.before} → ${jumpEnd} at once`
                );
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
