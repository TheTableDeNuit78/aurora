import type { Browser, BrowserContext } from '@playwright/test';

/** Quiets every `route` handler of the context, its pages' first. */
async function releaseRoutesInFlight(context: BrowserContext): Promise<void> {
    for (const routed of [...context.pages(), context]) {
        // Quieted before anything is sent: a page or a context the test
        // closed itself only refuses the message that follows.
        await routed
            .unrouteAll({ behavior: 'ignoreErrors' })
            .catch(() => undefined);
    }
}

/**
 * 3R-E2E-SERVER-SETTINGS-INSTABLE-F4 — a `route` handler can still be running
 * when its test ends: between `route.fetch()` and `response.text()`, for a
 * file the app asked for late. The context then closes under it, and
 * Playwright fails the test that had passed (« apiResponse.text: Response has
 * been disposed », server-settings.e2e.ts:361 under the full web suite, 19 Dec
 * 2026 at 12:40; player-keys.e2e.ts before it, 15 Dec 2026). Only
 * `unrouteAll({ behavior: 'ignoreErrors' })` quiets a handler in flight, and
 * it is what Playwright itself advises for this race; `'wait'` lets the
 * handler meet a route already continued (« Route is already handled! »).
 *
 * Every context of `browser` does it as it closes: the test's own one, closed
 * by Playwright once the test and its `afterEach` are over (it opens it by the
 * same `newContext`), and those a test opens and closes itself
 * (3R-E2E-AURORA-CATEGORIES-AUTRE-LANGUE-INSTABLE-F1: its telephone, 15 Dec
 * 2026, the same race). A handler that throws before that still fails its
 * test. A `launchPersistentContext` is its test's own to release.
 */
export function releaseRoutesOnClose(browser: Browser): void {
    const open = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
        const context = await open(options);
        const close = context.close.bind(context);
        context.close = async (reason) => {
            await releaseRoutesInFlight(context);
            await close(reason);
        };
        return context;
    };
}
