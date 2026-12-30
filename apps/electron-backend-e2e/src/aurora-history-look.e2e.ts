import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    leaveSettings,
    openGlobalRecent,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { routeDeterministicArtwork } from './performance/compositing-probe';

// ---------------------------------------------------------------------------
// T16 (Hugo, 18 Nov 2026 at 02:43; 20 Nov 2026 at 04:06 and 04:11): the
// history of the old Aurora (`notes/ecrans-ancien/historique.md`, its capture
// `notes/audit-ecrans-1250/ancien/125248.png`) — « Historique » on the
// Favourites' header, « Tout vider », the « Filtrer… » field and the pills
// « Tout · Films · Séries · Chaînes », then the rows day by day: a 92px 16/9
// thumbnail, the title, the time, the bin. No time watched nor any count,
// anywhere (C90 A: « Même dire j'ai regardé combien de films, etc. J'en veux
// plus »).
// ---------------------------------------------------------------------------

const header = (page: Page) =>
    page.locator('app-unified-collection-page .collection-header').first();
const toolbar = (page: Page) => page.locator('.hist-toolbar');
const rows = (page: Page) =>
    page.locator('app-unified-history-days li.hist-row');
const chip = (page: Page, key: string) =>
    page.locator(`.hist-chip[data-pill="${key}"]`);

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

const style = (locator: Locator, property: string) =>
    locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );

/** Three films and a channel of the account, watched just now. */
async function seedHistory(
    page: Page,
    playlistId: string
): Promise<{ films: string[]; channel: string }> {
    const seeded = await page.evaluate(async (id) => {
        const films = (await window.electron.dbGetContent(id, 'movie')).slice(
            0,
            3
        );
        const [channel] = await window.electron.dbGetContent(id, 'live');
        for (const item of [channel, ...films]) {
            await window.electron.dbAddRecentItem(item.id, id);
        }
        return {
            films: films.map((film) => film.title),
            channel: channel.title,
        };
    }, playlistId);
    expect(seeded.films).toHaveLength(3);
    return seeded;
}

/** French, like Hugo's app and the old capture, back on the history. */
async function toFrench(page: Page): Promise<void> {
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await leaveSettings(page);
    await expect(page).toHaveURL(/\/workspace\/global-recent(?:\?.*)?$/);
    await page.mouse.move(1, 1);
    // The 2 s « saved » toast would hide part of the capture.
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 10000,
    });
}

async function rowTitles(page: Page): Promise<string[]> {
    return (await rows(page).locator('.hist-title').allTextContents()).map(
        (title) => title.trim()
    );
}

test.describe('The history of the old Aurora (T16)', () => {
    test('draws the old app’s header, bar and rows, without a single count; filters by name, keeps each kind on its pill, opens a film, removes a row, then clears all; in English and in French', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await routeDeterministicArtwork(page);
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            const routeId = /\/xtreams\/([^/]+)/.exec(page.url())?.[1];
            if (!routeId) throw new Error('Xtream playlist id missing');
            const playlistId = decodeURIComponent(routeId);
            const { films, channel } = await seedHistory(page, playlistId);

            await openGlobalRecent(page);
            await expect(rows(page)).toHaveCount(4, { timeout: 20_000 });
            expect((await rowTitles(page)).sort()).toEqual(
                [...films, channel].sort()
            );
            await expect(header(page).locator('.collection-title')).toHaveText(
                'Recently viewed'
            );
            await expect(header(page)).toHaveClass(
                /collection-header--favorites/
            );
            // One account: no « This account / All accounts » (as Favourites).
            await expect(page.locator('.scope-toggle')).toHaveCount(0);
            await expect(page.locator('.hist-clear')).toHaveText(/Clear all/);
            await expect(page.locator('.hist-search__box')).toHaveAttribute(
                'placeholder',
                'Filter…'
            );
            await expect(toolbar(page).locator('.hist-chip')).toHaveText([
                'All',
                'Movies',
                'Series',
                'Channels',
            ]);
            await expect(chip(page, 'all')).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(page.locator('.hist-day__title')).toHaveText([
                'Today',
            ]);
            // Not one count: no number on the header, the bar, the pills.
            await expect(header(page)).not.toContainText(/\d/);
            await expect(toolbar(page)).not.toContainText(/\d/);
            await expect(page.locator('.content-toggle')).toHaveCount(0);
            await expect(
                page.locator('app-unified-history-days')
            ).not.toContainText(/\b\d+\s*(min|h)\b/u);

            // The old app's measures (`historique.md` § « Au pixel »).
            const row = rows(page).first();
            const poster = row.locator('.hist-poster');
            const posterBox = await box(poster);
            expect(Math.round(posterBox.width)).toBe(92);
            expect(Math.round(posterBox.height)).toBe(52);
            expect(await style(poster, 'border-top-left-radius')).toBe('6px');
            expect(await style(row, 'border-top-left-radius')).toBe('9px');
            expect(await style(row, 'padding')).toBe('8px 12px 8px 8px');
            const day = page.locator('.hist-day__title').first();
            expect(await style(day, 'font-size')).toBe('15px');
            expect(await style(day, 'font-weight')).toBe('600');
            expect(await style(chip(page, 'all'), 'font-size')).toBe('12px');
            expect(
                await style(page.locator('.hist-search__box'), 'max-width')
            ).toBe('320px');
            const second = await box(rows(page).nth(1));
            const first = await box(row);
            expect(Math.round(second.y - first.y - first.height)).toBe(8);
            // Series 5: a picture's `load` is heard outside the template;
            // every one still fades in over its letters.
            await expect
                .poll(() =>
                    rows(page)
                        .locator('.hist-poster img')
                        .evaluateAll((images) =>
                            images.map((img) => getComputedStyle(img).opacity)
                        )
                )
                .toEqual(['1', '1', '1', '1']);
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('historique.png'),
            });

            // « Filtrer… » writes IPTVnator's own `?q=`.
            const field = page.locator('.hist-search__box');
            await field.fill(films[0]);
            await expect(page).toHaveURL(/[?&]q=/);
            await expect.poll(() => rowTitles(page)).toEqual([films[0]]);
            await field.fill('');
            await expect(rows(page)).toHaveCount(4);

            // A kind that holds any gives IPTVnator's tab back, as the
            // Favourites' pills do (T14 F3): « Films », its grid and hearts;
            // « Chaînes », its list and player. An empty kind keeps the old
            // app's words.
            await chip(page, 'movie').click();
            await expect(chip(page, 'movie')).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(rows(page)).toHaveCount(0);
            for (const film of films) {
                await expect(
                    page.locator('app-content-card').filter({ hasText: film })
                ).toHaveCount(1);
            }
            // C97 (Hugo, 20 Nov 2026 at 20:49: a regression): the grid at the
            // page's gutter, under the title and the bar, never 16 px from
            // the edge; IPTVnator's « clear this kind » in « Clear all »'s
            // frame beside it, never by the title.
            const firstCard = await box(
                page.locator('app-content-card').first()
            );
            const titleBox = await box(
                header(page).locator('.collection-title')
            );
            const barBox = await box(toolbar(page));
            expect(Math.abs(firstCard.x - titleBox.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(firstCard.x - barBox.x)).toBeLessThanOrEqual(1);
            expect(firstCard.x).toBeGreaterThan(16 + 1);
            await expect(
                header(page).locator(
                    '.collection-header-actions mat-icon[data-mat-icon-name="delete_sweep"]'
                )
            ).toHaveCount(0);
            const kindBin = header(page).locator(
                '.collection-header-toggles .hist-clear-kind'
            );
            await expect(kindBin).toHaveAttribute(
                'aria-label',
                /Clear recently viewed/
            );
            const kindBox = await box(kindBin);
            const clearBox = await box(page.locator('.hist-clear'));
            expect(Math.round(kindBox.height)).toBe(
                Math.round(clearBox.height)
            );
            expect(Math.round(kindBox.width)).toBe(Math.round(kindBox.height));
            expect(Math.round(clearBox.x - kindBox.x - kindBox.width)).toBe(8);
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('historique-films.png'),
            });
            await chip(page, 'series').click();
            await expect(page.locator('.hist-empty__title')).toHaveText(
                'No series in your history'
            );
            await expect(page.locator('app-content-card')).toHaveCount(0);
            await chip(page, 'live').click();
            await expect(page.locator('app-unified-history-days')).toHaveCount(
                0
            );
            await expect(
                page
                    .getByTestId('channel-item')
                    .filter({ hasText: channel })
                    .first()
            ).toBeVisible();
            await chip(page, 'all').click();
            await expect(rows(page)).toHaveCount(4);

            // A film's row opens its page, as the old app's row did.
            await rows(page)
                .filter({ hasText: films[1] })
                .locator('button.hist-main')
                .click();
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toBeVisible({ timeout: 20_000 });
            await page.goBack();
            await expect(rows(page)).toHaveCount(4, { timeout: 20_000 });

            // The bin removes that row alone.
            await rows(page)
                .filter({ hasText: films[2] })
                .getByRole('button', { name: /Remove from history/ })
                .click();
            await expect(rows(page)).toHaveCount(3);
            expect(await rowTitles(page)).not.toContain(films[2]);

            // « Tout vider »: IPTVnator's destructive question, then nothing.
            await page.locator('.hist-clear').click();
            const dialog = page.locator('mat-dialog-container');
            await expect(dialog).toBeVisible();
            await expect(dialog).toContainText(/Clear .*history/);
            await dialog
                .getByRole('button', { name: 'Clear all', exact: true })
                .click();
            await expect(dialog).toHaveCount(0);
            await expect(page.locator('.hist-empty__title')).toHaveText(
                'Nothing in your history yet'
            );
            await expect(page.locator('.hist-clear')).toHaveCount(0);
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('historique-vide.png'),
            });

            // The same four watched again, for the French.
            await seedHistory(page, playlistId);
            await toFrench(page);
            await expect(rows(page)).toHaveCount(4, { timeout: 20_000 });
            await expect(header(page).locator('.collection-title')).toHaveText(
                'Historique'
            );
            await expect(page.locator('.hist-clear')).toHaveText(/Tout vider/);
            await expect(page.locator('.hist-search__box')).toHaveAttribute(
                'placeholder',
                'Filtrer…'
            );
            await expect(toolbar(page).locator('.hist-chip')).toHaveText([
                'Tout',
                'Films',
                'Séries',
                'Chaînes',
            ]);
            await expect(page.locator('.hist-day__title')).toHaveText([
                'Aujourd’hui',
            ]);
            await page.screenshot({
                path: test.info().outputPath('historique-fr.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
