import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    contentCardByTitle,
    expect,
    goToDashboard,
    launchElectronApp,
    openGlobalFavorites,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// C142 a (Hugo, 25 Nov 2026 at 15:52: « je veux tout les films/series
// français visible sans rien louper » ; 16:15: « je ne veux pas cacher un film
// en fr » ; 16:22: « C142A »). "Show French content only" hides a category for
// its language; some of its titles are heard in French all the same. Once an
// account is imported, the app reads their sheets in the background, one at a
// time, and gathers those whose sound is French under « Aussi en français »,
// first in Films and in Séries, found by the search too — the others stay
// hidden. The `ecoute` account hides « VOD - DOCUMENTAIRE [NL] » and « SERIES
// - KRIMI [DE] »; half of their titles' sheets name one `fre` track.
// ---------------------------------------------------------------------------

const ALSO_IN_FRENCH = 'Aussi en français';
const kinds = [
    {
        section: 'Movies',
        segment: 'vod',
        db: 'movies',
        id: '2000000001',
        hiddenCategory: 'VOD - DOCUMENTAIRE [NL]',
        french: ['Les Fantômes du Polder', 'La Maison Synthétique'],
        other: ['De Synthetische Stad', 'Synthetische Dijken'],
    },
    {
        section: 'Series',
        segment: 'series',
        db: 'series',
        id: '2000000002',
        hiddenCategory: 'SERIES - KRIMI [DE]',
        french: ['La Brigade Synthétique', 'Les Nuits Synthétiques'],
        other: ['Synthetischer Tatort', 'Synthetische Wache'],
    },
] as const;

/** The column's categories, in order: their stored id and their name. */
function columnCategories(page: Page): Promise<{ id: string; name: string }[]> {
    return page.evaluate(() =>
        [
            ...document.querySelectorAll<HTMLElement>(
                'app-workspace-context-panel .category-item[data-category-id]'
            ),
        ].map((item) => ({
            id: item.getAttribute('data-category-id') ?? '',
            name:
                item.getAttribute('title') ??
                item.querySelector('.nav-item-label')?.textContent?.trim() ??
                '',
        }))
    );
}

test.describe('Aurora: titles heard in French come back under « Aussi en français »', () => {
    test('listens to the hidden categories once imported, and shows their French titles first, at once, in Films, Séries and the search', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            env: { AURORA_FRENCH_AUDIO_START_MS: '0' },
        });
        const page = app.mainWindow;
        const cards = page.locator('app-grid-list mat-card');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'ecoute',
                password: 'ecoute',
            });
            await waitForXtreamWorkspaceReady(page);
            const ready = Date.now();
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            // Films, opened before the listening (10 s after the import):
            // the category comes in on its own, without leaving the page.
            const films = kinds[0];
            await openWorkspaceSection(page, films.section);
            await expect(page).toHaveURL(new RegExp(`/${films.segment}`), {
                timeout: 30_000,
            });
            const firstLook = await columnCategories(page);
            const lookedEarly = Date.now() - ready < 8_000;
            if (lookedEarly) {
                expect(
                    firstLook.map((category) => category.name)
                ).not.toContain(ALSO_IN_FRENCH);
            } else {
                test.info().annotations.push({
                    type: 'not proven',
                    description: `Films opened ${Date.now() - ready} ms after the import: the refresh without leaving the page was not seen this run.`,
                });
            }
            await expect
                .poll(async () => (await columnCategories(page))[0]?.id, {
                    timeout: 90_000,
                    intervals: [500],
                })
                .toBe(films.id);

            for (const kind of kinds) {
                if (kind !== films) {
                    await openWorkspaceSection(page, kind.section);
                    await expect(page).toHaveURL(
                        new RegExp(`/${kind.segment}`),
                        { timeout: 30_000 }
                    );
                    await expect
                        .poll(
                            async () => (await columnCategories(page))[0]?.id,
                            {
                                timeout: 30_000,
                                intervals: [500],
                            }
                        )
                        .toBe(kind.id);
                }
                const column = await columnCategories(page);
                expect(column[0]).toEqual({
                    id: kind.id,
                    name: ALSO_IN_FRENCH,
                });
                // The hidden category itself stays hidden.
                expect(column.map((category) => category.name)).not.toContain(
                    kind.hiddenCategory
                );
                // The stored categories say the same, first.
                const stored = await page.evaluate(
                    async ({ id, type }) =>
                        (
                            (await window.electron.dbGetCategories(
                                id,
                                type
                            )) as {
                                id: number;
                                name: string;
                            }[]
                        ).map((row) => row.name),
                    { id: playlistId, type: kind.db }
                );
                expect(stored[0]).toBe(ALSO_IN_FRENCH);
                expect(stored).not.toContain(kind.hiddenCategory);

                await page
                    .locator(
                        `app-workspace-context-panel .category-item[data-category-id="${kind.id}"]`
                    )
                    .click();
                await expect(page).toHaveURL(
                    new RegExp(`/${kind.segment}/${kind.id}$`),
                    { timeout: 30_000 }
                );
                await expect(cards).toHaveCount(2, { timeout: 30_000 });
                for (const name of kind.french) {
                    const card = cards.filter({ hasText: name });
                    await expect(card).toHaveCount(1);
                    // Hugo, 20 Dec 2026 at 01:55 (« changer l'étiquette en
                    // français »): it was « NL » or « DE », the provider's.
                    await expect(
                        card.getByTestId('grid-card-language')
                    ).toHaveText('FR');
                }
                for (const name of kind.other) {
                    await expect(cards.filter({ hasText: name })).toHaveCount(
                        0
                    );
                }
            }

            // The account's search finds the French titles of the hidden
            // categories, and none of the others: seven of their eight names
            // hold « Synth », three of them French. (The search across every
            // account left the app, its bridge with it: R3, C215 a.)
            const found = await page.evaluate(async (id) => {
                const heard = (rows: { title: string }[]) =>
                    rows
                        .map((row) => row.title)
                        .filter((title) => /^(NL|DE) - /.test(title))
                        .sort();
                return {
                    account: heard(
                        await window.electron.dbSearchContent(
                            id,
                            'Synth',
                            ['movie', 'series'],
                            true
                        )
                    ),
                    globalSearchBridge: typeof (
                        window.electron as unknown as Record<string, unknown>
                    )['dbGlobalSearch'],
                };
            }, playlistId);
            const expected = [
                'DE - La Brigade Synthétique',
                'DE - Les Nuits Synthétiques',
                'NL - La Maison Synthétique',
            ];
            expect(found).toEqual({
                account: expected,
                globalSearchBridge: 'undefined',
            });

            // What he picks himself follows the catalog (S1-6, 26 Nov 2026):
            // a film heard in French, started and saved, stays in
            // « Reprendre », the home favorites and the favorites page,
            // though its title says « NL - ». A German one he saved stays
            // hidden there: french-content-only.e2e.ts.
            const heardFilm = 'La Maison Synthétique';
            await page.evaluate(
                async ({ id, name }) => {
                    const films = await window.electron.dbGetContent(
                        id,
                        'movie'
                    );
                    const film = films.find((row) => row.title.endsWith(name));
                    if (!film) throw new Error(`No film ${name}`);
                    await window.electron.dbAddRecentItem(film.id, id);
                    await window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: film.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 1200,
                        durationSeconds: 7200,
                    });
                    await window.electron.dbAddFavorite(film.id, id);
                },
                { id: playlistId, name: heardFilm }
            );
            await goToDashboard(page);
            await expect(
                page
                    .getByTestId('dashboard-continue-watching-rail-card')
                    .filter({ hasText: heardFilm })
            ).toBeVisible({ timeout: 20_000 });
            await expect(
                page
                    .getByTestId('dashboard-favorite-vod-rail-card')
                    .filter({ hasText: heardFilm })
            ).toBeVisible();
            await openGlobalFavorites(page);
            await expect(
                contentCardByTitle(page, heardFilm).first()
            ).toBeVisible({ timeout: 20_000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});
