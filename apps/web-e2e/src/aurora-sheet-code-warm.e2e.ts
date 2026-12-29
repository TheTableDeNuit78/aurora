import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block', viewport: { width: 1600, height: 900 } });

/**
 * H26 4-7 (27 Nov 2026): the first sheet after a start fetched its route's
 * code once clicked (a chunk of 1.5 kB, 4 to 5 ms of an address at 6 to 8 ms
 * in the exe). The account's space now loads both sheets' code at idle once
 * it has opened. The lock of the cause: a script fetched between the click on
 * a card and the sheet's address fails this test, whatever the machine's load.
 * The Settings the same way (5-PAGES-CODE-AU-REPOS-F3): their 436 kB are read
 * once the first page has rendered, not by their first click.
 */
const ACCOUNT = { username: 'marketing', password: 'marketing' };

interface Navigation {
    clickAt: number;
    addressAt: number;
}

/** Films, its first category: the space has opened (« Nouveautés » until R3). */
async function openFilms(page: Page, request: APIRequestContext) {
    await request.post(
        `${MOCK_SERVER}/reset?username=${ACCOUNT.username}&password=${ACCOUNT.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, ACCOUNT);
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    return card;
}

/** The page settles as the warm-up waits: past its second, then idle. */
async function settle(page: Page) {
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                setTimeout(
                    () => requestIdleCallback(() => done(), { timeout: 5000 }),
                    1500
                )
            )
    );
}

/** From now on: the click's time, and the first address pushed after it. */
async function watchNavigation(page: Page) {
    await page.evaluate(() => {
        const state: Navigation = { clickAt: 0, addressAt: 0 };
        Object.assign(window, { __navigation: state });
        document.addEventListener(
            'pointerdown',
            () => {
                if (!state.clickAt) state.clickAt = performance.now();
            },
            { capture: true }
        );
        for (const method of ['pushState', 'replaceState'] as const) {
            const write = history[method].bind(history);
            history[method] = (...args: Parameters<History['pushState']>) => {
                if (state.clickAt && !state.addressAt)
                    state.addressAt = performance.now();
                return write(...args);
            };
        }
        // An empty buffer: what the click fetches is never dropped.
        performance.clearResourceTimings();
    });
}

/** The scripts the click fetched before its address; what each one holds. */
async function expectNoScriptBeforeAddress(page: Page) {
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    (window as unknown as { __navigation: Navigation })
                        .__navigation.addressAt
            )
        )
        .toBeGreaterThan(0);

    const fetched = await page.evaluate(() => {
        const { clickAt, addressAt } = (
            window as unknown as { __navigation: Navigation }
        ).__navigation;
        return performance
            .getEntriesByType('resource')
            .filter(
                (entry) =>
                    /\.m?js(?:[?#]|$)/.test(entry.name) &&
                    entry.startTime >= clickAt &&
                    entry.startTime <= addressAt
            )
            .map((entry) => entry.name);
    });
    // After the window: what each fetched script holds, so a red names it.
    const contents = await page.evaluate(async (urls) => {
        const found: Record<string, string[]> = {};
        for (const url of urls) {
            const names: string[] = [];
            try {
                const map = (await (await fetch(`${url}.map`)).json()) as {
                    sources?: string[];
                };
                for (const source of map.sources ?? []) {
                    if (source.indexOf('node_modules') < 0) {
                        names.push(source.split('/').slice(-2).join('/'));
                    }
                }
            } catch {
                const code = await (await fetch(url)).text();
                const selector = /selectors:\[\["([^"]+)"/g;
                let match = selector.exec(code);
                while (match) {
                    names.push(match[1]);
                    match = selector.exec(code);
                }
            }
            found[url] = names;
        }
        return found;
    }, fetched);
    console.log(
        `SCRIPTS ENTRE LE CLIC ET L'ADRESSE ${JSON.stringify(fetched)} ${JSON.stringify(contents)}`
    );
    expect(fetched, JSON.stringify(contents)).toEqual([]);
}

test('@xtream the first film sheet, then the first Settings, fetch no script between the click and their address: loaded at idle (H26 4-7)', async ({
    page,
    request,
}) => {
    const card = await openFilms(page, request);
    await settle(page);
    await watchNavigation(page);
    await card.click();
    await expect(page).toHaveURL(/\/vod\/[^/]+\/[^/?#]+/);
    await expectNoScriptBeforeAddress(page);

    await settle(page);
    await watchNavigation(page);
    // The web config has no `testIdAttribute`: the attribute, spelt out.
    await page.locator('[data-test-id="bar-settings"]').click();
    await expect(page).toHaveURL(/\/settings\/overview/);
    await expectNoScriptBeforeAddress(page);
});
