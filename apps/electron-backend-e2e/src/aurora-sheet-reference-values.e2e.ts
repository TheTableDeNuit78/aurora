import type { APIRequestContext, Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';
import { waitForSheetHeadSettled } from './support/sheet-head';

// S2-16, I4 (the plan validated on 24 Nov 2026, choix-et-taches-1808.md:18:
// « chaque valeur de la référence devient un e2e, écran par écran »): the
// values of the old sheets (notes/ecrans-ancien/fiche-film.md,
// fiche-serie.md) that no e2e read yet, found by
// notes/fenetre-5-travail/s2-16/i4-couverture.cjs. The others are read by the
// sheets' own e2e (aurora-movie-sheet-look, aurora-series-sheet-look,
// aurora-sheet-more-menu-look, aurora-sheet-rail-and-press…); « Supprimer du
// disque » in red by aurora-sheet-disk-actions.

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

/** The catalog title without its « FR - » tag nor a closing year. */
function bare(name: string): string {
    return name
        .replace(/^[A-Z]{2,3}\s*[-|]\s*/, '')
        .replace(/\s*\(\d{4}\)\s*$/, '')
        .trim();
}

/** A title's words, lower case, without punctuation. */
function words(title: string): string {
    return title
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** The film's release day as the provider's `get_vod_info` gives it. */
async function providerDay(
    request: APIRequestContext,
    credentials: { username: string; password: string },
    streamId: number
): Promise<string> {
    const response = await request.get(
        `${xtreamMockServer}/player_api.php?username=${credentials.username}&password=${credentials.password}&action=get_vod_info&vod_id=${streamId}`
    );
    expect(response.ok()).toBe(true);
    const body = (await response.json()) as {
        info?: { releasedate?: string };
    };
    const day = `${body.info?.releasedate ?? ''}`;
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    return day;
}

/**
 * TMDB finds `open`, released on `day` — the provider's own: the sheet's
 * matcher compares the years even when the search sends none, and turns
 * away a film without one (tmdb-matcher.ts:338-363) —, and recommends
 * `other`; nothing else is known. Returns what the app asked TMDB, to say
 * it when the sheet finds nothing.
 */
async function routeTmdb(
    page: Page,
    open: string,
    day: string,
    other: string
): Promise<string[]> {
    const asked: string[] = [];
    const film = () => ({
        id: 94_001,
        title: open,
        original_title: open,
        release_date: day,
        overview: '',
        genres: [],
        credits: { cast: [], crew: [] },
        belongs_to_collection: null,
        recommendations: {
            results: [{ id: 94_002, title: other, release_date: '' }],
        },
    });
    await page.route('https://api.themoviedb.org/**', (route) => {
        const url = new URL(route.request().url());
        url.searchParams.delete('api_key');
        asked.push(`${url.pathname}${url.search}`);
        if (url.pathname.endsWith('/search/movie')) {
            // The app sends the title without its punctuation (« Karma
            // Chameleon universe modi »), and TMDB matches it so.
            const found =
                words(url.searchParams.get('query') ?? '') === words(open);
            return route.fulfill({
                json: {
                    page: 1,
                    total_pages: 1,
                    results: found ? [film()] : [],
                },
            });
        }
        if (url.pathname.endsWith('/movie/94001')) {
            return route.fulfill({ json: film() });
        }
        return route.fulfill({ status: 404, json: { status_code: 34 } });
    });
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ status: 404, body: '' })
    );
    return asked;
}

// fiche-film.md:188-191 — the language on a « Titres similaires » poster:
// bottom right, 6 px from the edges, 3 px 6 px, radius 4 px,
// rgba(12,12,16,.78), an inset 1 px ring rgba(255,255,255,.16), white, 11 px,
// weight 800, letter-spacing .04em, line-height 1.
test('@electron @aurora frames the language of a similar title like the old sheet', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    // « langues »: one film in three « FR - », the others « DE - ».
    const credentials = { username: 'langues', password: 'langues' };
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const french = catalog.items.filter((item) =>
        getXtreamTitle(item).startsWith('FR - ')
    );
    expect(french.length).toBeGreaterThanOrEqual(2);
    const openName = getXtreamTitle(french[0]);
    const otherName = getXtreamTitle(french[1]);
    const day = await providerDay(
        request,
        credentials,
        Number(french[0].stream_id)
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        const asked = await routeTmdb(
            page,
            bare(openName),
            day,
            bare(otherName)
        );
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);

        await page.getByTestId('bar-tab-movies').click();
        await expect(page).toHaveURL(/\/vod/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        const card = page
            .locator('.category-content-layout mat-card')
            .filter({ hasText: bare(openName) })
            .first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.click();
        await expect(page.locator('.details__title')).toContainText(
            bare(openName),
            { timeout: 20_000 }
        );

        const similar = page
            .getByTestId('tmdb-similar')
            .locator('.similar-card')
            .filter({ hasText: bare(otherName) });
        // What TMDB was asked is read once the wait failed, not before it.
        try {
            await expect(similar).toHaveCount(1, { timeout: 20_000 });
        } catch (error) {
            throw new Error(
                `${(error as Error).message}\nTMDB asked for: ${asked.join(' | ') || 'nothing'}`,
                { cause: error }
            );
        }
        const tag = similar.locator('.similar-card__language');
        await expect(tag).toBeVisible();
        await expect(tag).toHaveText(/\S/);
        await expect(tag).toHaveCSS(
            'background-color',
            'rgba(12, 12, 16, 0.78)'
        );
        await expect(tag).toHaveCSS(
            'box-shadow',
            'rgba(255, 255, 255, 0.16) 0px 0px 0px 1px inset'
        );
        await expect(tag).toHaveCSS('color', 'rgb(255, 255, 255)');
        await expect(tag).toHaveCSS('font-size', '11px');
        // 700 since C444 a (the theme's face stops at 700: same drawing).
        await expect(tag).toHaveCSS('font-weight', '700');
        await expect(tag).toHaveCSS('letter-spacing', '0.44px');
        await expect(tag).toHaveCSS('line-height', '11px');
        await expect(tag).toHaveCSS('border-radius', '4px');
        await expect(tag).toHaveCSS('padding', '3px 6px');
        // 6 px from the poster's right and bottom edges.
        const poster = await box(tag.locator('xpath=..'));
        const frame = await box(tag);
        expect(
            Math.abs(poster.x + poster.width - (frame.x + frame.width) - 6)
        ).toBeLessThanOrEqual(1);
        expect(
            Math.abs(poster.y + poster.height - (frame.y + frame.height) - 6)
        ).toBeLessThanOrEqual(1);
        // The head glides when TMDB's details land (C145 d3): the picture
        // waits for it to rest.
        await waitForSheetHeadSettled(page);
        await page.screenshot({
            path: test.info().outputPath('similaire-langue.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});

type SeriesInfo = {
    episodes?: Record<string, Array<{ id?: string | number }>>;
};

async function firstEpisodeId(
    request: APIRequestContext,
    seriesId: number
): Promise<number> {
    const response = await request.get(
        `${xtreamMockServer}/player_api.php?username=marketing&password=marketing&action=get_series_info&series_id=${seriesId}`
    );
    expect(response.ok()).toBe(true);
    const info = (await response.json()) as SeriesInfo;
    const id = Number(info.episodes?.['1']?.[0]?.id);
    expect(Number.isFinite(id) && id > 0).toBe(true);
    return id;
}

// fiche-serie.md:384-386 — `.epBarre`, the started episode's bar on its
// still: at the bottom, the whole width, 4 px high, no radius, the track
// rgba(255,255,255,.18), the part seen in `--etat-cours` #4ea8f5, no radius.
test('@electron @aurora draws a started episode’s bar like the old sheet', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const credentials = { username: 'marketing', password: 'marketing' };
    const series = await fetchXtreamSeriesFixture(request, credentials);
    const skyline = series.items.find(
        (item) => getXtreamTitle(item) === 'Skyline Sentinels'
    );
    if (!skyline) throw new Error('Expected « Skyline Sentinels »');
    const seriesId = Number(skyline.series_id);
    const episodeId = await firstEpisodeId(request, seriesId);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);
        const playlistId = new URL(page.url()).pathname.match(
            /xtreams\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('Expected the account in the URL');
        // 30 of 100 seconds: started, not seen.
        await page.evaluate(
            async ({ id, episode, show }) => {
                if (!window.electron)
                    throw new Error('Expected the playback-position bridge');
                await window.electron.dbSavePlaybackPosition(id, {
                    contentType: 'episode',
                    contentXtreamId: episode,
                    seriesXtreamId: show,
                    seasonNumber: 1,
                    episodeNumber: 1,
                    positionSeconds: 30,
                    durationSeconds: 100,
                });
            },
            { id: playlistId, episode: episodeId, show: seriesId }
        );

        await page.getByTestId('bar-tab-series').click();
        await expect(page).toHaveURL(/\/series/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        const card = page
            .locator('.category-content-layout mat-card')
            .filter({ hasText: 'Skyline Sentinels' })
            .first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.click();
        await expect(page.locator('.details__title')).toContainText(
            'Skyline Sentinels',
            { timeout: 20_000 }
        );
        await waitForSheetHeadSettled(page);

        const bar = page.locator('.episode-item__progress');
        await expect(bar).toHaveCount(1, { timeout: 20_000 });
        const thumb = page.locator('.episode-item__thumb').filter({ has: bar });
        await thumb.evaluate((element) =>
            element.scrollIntoView({ block: 'center' })
        );
        const fill = bar.locator('i');
        await expect(bar).toHaveCSS('height', '4px');
        await expect(bar).toHaveCSS(
            'background-color',
            'rgba(255, 255, 255, 0.18)'
        );
        await expect(bar).toHaveCSS('border-radius', '0px');
        await expect(fill).toHaveCSS('background-color', 'rgb(78, 168, 245)');
        await expect(fill).toHaveCSS('border-radius', '0px');
        // At the still's foot, its whole width; 30 % of it seen.
        const still = await box(thumb);
        const track = await box(bar);
        const seen = await box(fill);
        expect(Math.abs(track.width - still.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(track.x - still.x)).toBeLessThanOrEqual(1);
        expect(
            Math.abs(track.y + track.height - (still.y + still.height))
        ).toBeLessThanOrEqual(1);
        expect(Math.abs(seen.width - track.width * 0.3)).toBeLessThanOrEqual(1);
        await page.screenshot({
            path: test.info().outputPath('episode-barre.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
