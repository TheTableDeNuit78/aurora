import type { BrowserContext } from '@playwright/test';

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
 * Called once the test and its `afterEach` are over, for every page of the
 * test's context then the context: a handler that throws during the test
 * still fails it. A context a test opens itself (`browser.newContext`,
 * `launchPersistentContext`) is its own to release.
 */
export async function releaseRoutesInFlight(
    context: BrowserContext
): Promise<void> {
    for (const routed of [...context.pages(), context]) {
        // Quieted before anything is sent: a page or a context the test
        // closed itself only refuses the message that follows.
        await routed
            .unrouteAll({ behavior: 'ignoreErrors' })
            .catch(() => undefined);
    }
}
