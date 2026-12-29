import { accountTitlesToldApart } from '@iptvnator/shared/interfaces';
import {
    ElectronXtreamDataSourceHarness,
    setupElectronXtreamDataSource,
} from './electron-xtream-data-source.test-helpers';

/**
 * Delegation tests for ElectronXtreamDataSource: playlist, category, and
 * content methods that forward to the DatabaseService over the IPC boundary.
 * User-data delegation (favorites, recently viewed, playback positions,
 * cleanup) is covered in electron-xtream-data-source.user-data.spec.ts and
 * the DB-first fetch/cache strategy in electron-xtream-data-source.spec.ts.
 */
describe('ElectronXtreamDataSource (delegation)', () => {
    let harness: ElectronXtreamDataSourceHarness;

    const playlistId = 'playlist-1';

    beforeEach(() => {
        harness = setupElectronXtreamDataSource();
    });

    it('forwards detail identity while selecting the native duplicate', async () => {
        harness.dbService.getContentByXtreamId.mockResolvedValue({ id: 2 });
        const identity = { tmdbId: 100, releaseYear: 1995 };
        await harness.dataSource.getContentByXtreamId(
            42,
            playlistId,
            'movie',
            identity
        );
        expect(harness.dbService.getContentByXtreamId).toHaveBeenCalledWith(
            42,
            playlistId,
            'movie',
            identity
        );
    });

    describe('playlist operations', () => {
        it('reads playlists from the DB by id', async () => {
            const playlist = { _id: playlistId, title: 'My Portal' };
            harness.dbService.getPlaylistById.mockResolvedValue(playlist);

            await expect(
                harness.dataSource.getPlaylist(playlistId)
            ).resolves.toEqual(playlist);
            expect(harness.dbService.getPlaylistById).toHaveBeenCalledWith(
                playlistId
            );
        });

        it('maps playlist fields to DB shape on create', async () => {
            await harness.dataSource.createPlaylist({
                id: playlistId,
                name: 'My Portal',
                serverUrl: 'http://portal.example',
                username: 'demo',
                password: 'secret',
                type: 'xtream',
            });

            expect(harness.dbService.createPlaylist).toHaveBeenCalledWith({
                _id: playlistId,
                title: 'My Portal',
                serverUrl: 'http://portal.example',
                username: 'demo',
                password: 'secret',
            });
        });

        it('maps update fields to the Xtream playlist details payload', async () => {
            await harness.dataSource.updatePlaylist(playlistId, {
                name: 'Renamed Portal',
                username: 'new-user',
                password: 'new-pass',
                serverUrl: 'http://new.example',
            });

            expect(
                harness.dbService.updateXtreamPlaylistDetails
            ).toHaveBeenCalledWith({
                id: playlistId,
                title: 'Renamed Portal',
                username: 'new-user',
                password: 'new-pass',
                serverUrl: 'http://new.example',
            });
        });

        it('persists the panel timezone through the conditional worker UPDATE with the request connection (issue #1562)', async () => {
            await harness.dataSource.rememberServerTimezone(
                playlistId,
                {
                    serverUrl: 'http://portal.example',
                    username: 'demo',
                    password: 'secret',
                    allowedOutputFormats: ['ts'],
                },
                'Europe/London'
            );

            expect(
                harness.dbService.setXtreamPlaylistServerTimezone
            ).toHaveBeenCalledWith(
                playlistId,
                {
                    serverUrl: 'http://portal.example',
                    username: 'demo',
                    password: 'secret',
                },
                'Europe/London'
            );
        });

        it('deletes playlists via the DB and propagates failures', async () => {
            await harness.dataSource.deletePlaylist(playlistId);
            expect(harness.dbService.deletePlaylist).toHaveBeenCalledWith(
                playlistId
            );

            harness.dbService.deletePlaylist.mockRejectedValue(
                new Error('delete failed')
            );
            await expect(
                harness.dataSource.deletePlaylist(playlistId)
            ).rejects.toThrow('delete failed');
        });
    });

    describe('category and content pass-throughs', () => {
        it('delegates category reads and writes to the DB', async () => {
            harness.dbService.hasXtreamCategories.mockResolvedValue(true);
            const categories = [{ id: 1, name: 'News' }];
            harness.dbService.getAllXtreamCategories.mockResolvedValue(
                categories
            );
            harness.dbService.getXtreamCategories.mockResolvedValue(categories);

            await expect(
                harness.dataSource.hasCategories(playlistId, 'live')
            ).resolves.toBe(true);
            await expect(
                harness.dataSource.getAllCategories(playlistId, 'series')
            ).resolves.toEqual(categories);
            // getCachedCategories maps API type 'vod' to DB type 'movies'
            await expect(
                harness.dataSource.getCachedCategories(playlistId, 'vod')
            ).resolves.toEqual(categories);
            expect(harness.dbService.getXtreamCategories).toHaveBeenCalledWith(
                playlistId,
                'movies'
            );
        });

        it('delegates content reads and search to the DB', async () => {
            const items = [{ id: 1, title: 'Movie One', xtream_id: 202 }];
            harness.dbService.hasXtreamContent.mockResolvedValue(true);
            harness.dbService.getXtreamContent.mockResolvedValue(items);
            harness.dbService.searchXtreamContent.mockResolvedValue(items);

            await expect(
                harness.dataSource.hasContent(playlistId, 'movie')
            ).resolves.toBe(true);
            await expect(
                harness.dataSource.getCachedContent(playlistId, 'movie')
            ).resolves.toEqual(items);
            await expect(
                harness.dataSource.searchContent(
                    playlistId,
                    'movie one',
                    ['movie', 'series'],
                    true,
                    true
                )
            ).resolves.toEqual(items);
            expect(harness.dbService.searchXtreamContent).toHaveBeenCalledWith(
                playlistId,
                'movie one',
                ['movie', 'series'],
                true,
                true
            );
        });
    });

    // 5-FILMS-F3: the click on Films waited for these two reads (about
    // 200 ms of 500); the home page makes them while it rests.
    describe('the lists read ahead by the home page', () => {
        const films = [{ id: 1, title: 'Synthetic film', xtream_id: 202 }];
        const categories = [{ id: 1, name: 'Synthetic category' }];

        beforeEach(() => {
            harness.dbService.getXtreamCategories.mockResolvedValue(categories);
            harness.dbService.getXtreamContent.mockResolvedValue(films);
        });

        /** What a visit asks, and how many times it read the database. */
        const visit = async (type: 'movie' | 'series' | 'live') => {
            const { getXtreamCategories, getXtreamContent } = harness.dbService;
            getXtreamCategories.mockClear();
            getXtreamContent.mockClear();
            const shown = [
                await harness.dataSource.getCachedCategories(
                    playlistId,
                    type === 'movie' ? 'vod' : type
                ),
                await harness.dataSource.getCachedContent(playlistId, type),
            ];
            const reads =
                getXtreamCategories.mock.calls.length +
                getXtreamContent.mock.calls.length;
            return { shown, reads };
        };

        it.each(['movie', 'series', 'live'] as const)(
            'opens %s without a read, once',
            async (type) => {
                await harness.dataSource.readAhead(playlistId, type);
                expect(await visit(type)).toEqual({
                    shown: [categories, films],
                    reads: 0,
                });
                expect((await visit(type)).reads).toBe(2);
            }
        );

        it('hands the visit its titles already worked out (5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3)', async () => {
            let reads = 0;
            const row = {
                get title() {
                    reads++;
                    return 'FR - Synthetic film (US)';
                },
            };
            harness.dbService.getXtreamContent.mockResolvedValue([row]);
            await harness.dataSource.readAhead(playlistId, 'movie');
            // Its code comes first, never at startup, then a rest of the page.
            await import('./catalog-rows-ahead');
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(reads).toBeGreaterThan(0);
            reads = 0;
            accountTitlesToldApart(
                (await harness.dataSource.getCachedContent(
                    playlistId,
                    'movie'
                )) as object[]
            );
            expect(reads).toBe(0);
        });

        it('opens on the answer asked at the tab, checked after (5-FILMS-1ER-CLIC-DESSIN-VIDE-F3)', async () => {
            const { getCatalogRevision } = harness.dbService;
            await harness.dataSource.readAhead(playlistId, 'movie');
            await harness.dataSource.askAhead();
            getCatalogRevision.mockClear();
            expect((await visit('movie')).reads).toBe(0);
            expect(getCatalogRevision).not.toHaveBeenCalled();
            getCatalogRevision.mockResolvedValue(2);
            expect(await harness.dataSource.aheadStillTrue()).toBe(false);
        });

        it('reads nothing the store already holds, until it leaves', async () => {
            const { getXtreamContent } = harness.dbService;
            await visit('movie');
            getXtreamContent.mockClear();
            await harness.dataSource.readAhead(playlistId, 'movie');
            expect(getXtreamContent).not.toHaveBeenCalled();
            harness.dataSource.clearSessionCache(playlistId);
            await harness.dataSource.readAhead(playlistId, 'movie');
            expect(getXtreamContent).toHaveBeenCalledTimes(1);
        });

        it('reads again what changed since the home page', async () => {
            await harness.dataSource.readAhead(playlistId, 'movie');
            harness.dbService.getCatalogRevision.mockResolvedValue(2);
            harness.dbService.getXtreamContent.mockResolvedValue([]);
            expect(await visit('movie')).toEqual({
                shown: [categories, []],
                reads: 2,
            });
        });

        it('neither reads nor shows a type the account left unticked', async () => {
            await harness.dataSource.readAhead(playlistId, 'movie');
            harness.dbService.getPlaylistById.mockResolvedValue({
                id: playlistId,
                xtreamContentTypes: ['live'],
            });
            expect(await visit('movie')).toEqual({ shown: [[], []], reads: 0 });
            await harness.dataSource.readAhead(playlistId, 'series');
            expect(harness.dbService.getXtreamContent).not.toHaveBeenCalled();
        });
    });
});
