import type { Page } from '@playwright/test';

/**
 * Moves the renderer to a workspace route without reloading it, as a router
 * link would. The packaged renderer lives below its own path, so only the
 * part from `/workspace` on is replaced.
 *
 * The wait starts before the address changes: a route that redirects at once
 * (`recently-added` leads to the home page) can leave `path` before a wait
 * started afterwards, which then never ends
 * (3R-E2E-AURORA-PAGE-LIST-SEARCH-64-INSTABLE-F2).
 */
export async function navigateWithinWorkspace(
    page: Page,
    path: string
): Promise<void> {
    await Promise.all([
        page.waitForURL((url) => url.pathname.endsWith(path)),
        page.evaluate((target) => {
            const targetUrl = new URL(window.location.href);
            const workspaceIndex = targetUrl.pathname.lastIndexOf('/workspace');
            const rendererPath =
                workspaceIndex >= 0
                    ? targetUrl.pathname.slice(0, workspaceIndex)
                    : targetUrl.pathname.replace(/\/$/, '');

            targetUrl.pathname = `${rendererPath}${target}`;
            targetUrl.search = '';
            targetUrl.hash = '';
            window.history.pushState(null, '', targetUrl);
            window.dispatchEvent(new PopStateEvent('popstate'));
        }, path),
    ]);
}
