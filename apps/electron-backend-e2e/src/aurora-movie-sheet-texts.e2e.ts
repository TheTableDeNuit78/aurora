import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';
import { openDownloads } from './workspace-bar.helpers';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// A film's sheet says what the old Aurora's said (4.3, 24 Nov 2026; Hugo,
// 20:23: « commence par la série 1 » ; notes/ecrans-ancien/fiche-film.md
// :378-379, :408-414, :437-446), in French, as Hugo sees the app (C33 A):
// - « Reprendre » tells where it resumes and how to start over — with an
//   embedded player, the player itself offers it (S1-5, C143 a, 25 Nov 2026);
//   with MPV or VLC, « ⋯ » › « Recommencer »;
// - « Film marqué comme vu » / « … non vu », where it said « Marqué comme vu »;
// - « Télécharger » ends in a toast, « Ajouté à la file de téléchargement »:
//   it said nothing, even when the film could not be queued;
// - a detail the provider did not send is the old dim line — its warning icon
//   and « Ton fournisseur n'a pas envoyé le détail de ce film… » —, not a
//   frosted card beside a « Métadonnées du portail indisponibles » chip; its
//   bubble says why and « Réessayer » asks again (S1-4, C139 a).
// ---------------------------------------------------------------------------

const toast = (page: Page, text: string) =>
    page.locator('mat-snack-bar-container', { hasText: text });

async function speakFrench(page: Page): Promise<void> {
    // The suite runs in English (e2e-english-ui.preload.cjs).
    await openSettings(page);
    await openSettingsSection(page, 'general');
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
}

/** Films › the first category › its first film, Black Harbor. */
async function openBlackHarbor(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(
        'Black Harbor',
        { timeout: 20_000 }
    );
}

/** « Reprendre »'s bubble, read on hover then put away. */
async function expectResumeBubble(page: Page, text: string): Promise<void> {
    const primary = page.locator('[data-testid="vod-primary-action"]');
    await expect(primary).toContainText('Reprendre', { timeout: 20_000 });
    await primary.hover();
    await expect(page.locator('.mat-mdc-tooltip-show')).toHaveText(text);
    await page.mouse.move(1, 1);
    await expect(page.locator('.mat-mdc-tooltip-show')).toHaveCount(0);
}

async function vodDownloads(page: Page) {
    return page.evaluate(async () =>
        ((await window.electron?.downloadsGetList?.()) ?? []).filter(
            (row) => row.contentType === 'vod'
        )
    );
}

test.describe('Aurora: a film’s sheet speaks as the old one', () => {
    test('« Reprendre » says where and how to start over; « vu » and « Télécharger » answer in a toast', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            // Black Harbor, left at 1 h 02 min 15 s of its two hours.
            await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const film = films.find((row) => row.title === 'Black Harbor');
                if (!film) throw new Error('No Black Harbor');
                await window.electron.dbSavePlaybackPosition(id, {
                    contentXtreamId: film.xtream_id,
                    contentType: 'vod',
                    positionSeconds: 3735,
                    durationSeconds: 7200,
                });
            }, playlistId);

            // This test's folder, chosen as a user would — never the
            // machine's Downloads (aurora-films-download.e2e.ts).
            const folder = join(dataDir, 'e2e-sheet-downloads');
            mkdirSync(folder, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, target) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [target] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, folder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-sheet-downloads'
            );

            await speakFrench(page);
            await openBlackHarbor(page);

            // « Reprendre », and its bubble: no player set is HTML5 (C316 b),
            // embedded — it offers the restart itself after the resume.
            await expectResumeBubble(
                page,
                'Reprend à 1 h 02 — le lecteur propose aussi de repartir du début'
            );

            // MPV, outside the app: the restart stays in « ⋯ ».
            await openSettings(page);
            await openSettingsSection(page, 'playback');
            await page.getByTestId('select-video-player').click();
            await page.getByTestId('mpv').click();
            await saveSettings(page);
            await openBlackHarbor(page);
            await expectResumeBubble(
                page,
                'Reprend à 1 h 02 — pour repartir du début : « ⋯ », puis « Recommencer »'
            );

            // « vu », then « non vu », the film named.
            const watched = page.locator('[data-testid="vod-watched-toggle"]');
            await watched.click();
            await expect(toast(page, 'Film marqué comme vu')).toBeVisible();
            await watched.click();
            await expect(toast(page, 'Film marqué comme non vu')).toBeVisible();

            // « Télécharger »: the film goes to the queue, once, and says so.
            expect(await vodDownloads(page)).toEqual([]);
            const download = page.locator('[data-testid="vod-download-start"]');
            await expect(download).toContainText('Télécharger');
            await download.click();
            await expect(
                toast(page, 'Ajouté à la file de téléchargement')
            ).toBeVisible({ timeout: 20_000 });
            await expect.poll(() => vodDownloads(page)).toHaveLength(1);
            await expect(download).toHaveCount(0);
            await expect(
                page.locator(
                    '[data-testid="vod-download-progress"], [data-testid="vod-download-done"]'
                )
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });

    test('a detail the provider did not send is the old dim line, with no chip', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const credentials = { username: 'emptyvod', password: 'emptyvod' };
        const vodFixture = await fetchXtreamVodFixture(request, credentials);
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                ...credentials,
                name: 'Xtream Empty Metadata',
            });
            await waitForXtreamWorkspaceReady(page);
            await speakFrench(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await clickGridListCardByTitle(page, movieTitle);
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await expect(page.locator('app-content-hero')).toContainText(
                movieTitle
            );

            const note = page.locator('[data-testid="xtream-vod-fallback"]');
            await expect(
                note.locator('[data-testid="xtream-vod-fallback-text"]')
            ).toHaveText(
                "Ton fournisseur n'a pas envoyé le détail de ce film : ce qui s'affiche vient de sa liste."
            );
            await expect(note).toHaveAttribute('role', 'status');
            await expect(
                page.locator('[data-testid="xtream-vod-fallback-status"]')
            ).toHaveCount(0);
            // The old `p.detailManquant.muted.small` (styles.css:4766-4772,
            // :4583-4602): a line in the credits' grey and shadow, not a
            // card — and where it stood, under the summary, before the
            // buttons (MovieDetailPage.tsx:473-496), 14px under the chips.
            const style = await note.evaluate((element) => {
                const own = getComputedStyle(element);
                const icon = element.querySelector('mat-icon');
                const block = element.closest('.details__credits');
                const above = block?.previousElementSibling;
                return {
                    display: own.display,
                    gap: own.columnGap,
                    fontSize: own.fontSize,
                    color: own.color,
                    shadow: own.textShadow,
                    border: own.borderTopWidth,
                    background: own.backgroundColor,
                    blur: own.backdropFilter,
                    icon: icon?.getAttribute('svgicon'),
                    iconWidth: icon ? getComputedStyle(icon).width : null,
                    beforeButtons: !!block?.nextElementSibling?.matches(
                        '.action-buttons, .details__progress'
                    ),
                    underAbove: above
                        ? Math.round(
                              element.getBoundingClientRect().top -
                                  above.getBoundingClientRect().bottom
                          )
                        : null,
                };
            });
            expect(style).toEqual({
                display: 'flex',
                gap: '8px',
                fontSize: '12px',
                color: 'rgb(182, 182, 196)',
                shadow: 'rgba(10, 10, 14, 0.7) 0px 1px 8px',
                border: '0px',
                background: 'rgba(0, 0, 0, 0)',
                blur: 'none',
                icon: 'warning',
                iconWidth: '14px',
                beforeButtons: true,
                underAbove: 14,
            });
            // C139 a: its reason in the bubble, « Réessayer » at its end — the
            // old `.btn.small` (styles.css:1709-1731) —, and a retry that
            // brings the same nothing leaves the line and the button as they
            // were (common.tsx:55-60).
            const retry = note.locator(
                '[data-testid="xtream-vod-fallback-retry"]'
            );
            await expect(retry).toHaveText('Réessayer');
            expect(
                await retry.evaluate((element) => {
                    const own = getComputedStyle(element);
                    return [own.padding, own.fontSize, own.borderRadius];
                })
            ).toEqual(['5px 9px', '13px', '9px']);
            // The browser's own bubble, as the old line's `title` — like the
            // sheet's resolution and subtitle chips.
            await expect(note).toHaveAttribute(
                'title',
                'La réponse de ton fournisseur ne contient aucune fiche pour ce film.'
            );
            await retry.click();
            await expect(retry).toBeEnabled();
            await expect(note).toBeVisible();
            // Still playable from the provider's list.
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toContainText('Lire');
        } finally {
            await closeElectronApp(app);
        }
    });

    // C139 a (Hugo, 25 Nov 2026 at 15:52): `tardif` answers a film's first
    // get_vod_info without a sheet, the next with its detail — « Réessayer »
    // asks again past the answer kept for the session (S1-3), the line
    // leaves and the sheet fills in place.
    test('« Réessayer » fetches a detail the provider sends late', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const credentials = { username: 'tardif', password: 'tardif' };
        const vodFixture = await fetchXtreamVodFixture(request, credentials);
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const film = vodFixture.items.find(
            (item) => getXtreamTitle(item) === movieTitle
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                ...credentials,
                name: 'Xtream Late Detail',
            });
            await waitForXtreamWorkspaceReady(page);
            await speakFrench(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await clickGridListCardByTitle(page, movieTitle);
            const note = page.locator('[data-testid="xtream-vod-fallback"]');
            await expect(note).toBeVisible({ timeout: 20_000 });

            await note
                .locator('[data-testid="xtream-vod-fallback-retry"]')
                .click();
            await expect(note).toHaveCount(0, { timeout: 20_000 });

            // The detail the provider now sends (its 3rd answer, the same
            // as its 2nd) is the one on the sheet.
            const answer = await request.get(
                `${xtreamMockServer}/player_api.php?username=tardif&password=tardif&action=get_vod_info&vod_id=${film?.stream_id}`
            );
            const description: string = (await answer.json()).info.description;
            expect(description.length).toBeGreaterThan(20);
            await expect(page.locator('app-content-hero')).toContainText(
                description.slice(0, 40)
            );
            await expect(page.locator('app-content-hero')).toContainText(
                movieTitle
            );
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toContainText('Lire');
        } finally {
            await closeElectronApp(app);
        }
    });
});
