import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * The settings' toast and their save bar (3R-REGLAGES-BANDEAU-CADRE-COUVRE-
 * BARRE-F5, 12 Dec 2026). The toast was lifted 76px by a margin, which grew
 * its pane — the box that takes pointer events — down to the screen's bottom:
 * on the PC it covered Cancel and half of Save for the toast's whole life
 * (2 s after a save, 10 s after a failure), on a phone the bar and the four
 * tabs. The lift is now the pane's wrapper's (styles.scss): the pane ends 8px
 * over the bar while the bar is on screen, 76px up otherwise, and the tabs
 * keep their touch, also when the user leaves the settings under the toast.
 */

const ACCOUNT = { username: 'marketing', password: 'marketing' };
const PC = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const OFFSET = '[data-test-id="epg-offset-minutes"]';
const SAVE = '[data-test-id="save-settings"]';
const DISCARD = '[data-test-id="discard-settings"]';
const BAR = '[data-test-id="settings-unsaved-bar"]';
const TAB = 'a.bottom-tab';
/**
 * The settings' toast, never the one leaving. A save while a toast is up
 * makes MatSnackBar dismiss it and attach the next one at once: until the
 * first one's exit ends, both sit in the overlay — long enough, on a loaded
 * machine, for a plain `.settings-snackbar` to resolve to 2 elements
 * (strict mode). `exit()` sets `mat-exit` on the leaving one at once; Angular
 * Material's own harness finds a snack bar the same way
 * (`MatSnackBarHarness.hostSelector`). The next one counts while it waits to
 * enter: its pane is already placed and already takes pointer events.
 */
const TOAST = '.settings-snackbar:not([mat-exit])';

interface Edges {
    top: number;
    bottom: number;
}

interface Seen {
    /** The settings' toast was still up when the boxes were read. */
    toastUp: boolean;
    /** The toast's pane: it takes pointer events. */
    pane: Edges | null;
    bar: Edges | null;
    tabs: Edges[];
    /** Per target, whether a click at its middle reaches it. */
    reached: Record<string, boolean[]>;
}

/** Every box and hit test in one go, while nothing moves. */
function look(page: Page, targets: string[]): Promise<Seen> {
    return page.evaluate(
        ({ targets, bar, tab, toast }) => {
            const edges = (element: Element | null) => {
                if (!element) return null;
                const box = element.getBoundingClientRect();
                return { top: box.top, bottom: box.bottom };
            };
            const pane = document.querySelector(
                `.cdk-overlay-pane:has(> ${toast})`
            );
            const reached: Record<string, boolean[]> = {};
            for (const target of targets) {
                reached[target] = Array.from(
                    document.querySelectorAll(target)
                ).map((element) => {
                    const box = element.getBoundingClientRect();
                    const hit = document.elementFromPoint(
                        box.left + box.width / 2,
                        box.top + box.height / 2
                    );
                    return !!hit && element.contains(hit);
                });
            }
            return {
                toastUp: !!pane,
                pane: edges(pane),
                bar: edges(document.querySelector(bar)),
                tabs: Array.from(document.querySelectorAll(tab)).map(
                    (element) => edges(element) as Edges
                ),
                reached,
            };
        },
        { targets, bar: BAR, tab: TAB, toast: TOAST }
    );
}

/** The bar's entrance slides it 12px: read it where it rests. */
async function barAtRest(page: Page) {
    const bar = page.locator(BAR);
    await expect(bar).toBeVisible();
    await bar.evaluate((element) =>
        Promise.all(element.getAnimations().map((run) => run.finished))
    );
}

/**
 * A save shows the toast for 2 s; `act` runs right after it and the boxes
 * are read at once. A loaded machine may let the toast go first: then the
 * whole round runs again, never a check on a screen without the toast. Each
 * round saves a value no other round used (`saved`), so there is always a
 * change to save.
 */
async function withToast(
    page: Page,
    saved: number,
    act: (round: number) => Promise<void>,
    targets: string[]
): Promise<Seen> {
    for (let round = 0; round < 4; round++) {
        await page.locator(OFFSET).fill(String(saved + round));
        await page.locator(SAVE).click();
        await expect(page.locator(TOAST)).toBeVisible();
        await act(round);
        const seen = await look(page, targets);
        if (seen.toastUp) return seen;
    }
    throw new Error('the settings toast never stayed up for the check');
}

/**
 * The save opens its toast before the form turns pristine (the toast comes
 * from the save's own callback, `applyChangedSettings`): the bar leaves a
 * moment after the toast shows. Read the boxes once it is gone.
 */
function barGone(page: Page) {
    return async () => {
        await expect(page.locator(BAR)).toHaveCount(0);
    };
}

/** An edit while the toast is up brings the bar back under it. */
function editAgain(page: Page) {
    return async (round: number) => {
        await page.locator(OFFSET).fill(String(90 + round));
        await barAtRest(page);
    };
}

/**
 * Save, then a tab right away: the settings page goes while its toast is up.
 * As in `withToast`, a round whose toast went first runs again.
 */
async function leaveUnderToast(page: Page): Promise<Seen> {
    for (let round = 0; round < 4; round++) {
        await openEpgSettings(page);
        await page.locator(OFFSET).fill(String(40 + round));
        await page.locator(SAVE).click();
        await expect(page.locator(TOAST)).toBeVisible();
        await page.locator(TAB).first().tap();
        await expect(page.locator('.settings-container')).toHaveCount(0);
        const seen = await look(page, [TAB]);
        if (seen.toastUp) return seen;
    }
    throw new Error('the settings toast never stayed up after leaving');
}

async function openEpgSettings(page: Page) {
    await page.goto('/workspace/settings/epg');
    await expect(page.locator(OFFSET)).toBeVisible();
}

/** The pane's distance to the edge below it, in px. */
function above(seen: Seen, edge: number) {
    return edge - (seen.pane as Edges).bottom;
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${ACCOUNT.username}&password=${ACCOUNT.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, ACCOUNT);
});

test.describe('PC', () => {
    test.use({ viewport: PC });

    test('@settings @web the settings toast stands over the save bar and leaves Save and Cancel their clicks', async ({
        page,
    }) => {
        await openEpgSettings(page);

        const both = await withToast(page, 60, editAgain(page), [
            SAVE,
            DISCARD,
        ]);
        expect(both.bar).not.toBeNull();
        // 8px over the bar, the pane included (it used to reach the bottom).
        expect(above(both, (both.bar as Edges).top)).toBeGreaterThanOrEqual(7);
        expect(above(both, (both.bar as Edges).top)).toBeLessThanOrEqual(9);
        expect(both.reached[SAVE]).toEqual([true]);
        expect(both.reached[DISCARD]).toEqual([true]);

        // Without the bar, where it was before: 76px up.
        const alone = await withToast(page, 70, barGone(page), []);
        expect(alone.bar).toBeNull();
        expect(above(alone, PC.height)).toBeCloseTo(76, 0);
    });
});

test.describe('phone', () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

    test('@settings @web the settings toast leaves the save bar and the tabs their touch, in the settings and after leaving them', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await openEpgSettings(page);

        // The phone's bar has two rows (Save over Cancel), over the tabs.
        const both = await withToast(page, 60, editAgain(page), [
            SAVE,
            DISCARD,
            TAB,
        ]);
        expect(both.bar).not.toBeNull();
        expect(above(both, (both.bar as Edges).top)).toBeGreaterThanOrEqual(7);
        expect(above(both, (both.bar as Edges).top)).toBeLessThanOrEqual(9);
        expect(both.reached[SAVE]).toEqual([true]);
        expect(both.reached[DISCARD]).toEqual([true]);
        expect(both.tabs.length).toBeGreaterThanOrEqual(3);
        expect(both.reached[TAB]).toEqual(both.tabs.map(() => true));

        // Without the bar: 76px up, over the tabs, which keep their touch.
        const alone = await withToast(page, 70, barGone(page), [TAB]);
        expect(alone.bar).toBeNull();
        expect(above(alone, PHONE.height)).toBeCloseTo(76, 0);
        const tabsTop = Math.min(...alone.tabs.map((tab) => tab.top));
        expect(above(alone, tabsTop)).toBeGreaterThanOrEqual(0);
        expect(alone.reached[TAB]).toEqual(alone.tabs.map(() => true));

        await test.step('a toast still up after leaving the settings stays over the tabs', async () => {
            // The settings' own styles leave with the page (Angular drops a
            // component's styles with its last instance): the lift must not.
            const seen = await leaveUnderToast(page);
            const tabsTop = Math.min(...seen.tabs.map((tab) => tab.top));
            expect(above(seen, tabsTop)).toBeGreaterThanOrEqual(0);
            expect(seen.reached[TAB]).toEqual(seen.tabs.map(() => true));
        });
    });
});
