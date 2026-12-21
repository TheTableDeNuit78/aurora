import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * C169 b (Hugo, 28 Nov 2026 at 21:35): « l'écran découvrir, faudrait le
 * supprimer, mais il faudrait voir de ne pas créer des erreurs ». An address
 * kept from before (a bookmark, a restored view) opens no blank page: the
 * portal has no such section any more, and the app's catch-all route
 * (`app.routes.ts`, `**`) takes it back into the workspace.
 */

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page);
});

for (const type of ['movie', 'tv']) {
    test(`@web @xtream an old ${type} Discover address leads back into the workspace`, async ({
        page,
    }) => {
        const portalUrl = page.url().replace(/\/vod.*$/, '');
        await page.goto(
            `${portalUrl}/discover?type=${type}&genre=18&genreLabel=Drama`
        );

        // Before the absolute redirect, the window stayed on '/?type=…' under
        // the startup splash ("Preparing your library").
        await page.waitForURL(
            (url) =>
                url.pathname.startsWith('/workspace') &&
                !url.pathname.includes('/discover') &&
                url.search === ''
        );
        await expect(page.locator('app-workspace-shell')).toBeVisible();
        await expect(
            page.getByRole('heading', { name: 'Preparing your library' })
        ).toBeHidden();
        await expect(page.locator('app-discover-view')).toHaveCount(0);
    });
}
