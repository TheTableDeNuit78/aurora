import { pcActivityDb } from './hosted-server-activity-db';

/** T3 step 3: the mirror's reads and writes, as the worker takes them. */
describe('pcActivityDb', () => {
    const setup = (answer: unknown = undefined) => {
        const request = jest.fn(async () => answer);
        return { request, db: pcActivityDb(request as never) };
    };

    it('reads the whole history, favourites and resume points of one account', async () => {
        const { request, db } = setup([]);
        await db.favorites('pc-1');
        await db.recents('pc-1');
        await db.positions('pc-1');
        expect(request.mock.calls).toEqual([
            ['DB_GET_FAVORITES', { playlistId: 'pc-1' }],
            ['DB_GET_RECENT_ITEMS', { playlistId: 'pc-1', all: true }],
            ['DB_GET_ALL_PLAYBACK_POSITIONS', { playlistId: 'pc-1' }],
        ]);
    });

    it('finds a title in the PC catalog by its Xtream id and kind; null while absent', async () => {
        const found = setup({ id: 42, title: 'T' });
        await expect(found.db.contentId('pc-1', 7, 'movie')).resolves.toBe(42);
        expect(found.request).toHaveBeenCalledWith(
            'DB_GET_CONTENT_BY_XTREAM_ID',
            {
                xtreamId: 7,
                playlistId: 'pc-1',
                contentType: 'movie',
            }
        );
        await expect(
            setup(null).db.contentId('pc-1', 7, 'movie')
        ).resolves.toBeNull();
    });

    it('adds a favourite only when the worker kept it (an identity conflict is not kept)', async () => {
        await expect(
            setup({ success: true }).db.addFavorite('pc-1', 42)
        ).resolves.toBe(true);
        await expect(
            setup({ success: false, error: 'conflict' }).db.addFavorite(
                'pc-1',
                42
            )
        ).resolves.toBe(false);
    });

    it('removes a favourite by its row, and a view by its title', async () => {
        const { request, db } = setup({ success: true });
        await db.removeFavorite('pc-1', 9);
        await db.removeRecent('pc-1', 42);
        expect(request.mock.calls).toEqual([
            [
                'DB_REMOVE_FAVORITE',
                { contentId: { favoriteId: 9 }, playlistId: 'pc-1' },
            ],
            ['DB_REMOVE_RECENT_ITEM', { contentId: 42, playlistId: 'pc-1' }],
        ]);
    });

    it('writes a view at its time, and a resume point as an Xtream one', async () => {
        const { request, db } = setup({ success: true });
        await db.addRecent('pc-1', 42, '2026-11-30 19:45:12');
        await db.savePosition('pc-1', {
            contentXtreamId: 70,
            contentType: 'episode',
            seriesXtreamId: 5,
            seasonNumber: 2,
            episodeNumber: null,
            positionSeconds: 600,
            durationSeconds: 2400,
            audioCodec: 'ac3',
            updatedAt: '2026-11-30 19:00:00',
        });
        await db.clearPosition('pc-1', 7, 'vod');
        expect(request.mock.calls).toEqual([
            [
                'DB_ADD_RECENT_ITEM',
                {
                    contentId: 42,
                    playlistId: 'pc-1',
                    viewedAt: '2026-11-30 19:45:12',
                },
            ],
            [
                'DB_SAVE_PLAYBACK_POSITION',
                {
                    playlistId: 'pc-1',
                    data: {
                        contentXtreamId: 70,
                        contentType: 'episode',
                        seriesXtreamId: 5,
                        seasonNumber: 2,
                        positionSeconds: 600,
                        durationSeconds: 2400,
                        audioCodec: 'ac3',
                        playlistType: 'xtream',
                    },
                },
            ],
            [
                'DB_CLEAR_PLAYBACK_POSITION',
                { playlistId: 'pc-1', contentXtreamId: 7, contentType: 'vod' },
            ],
        ]);
    });
});
