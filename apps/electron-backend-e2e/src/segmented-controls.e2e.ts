import type { Locator, Page } from '@playwright/test';
import {
    addCurrentDetailToFavorites,
    goBackFromDetail,
} from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    buildM3uContent,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openGlobalFavorites,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { applyTheme, expectTextContrast } from './theme-contrast';

// ---------------------------------------------------------------------------
// Every single choice shown side by side is the kit's segmented control: the
// favorites content and scope toggles, the season tabs and the episode
// list/grid switch (the playlist switcher's type filter left with the
// switcher, R3). In a header row it is 32px
// tall (26px segments in a 2px-padded, 1px-bordered track). Unchosen labels must stay legible in both
// themes: the muted colour read about 2.9:1 on the track. A control never
// grows past its container: squeezed, its segments wrap inside the track
// rather than being clipped (four translated season names in the fullscreen
// episode panel).
// ---------------------------------------------------------------------------

async function frame(locator: Locator) {
    return locator.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            height: Math.round(element.getBoundingClientRect().height),
            radius: style.borderRadius,
        };
    });
}

/** Labels of the segments that stick out of the control's own frame. */
async function segmentsOutside(control: Locator): Promise<string[]> {
    return control.evaluate((element) => {
        const frame = element.getBoundingClientRect();
        return Array.from(element.children)
            .filter((segment) => {
                const rect = segment.getBoundingClientRect();
                return (
                    rect.left < frame.left - 0.5 ||
                    rect.right > frame.right + 0.5 ||
                    rect.bottom > frame.bottom + 0.5
                );
            })
            .map((segment) => segment.textContent?.trim() ?? '');
    });
}

async function expectUnchosenLegible(page: Page, unchosen: Locator[]) {
    for (const theme of ['light', 'dark'] as const) {
        await applyTheme(page, theme);
        for (const segment of unchosen) {
            await expectTextContrast(segment);
        }
    }
    await applyTheme(page, 'light');
}

test.describe('Electron segmented controls', () => {
    test('draws the season tabs, list/grid switch and favorites toggles as one legible segmented control', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        // A library with two source kinds, as before R3 (it showed the
        // switcher's type filter, gone since).
        const m3u = await createMutableTextServer(
            buildM3uContent([
                {
                    name: 'Segment Channel',
                    url: 'https://example.com/live/segment.m3u8',
                },
            ]),
            {
                contentType: 'application/x-mpegurl; charset=utf-8',
                resourcePath: '/segmented.m3u',
            }
        );
        let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;

        try {
            app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            await page.route('https://example.com/**', (route) =>
                route.abort()
            );
            await importM3uPlaylistFromUrl(page, m3u.resourceUrl);
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.setViewportSize({ width: 1280, height: 760 });

            // A three-season series: the tabs, not the season picker.
            await openWorkspaceSection(page, 'Series');
            const seriesCard = page
                .locator('app-category-content-view mat-card')
                .first();
            await expect(seriesCard).toBeVisible({ timeout: 30_000 });
            await seriesCard.click();
            const tablist = page.locator(
                'app-season-tabs .season-tabs__track[role="tablist"]'
            );
            await expect(tablist).toBeVisible({ timeout: 30_000 });
            const tabs = tablist.getByRole('tab');
            await expect(tabs).toHaveCount(3);
            await expect(tablist.locator(':scope > *')).toHaveCount(3);
            // The old series sheet's seasons (fiche-serie.md § 2.7): no
            // shared frame, each season a word in its own round shape (its
            // hover grey), 8px 12px around 14 px text — 34 px high.
            for (const tab of await tabs.all()) {
                expect(await frame(tab)).toEqual({
                    height: 34,
                    radius: '999px',
                });
            }
            const viewSwitch = page.locator(
                '.view-toggle mat-button-toggle-group'
            );
            expect(await frame(viewSwitch)).toEqual({
                height: 32,
                radius: '10px',
            });
            await expectUnchosenLegible(page, [
                tabs.nth(1),
                viewSwitch.locator(
                    '.mat-button-toggle:not(.mat-button-toggle-checked)'
                ),
            ]);

            // Squeezed below its segments' width, the track wraps them and
            // stays inside the tabs' host.
            await tablist.evaluate((element) => {
                (
                    element.closest('app-season-tabs') as HTMLElement
                ).style.width = '140px';
            });
            expect(await segmentsOutside(tablist)).toEqual([]);
            expect(
                await tablist.evaluate(
                    (element) =>
                        element.getBoundingClientRect().right <=
                        (
                            element.closest('app-season-tabs') as HTMLElement
                        ).getBoundingClientRect().right +
                            0.5
                )
            ).toBe(true);
            await tablist.evaluate((element) => {
                (
                    element.closest('app-season-tabs') as HTMLElement
                ).style.width = '';
            });
            await addCurrentDetailToFavorites(page);
            await goBackFromDetail(page);

            await openWorkspaceSection(page, 'Movies');
            const movieCard = page
                .locator('app-category-content-view mat-card')
                .first();
            await expect(movieCard).toBeVisible({ timeout: 30_000 });
            await movieCard.click();
            await addCurrentDetailToFavorites(page);
            await goBackFromDetail(page);

            await openGlobalFavorites(page);
            const header = page
                .locator('app-unified-collection-page .collection-header')
                .first();
            // Loading placeholders use the same Material groups. Measure only
            // the loaded controls, which survive the initial collection read.
            const scopeToggle = header.locator(
                '.scope-toggle:not(.toggle-placeholder)'
            );
            // The kinds are the old app's pills now, under the header (T14
            // (c), `favoris.md:65-89`): 9 px 17 px around 13.5 px on a 1.3
            // line, 4 px inside a 1 px line — 45.55 px.
            const pills = page.locator(
                'app-unified-collection-page .fav-pills'
            );
            // The favourites' scope switch is the old Aurora's `.viewToggle`,
            // not the kit's 32 px track (`notes/ecrans-ancien/favoris.md:51-58`,
            // Hugo's rule of 17 Nov 2026: the old screens at 100 %): a pill,
            // 4 px inside a 1 px line, each word 6 px 13 px in 13 px on the
            // old body's 1.5 line — 41.5 px.
            for (const [toggle, expected] of [
                [pills, { height: 46, radius: '999px' }],
                [scopeToggle, { height: 42, radius: '999px' }],
            ] as const) {
                await expect(toggle).toBeVisible({ timeout: 20_000 });
                await expect.poll(() => frame(toggle)).toEqual(expected);
            }
            await expect(header.locator('.content-toggle')).toHaveCount(0);
            const unchosen =
                '.mat-button-toggle:not(.mat-button-toggle-checked)';
            // Each unchosen pill (three of them), not only the first.
            const unchosenPills = pills.locator('.fav-pill:not(.fav-pill--on)');
            await expect(unchosenPills).toHaveCount(3);
            await expectUnchosenLegible(page, [
                ...(await unchosenPills.all()),
                scopeToggle.locator(unchosen),
            ]);
            // A Material group wraps its toggles the same way.
            await scopeToggle.evaluate((element) => {
                (element as HTMLElement).style.width = '120px';
            });
            expect(await segmentsOutside(scopeToggle)).toEqual([]);
            await scopeToggle.evaluate((element) => {
                (element as HTMLElement).style.width = '';
            });
        } finally {
            if (app) await closeElectronApp(app);
            await m3u.close();
        }
    });
});
