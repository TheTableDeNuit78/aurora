import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// S2-16: in a French app, a film's sheet showed English words — a genre
// (« Reality », which TMDB leaves untranslated in French, as providers write
// their own genres) and TMDB's role words (« Uncle Jules », « Aunt Rose » on
// « Le Château de ma mère »; the exe, 23 Nov 2026). They are French-worded
// now; a character's name stays as TMDB wrote it. The `marketing` portal's
// first category opens on « Black Harbor »; TMDB is answered here.

const FILM = {
    id: 93_101,
    title: 'Black Harbor',
    original_title: 'Black Harbor',
    release_date: '2026-01-01',
    overview: '',
    // TMDB's French answer keeps « Reality » in English.
    genres: [
        { id: 10_764, name: 'Reality' },
        { id: 18, name: 'Drama' },
    ],
    credits: {
        cast: [
            {
                id: 501,
                name: 'Philippe Caubère',
                character: 'Uncle Jules',
                profile_path: null,
                order: 0,
            },
            {
                id: 502,
                name: 'Nathalie Roussel',
                character: 'Self (voice)',
                profile_path: null,
                order: 1,
            },
            {
                id: 503,
                name: 'Julien Ciamaca',
                character: 'Marcel',
                profile_path: null,
                order: 2,
            },
        ],
        crew: [],
    },
    belongs_to_collection: null,
    recommendations: { results: [] },
};

async function routeTmdb(page: Page): Promise<void> {
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/search/movie')) {
            const query = (url.searchParams.get('query') ?? '').toLowerCase();
            return route.fulfill({
                json: {
                    page: 1,
                    total_pages: 1,
                    results: query === 'black harbor' ? [FILM] : [],
                },
            });
        }
        if (url.pathname.endsWith(`/movie/${FILM.id}`)) {
            return route.fulfill({ json: FILM });
        }
        // The provider's own `tmdb_id`: unknown, the title search decides.
        return route.fulfill({ status: 404, json: { status_code: 34 } });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
}

test('@electron @tmdb a French sheet words its genres and TMDB roles in French, the names kept', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await routeTmdb(page);
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await page.goBack();
        await expect(page).toHaveURL(/\/workspace\/xtreams\//);

        await page.getByTestId('bar-tab-movies').click();
        await expect(page).toHaveURL(/\/vod/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        const card = page
            .locator('.category-content-layout mat-card')
            .filter({ hasText: 'Black Harbor' })
            .first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.click();
        await expect(page.locator('.details__title')).toContainText(
            'Black Harbor',
            { timeout: 20_000 }
        );

        // TMDB's genres, French-worded: « Reality » no more.
        const genres = page
            .locator('app-meta-chip .meta-chip__list')
            .filter({ hasText: 'Drame' });
        await expect(genres).toHaveText('Téléréalité, Drame', {
            timeout: 20_000,
        });

        // TMDB's role words in French, the character's name as written —
        // read person by person: the provider's director may come first.
        const cast = page.getByTestId('detail-cast-crew');
        const roleOf = (name: string) =>
            cast
                .locator('.person')
                .filter({
                    has: page.locator('.person__name', { hasText: name }),
                })
                .locator('.person__role');
        await expect(roleOf('Philippe Caubère')).toHaveText('Oncle Jules', {
            timeout: 20_000,
        });
        await expect(roleOf('Nathalie Roussel')).toHaveText(
            'Dans son propre rôle (voix)'
        );
        await expect(roleOf('Julien Ciamaca')).toHaveText('Marcel');
        await cast.scrollIntoViewIfNeeded();
        await page.screenshot({
            path: test.info().outputPath('fiche-mots-francais.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
