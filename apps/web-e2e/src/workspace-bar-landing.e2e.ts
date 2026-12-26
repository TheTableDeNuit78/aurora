import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openBarTab } from './workspace-bar.helpers';

// 3R-E2E-OPENBARTAB-WEB-SANS-ROUTE-F4 (as the Electron copy's
// 3R-E2E-OPENBARTAB-SANS-ROUTE-F4, the 2's 12 l, 16 Dec 2026 at 05:01):
// openBarTab returned at the click, before the route — the next step read the
// page left behind. It now returns once the bar marks the page open. A bar as
// the app draws it (workspace-shell-rail.component.html), whose pages open
// 600 ms after the click, as a route with a resolver does; no app is loaded.

const ROUTED_AFTER_MS = 600;

const BAR = `
    <body data-route="Comptes">
        <nav class="rail-scroller">
            <a class="bar-tab" data-rail-key="live" href="/workspace/xtreams/mine/live">Live TV</a>
            <a class="bar-tab" data-rail-key="movies" href="/workspace/xtreams/mine/vod">Movies</a>
        </nav>
        <div class="rail-pinned">
            <a class="bar-tab" data-rail-key="accounts" href="/workspace/sources" aria-current="page">Comptes</a>
        </div>
        <button type="button" data-test-id="rail-more" popovertarget="rail-more-panel">More</button>
        <div id="rail-more-panel" popover>
            <a class="rail-more-link" data-test-id="rail-more-tab-m3u" href="/workspace/sources">M3U playlists</a>
            <a class="rail-more-link" href="/workspace/xtreams/mine/groups">Groups</a>
        </div>
    </body>
`;

/**
 * In the page: each click opens its page `delay` ms later, as a routed one —
 * its tab `aria-current`, or, for a link with no tab (« Groups »),
 * `is-active`, and nothing else; « Movies » leaves a page that asks first — a
 * dialog, and no page change until it is answered. A `mark-open` event opens
 * a page at once (the test's own setting).
 */
function routeClicks(delay: number): void {
    const markOpenHere = (label: string) => {
        for (const lit of document.querySelectorAll(
            '[aria-current="page"], .is-active'
        )) {
            lit.removeAttribute('aria-current');
            lit.classList.remove('is-active');
        }
        const link = [...document.querySelectorAll('a')].find(
            (candidate) => candidate.textContent?.trim() === label
        );
        const tab =
            link?.classList.contains('bar-tab') ||
            link?.hasAttribute('data-test-id');
        if (tab) link?.setAttribute('aria-current', 'page');
        else link?.classList.add('is-active');
        document.body.setAttribute('data-route', label);
    };
    document.addEventListener('mark-open', (event) =>
        markOpenHere((event as CustomEvent<string>).detail)
    );
    for (const link of document.querySelectorAll('a')) {
        link.addEventListener('click', (event) => {
            event.preventDefault();
            document.getElementById('rail-more-panel')?.hidePopover();
            const label = link.textContent?.trim() ?? '';
            if (label === 'Movies') {
                setTimeout(
                    () =>
                        document.body.append(
                            document.createElement('mat-dialog-container')
                        ),
                    delay / 2
                );
                return;
            }
            setTimeout(() => markOpenHere(label), delay);
        });
    }
}

/**
 * In the page: a cover comes up between the next press and its release, and
 * leaves a moment later — Aurora's loading screen over an account just added.
 */
function coverNextRelease(): void {
    document.addEventListener(
        'pointerdown',
        () => {
            const cover = document.createElement('div');
            cover.style.cssText = 'position: fixed; inset: 0; z-index: 1000';
            document.body.append(cover);
            setTimeout(() => cover.remove(), 300);
        },
        { once: true }
    );
}

/** The page each click led to, read now — never waited for. */
function routeNow(page: Page): Promise<string | null> {
    return page.evaluate(() => document.body.getAttribute('data-route'));
}

test('openBarTab returns once the page it opens is the bar’s current one', async ({
    page,
}) => {
    // The helper waits 30 s at most for its page: the test outlasts it, so a
    // wait that never ends says so itself.
    test.setTimeout(60_000);
    await page.setContent(BAR);
    await page.evaluate(routeClicks, ROUTED_AFTER_MS);

    // A tab of the bar, its first click taken by a cover: clicked again,
    // back once its page is open.
    await page.evaluate(coverNextRelease);
    await openBarTab(page, 'Live TV');
    expect(await routeNow(page)).toBe('Live TV');

    // A page with no tab of its own, under "More": its link lit.
    await openBarTab(page, 'Groups');
    expect(await routeNow(page)).toBe('Groups');

    // « Playlists M3U » shares « Comptes »' address: told apart by the key,
    // never taken for open while « Comptes » still is.
    await page.evaluate(() =>
        document.dispatchEvent(
            new CustomEvent('mark-open', { detail: 'Comptes' })
        )
    );
    await openBarTab(page, 'M3U playlists');
    expect(await routeNow(page)).toBe('M3U playlists');

    // A click that opens a dialog instead: back at once, never stuck waiting
    // for a page that waits for the answer.
    const started = Date.now();
    await openBarTab(page, 'Movies');
    expect(Date.now() - started).toBeLessThan(10_000);
    await expect(page.locator('mat-dialog-container')).toHaveCount(1);
    expect(await routeNow(page)).toBe('M3U playlists');
});

// 3R-E2E-PWA-DETAIL-OVERSCROLL-INSTABLE-F4: « More » is hidden until an
// account is there. Pressed before, it was waited for past the helper's own
// time, then pressed itself once the test had added its account, and took the
// page to « M3U playlists » (19 Dec 2026 at 12:41, under the full web suite).
test('openBarTab leaves no press waiting once it has given up', async ({
    page,
}) => {
    await page.setContent(BAR);
    await page.evaluate(routeClicks, 0);
    const more = page.locator('[data-test-id="rail-more"]');
    await more.evaluate((button) => button.toggleAttribute('hidden', true));

    await expect(
        openBarTab(page, 'M3U playlists', { timeout: 1_000 })
    ).rejects.toThrow();

    // The account comes, and « More » with it. Playwright looks again at an
    // element it waits for every half-second at most: a press left behind
    // goes through within this second and a half.
    await more.evaluate((button) => button.toggleAttribute('hidden', false));
    // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
    await page.waitForTimeout(1_500);
    await expect(page.locator('#rail-more-panel')).toBeHidden();
    // read once: a press left behind would have gone through by now
    expect(await routeNow(page)).toBe('Comptes');
});
