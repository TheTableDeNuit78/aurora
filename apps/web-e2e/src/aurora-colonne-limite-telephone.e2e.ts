import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';

// 3R-COLONNE-CACHEE-REVIENT-EN-ELARGISSANT-F5 (the 5, 16 Dec 2026, seen in
// the trace of the 2's rejeu of stalker-live-overview.e2e.ts at 04:55): back
// on a wide window from the phone's, the folded « Live Categories » column
// showed again, then slid away — its width transition (180 ms, there for a
// fold) played the drawer's whole width back to 0, the grid moving about
// 200 px; narrowing, the drawer's own slide (200 ms) carried the column out
// over the page. A crossing of the 640px breakpoint now plays neither; the
// fold and the drawer the user opens still slide. Read from the
// `transitionrun` events of the column and its host, heard before each
// resize: a transition that starts is heard however late the reading comes.

test.use({ serviceWorkers: 'block' });

const COLUMN = 'app-workspace-shell-context-sidebar';
const PC = { width: 1440, height: 960 };
const PHONE = { width: 390, height: 960 };

/**
 * The app's start, « Preparing your library », holds the page until its
 * route and the sources are up; under eight workers it stayed 27 to 28 s
 * (stalker-live-overview.e2e.ts, 8076a0755). Its own budget.
 */
const STARTUP_MS = 60_000;

async function waitForStartup(page: Page): Promise<void> {
    await page
        .locator('app-startup-status')
        .waitFor({ state: 'attached', timeout: STARTUP_MS });
    await expect(page.locator('app-startup-status > section')).toHaveCount(0, {
        timeout: STARTUP_MS,
    });
}

type Heard = Window & {
    columnTransitions?: string[];
    columnTransitionsHeard?: boolean;
};

/** From now on, the column's and its host's transitions that start. */
async function listen(page: Page): Promise<void> {
    await page.evaluate((column) => {
        const heard = window as Heard;
        heard.columnTransitions = [];
        if (heard.columnTransitionsHeard) {
            return;
        }
        heard.columnTransitionsHeard = true;
        document.addEventListener(
            'transitionrun',
            (event) => {
                const target = event.target as Element;
                const who = target.matches(column)
                    ? 'host'
                    : target.matches(`${column} > .context-panel`)
                      ? 'column'
                      : null;
                if (who) {
                    heard.columnTransitions?.push(
                        `${who}:${event.propertyName}`
                    );
                }
            },
            true
        );
    }, COLUMN);
}

function heard(page: Page): Promise<string[]> {
    return page.evaluate(() => (window as Heard).columnTransitions ?? []);
}

/** Waits `count` drawn frames: a transition starts within the first. */
async function frames(page: Page, count: number): Promise<void> {
    await page.evaluate(
        (count) =>
            new Promise<void>((resolve) => {
                let left = count;
                const next = () =>
                    --left <= 0 ? resolve() : requestAnimationFrame(next);
                requestAnimationFrame(next);
            }),
        count
    );
}

/** Resized, then every transition the crossing started, ten frames on. */
async function resizeAndHear(
    page: Page,
    size: { width: number; height: number }
): Promise<string[]> {
    await listen(page);
    await page.setViewportSize(size);
    await frames(page, 10);
    return heard(page);
}

async function settled(page: Page, selector: string): Promise<void> {
    await expect
        .poll(() =>
            page
                .locator(selector)
                .evaluate((element) => element.getAnimations().length)
        )
        .toBe(0);
}

test.beforeEach(async ({ page }, testInfo) => {
    testInfo.setTimeout(testInfo.timeout + STARTUP_MS);
    await page.setViewportSize(PC);
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    await page.goto('/');
    await waitForStartup(page);
    await addStalkerPortal(page, {
        name: 'Column at the phone breakpoint',
        mac: '00:1A:79:00:00:08',
    });
    await page.getByRole('link', { name: /live|itv/i }).click();
    await expect(
        page.locator('app-stalker-itv-all-items mat-card').first()
    ).toBeVisible();
});

test('@stalker @mobile in a category, the column slides as it folds', async ({
    page,
}) => {
    const column = page.locator(`${COLUMN} > .context-panel`);
    await page.locator(`${COLUMN} .category-item`).first().click();
    const hide = page.getByRole('button', {
        name: 'Hide categories',
        exact: true,
    });
    await expect(hide).toBeVisible();
    await settled(page, `${COLUMN} > .context-panel`);

    // IPTVnator's fold (e36c95386), the column's place and width its own
    // before and after: it slides, and the listener hears it.
    await listen(page);
    await hide.click();
    await expect.poll(() => heard(page)).toContain('column:width');
    await expect(column).toHaveClass(/context-panel--collapsed/);
    await settled(page, `${COLUMN} > .context-panel`);
    await expect(column).toHaveCSS('width', '0px');
});

test('@stalker @mobile the folded column never slides as the window crosses the phone width', async ({
    page,
}) => {
    const column = page.locator(`${COLUMN} > .context-panel`);

    // On Direct's own page the fold takes the column off the page's layout,
    // its place and its width with it: it goes at once, as beside an Xtream
    // account's (the fold that slides is a category's, above).
    await page
        .getByRole('button', { name: 'Hide channels list', exact: true })
        .click();
    await expect(column).toHaveClass(/context-panel--collapsed/);
    await settled(page, `${COLUMN} > .context-panel`);
    await expect(column).toHaveCSS('width', '0px');

    // Each crossing is judged softly: the old code is red at each one.
    expect
        .soft(await resizeAndHear(page, PHONE), 'narrowing, folded')
        .toEqual([]);
    await settled(page, COLUMN);

    // Widening: folded from the first look, nothing shows nor slides (read
    // at once, not retried: a retry would wait the slide out).
    await listen(page);
    await page.setViewportSize(PC);
    expect
        .soft(
            await column.evaluate((element) => getComputedStyle(element).width),
            'widening, folded: its width at once'
        )
        .toBe('0px');
    await frames(page, 10);
    expect.soft(await heard(page), 'widening, folded').toEqual([]);
});

test('@stalker @mobile the column turns into the drawer and back at once, the drawer itself still sliding', async ({
    page,
}) => {
    const host = page.locator(COLUMN);

    // Narrowing: the column becomes the closed drawer, not sliding out over
    // the page. Each crossing is judged softly: the old code is red at each.
    expect.soft(await resizeAndHear(page, PHONE), 'narrowing').toEqual([]);
    await expect(host).toHaveCSS('visibility', 'hidden');

    // The drawer the user opens still slides in (the listener hears it).
    await listen(page);
    await page.locator('[data-test-id="context-drawer-toggle"]').click();
    await expect(host).toHaveClass(/drawer-open/);
    await expect.poll(() => heard(page)).toContain('host:transform');
    await settled(page, COLUMN);
    await page.locator('[data-test-id="context-drawer-close"]').click();
    await expect(host).not.toHaveClass(/drawer-open/);
    await settled(page, COLUMN);

    // Widening: back beside the content at its own width, nothing sliding.
    expect.soft(await resizeAndHear(page, PC), 'widening').toEqual([]);
    await expect(host).toHaveCSS('visibility', 'visible');
});
