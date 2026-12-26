import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    channelItemByTitle,
    contentCardByTitle,
    expect,
    expectRefreshInPlace,
    launchElectronApp,
    openGlobalFavorites,
    openGlobalRecent,
    openInApp,
    openSourceEditor,
    openSources,
    refreshSource,
    restartElectronApp,
    saveSourceDialog,
    switchUnifiedCollectionScope,
    switchUnifiedCollectionContent,
    test,
} from './electron-test-fixtures';
import { createLocalMediaServer } from './local-media-server';
import { startDownload } from './downloads.e2e-support';
import {
    closeInlinePlayer,
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import {
    catalogActions,
    persistedHistoryCount,
    recordCatalogRequests,
} from './xtream-selection.e2e-support';
import { openDownloadsDisk } from './downloads-disk.helpers';

const sourceName = 'Preserved Xtream';
const liveSeriesName = 'Preserved Live and Series';
const clip = readFileSync(
    join(__dirname, '../../web-e2e/src/fixtures/playback/episode.webm')
);

test('disabled catalogs preserve playable saved items, resume progress, downloaded files and history beyond 100 rows; disabled Live TV and Series favorites and history remain playable without catalog requests', async ({
    dataDir,
}) => {
    test.setTimeout(210000);
    const recorder = await recordCatalogRequests();
    const liveSeries = await recordCatalogRequests();
    const media = await createLocalMediaServer({
        body: clip,
        resourcePath: '/movie.webm',
        contentType: 'video/webm',
    });
    let app = await launchElectronApp(dataDir);
    let page = app.mainWindow;
    try {
        await addXtreamPortal(page, {
            name: sourceName,
            serverUrl: recorder.url,
            contentTypes: ['movie'],
        });
        await expect
            .poll(() =>
                page.evaluate(async (name) => {
                    const playlist = (
                        await window.electron.dbGetAppPlaylists()
                    ).find((row) => row.title === name);
                    return playlist
                        ? window.electron.dbGetAppState(
                              `xtream-import-status:${playlist._id}:movie`
                          )
                        : null;
                }, sourceName)
            )
            .toBe('completed');
        await expect(
            page.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            )
        ).not.toBeVisible();

        const saved = await page.evaluate(async (name) => {
            const playlist = (await window.electron.dbGetAppPlaylists()).find(
                (row) => row.title === name
            );
            if (!playlist) throw new Error('Missing isolated source');
            const movies = (
                await window.electron.dbGetContent(playlist._id, 'movie')
            ).slice(0, 105);
            if (movies.length !== 105)
                throw new Error('Fixture needs more than 100 movies');
            for (const movie of movies)
                await window.electron.dbAddRecentItem(movie.id, playlist._id);
            const movie = movies[104];
            await window.electron.dbAddFavorite(movie.id, playlist._id);
            await window.electron.dbSavePlaybackPosition(playlist._id, {
                contentXtreamId: movie.xtream_id,
                contentType: 'vod',
                positionSeconds: 9,
                durationSeconds: 30,
            });
            return {
                playlistId: playlist._id,
                xtreamId: movie.xtream_id,
                title: movie.title,
                downloadXtreamId: movies[0].xtream_id,
            };
        }, sourceName);
        expect(
            await persistedHistoryCount(app, dataDir, saved.playlistId)
        ).toBe(105);
        expect(
            await page.evaluate(
                (id) =>
                    window.electron
                        .dbGetRecentItems(id)
                        .then((rows) => rows.length),
                saved.playlistId
            )
        ).toBe(100);

        const folder = join(dataDir, 'preserved-downloads');
        mkdirSync(folder, { recursive: true });
        await app.electronApp.evaluate(({ dialog }, folder) => {
            dialog.showOpenDialog = async () =>
                ({ canceled: false, filePaths: [folder] }) as Awaited<
                    ReturnType<typeof dialog.showOpenDialog>
                >;
        }, folder);
        await page.evaluate(() => window.electron.downloadsSelectFolder());
        const downloadId = await startDownload(page, {
            playlistId: saved.playlistId,
            xtreamId: saved.downloadXtreamId,
            contentType: 'vod',
            title: 'Preserved offline movie',
            url: media.url,
            downloadFolder: folder,
        });
        await expect
            .poll(() =>
                page.evaluate(
                    async (id) =>
                        (await window.electron.downloadsGetList()).find(
                            (row) => row.id === id
                        )?.status,
                    downloadId
                )
            )
            .toBe('completed');
        const download = await page.evaluate(
            async (id) =>
                (await window.electron.downloadsGetList()).find(
                    (row) => row.id === id
                ),
            downloadId
        );
        const filePath = download?.filePath;
        if (!filePath) throw new Error('Download has no finalized path');
        expect(readFileSync(filePath)).toEqual(clip);

        await openSources(page);
        let dialog = await openSourceEditor(page, sourceName);
        await dialog
            .getByTestId('xtream-load-movie')
            .getByRole('checkbox')
            .uncheck();
        recorder.actions.length = 0;
        await saveSourceDialog(page, dialog);
        // Nothing ticked: one message says so, nothing is asked (C597 B).
        await expectRefreshInPlace(
            page,
            sourceName,
            () => refreshSource(page, sourceName),
            'nothing-selected'
        );
        await openInApp(page, `/workspace/xtreams/${saved.playlistId}/vod`);
        await expect(
            page.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            )
        ).not.toBeVisible();
        expect(
            await persistedHistoryCount(app, dataDir, saved.playlistId)
        ).toBe(105);
        expect(catalogActions(recorder.actions)).toEqual([]);
        // Nothing was parked, so nothing waits for a restoration at this
        // test's planned graceful restart.
        await expect
            .poll(() =>
                page.evaluate(
                    (id) => localStorage.getItem(`xtream-restore-${id}`),
                    saved.playlistId
                )
            )
            .toBeNull();
        await expect
            .poll(() =>
                page.evaluate(
                    async (id) =>
                        (await window.electron.dbGetAppState(
                            `xtream-history-recovery:${id}`
                        )) || null,
                    saved.playlistId
                )
            )
            .toBeNull();

        app = await restartElectronApp(app, dataDir);
        page = app.mainWindow;
        await routePlayableStreams(page, [recorder.url]);
        expect(
            await persistedHistoryCount(app, dataDir, saved.playlistId)
        ).toBe(105);
        const position = await page.evaluate(
            ({ playlistId, xtreamId }) =>
                window.electron.dbGetPlaybackPosition(
                    playlistId,
                    xtreamId,
                    'vod'
                ),
            saved
        );
        expect(position).toEqual(
            expect.objectContaining({ positionSeconds: 9, durationSeconds: 30 })
        );
        expect(readFileSync(filePath)).toEqual(clip);

        // A disabled badge is informational: both collections must still start real media.
        for (const origin of ['favorites', 'history']) {
            if (origin === 'favorites') await openGlobalFavorites(page);
            else await openGlobalRecent(page);
            await switchUnifiedCollectionScope(page, 'All playlists');
            const card = contentCardByTitle(page, saved.title).first();
            await expect(card).toContainText('Disabled');
            await card.click();
            await expect(page.locator('app-content-hero')).toContainText(
                saved.title
            );
            await startAndConfirmPlayback(
                page,
                () =>
                    page
                        .getByRole('button', { name: /^Continue/ })
                        .first()
                        .click(),
                origin === 'favorites' ? 2.5 : 0.75
            );
            expect(
                await page
                    .locator('app-portal-inline-player video')
                    .first()
                    .evaluate((video: HTMLVideoElement) => video.currentTime)
            ).toBeGreaterThanOrEqual(9);
            await closeInlinePlayer(page);
            await page.getByTestId('workspace-header-back').click();
        }

        // Keep the real DOWNLOADS_PLAY_FILE validation; stub only the final OS opener.
        await app.electronApp.evaluate(({ shell }) => {
            const state = globalThis as typeof globalThis & {
                selectiveOpenedFiles?: string[];
            };
            state.selectiveOpenedFiles = [];
            shell.openPath = async (path: string) => {
                state.selectiveOpenedFiles?.push(path);
                return '';
            };
        });
        // The finished file is on « Sur le disque » (C214 a), never a row of
        // « En cours »; its poster's title opens the offline page.
        await openDownloadsDisk(page);
        await page
            .getByTestId(`download-library-movie-${downloadId}`)
            .getByRole('button', {
                name: 'Open details: Preserved offline movie',
                exact: true,
            })
            .click();
        // Idea 130: read from the disk by the app's own player, from where
        // it was left.
        await page.evaluate(
            ({ downloadXtreamId, playlistId }) =>
                window.electron.dbSavePlaybackPosition(playlistId, {
                    contentXtreamId: downloadXtreamId,
                    contentType: 'vod',
                    positionSeconds: 9,
                    durationSeconds: 30,
                }),
            saved
        );
        await startAndConfirmPlayback(
            page,
            () =>
                page
                    .getByRole('button', { name: 'Play offline', exact: true })
                    .click(),
            0.75
        );
        const local = await page
            .locator('app-portal-inline-player video')
            .first()
            .evaluate((video: HTMLVideoElement) => ({
                at: video.currentTime,
                from: video.currentSrc,
            }));
        expect(local.at).toBeGreaterThanOrEqual(9);
        expect(local.from).toMatch(
            /^http:\/\/127\.0\.0\.1:\d+\/film\/[\w-]{24}\/film\./
        );
        await page.screenshot({
            path: test.info().outputPath('fiche-telechargee-lecture.png'),
            animations: 'disabled',
        });
        await closeInlinePlayer(page);
        await page.locator('[data-testid="movie-overflow"]').click();
        await page.getByTestId('movie-play-outside').click();
        await expect
            .poll(() =>
                app.electronApp.evaluate(
                    () =>
                        (
                            globalThis as typeof globalThis & {
                                selectiveOpenedFiles?: string[];
                            }
                        ).selectiveOpenedFiles
                )
            )
            .toEqual([filePath]);
        expect(catalogActions(recorder.actions)).toEqual([]);
        const resumed = await page.evaluate(
            ({ playlistId, xtreamId }) =>
                window.electron.dbGetPlaybackPosition(
                    playlistId,
                    xtreamId,
                    'vod'
                ),
            saved
        );
        expect(resumed?.positionSeconds).toBeGreaterThanOrEqual(9);

        // Re-enabling replaces this catalog. Its recovery snapshot must include all 105 rows.
        await openSources(page);
        dialog = await openSourceEditor(page, sourceName);
        await dialog
            .getByTestId('xtream-load-movie')
            .getByRole('checkbox')
            .check();
        recorder.actions.length = 0;
        await saveSourceDialog(page, dialog);
        await expect(page).toHaveURL(/\/vod(?:\?.*)?$/);
        expect(catalogActions(recorder.actions)).toEqual([
            'get_vod_categories',
            'get_vod_streams',
        ]);
        expect(
            await persistedHistoryCount(app, dataDir, saved.playlistId)
        ).toBe(105);
        expect(
            await page.evaluate(
                ({ playlistId, xtreamId }) =>
                    window.electron.dbGetPlaybackPosition(
                        playlistId,
                        xtreamId,
                        'vod'
                    ),
                saved
            )
        ).toEqual(resumed);
        expect(
            await page.evaluate(
                async ({ playlistId, xtreamId }) =>
                    (await window.electron.dbGetFavorites(playlistId)).some(
                        (row) => row.xtream_id === xtreamId
                    ),
                saved
            )
        ).toBe(true);
        expect(
            await page.evaluate(
                async (id) =>
                    (await window.electron.downloadsGetList()).find(
                        (row) => row.id === id
                    ),
                downloadId
            )
        ).toEqual(
            expect.objectContaining({
                filePath,
                status: 'completed',
                fileAvailability: 'available',
            })
        );
        expect(readFileSync(filePath)).toEqual(clip);

        // Another account, its Live TV and Series unticked: their favorites
        // and history still play, and nothing of its catalog is asked.
        await addXtreamPortal(page, {
            name: liveSeriesName,
            serverUrl: liveSeries.url,
            contentTypes: ['live', 'series'],
        });
        await expect
            .poll(() =>
                page.evaluate(async (name) => {
                    const playlist = (
                        await window.electron.dbGetAppPlaylists()
                    ).find((row) => row.title === name);
                    return playlist
                        ? window.electron.dbGetAppState(
                              `xtream-import-status:${playlist._id}:series`
                          )
                        : null;
                }, liveSeriesName)
            )
            .toBe('completed');
        await expect(
            page.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            )
        ).not.toBeVisible();
        const kept = await page.evaluate(async (name) => {
            const playlist = (await window.electron.dbGetAppPlaylists()).find(
                (row) => row.title === name
            );
            if (!playlist) throw new Error('Missing isolated source');
            const live = (
                await window.electron.dbGetContent(playlist._id, 'live')
            )[0];
            const series = (
                await window.electron.dbGetContent(playlist._id, 'series')
            )[0];
            if (!live || !series) throw new Error('Missing fixture content');
            for (const item of [live, series]) {
                await window.electron.dbAddFavorite(item.id, playlist._id);
                await window.electron.dbAddRecentItem(item.id, playlist._id);
            }
            return { live: live.title, series: series.title };
        }, liveSeriesName);
        await openSources(page);
        dialog = await openSourceEditor(page, liveSeriesName);
        for (const type of ['live', 'series'])
            await dialog
                .getByTestId(`xtream-load-${type}`)
                .getByRole('checkbox')
                .uncheck();
        liveSeries.actions.length = 0;
        await saveSourceDialog(page, dialog);
        await routePlayableStreams(page, [liveSeries.url]);
        for (const origin of ['favorites', 'history']) {
            if (origin === 'favorites') await openGlobalFavorites(page);
            else await openGlobalRecent(page);
            await switchUnifiedCollectionScope(page, 'All playlists');
            await switchUnifiedCollectionContent(page, 'Live TV');
            const live = channelItemByTitle(page, kept.live).first();
            await expect(live).toContainText('Disabled');
            await startAndConfirmPlayback(page, () => live.dblclick());
            // Switching media type tears down the full-page Live TV player.
            await switchUnifiedCollectionContent(page, 'Series');
            const series = contentCardByTitle(page, kept.series).first();
            await expect(series).toContainText('Disabled');
            await series.click();
            await expect(page.locator('app-content-hero')).toContainText(
                kept.series
            );
            await startAndConfirmPlayback(page, async () => {
                const episode = page
                    .locator('.episode-card, .episode-list-item')
                    .first();
                await expect(episode).toBeVisible();
                await episode.scrollIntoViewIfNeeded();
                await episode.click();
            });
            await closeInlinePlayer(page);
            await page.getByTestId('workspace-header-back').click();
        }
        expect(catalogActions(liveSeries.actions)).toEqual([]);
    } finally {
        await closeElectronApp(app);
        await recorder.close();
        await liveSeries.close();
        await media.close();
    }
});
