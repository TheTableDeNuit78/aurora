import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

// ---------------------------------------------------------------------------
// C200 (Hugo, 29 Nov 2026 at 17:33: « quand je suis dans telechargement et
// que je fais la loupe en haut a droite ca doit cherche par tout dans l'app » ;
// 18:05: « qu'importe l'écran où je suis, quand je tape un truc, ça recherche
// dans les 4 écrans […] Puis après, ça recherche aussi dans l'écran où je
// suis » ; « Q2, oui » ; C203, 18:13: Settings keeps its own search): on every
// page without an account of its own, the bar's magnifier opens the active
// account's search, saying the page it came from (`depuis`); Downloads and
// Favourites keep a field of their own, Films' field; History its « Filtrer… ».
// ---------------------------------------------------------------------------

/** What makes the field look as it does, read from the page. */
async function fieldLook(field: Locator) {
    return field.evaluate((input) => {
        const style = getComputedStyle(input);
        const box = input.getBoundingClientRect();
        return {
            background: style.backgroundColor,
            border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
            fontSize: style.fontSize,
            height: Math.round(box.height),
            paddingLeft: style.paddingLeft,
            radius: style.borderTopLeftRadius,
        };
    });
}

function bar(page: Page): Locator {
    return page.locator(
        'app-workspace-shell-header .search-field input[type="search"]'
    );
}

/** Enter in the bar: the account's search, from `depuis` (or none). */
async function searchFromBar(
    page: Page,
    term: string,
    depuis: string | null
): Promise<URL> {
    await bar(page).fill(term);
    await bar(page).press('Enter');
    await page.waitForURL(
        (url) =>
            /\/workspace\/xtreams\/[^/]+\/search$/.test(url.pathname) &&
            url.searchParams.get('q') === term &&
            url.searchParams.get('depuis') === depuis
    );
    return new URL(page.url());
}

test.describe('Aurora: the magnifier from every page (C200)', () => {
    test('opens the account search from each page, and each page keeps its own field', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            // Films' field, the reference.
            await page.getByTestId('bar-tab-movies').click();
            const filmsField = page.locator(
                'app-category-content-view [data-test-id="catalog-list-search"]'
            );
            await expect(filmsField).toBeVisible({ timeout: 30_000 });
            const filmsLook = await fieldLook(filmsField);

            // Ctrl+F puts the cursor in the bar's field, its text selected,
            // and leads nowhere: the global search left (R3, C215 a, Hugo,
            // 29 Nov 2026 at 20:42).
            const filmsPath = new URL(page.url()).pathname;
            await bar(page).fill('dune');
            await page.locator('.bar-tab').first().focus();
            await page.keyboard.press('Control+f');
            await expect(bar(page)).toBeFocused();
            expect(
                await bar(page).evaluate((input: HTMLInputElement) => [
                    input.selectionStart,
                    input.selectionEnd,
                ])
            ).toEqual([0, 'dune'.length]);
            expect(new URL(page.url()).pathname).toBe(filmsPath);
            await bar(page).fill('');

            for (const [path, depuis] of [
                ['/workspace/downloads', 'downloads'],
                ['/workspace/global-favorites', 'global-favorites'],
                ['/workspace/global-recent', 'global-recent'],
            ] as const) {
                await navigateWithinWorkspace(page, path);
                const history = depuis === 'global-recent';
                // History keeps its own « Filtrer… » (the old app's bar), on
                // the same `q`: never a second field there.
                const field = history
                    ? page.locator('.hist-search__box')
                    : page.getByTestId('page-list-search');
                await expect(field, path).toBeVisible({ timeout: 30_000 });
                if (history) {
                    await expect(field).toHaveAttribute(
                        'placeholder',
                        'Filter…'
                    );
                    await expect(
                        page.getByTestId('page-list-search')
                    ).toHaveCount(0);
                } else {
                    await expect(field).toHaveAttribute(
                        'placeholder',
                        'Search this list…'
                    );
                    expect(await fieldLook(field), path).toEqual(filmsLook);
                }
                await page.screenshot({
                    path: test.info().outputPath(`champ-${depuis}.png`),
                });

                // The page's field filters the page, where it is.
                await field.fill('zzz');
                await expect
                    .poll(() => new URL(page.url()).searchParams.get('q'))
                    .toBe('zzz');
                expect(new URL(page.url()).pathname.endsWith(path), path).toBe(
                    true
                );
                await expect(bar(page)).toHaveValue('');
                await field.fill('');
                await expect
                    .poll(() => new URL(page.url()).searchParams.get('q'))
                    .toBeNull();

                // The bar: the whole account, this page's group first.
                await searchFromBar(page, 'dune', depuis);
            }

            // Accounts: the account's poster (no list, no field), and the
            // bar looks through the account too.
            await navigateWithinWorkspace(page, '/workspace/sources');
            await expect(bar(page)).toBeVisible();
            await expect(page.getByTestId('page-list-search')).toHaveCount(0);
            const fromSources = await searchFromBar(page, 'dune', 'sources');
            // The renderer's path comes before `/workspace` in Electron.
            const account = fromSources.pathname
                .slice(fromSources.pathname.lastIndexOf('/workspace'))
                .replace(/\/search$/, '');

            // Series (as Films and Direct): the account's search, no group,
            // and its field is the catalogue's, not a page one. (Nouveautés
            // was checked here until R3 took the page away, Hugo, 29 Nov
            // 2026 at 20:15 and 20:42.)
            await navigateWithinWorkspace(page, `${account}/series`);
            await expect(page.getByTestId('page-list-search')).toHaveCount(0);
            await searchFromBar(page, 'dune', null);

            // Its old address leads to the home page (R3, C215 a): never
            // back to a page that left.
            await navigateWithinWorkspace(page, `${account}/recently-added`);
            await page.waitForURL((url) =>
                url.pathname.endsWith('/workspace/dashboard')
            );
            await expect(page.locator('app-recently-added')).toHaveCount(0);

            // Settings keep their own search, without the bar's (C203).
            await navigateWithinWorkspace(page, '/workspace/settings');
            await expect(
                page.locator('app-workspace-shell-header .search-field')
            ).toHaveCount(0);
            await expect(page.getByTestId('page-list-search')).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
