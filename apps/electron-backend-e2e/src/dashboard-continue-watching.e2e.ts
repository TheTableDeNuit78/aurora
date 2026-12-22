import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    clickFirstGridListCard,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    expectVisibleContentCardTitle,
    goToDashboard,
    launchElectronApp,
    openGlobalRecent,
    openSources,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    fetchXtreamLiveFixture,
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { reloadFromMainProcess } from './renderer-reload.support';

// ---------------------------------------------------------------------------
// Continue Watching lists only unfinished titles
//
// A title counts as watched once its saved position reaches 90% of the
// runtime (PORTAL_WATCHED_PROGRESS_PERCENT), so a movie stopped during its end
// credits leaves the dashboard's Continue Watching rail, as does one the user
// marks watched from the card menu. Both stay in the watch history. The
// positions are written through the real SQLite bridge: the clip the tests
// stream lasts seconds, far from any real runtime.
// ---------------------------------------------------------------------------

const RAIL = 'dashboard-continue-watching-rail';

type MoviePick = { title: string; playlistId: string; vodId: number };

async function playMovieAt(page: Page, index: number): Promise<MoviePick> {
    const card = page.locator('.category-content-layout mat-card').nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    let title = '';
    await expect(async () => {
        title = ((await card.locator('.title').textContent()) ?? '').trim();
        expect(title.length).toBeGreaterThan(0);
    }).toPass({ timeout: 10_000 });
    await card.click();
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/);
    const [, playlistId, vodId] =
        new URL(page.url()).pathname.match(
            /\/workspace\/xtreams\/([^/]+)\/vod\/[^/]+\/([^/]+)$/
        ) ?? [];

    // Recorded as recently viewed once it has really played.
    await startAndConfirmPlayback(page, async () => {
        const playButton = page.locator('button.play-btn').first();
        await expect(playButton).toBeVisible({ timeout: 20_000 });
        await playButton.click();
    });
    // S2-3b: the header's Back steps back one level, as Escape — the playing
    // sheet closes its player first, then a second Back leaves for the grid.
    const backButton = page.getByTestId('workspace-header-back');
    await expect(backButton).toBeVisible({ timeout: 20_000 });
    await backButton.click();
    await expect(page.locator('app-web-player-view')).toHaveCount(0, {
        timeout: 20_000,
    });
    await backButton.click();
    await expect(page.locator('.category-content-layout')).toBeVisible({
        timeout: 20_000,
    });
    return { title, playlistId, vodId: Number(vodId) };
}

async function saveMoviePosition(
    page: Page,
    movie: MoviePick,
    positionSeconds: number,
    durationSeconds: number
): Promise<void> {
    await page.evaluate(
        ({ playlistId, data }) =>
            window.electron.dbSavePlaybackPosition(playlistId, data),
        {
            playlistId: movie.playlistId,
            data: {
                contentXtreamId: movie.vodId,
                contentType: 'vod' as const,
                positionSeconds,
                durationSeconds,
            },
        }
    );
}

function railCard(page: Page, title: string) {
    return page
        .locator(`[data-test-id="${RAIL}-card"]`)
        .filter({ hasText: title });
}

/** The ids of a mock series' season 1 episodes, in episode order. */
async function fetchSeasonOneEpisodeIds(
    request: APIRequestContext,
    seriesId: number
): Promise<number[]> {
    const params = new URLSearchParams({
        action: 'get_series_info',
        username: defaultXtreamUsername,
        password: defaultXtreamPassword,
        series_id: String(seriesId),
    });
    const response = await request.get(
        `${xtreamMockServer}/player_api.php?${params}`
    );
    expect(response.ok()).toBeTruthy();
    const info = (await response.json()) as {
        episodes?: Record<string, { id: string; episode_num: number }[]>;
    };
    return [...(info.episodes?.['1'] ?? [])]
        .sort((a, b) => a.episode_num - b.episode_num)
        .map((episode) => Number(episode.id));
}

/**
 * The film second a playing element shows, 0 before it has a frame. A film
 * the PC relays (its sound, or no sound the element can play — 3R-FILM-
 * SANS-SON-UN-DEPART: here the mock's file, which ffmpeg reads, is not the
 * silent clip the page gets) restarts at each jump at `?start=<second>`,
 * where the element counts from 0 again (audio-relay-args.ts).
 */
function playedFilmSecond(media: HTMLMediaElement): number {
    if (media.paused || media.readyState < 2) return 0;
    const start = /[?&]start=([\d.]+)/.exec(media.currentSrc)?.[1];
    return Number(start ?? 0) + media.currentTime;
}

/**
 * Hugo's gesture (19 Nov 2026 at 14:29, TESTS.md, the first Home case):
 * watch a moment, skip far ahead, close at once. Runs `start`, lets the new
 * media element play under a second, then skips as he does — → on the
 * player, 5 s each, until `target` —, never by writing the element's clock:
 * a relayed film's stream cannot seek (3R-E2E-FILM-SAUTE-FERME: the clip
 * written to 15 s fell back to 0, and 0 was saved). Returns where it was
 * when it skipped, so the test can prove it stayed under the two seconds
 * after which the app records a title anyway, and the stream it played
 * then. `waitForNewPlace: false` comes back right after the keys, before
 * the new place has played (3R-SAUT-RELAIS-FERME-AUSSITOT).
 */
async function startThenSkipAhead(
    page: Page,
    start: () => Promise<void>,
    { target = 15, waitForNewPlace = true } = {}
): Promise<{ watched: number; src: string }> {
    await page.evaluate(() =>
        document
            .querySelectorAll('video, audio')
            .forEach((media) => media.setAttribute('data-e2e-previous', ''))
    );
    await start();
    const media = page.locator('video:not([data-e2e-previous])').first();
    // Over the player before it has played the moment: → right after it.
    await media.hover({ timeout: 45_000 });
    await expect
        .poll(() => media.evaluate(playedFilmSecond), {
            timeout: 45_000,
            intervals: [20],
        })
        .toBeGreaterThanOrEqual(0.8);
    const before = await media.evaluate(playedFilmSecond);
    const src = await media.evaluate(
        (element: HTMLMediaElement) => element.currentSrc
    );
    for (let second = before; second < target; second += 5) {
        await page.keyboard.press('ArrowRight');
    }
    if (!waitForNewPlace) return { watched: before, src };
    // Back once the new place has played a frame — a `timeupdate` there, the
    // one the app hears it by —, as the eye sees it before the viewer closes.
    await media.evaluate(
        (element: HTMLMediaElement, seconds) =>
            new Promise<void>((resolve, reject) => {
                const heard = () => {
                    const start = /[?&]start=([\d.]+)/.exec(
                        element.currentSrc
                    )?.[1];
                    if (Number(start ?? 0) + element.currentTime < seconds)
                        return;
                    element.removeEventListener('timeupdate', heard);
                    resolve();
                };
                element.addEventListener('timeupdate', heard);
                setTimeout(
                    () => reject(new Error('the skip never played')),
                    15_000
                );
            }),
        target
    );
    return { watched: before, src };
}

async function savedPositionSeconds(
    page: Page,
    playlistId: string,
    contentType: 'vod' | 'episode'
): Promise<number> {
    return page.evaluate(
        async ({ id, type }) =>
            (await window.electron.dbGetAllPlaybackPositions(id)).find(
                (row) => row.contentType === type
            )?.positionSeconds ?? 0,
        { id: playlistId, type: contentType }
    );
}

async function closePlayer(page: Page): Promise<void> {
    const backButton = page.getByTestId('workspace-header-back');
    await expect(backButton).toBeVisible({ timeout: 20_000 });
    await backButton.click();
    await expect(page.locator('app-web-player-view')).toHaveCount(0, {
        timeout: 20_000,
    });
}

async function playFirstEpisode(page: Page): Promise<void> {
    const seasonCard = page.locator('.season-card').first();
    const episodeCard = page
        .locator('.episode-card, .episode-list-item')
        .first();
    await expect
        .poll(
            async () =>
                (await seasonCard.count()) + (await episodeCard.count()),
            { timeout: 20_000 }
        )
        .toBeGreaterThan(0);
    if ((await seasonCard.count()) > 0) {
        await seasonCard.click();
    }
    await episodeCard.click();
}

test.describe('Dashboard Continue Watching', () => {
    for (const action of ['detail', 'resume'] as const) {
        test(`@dashboard @xtream @electron keeps series identity on ${action} when an unrelated episode ID collides`, async ({
            dataDir,
            request,
        }) => {
            test.setTimeout(180_000);
            await resetMockServers(request, ['xtream']);
            const fixture = await fetchXtreamSeriesFixture(request, {
                username: defaultXtreamUsername,
                password: defaultXtreamPassword,
            });
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            await routePlayableStreams(page);
            try {
                await addXtreamPortal(page, { name: 'Series Identity Source' });
                await waitForXtreamWorkspaceReady(page);
                await page
                    .getByRole('link', { name: 'Series', exact: true })
                    .click();
                await clickCategoryByNameExact(page, fixture.categoryName);
                const title = await clickFirstGridListCard(page);
                await page.waitForURL(
                    /\/workspace\/xtreams\/[^/]+\/series\/[^/]+\/[^/]+$/
                );
                const [, playlistId, seriesId] =
                    new URL(page.url()).pathname.match(
                        /\/workspace\/xtreams\/([^/]+)\/series\/[^/]+\/([^/]+)$/
                    ) ?? [];
                expect(playlistId).toBeTruthy();
                expect(Number(seriesId)).toBeGreaterThan(0);
                await startAndConfirmPlayback(page, () =>
                    playFirstEpisode(page)
                );
                await expect
                    .poll(() =>
                        page.evaluate(
                            async (id) =>
                                (
                                    await window.electron.dbGetAllPlaybackPositions(
                                        id
                                    )
                                ).some((row) => row.contentType === 'episode'),
                            playlistId
                        )
                    )
                    .toBe(true);
                const played = await page.evaluate(
                    async (id) =>
                        (
                            await window.electron.dbGetAllPlaybackPositions(id)
                        ).find((row) => row.contentType === 'episode'),
                    playlistId
                );
                if (!played) throw new Error('Expected a saved episode');
                expect(played.seriesXtreamId).toBe(Number(seriesId));
                expect(played.contentXtreamId).not.toBe(Number(seriesId));
                await page.getByTestId('workspace-header-back').click();
                await expect(page.locator('app-web-player-view')).toHaveCount(
                    0
                );

                const foreignSeries = fixture.items.find(
                    (item) => Number(item.series_id) !== Number(seriesId)
                );
                if (!foreignSeries) throw new Error('Expected another series');
                // Real persisted rows: the foreign episode is newer, or wins
                // the same-second tie by episode order on the broken lookup.
                await page.evaluate(
                    async ({ id, own, foreignId, seriesId }) => {
                        await window.electron.dbSavePlaybackPosition(id, {
                            ...own,
                            positionSeconds: 5,
                            durationSeconds: 1200,
                        });
                        await window.electron.dbSavePlaybackPosition(id, {
                            contentType: 'episode',
                            contentXtreamId: seriesId,
                            seriesXtreamId: foreignId,
                            seasonNumber: 9,
                            episodeNumber: 9,
                            positionSeconds: 240,
                            durationSeconds: 1200,
                        });
                    },
                    {
                        id: playlistId,
                        own: played,
                        foreignId: Number(foreignSeries.series_id),
                        seriesId: Number(seriesId),
                    }
                );

                await goToDashboard(page);
                const card = railCard(page, title);
                await expect(card).toHaveCount(1, { timeout: 20_000 });
                if (action === 'detail') {
                    await card.click();
                } else {
                    await card
                        .locator(`[data-test-id="${RAIL}-card-actions"]`)
                        .click();
                    await page
                        .getByRole('menuitem', { name: /resume episode/i })
                        .click();
                }
                await expect
                    .poll(() =>
                        page.evaluate(
                            () =>
                                window.history.state?.openCollectionDetailItem
                                    ?.item?.xtreamId
                        )
                    )
                    .toBe(Number(seriesId));
                if (action === 'detail') {
                    await expect(
                        page.locator('app-serial-details')
                    ).toBeVisible();
                    await expect(
                        page.locator('app-web-player-view')
                    ).toHaveCount(0);
                } else {
                    await expect(
                        page.locator('.player-shell__episode-meta')
                    ).toContainText('S01E01', { timeout: 30_000 });
                }
            } finally {
                await closeElectronApp(app);
            }
        });
    }

    test('@dashboard @persistence @electron leaves finished movies off Continue Watching and keeps them in the history', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        });
        const app = await launchElectronApp(dataDir);
        await routePlayableStreams(app.mainWindow);

        try {
            await addXtreamPortal(app.mainWindow, {
                name: 'Continue Watching Source',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await app.mainWindow
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            const finished = await playMovieAt(app.mainWindow, 0);
            const halfway = await playMovieAt(app.mainWindow, 1);
            expect(halfway.title).not.toBe(finished.title);

            // Stopped while the end credits rolled: 61 s of 59 min left.
            await saveMoviePosition(app.mainWindow, finished, 3491, 3552);
            await saveMoviePosition(app.mainWindow, halfway, 2700, 5400);

            await goToDashboard(app.mainWindow);
            await expect(railCard(app.mainWindow, halfway.title)).toHaveCount(
                1,
                { timeout: 20_000 }
            );
            await expect(railCard(app.mainWindow, finished.title)).toHaveCount(
                0
            );

            await railCard(app.mainWindow, halfway.title)
                .locator(`[data-test-id="${RAIL}-card-actions"]`)
                .click();
            await app.mainWindow
                .getByRole('menuitem', { name: /mark as watched/i })
                .click();

            // Nothing unfinished is left, so the rail itself goes away.
            await expect(
                app.mainWindow.locator(`[data-test-id="${RAIL}"]`)
            ).toHaveCount(0, { timeout: 20_000 });
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(
                        async ({ playlistId, vodId }) =>
                            (
                                await window.electron.dbGetAllPlaybackPositions(
                                    playlistId
                                )
                            ).find(
                                (row) =>
                                    row.contentType === 'vod' &&
                                    row.contentXtreamId === vodId
                            ),
                        halfway
                    )
                )
                .toMatchObject({
                    positionSeconds: 5400,
                    durationSeconds: 5400,
                });

            // The page lists only movies here, so it shows no content toggle.
            await openGlobalRecent(app.mainWindow);
            await expectVisibleContentCardTitle(app.mainWindow, finished.title);
            await expectVisibleContentCardTitle(app.mainWindow, halfway.title);
        } finally {
            await closeElectronApp(app);
        }
    });

    // Hugo, 17 Nov 2026 at 21:31: « un bouton sup pour les films/series dans
    // reprendre soit pour tout ou pour chaque […] pareil pour direct » ; 21:34:
    // « NE jamais sup la progression ».
    test('@dashboard @persistence @electron removes one channel, then whole rows, and never a saved position', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const credentials = {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        };
        const liveFixture = await fetchXtreamLiveFixture(request, credentials);
        const vodFixture = await fetchXtreamVodFixture(request, credentials);
        const [firstChannel, secondChannel] = pickDistinctTitles(
            liveFixture.items,
            getXtreamTitle
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        const LIVE = 'dashboard-recent-live-rail';
        const liveCards = page.locator(`[data-test-id="${LIVE}-card"]`);
        const resumeCards = page.locator(`[data-test-id="${RAIL}-card"]`);

        try {
            await addXtreamPortal(page, { name: 'Remove From Rows Source' });
            await waitForXtreamWorkspaceReady(page);

            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, liveFixture.categoryName);
            for (const channel of [firstChannel, secondChannel]) {
                await startAndConfirmPlayback(page, () =>
                    channelItemByTitle(page, channel).first().click()
                );
            }

            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            const first = await playMovieAt(page, 0);
            const second = await playMovieAt(page, 1);
            await saveMoviePosition(page, first, 1200, 5400);
            await saveMoviePosition(page, second, 2700, 5400);

            await goToDashboard(page);
            await expect(liveCards).toHaveCount(2, { timeout: 20_000 });
            await expect(resumeCards).toHaveCount(2, { timeout: 20_000 });

            // One channel, from its ⋮.
            await liveCards
                .filter({ hasText: firstChannel })
                .locator(`[data-test-id="${LIVE}-card-actions"]`)
                .click();
            await page
                .getByRole('menuitem', { name: /remove from history/i })
                .click();
            await expect(liveCards).toHaveCount(1, { timeout: 20_000 });
            await expect(liveCards).toContainText(secondChannel);

            // The whole « En direct » row, once confirmed.
            await page.getByTestId(`${LIVE}-clear-all`).click();
            await page.getByTestId('confirm-dialog-confirm').click();
            await expect(page.locator(`[data-test-id="${LIVE}"]`)).toHaveCount(
                0,
                { timeout: 20_000 }
            );

            // Cancelling leaves « Reprendre » as it was.
            await page.getByTestId(`${RAIL}-clear-all`).click();
            await expect(
                page.getByTestId('confirm-dialog-confirm')
            ).toHaveCount(1);
            await page.keyboard.press('Escape');
            // Wait for the question to be gone, closing animation included.
            await expect(
                page.getByTestId('confirm-dialog-confirm')
            ).toHaveCount(0);
            await expect(resumeCards).toHaveCount(2);

            // C346 a (Hugo, 4 Dec 2026 at 02:54: « Instantané + Annuler »):
            // hidden at once, then « Annuler » gives both films back — kept
            // on disk, so a reload still shows them.
            await page.getByTestId(`${RAIL}-clear-all`).click();
            await page.getByTestId('confirm-dialog-confirm').click();
            await expect(page.locator(`[data-test-id="${RAIL}"]`)).toHaveCount(
                0,
                { timeout: 20_000 }
            );
            // Its own toast: the one of « En direct » it replaced may still be
            // closing (its animation).
            await page
                .locator('lib-dashboard-cleared-toast')
                .filter({ hasText: '2 titles in progress' })
                .getByTestId('dashboard-cleared-toast-undo')
                .click();
            await expect(resumeCards).toHaveCount(2, { timeout: 20_000 });
            await expect(
                page.locator('lib-dashboard-cleared-toast')
            ).toHaveCount(0);
            // A new document (the View › Reload of Electron), not the old one.
            await reloadFromMainProcess(app);
            await expect(page.locator('html[data-e2e-pre-reload]')).toHaveCount(
                0,
                { timeout: 20_000 }
            );
            await goToDashboard(page);
            await expect(resumeCards).toHaveCount(2, { timeout: 20_000 });

            // The whole « Reprendre » row, once confirmed.
            await page.getByTestId(`${RAIL}-clear-all`).click();
            await page.getByTestId('confirm-dialog-confirm').click();
            await expect(page.locator(`[data-test-id="${RAIL}"]`)).toHaveCount(
                0,
                { timeout: 20_000 }
            );
            // Its toast closed, « Annuler » is gone: hidden for good. The one of
            // « En direct » it replaced leaves first (its closing animation).
            const toasts = page.locator('lib-dashboard-cleared-toast');
            await expect(toasts).toHaveCount(1);
            await expect(toasts).toContainText('2 titles in progress');
            await page.getByTestId('dashboard-cleared-toast-close').click();
            await expect(toasts).toHaveCount(0);

            // C137 b (Hugo, 25 Nov 2026 at 15:52): « Vider » hid both rows
            // from the Home page only — the History keeps the channel and
            // both films; the ⋮'s « Remove from history » took its own out.
            await openGlobalRecent(page);
            const inHistory = (title: string) =>
                page
                    .locator('app-unified-history-days li.hist-row .hist-title')
                    .filter({
                        hasText: new RegExp(
                            `^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`
                        ),
                    });
            await expect(inHistory(secondChannel)).toHaveCount(1, {
                timeout: 20_000,
            });
            for (const movie of [first, second]) {
                await expect(inHistory(movie.title)).toHaveCount(1);
            }
            await expect(inHistory(firstChannel)).toHaveCount(0);
            await goToDashboard(page);
            await expect(page.locator(`[data-test-id="${LIVE}"]`)).toHaveCount(
                0
            );
            await expect(page.locator(`[data-test-id="${RAIL}"]`)).toHaveCount(
                0
            );

            // Every position is still saved, untouched.
            const positions = await page.evaluate(
                (playlistId) =>
                    window.electron.dbGetAllPlaybackPositions(playlistId),
                first.playlistId
            );
            for (const [movie, seconds] of [
                [first, 1200],
                [second, 2700],
            ] as const) {
                expect(
                    positions.find(
                        (row) =>
                            row.contentType === 'vod' &&
                            row.contentXtreamId === movie.vodId
                    )
                ).toMatchObject({
                    positionSeconds: seconds,
                    durationSeconds: 5400,
                });
            }

            // Opened again, the movie still offers to continue where it was.
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await page
                .locator('.category-content-layout mat-card')
                .filter({ hasText: second.title })
                .first()
                .click();
            await expect(page.locator('button.play-btn').first()).toContainText(
                /continue|reprendre/i,
                { timeout: 20_000 }
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@dashboard @xtream @electron keeps a series on Continue Watching with the episode after the one watched last', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const seriesFixture = await fetchXtreamSeriesFixture(request, {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        });
        const app = await launchElectronApp(dataDir);
        await routePlayableStreams(app.mainWindow);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page, { name: 'Continue Watching Series' });
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Series', exact: true })
                .click();
            await clickCategoryByNameExact(page, seriesFixture.categoryName);
            const seriesTitle = await clickFirstGridListCard(page);
            const playlistId = new URL(page.url()).pathname.match(
                /\/workspace\/xtreams\/([^/]+)\//
            )?.[1];
            expect(playlistId).toBeTruthy();
            await startAndConfirmPlayback(page, () => playFirstEpisode(page));

            const episodeRow = () =>
                page.evaluate(
                    async (id) =>
                        (
                            await window.electron.dbGetAllPlaybackPositions(id)
                        ).find((row) => row.contentType === 'episode') ?? null,
                    playlistId as string
                );
            await expect.poll(episodeRow).not.toBeNull();
            const played = await episodeRow();
            if (!played) {
                throw new Error('expected the played episode to be saved');
            }
            expect(played).toMatchObject({ seasonNumber: 1, episodeNumber: 1 });

            const backButton = page.getByTestId('workspace-header-back');
            await expect(backButton).toBeVisible({ timeout: 20_000 });
            await backButton.click();
            await expect(page.locator('app-web-player-view')).toHaveCount(0, {
                timeout: 20_000,
            });
            // Stopped during the end credits.
            await page.evaluate(
                ({ id, row }) =>
                    window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: row.contentXtreamId,
                        contentType: 'episode',
                        seriesXtreamId: row.seriesXtreamId,
                        seasonNumber: row.seasonNumber,
                        episodeNumber: row.episodeNumber,
                        positionSeconds: 3491,
                        durationSeconds: 3552,
                    }),
                { id: playlistId as string, row: played }
            );

            await goToDashboard(page);
            const card = railCard(page, seriesTitle);
            await expect(card).toHaveCount(1, { timeout: 20_000 });
            await expect(card).toContainText('S1·E2');

            await card.locator(`[data-test-id="${RAIL}-card-actions"]`).click();
            await page
                .getByRole('menuitem', { name: /resume episode/i })
                .click();
            await expect(
                page.locator('.player-shell__episode-meta')
            ).toContainText('S01E02', { timeout: 30_000 });

            // Skipping ahead: episode 3 is finished after episode 2 was
            // left. The series goes on after the episode watched last, not
            // back to the one left behind.
            await backButton.click();
            await expect(page.locator('app-web-player-view')).toHaveCount(0, {
                timeout: 20_000,
            });
            const seasonOne = await fetchSeasonOneEpisodeIds(
                request,
                Number(played.seriesXtreamId)
            );
            expect(seasonOne.length).toBeGreaterThanOrEqual(4);
            expect(seasonOne[0]).toBe(played.contentXtreamId);
            await page.evaluate(
                ({ id, row, episodeId }) =>
                    window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: episodeId,
                        contentType: 'episode',
                        seriesXtreamId: row.seriesXtreamId,
                        seasonNumber: 1,
                        episodeNumber: 3,
                        positionSeconds: 3491,
                        durationSeconds: 3552,
                    }),
                {
                    id: playlistId as string,
                    row: played,
                    episodeId: seasonOne[2],
                }
            );

            // Back from the player returned to the dashboard, which read the
            // positions before episode 3 was saved: open it anew.
            await openSources(page);
            await goToDashboard(page);
            await expect(card).toContainText('S1·E4', { timeout: 20_000 });
            await card.locator(`[data-test-id="${RAIL}-card-actions"]`).click();
            await page
                .getByRole('menuitem', { name: /resume episode/i })
                .click();
            await expect(
                page.locator('.player-shell__episode-meta')
            ).toContainText('S01E04', { timeout: 30_000 });
        } finally {
            await closeElectronApp(app);
        }
    });

    // Hugo, 19 Nov 2026 at 14:29 and 14:40: a film and an episode watched
    // about two seconds, skipped far ahead and closed — the episode's detail
    // page showed where he stopped, Home's « Reprendre » did not show it.
    test('@dashboard @xtream @electron lists a film and an episode skipped ahead and closed at once', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const credentials = {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        };
        const vodFixture = await fetchXtreamVodFixture(request, credentials);
        const seriesFixture = await fetchXtreamSeriesFixture(
            request,
            credentials
        );
        const app = await launchElectronApp(dataDir);
        await routePlayableStreams(app.mainWindow);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page, { name: 'Skipped Ahead Source' });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = new URL(page.url()).pathname.match(
                /\/workspace\/xtreams\/([^/]+)/
            )?.[1] as string;
            expect(playlistId).toBeTruthy();

            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            const movieCard = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(movieCard).toBeVisible({ timeout: 20_000 });
            const movieTitle = (
                (await movieCard.locator('.title').textContent()) ?? ''
            ).trim();
            expect(movieTitle.length).toBeGreaterThan(0);
            await movieCard.click();
            const movie = await startThenSkipAhead(page, async () => {
                const playButton = page.locator('button.play-btn').first();
                await expect(playButton).toBeVisible({ timeout: 20_000 });
                await playButton.click();
            });
            // Under the two seconds that record a title without the skip.
            expect(movie.watched).toBeLessThan(1.5);
            // Closed at once: closing writes where the skip landed.
            await closePlayer(page);
            await expect
                .poll(() => savedPositionSeconds(page, playlistId, 'vod'))
                .toBeGreaterThanOrEqual(14);

            await page
                .getByRole('link', { name: 'Series', exact: true })
                .click();
            await clickCategoryByNameExact(page, seriesFixture.categoryName);
            const seriesTitle = await clickFirstGridListCard(page);
            const episode = await startThenSkipAhead(page, () =>
                playFirstEpisode(page)
            );
            expect(episode.watched).toBeLessThan(1.5);
            await closePlayer(page);
            await expect
                .poll(() => savedPositionSeconds(page, playlistId, 'episode'))
                .toBeGreaterThanOrEqual(14);

            await goToDashboard(page);
            await expect(railCard(page, movieTitle)).toHaveCount(1, {
                timeout: 20_000,
            });
            const seriesCard = railCard(page, seriesTitle);
            await expect(seriesCard).toHaveCount(1, { timeout: 20_000 });
            await expect(seriesCard).toContainText('S1·E1');
        } finally {
            await closeElectronApp(app);
        }
    });

    // 3R-SAUT-RELAIS-FERME-AUSSITOT (the 4th window, 9 Dec 2026 at 00:23):
    // a relayed film — Hugo's AC-3 films all are — skipped by several → and
    // closed before the new place plays. Its stream restarts 400 ms after the
    // last key (AudioRelayStream.jump), the element at 0 meanwhile: the app,
    // which heard the time by `timeupdate` only, kept the first key's place.
    test('@dashboard @xtream @electron keeps a relayed film skipped ahead and closed before the new place plays', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        });
        const app = await launchElectronApp(dataDir);
        await routePlayableStreams(app.mainWindow);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page, { name: 'Relayed Skip Source' });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = new URL(page.url()).pathname.match(
                /\/workspace\/xtreams\/([^/]+)/
            )?.[1] as string;
            expect(playlistId).toBeTruthy();

            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            const movieCard = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(movieCard).toBeVisible({ timeout: 20_000 });
            await movieCard.click();
            const movie = await startThenSkipAhead(
                page,
                async () => {
                    const playButton = page.locator('button.play-btn').first();
                    await expect(playButton).toBeVisible({ timeout: 20_000 });
                    await playButton.click();
                },
                { waitForNewPlace: false }
            );
            // The PC relays it: the case at stake.
            expect(movie.src).toMatch(/\/audio-relay\//);
            expect(movie.watched).toBeLessThan(1.5);
            await closePlayer(page);
            await expect
                .poll(() => savedPositionSeconds(page, playlistId, 'vod'))
                .toBeGreaterThanOrEqual(14);
        } finally {
            await closeElectronApp(app);
        }
    });
});
