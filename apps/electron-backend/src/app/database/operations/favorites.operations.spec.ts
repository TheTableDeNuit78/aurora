const eqMock = jest.fn((left: unknown, right: unknown) => ({
    kind: 'eq',
    left,
    right,
}));
const whereMock = jest.fn();
const placeholderMock = jest.fn((name: string) => ({
    kind: 'placeholder',
    name,
}));

jest.mock('drizzle-orm', () => ({
    and: jest.fn((...conditions: unknown[]) => ({ kind: 'and', conditions })),
    asc: jest.fn((value: unknown) => ({ kind: 'asc', value })),
    desc: jest.fn((value: unknown) => ({ kind: 'desc', value })),
    eq: (left: unknown, right: unknown) => eqMock(left, right),
    inArray: jest.fn(),
    sql: Object.assign(
        jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({
            kind: 'sql',
            strings: Array.from(strings ?? []),
            values,
        })),
        { placeholder: (name: string) => placeholderMock(name) }
    ),
}));

import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { createDbMock } from './operations.test-helpers';
import {
    getAllGlobalFavorites,
    getFavorites,
    reorderGlobalFavorites,
} from './favorites.operations';

function createGlobalFavoritesDbMock(rows: unknown[]) {
    const query = {
        from: jest.fn(),
        innerJoin: jest.fn(),
        leftJoin: jest.fn(),
        limit: jest.fn(),
        orderBy: jest.fn(),
        then: jest.fn((resolve, reject) =>
            Promise.resolve(rows).then(resolve, reject)
        ),
        where: whereMock,
    };
    query.from.mockReturnValue(query);
    query.innerJoin.mockReturnValue(query);
    query.leftJoin.mockReturnValue(query);
    query.where.mockReturnValue(query);
    query.orderBy.mockReturnValue(query);
    query.limit.mockResolvedValue(rows);
    const select = jest.fn().mockReturnValue(query);

    return {
        db: {
            select,
        } as unknown as AppDatabase,
        query,
        select,
    };
}

describe('favorites.operations', () => {
    beforeEach(() => {
        eqMock.mockClear();
        whereMock.mockClear();
        placeholderMock.mockClear();
    });

    it('reads the global favorites of every playlist, with no lock filter', async () => {
        const { db, query } = createGlobalFavoritesDbMock([
            {
                id: 1,
                title: 'Saved Movie',
                type: 'movie',
            },
            {
                id: 2,
                title: 'Saved Live Channel',
                type: 'live',
            },
        ]);

        const result = await getAllGlobalFavorites(db);

        // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): the
        // global read scopes no playlist and filters no lock any more, so
        // where() receives no condition at all.
        expect(whereMock).toHaveBeenCalledTimes(1);
        expect(whereMock).toHaveBeenCalledWith(undefined);
        expect(query.limit).toHaveBeenCalledWith(500);
        expect(result).toEqual([
            expect.objectContaining({
                id: 1,
                title: 'Saved Movie',
                type: 'movie',
            }),
            expect.objectContaining({
                id: 2,
                title: 'Saved Live Channel',
                type: 'live',
            }),
        ]);
    });

    // Regression for issue #1138: archive metadata must survive every
    // favorites projection so catch-up stays available outside Live TV.
    it('selects archive metadata for playlist favorites', async () => {
        const { db, select } = createGlobalFavoritesDbMock([]);

        await getFavorites(db, 'playlist-1');

        expect(select).toHaveBeenCalledWith(
            expect.objectContaining({
                tv_archive: schema.content.tvArchive,
                tv_archive_duration: schema.content.tvArchiveDuration,
                // The guide of this PC is read by it, before the provider.
                epg_channel_id: schema.content.epgChannelId,
            })
        );
    });

    it('selects archive metadata for global favorites', async () => {
        const { db, select } = createGlobalFavoritesDbMock([]);

        await getAllGlobalFavorites(db);

        expect(select).toHaveBeenCalledTimes(1);
        for (const [projection] of select.mock.calls) {
            expect(projection).toEqual(
                expect.objectContaining({
                    tv_archive: schema.content.tvArchive,
                    tv_archive_duration: schema.content.tvArchiveDuration,
                    epg_channel_id: schema.content.epgChannelId,
                })
            );
        }
    });

    describe('reorderGlobalFavorites', () => {
        it('short-circuits without touching the db when there are no updates', async () => {
            const { db, update, transaction } = createDbMock();

            await expect(reorderGlobalFavorites(db, [])).resolves.toEqual({
                success: true,
            });

            expect(update).not.toHaveBeenCalled();
            expect(transaction).not.toHaveBeenCalled();
        });

        it('runs (not executes) the prepared position update per favorite inside a transaction', async () => {
            const { db, updateRun, updateExecute, updatePrepare, transaction } =
                createDbMock();

            await expect(
                reorderGlobalFavorites(db, [
                    { content_id: 30, playlist_id: 'p1', position: 0 },
                    { content_id: 10, playlist_id: 'p1', position: 1 },
                    { content_id: 20, playlist_id: 'p2', position: 2 },
                ])
            ).resolves.toEqual({ success: true });

            expect(updatePrepare).toHaveBeenCalledTimes(2);
            expect(placeholderMock).toHaveBeenCalledWith('position');
            expect(placeholderMock).toHaveBeenCalledWith('contentId');
            // Regression: favorites are playlist-scoped, so the UPDATE must
            // filter by playlistId too — otherwise a same-contentId favorite
            // in another playlist gets its position silently rewritten.
            expect(placeholderMock).toHaveBeenCalledWith('playlistId');
            expect(transaction).toHaveBeenCalledTimes(1);

            // Regression (issue #1137): the prepared UPDATE must be dispatched
            // with synchronous `.run()`. On the better-sqlite3 driver
            // `.execute()` defers the write to a promise that never settles
            // inside the synchronous transaction callback, so favorites
            // positions silently never persist and the custom order is lost.
            expect(updateExecute).not.toHaveBeenCalled();
            expect(updateRun).toHaveBeenNthCalledWith(1, {
                position: 0,
                contentId: 30,
                playlistId: 'p1',
            });
            expect(updateRun).toHaveBeenNthCalledWith(2, {
                position: 1,
                contentId: 10,
                playlistId: 'p1',
            });
            expect(updateRun).toHaveBeenNthCalledWith(3, {
                position: 2,
                contentId: 20,
                playlistId: 'p2',
            });
        });
    });
});
