import type { Page } from '@playwright/test';
import { navigationPortalResponse } from '@iptvnator/shared/testing';
import { test, expect } from './fixtures';
import { addXtreamPortal } from './xtream-series-playback.fixture';
import {
    configureMockProviderBackend,
    interceptProviderTargetRegistration,
} from './provider-target-route';
import { openBarTab } from './workspace-bar.helpers';
import { enterAccount, sourceNamed } from './sources-pwa.helpers';

test.use({ serviceWorkers: 'block' });

async function installPortal(page: Page): Promise<void> {
    await configureMockProviderBackend(page);
    await interceptProviderTargetRegistration(page);
    await page.route('**/localhost:3000/xtream**', (route) =>
        route.fulfill({
            json: {
                payload: navigationPortalResponse(
                    new URL(route.request().url()).searchParams
                ),
            },
        })
    );
}

const back = (page: Page) =>
    page.locator('[data-test-id="workspace-header-back"]');

test.beforeEach(async ({ page }) => {
    await installPortal(page);
    await page.goto('/');
    await addXtreamPortal(page, {
        name: 'Synthetic Source A',
        username: 'synthetic-a',
        password: 'synthetic-only',
    });
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible();
});

for (const kind of ['vod', 'series'] as const) {
    test(`@web @xtream cold ${kind} detail Back replaces the entry with its owning category`, async ({
        page,
    }) => {
        const root = page.url().replace(/\/vod.*$/, '');
        const path = kind === 'vod' ? 'vod/201/20001' : 'series/301/30001';
        const title =
            kind === 'vod' ? 'Synthetic Film A1' : 'Synthetic Series A1';
        const cold = await page.context().newPage();
        await installPortal(cold);
        await cold.goto(`${root}/${path}?q=Synthetic`);
        // A new page starts the whole app: over 5s on a loaded machine (red
        // once in a whole run on 23 Nov 2026 at 20:47, green 10/10 alone).
        await expect(cold.locator('app-portal-detail-shell h1')).toHaveText(
            title,
            { timeout: 20_000 }
        );
        const index = await cold.evaluate(() => navigation.currentEntry?.index);
        await back(cold).click();
        await expect(cold).toHaveURL(
            `${root}/${kind}/${kind === 'vod' ? '201' : '301'}?q=Synthetic`
        );
        await expect(
            cold.locator('app-grid-list mat-card').first()
        ).toBeVisible();
        expect(await cold.evaluate(() => navigation.currentEntry?.index)).toBe(
            index
        );
        await expect(back(cold)).toHaveCount(0);
        await cold.close();
    });
}

test('@web @xtream searched foreign favorites retain their tab and All playlists on Back and Forward', async ({
    page,
}) => {
    await openBarTab(page, 'Sources');
    // S2-6: « Comptes » is the poster of the one account, no other card.
    await expect(sourceNamed(page, 'Synthetic Source A')).toHaveCount(1);
    await expect(page.locator('[data-test-id="account-card"]')).toHaveCount(0);
    await addXtreamPortal(page, {
        name: 'Synthetic Source B',
        username: 'synthetic-b',
        password: 'synthetic-only',
    });
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible();
    await page.locator('app-grid-list mat-card').first().click();
    // The sheet's own star: each card of the list has one of the same name.
    await page.locator('[data-testid="vod-favorite-toggle"]').click();
    // Back to A, as Hugo does since R3: its row is gone, its card on
    // « Comptes » chooses it, then « Movies » (where the row led).
    await enterAccount(page, 'Synthetic Source A');
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible();
    await openBarTab(page, 'Global favorites');
    // The films' own pill: IPTVnator's grid, as before « Tout » (T14 F4).
    await page.locator('.fav-pill[data-pill="movie"]').click();
    const all = page.getByRole('radio', { name: /All playlists/ });
    await expect(all).toBeVisible();
    await all.click();
    // C200 (Hugo, 29 Nov 2026 at 18:05): with an Xtream account active, the
    // bar's magnifier looks through the whole account; Favourites' own field
    // filters the page, on the same `q`.
    const search = page.locator('[data-test-id="page-list-search"]');
    // Opened at once: the list follows each letter, the address waits for the
    // typing to pause and is written under the title, which stays open. Back
    // finds the list still filtered (5-FAVORIS-HISTORIQUE-CHAQUE-LETTRE-F6).
    await search.fill('Synthetic Film B');
    const card = page.locator('app-content-card');
    await expect(card).toHaveCount(1);
    await card.click();
    await expect(page).toHaveURL(/q=Synthetic%20Film%20B/);
    await expect(page.locator('app-portal-detail-shell h1')).toHaveText(
        'Synthetic Film B1'
    );
    await back(page).click();
    await expect(search).toHaveValue('Synthetic Film B');
    await expect(all).toHaveAttribute('aria-checked', 'true');
    await expect(card).toContainText('Synthetic Film B1');
    expect(
        await page.evaluate(() => history.state.collectionViewState)
    ).toEqual({ selectedContentType: 'movie', scope: 'all' });
    await page.goForward();
    await expect(page.locator('app-portal-detail-shell h1')).toHaveText(
        'Synthetic Film B1'
    );
    await page.goBack();
    await expect(all).toHaveAttribute('aria-checked', 'true');
    await search.fill('');
    await expect(page).not.toHaveURL(/\?q=/);
    await page.reload();
    await expect(all).toHaveAttribute('aria-checked', 'true');
    await expect(card).toContainText('Synthetic Film B1');
});
