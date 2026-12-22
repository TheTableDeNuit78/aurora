import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// 4-8 (C121 3, Hugo 24 Nov 2026: « C21 oui » to « Films et Séries ont déjà la
// marque de l'ancienne — la pastille verte « ✓ VU » en haut à gauche et
// l'image pâlie (C62 B). L'Accueil n'a rien. La même marque sur les cartes de
// l'Accueil ? »): a watched film's home poster shows Films' « ✓ VU » at its
// top left, in the corner « New » takes, and its image fades to 0.55.
// The account has no history row at all — a film finished, then the history
// cleared, keeps its position —: the mark is read from the positions of the
// accounts the posters show, never from the history alone.
// The `nouveau` account dates its 6 films these last hours (« New »).
// ---------------------------------------------------------------------------

const FILMS = 'dashboard-xtream-recently-added-rail';
const SERIES = 'dashboard-xtream-recent-series-rail';

/** The Xtream account the workspace route names. */
function playlistIdOf(url: string): string {
    const id = xtreamPlaylistIdFromUrl(url);
    if (!id) throw new Error('Xtream playlist route is missing');
    return id;
}

/** Where `inner` sits in `outer`, in px from its top left corner. */
async function offsetIn(
    outer: Locator,
    inner: Locator
): Promise<{ x: number; y: number }> {
    const [box, within] = await Promise.all([
        outer.boundingBox(),
        inner.boundingBox(),
    ]);
    if (!box || !within) throw new Error('No box to measure');
    return { x: within.x - box.x, y: within.y - box.y };
}

/**
 * (l), 23 Nov 2026: « NOUVEAU » on the home rows (Hugo's choice C46, 17 Nov
 * 2026: « juste écrit nouveau sur les nouveaux film et série »). The rows get
 * the catalog's `added` as an ISO date (`mapDbRecentlyAddedToItem` through
 * `normalizeStalkerDate`), which `isNewTitle` read as NaN: no mark ever
 * showed there, while Films had it (seen by window 5 in Hugo's exe). And, as
 * on Films (idée 22, C106 A), it leaves a title once its sheet is opened.
 * Returns the opened film's number.
 */
async function marksWhatTheProviderJustAdded(page: Page): Promise<number> {
    const cards = (rail: string) =>
        page.getByTestId(rail).getByTestId(`${rail}-card`);
    // Each card's mark, in the row's order; null where there is none.
    const marks = (rail: string) =>
        cards(rail).evaluateAll((all) =>
            all.map(
                (card) =>
                    card
                        .querySelector('[data-test-id="rail-card-new"]')
                        ?.textContent?.trim() ?? null
            )
        );
    const all = ['NEW', 'NEW', 'NEW', 'NEW', 'NEW', 'NEW'];
    await goToDashboard(page);

    // The suite runs in English (e2e-english-ui.preload.cjs).
    await expect(cards(FILMS)).toHaveCount(6, { timeout: 30_000 });
    await expect(cards(SERIES)).toHaveCount(6);
    await expect.poll(() => marks(FILMS)).toEqual(all);
    await expect.poll(() => marks(SERIES)).toEqual(all);
    // On the poster, where Films writes it.
    await expect(
        cards(FILMS)
            .first()
            .locator('.rail__art [data-test-id="rail-card-new"]')
    ).toBeVisible();
    await page.screenshot({
        path: test.info().outputPath('accueil-nouveau.png'),
    });

    // The second film's sheet opened from the row: its mark goes,
    // the others keep theirs, the series all keep theirs.
    await cards(FILMS).nth(1).getByTestId(`${FILMS}-card-link`).click();
    await expect(page).toHaveURL(/\/vod\/[^/?#]+\/\d+(?:[?#]|$)/);
    const opened = Number(/\/(\d+)(?:[?#]|$)/.exec(page.url())?.[1]);
    await goToDashboard(page);
    await expect(cards(FILMS)).toHaveCount(6, { timeout: 30_000 });
    await expect
        .poll(() => marks(FILMS))
        .toEqual(['NEW', null, 'NEW', 'NEW', 'NEW', 'NEW']);
    await expect.poll(() => marks(SERIES)).toEqual(all);
    return opened;
}

test.describe('Aurora home: « NOUVEAU » and « ✓ VU » on the posters', () => {
    test('marks the new films and series, drops the mark of an opened sheet, marks a finished film « VU », its image faded, with no history row, and leaves the others', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = () =>
            page.getByTestId(FILMS).getByTestId(`${FILMS}-card`);
        const card = (name: string) =>
            cards().filter({
                has: page.locator('.rail__card-title', { hasText: name }),
            });
        const seen = (name: string) => card(name).getByTestId('rail-card-seen');
        const imageOpacity = (name: string) =>
            card(name)
                .locator('.rail__art img')
                .first()
                .evaluate((el) => getComputedStyle(el).opacity);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'nouveau',
                password: 'nouveau',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = playlistIdOf(page.url());
            const opened = await marksWhatTheProviderJustAdded(page);

            // One film finished, one started — positions only, no history
            // row: the account is in no « Continue watching ». Two others
            // than the film just opened: its « New » is gone.
            const [finished, started] = await page.evaluate(
                async ({ id, opened }) => {
                    const films = await window.electron.dbGetContent(
                        id,
                        'movie'
                    );
                    const [a, b] = films.filter(
                        (film) => film.xtream_id !== opened
                    );
                    if (!a || !b) throw new Error('Two films are missing');
                    await window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: a.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 7150,
                        durationSeconds: 7200,
                    });
                    await window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: b.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 1200,
                        durationSeconds: 7200,
                    });
                    return [a.title, b.title];
                },
                { id: playlistId, opened }
            );

            // The page loaded anew: it has read no position yet.
            await reloadFromRenderer(app);
            await expectRendererReloadedOnRoute(
                page,
                /\/workspace\/dashboard$/
            );
            await goToDashboard(page);
            // The suite runs in English (e2e-english-ui.preload.cjs).
            await expect(cards()).toHaveCount(6, { timeout: 30_000 });
            await page.mouse.move(0, 0);
            // The finished film: « ✓ Watched » instead of « New », its image
            // faded, its hint.
            try {
                await expect(seen(finished)).toHaveCount(1, {
                    timeout: 20_000,
                });
                await expect.poll(() => imageOpacity(finished)).toBe('0.55');
            } finally {
                // After the verdict, whatever it says: the old code's « before »
                // (20 s on) as the new code's « after », with no fixed wait.
                await page.getByTestId(FILMS).screenshot({
                    path: test.info().outputPath('accueil-vu.png'),
                });
            }
            await expect(seen(finished)).toHaveText(/watched/i);
            await expect(seen(finished)).toHaveAttribute(
                'title',
                "You've watched this film"
            );
            await expect(
                card(finished).getByTestId('rail-card-new')
            ).toHaveCount(0);
            // Films' pill: green, top left, 6 px in (its 1 px edge kept).
            const pill = await offsetIn(
                card(finished).locator('.rail__art'),
                seen(finished)
            );
            expect(pill.x).toBeGreaterThanOrEqual(5);
            expect(pill.x).toBeLessThanOrEqual(8);
            expect(pill.y).toBeGreaterThanOrEqual(5);
            expect(pill.y).toBeLessThanOrEqual(8);
            expect(
                await seen(finished).evaluate(
                    (el) => getComputedStyle(el).backgroundColor
                )
            ).not.toBe('rgba(0, 0, 0, 0.72)');

            // The started film, and the others: their « New », their image.
            await expect(seen(started)).toHaveCount(0);
            await expect(
                card(started).getByTestId('rail-card-new')
            ).toHaveCount(1);
            await expect.poll(() => imageOpacity(started)).toBe('1');
            await expect(cards().getByTestId('rail-card-seen')).toHaveCount(1);
        } finally {
            await closeElectronApp(app);
        }
    });
});
