import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

// ---------------------------------------------------------------------------
// H26 4-8 (27 Nov 2026): under Electron, a series sheet drew its backdrop only
// once the provider's detail came, though the series' list had sent it
// (`backdrop_path` in `get_series`; the web app's sheet showed it at once).
// The import now keeps it on the series' row, and the sheet reads that row
// when it opens: the backdrop is there while the detail is still on its way.
// The provider is slowed down: the local mock answers before anything could
// be seen. The backdrop awaited is the one the list sent for this series (the
// account's catalogue names the mock's own images, which decode and show).
// ---------------------------------------------------------------------------

const DETAIL_DELAY_MS = 6_000;
const SOONER_MS = 3_000;
const ACCOUNT = { username: 'marketing', password: 'marketing' };

/** The first non-empty backdrop a list item names, as the import keeps it. */
function firstBackdrop(value: unknown): string | undefined {
    for (const address of Array.isArray(value) ? value : [value]) {
        const trimmed = typeof address === 'string' ? address.trim() : '';
        if (trimmed) return trimmed;
    }
    return undefined;
}

test.describe('Aurora: a series sheet shows its list backdrop before the detail (H26 4-8)', () => {
    test('the backdrop the list sent, while the detail is on its way', async ({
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
                    ...ACCOUNT,
                });
                await waitForXtreamWorkspaceReady(page);
                portal.setDelays({ get_series_info: DETAIL_DELAY_MS });

                await page.getByTestId('bar-tab-series').click();
                await page
                    .locator(
                        'app-workspace-context-panel .category-item:visible'
                    )
                    .first()
                    .click();
                const card = page
                    .locator('.category-content-layout mat-card')
                    .first();
                await expect(card).toBeVisible({ timeout: 30_000 });
                // What moves in the page from the click to the detail: the
                // year comes with the detail (a list's year is not kept, see
                // `seriesListBackdrop`), beside the title.
                await page.evaluate(() => {
                    const shifts: {
                        value: number;
                        at: number;
                        input: boolean;
                    }[] = [];
                    Object.assign(window, { __shifts: shifts });
                    new PerformanceObserver((list) => {
                        for (const entry of list.getEntries() as unknown as {
                            value: number;
                            startTime: number;
                            hadRecentInput: boolean;
                        }[]) {
                            shifts.push({
                                value: entry.value,
                                at: Math.round(entry.startTime),
                                input: entry.hadRecentInput,
                            });
                        }
                    }).observe({ type: 'layout-shift' });
                });
                // The list as the provider sends it, read before the click.
                const listed = (await (
                    await request.get(
                        `${portal.origin}/player_api.php?username=${ACCOUNT.username}&password=${ACCOUNT.password}&action=get_series`
                    )
                ).json()) as {
                    series_id: number | string;
                    backdrop_path?: unknown;
                }[];
                const opened = Date.now();
                await card.click();
                await expect(page).toHaveURL(/\/series\/[^/]+\/\d+/);
                const serialId = /\/series\/[^/]+\/(\d+)/.exec(page.url())?.[1];
                expect(serialId).toBeTruthy();
                const backdrop = firstBackdrop(
                    listed.find((item) => String(item.series_id) === serialId)
                        ?.backdrop_path
                );
                expect(
                    backdrop,
                    `the list's backdrop of ${serialId}`
                ).toBeTruthy();

                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeVisible({ timeout: SOONER_MS });
                await expect(
                    page.locator('[data-test-id="hero-backdrop"] img')
                ).toHaveAttribute('src', backdrop as string, {
                    timeout: SOONER_MS,
                });
                await expect(
                    page.locator('.hero__backdrop-image--shown')
                ).toBeVisible({ timeout: SOONER_MS });
                const shownAfter = Date.now() - opened;
                // Still before the detail: the head is the list's.
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeVisible();
                expect(shownAfter).toBeLessThan(DETAIL_DELAY_MS);
                console.log(
                    `[H26 4-8] series backdrop shown after ${shownAfter} ms, the detail held ${DETAIL_DELAY_MS} ms`
                );

                // Then the detail: what its year and its chips move.
                const heading = page.locator('.details__heading');
                const headingBefore = await heading.innerText();
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeHidden({ timeout: DETAIL_DELAY_MS + 15_000 });
                await page.waitForTimeout(500);
                const headingAfter = await heading.innerText();
                const shifts = await page.evaluate(
                    () =>
                        (
                            window as unknown as {
                                __shifts: {
                                    value: number;
                                    at: number;
                                    input: boolean;
                                }[];
                            }
                        ).__shifts
                );
                const total = shifts
                    .filter((shift) => !shift.input)
                    .reduce((sum, shift) => sum + shift.value, 0);
                console.log(
                    `[H26 4-8] heading before the detail ${JSON.stringify(headingBefore)}, after ${JSON.stringify(headingAfter)}; layout shifts without input ${total.toFixed(4)} ${JSON.stringify(shifts)}`
                );
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
