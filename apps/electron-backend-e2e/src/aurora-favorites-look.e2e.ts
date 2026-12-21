import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// T14 (Hugo, 18 Nov 2026 at 02:43; the gaps of `notes/ecrans-1322/SUIVI.md`,
// « 18 nov. 12:25 — T14 F1 », (1) and (2)): the empty Favourites screen of the
// old Aurora (`notes/ecrans-ancien/favoris.md`, its capture `125238.png`)
// names the active account's films and channels — « au milieu de 106 174
// films et 21 738 chaînes » — and draws no « Ce compte / Tous les comptes »
// with a single account, where both scopes hold the same rows.
// ---------------------------------------------------------------------------

const header = (page: Page) =>
    page.locator('app-unified-collection-page .collection-header').first();
const sentence = (page: Page) => page.locator('.fav-empty__sentence');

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

/** The active account's catalogue as the database holds it. */
async function catalogSizes(page: Page) {
    const playlistId = /\/xtreams\/([^/]+)/.exec(page.url())?.[1];
    if (!playlistId) throw new Error('Xtream playlist id missing');
    const sizes = await page.evaluate(
        async (id) => ({
            movies: (await window.electron.dbGetContent(id, 'movie')).length,
            channels: (await window.electron.dbGetContent(id, 'live')).length,
        }),
        decodeURIComponent(playlistId)
    );
    // Plurals on both sides, so the sentence below is exact.
    expect(sizes.movies).toBeGreaterThan(1);
    expect(sizes.channels).toBeGreaterThan(1);
    return sizes;
}

/** French, like Hugo's app and the old capture, back on the Favourites. */
async function toFrench(page: Page): Promise<void> {
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/workspace\/global-favorites(?:\?.*)?$/);
    await page.mouse.move(1, 1);
    // The 2 s « saved » toast would hide part of the capture.
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 10000,
    });
}

test.describe('The empty Favourites of the old Aurora (T14)', () => {
    test('names the active account’s films and channels, in English and in French', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            const sizes = await catalogSizes(page);

            await openGlobalFavorites(page);
            const en = (n: number) => n.toLocaleString('en-US');
            await expect(sentence(page)).toHaveText(
                `Tap the star icon on any channel, movie, or series to save it here: your shortcut to what you really watch, among ${en(sizes.movies)} movies and ${en(sizes.channels)} channels.`
            );

            await toFrench(page);
            const fr = (n: number) => n.toLocaleString('fr-FR');
            await expect(sentence(page)).toHaveText(
                `Une étoile sur une chaîne, un film ou une série la met ici. C’est le raccourci vers ce que tu regardes vraiment, au milieu de ${fr(sizes.movies)} films et ${fr(sizes.channels)} chaînes.`
            );
            await page.screenshot({
                path: test.info().outputPath('favoris-vide-un-compte.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('draws no « Ce compte / Tous les comptes » with one account, and brings it back with a second', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { name: 'Favourites Account One' });
            await waitForXtreamWorkspaceReady(page);

            await openGlobalFavorites(page);
            await expect(header(page)).toHaveAttribute(
                'data-scope-switch',
                'single-account'
            );
            await expect(page.locator('.scope-toggle')).toHaveCount(0);
            // Only the scope switch leaves: the old app's pills (« Tout ·
            // Chaînes · Films · Séries ») stay on the empty screen.
            await expect(page.locator('.fav-pills')).toBeVisible();

            await addXtreamPortal(page, { name: 'Favourites Account Two' });
            await waitForXtreamWorkspaceReady(page);
            await openGlobalFavorites(page);
            await expect(header(page)).toHaveAttribute(
                'data-scope-switch',
                'multi-account'
            );
            const scope = page.locator('.scope-toggle');
            await expect(scope).toBeVisible();
            await expect(scope.getByRole('radio')).toHaveText([
                'This playlist',
                'All playlists',
            ]);

            await toFrench(page);
            await expect(scope.getByRole('radio')).toHaveText([
                'Ce compte',
                'Tous les comptes',
            ]);
            await page.screenshot({
                path: test.info().outputPath('favoris-vide-deux-comptes.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    // C93 A (Hugo, 20 Nov 2026 at 03:33): under the empty screen, « Tu
    // regardes souvent ça », up to eight rows of the history, 16/9 — the old
    // app's row (`notes/ecrans-ancien/favoris.md` § 4, « L'écran vide, au
    // pixel »: 178px thumbnails, 16px apart, a #24242e edge, the note
    // #9494a4). No time watched nor any count (C90 A). A click opens the
    // title, as the history does.
    test('shows up to eight of the history’s rows under the empty screen, and opens one (C93 A)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            const playlistId = /\/xtreams\/([^/]+)/.exec(page.url())?.[1];
            if (!playlistId) throw new Error('Xtream playlist id missing');
            const titles = await page.evaluate(async (id) => {
                const films = (
                    await window.electron.dbGetContent(id, 'movie')
                ).slice(0, 10);
                for (const film of films) {
                    await window.electron.dbAddRecentItem(film.id, id);
                }
                return films.map((film) => film.title);
            }, decodeURIComponent(playlistId));
            expect(titles).toHaveLength(10);

            await openGlobalFavorites(page);
            const row = page.locator('[data-test-id="favorites-suggestions"]');
            await expect(row).toBeVisible({ timeout: 20_000 });
            const title = row.locator('.fav-suggestions__title');
            const note = row.locator('.fav-suggestions__note');
            await expect(title).toHaveText('You often watch this');
            await expect(note).toHaveText(
                "from your history — one star and it's here for good"
            );
            const items = row.locator('.fav-suggestions__item');
            await expect(items).toHaveCount(8);
            for (const name of await row
                .locator('.fav-suggestions__name')
                .allTextContents()) {
                expect(titles).toContain(name.trim());
            }
            await expect(row).not.toContainText(/\b\d+\s*(min|h)\b/u);

            // Under the three cards: 178px thumbnails 16px apart, 16/9.
            const gestures = await box(page.locator('.fav-empty__gestures'));
            const first = await box(items.nth(0));
            const second = await box(items.nth(1));
            const image = items.nth(0).locator('.fav-suggestions__image');
            expect(first.y).toBeGreaterThan(gestures.y + gestures.height);
            expect(Math.round(first.width)).toBe(178);
            expect(Math.round(second.x - first.x - first.width)).toBe(16);
            expect(Math.round((await box(image)).height)).toBe(100);
            expect(await style(title, 'font-size')).toBe('15px');
            expect(await style(note, 'color')).toBe('rgb(148, 148, 164)');
            expect(await style(image, 'border-top-color')).toBe(
                'rgb(36, 36, 46)'
            );
            expect(await style(image, 'border-top-left-radius')).toBe('14px');
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test.info().outputPath('favoris-vide-suggestions.png'),
            });

            await toFrench(page);
            await expect(title).toHaveText('Tu regardes souvent ça');
            await expect(note).toHaveText(
                'tiré de ton historique — une étoile et c’est ici pour de bon'
            );
            await page.screenshot({
                path: test.info().outputPath('favoris-vide-suggestions-fr.png'),
            });

            // A click opens the film's page, as from the history (its play
            // button carries `data-testid`, not this suite's `data-test-id`).
            await items.nth(0).click();
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toBeVisible({ timeout: 20_000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});
