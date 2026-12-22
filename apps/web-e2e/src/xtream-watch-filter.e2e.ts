import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block' });

// The watch status is the header's second list, beside the sort one, since
// « Refine » left (C170 a, Hugo, 28 Nov 2026 at 21:35 and 21:44). The web
// config reads `data-testid`; the header's lists carry `data-test-id`.
const WATCH_LIST = '[data-test-id="catalog-watch-select"]';

async function chooseWatchStatus(
    page: Page,
    status: 'unwatched' | 'in-progress' | 'watched'
): Promise<void> {
    const list = page.locator(WATCH_LIST);
    await list.selectOption(status);
    await expect(list).toHaveValue(status);
    await expect(list).toHaveClass(/is-on/);
}

test('@web @pwa @xtream @persistence filters movies after manual marks and detail return', async ({
    page,
    request,
}) => {
    test.setTimeout(120_000);
    await request.post(
        `${MOCK_SERVER}/reset?username=minimal&password=minimal`
    );
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, { username: 'minimal', password: 'minimal' });
    const cards = page.locator('app-grid-list mat-card');
    await expect(cards.first()).toBeVisible();
    const title = await cards.first().locator('.title').innerText();
    const catalogUrl = page.url();
    await cards.first().click();
    const watched = page.getByTestId('vod-watched-toggle');
    await expect(watched).toBeEnabled();
    const movieId = Number(new URL(page.url()).pathname.split('/').pop());
    const playlistId = new URL(catalogUrl).pathname.match(
        /xtreams\/([^/]+)/
    )?.[1];
    expect(playlistId).toBeTruthy();
    await watched.click();
    await expect(watched).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-test-id="workspace-header-back"]').click();
    await expect(page).toHaveURL(catalogUrl);
    await chooseWatchStatus(page, 'watched');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText(title);
    // The lit list says the status: no chip to clear it with.
    const watchList = page.locator(WATCH_LIST);
    await expect(page.locator('.watch-refinement-chip')).toHaveCount(0);

    for (const [width, height] of [
        [1280, 800],
        [780, 600],
        [375, 812],
    ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => resolve())
                    )
                )
        );
        const closeDrawer = page.locator(
            '[data-test-id="context-drawer-close"]'
        );
        if (
            await page
                .locator('app-workspace-shell-context-sidebar.drawer-open')
                .count()
        ) {
            await closeDrawer.click();
            await expect(closeDrawer).toBeHidden();
        }
        for (const theme of ['light', 'dark']) {
            await page.evaluate((value) => {
                document.body.classList.toggle('dark-theme', value === 'dark');
                document.body.classList.toggle(
                    'light-theme',
                    value === 'light'
                );
            }, theme);
            await expect(watchList).toBeInViewport();
            expect(
                await page.evaluate(
                    () =>
                        document.documentElement.scrollWidth <=
                        window.innerWidth
                )
            ).toBe(true);
            await expect(page.locator('.refine-action')).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="catalog-sort-select"]')
            ).toBeInViewport();
            await page.screenshot({
                animations: 'disabled',
                path: test
                    .info()
                    .outputPath(`watch-filter-${width}-${theme}.png`),
            });
        }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await expect(cards.first()).toBeVisible();
    // A reload opens on every movie: the status is not kept.
    await expect(watchList).toHaveValue('');
    await expect(watchList).not.toHaveClass(/is-on/);
    await chooseWatchStatus(page, 'watched');
    await expect(cards).toHaveCount(1);
    await cards.first().click();
    await expect(watched).toHaveAttribute('aria-pressed', 'true');
    await watched.click();
    await expect(watched).toHaveAttribute('aria-pressed', 'false');
    await page.locator('[data-test-id="workspace-header-back"]').click();
    await expect(page).toHaveURL(catalogUrl);
    await expect(
        page.getByText('No movies match this watch status', { exact: true })
    ).toBeVisible();
    await page
        .getByRole('button', { name: 'Clear watch status', exact: true })
        .click();
    await expect(cards.first()).toBeVisible();
    // Its button left with the state: the focus is on the list.
    await expect(watchList).toBeFocused();
    await expect(watchList).toHaveValue('');
    await chooseWatchStatus(page, 'unwatched');
    await expect(cards.first()).toContainText(title);
    await chooseWatchStatus(page, 'in-progress');
    await expect(
        page.getByText('No movies match this watch status', { exact: true })
    ).toBeVisible();
    await page.evaluate(
        ({ id, contentId }) => {
            const positions = JSON.parse(
                localStorage.getItem('xtream-playback-positions') ?? '{}'
            );
            const row = {
                contentType: 'vod',
                contentXtreamId: contentId,
                positionSeconds: 30,
                durationSeconds: 100,
            };
            positions[id] = [{ ...row, playlistId: id }];
            positions['foreign-source'] = [
                { ...row, playlistId: 'foreign-source', positionSeconds: 100 },
            ];
            localStorage.setItem(
                'xtream-playback-positions',
                JSON.stringify(positions)
            );
        },
        { id: playlistId!, contentId: movieId }
    );
    await page.reload();
    await expect(cards.first()).toBeVisible();
    await chooseWatchStatus(page, 'in-progress');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText(title);
    await chooseWatchStatus(page, 'watched');
    await expect(
        page.getByText('No movies match this watch status', { exact: true })
    ).toBeVisible();
});
