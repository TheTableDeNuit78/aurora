import type { AppDatabase } from '../database.types';
import * as schema from '@iptvnator/shared/database/schema';
import {
    getAllCategories,
    getCategories,
    saveCategories,
} from './category.operations';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { SQL } from 'drizzle-orm';

function renderSql(query: SQL): string {
    return new SQLiteSyncDialect().sqlToQuery(query).sql;
}

// Renderer consumers (XCategoryFromDb/XtreamCategoryFromDb) expect category
// rows in this snake_case wire shape. A bare select() would return Drizzle's
// camelCase property names and silently break the playlist backup
// export/restore (issue #1017). The parental lock left Aurora (Hugo, 17 Nov
// 2026 at 03:19): the old locked column is neither read nor written any more.
const categoryWireShape = {
    id: schema.categories.id,
    playlist_id: schema.categories.playlistId,
    name: schema.categories.name,
    type: schema.categories.type,
    xtream_id: schema.categories.xtreamId,
    hidden: schema.categories.hidden,
};

function createDbMock(existingCount = 0) {
    const where = jest.fn().mockImplementation(() =>
        Object.assign(Promise.resolve([{ count: existingCount }]), {
            get: jest.fn().mockReturnValue(undefined),
        })
    );
    const from = jest.fn().mockReturnValue({ where });
    const select = jest.fn().mockReturnValue({ from });
    const onConflictDoNothing = jest.fn().mockReturnValue({ run: jest.fn() });
    const values = jest.fn().mockReturnValue({ onConflictDoNothing });
    const insert = jest.fn().mockReturnValue({ values });
    const db = { select, insert } as unknown as AppDatabase;
    Object.assign(db, {
        transaction: jest.fn((callback: (tx: AppDatabase) => unknown) =>
            callback(db)
        ),
    });

    return {
        db,
        insert,
        values,
        onConflictDoNothing,
        select,
        from,
        where,
    };
}

describe('category.operations', () => {
    it('reads visible categories in insertion order to preserve server sorting', async () => {
        const orderBy = jest.fn().mockResolvedValue([]);
        const where = jest.fn().mockReturnValue({ orderBy });
        const from = jest.fn().mockReturnValue({ where });
        const select = jest.fn().mockReturnValue({ from });
        const db = {
            select,
        } as unknown as AppDatabase;

        await getCategories(db, 'playlist-1', 'live');

        expect(orderBy).toHaveBeenCalledWith(schema.categories.id);
        expect(select).toHaveBeenCalledWith(categoryWireShape);
    });

    it('projects all categories to the snake_case wire shape', async () => {
        const orderBy = jest.fn().mockResolvedValue([]);
        const where = jest.fn().mockReturnValue({ orderBy });
        const from = jest.fn().mockReturnValue({ where });
        const select = jest.fn().mockReturnValue({ from });
        const db = {
            select,
        } as unknown as AppDatabase;

        await getAllCategories(db, 'playlist-1', 'movies');

        expect(select).toHaveBeenCalledWith(categoryWireShape);
    });

    it('restores hidden categories when Xtream API category IDs are strings', async () => {
        const { db, values, insert } = createDbMock();

        await saveCategories(
            db,
            'playlist-1',
            [
                { category_name: 'News', category_id: '101' },
                { category_name: 'Sports', category_id: '102' },
            ],
            'live',
            [102]
        );

        expect(insert).toHaveBeenCalled();
        expect(values).toHaveBeenCalledWith([
            {
                playlistId: 'playlist-1',
                name: 'News',
                type: 'live',
                xtreamId: 101,
                hidden: false,
            },
            {
                playlistId: 'playlist-1',
                name: 'Sports',
                type: 'live',
                xtreamId: 102,
                hidden: true,
            },
        ]);
    });

    it('skips categories whose Xtream IDs are not numeric', async () => {
        const { db, values } = createDbMock();

        await saveCategories(
            db,
            'playlist-1',
            [
                { category_name: 'Valid', category_id: '201' },
                { category_name: 'Broken', category_id: 'not-a-number' },
            ],
            'movies',
            [201]
        );

        expect(values).toHaveBeenCalledWith([
            {
                playlistId: 'playlist-1',
                name: 'Valid',
                type: 'movies',
                xtreamId: 201,
                hidden: true,
            },
        ]);
    });

    it('does not insert categories when all Xtream IDs are invalid', async () => {
        const { db, insert } = createDbMock();

        await saveCategories(
            db,
            'playlist-1',
            [{ category_name: 'Broken', category_id: 'not-a-number' }],
            'series',
            [301]
        );

        expect(insert).not.toHaveBeenCalled();
    });
});

// The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): a category an
// old database still flags `locked` is read like any other, and nothing new is
// stamped.
describe('category.operations without the parental lock', () => {
    function createReadDb() {
        const orderBy = jest.fn().mockResolvedValue([]);
        const where = jest.fn().mockReturnValue({ orderBy });
        const from = jest.fn().mockReturnValue({ where });
        const select = jest.fn().mockReturnValue({ from });
        return { db: { select } as unknown as AppDatabase, where };
    }

    it('never filters visible-category reads by the old locked flag', async () => {
        const { db, where } = createReadDb();
        await getCategories(db, 'playlist-1', 'live');
        const scope = renderSql(where.mock.calls[0][0]);
        expect(scope).toContain('"categories"."hidden" = ?');
        expect(scope).not.toContain('"locked"');
    });

    it('never filters the management read either', async () => {
        const { db, where } = createReadDb();
        await getAllCategories(db, 'playlist-1', 'movies');
        expect(renderSql(where.mock.calls[0][0])).not.toContain('"locked"');
    });

    it('stamps no locked value on insert', async () => {
        const { db, values } = createDbMock(0);

        await saveCategories(
            db,
            'playlist-1',
            [
                { category_id: '1', category_name: 'Kids' },
                { category_id: '2', category_name: 'Adult' },
            ],
            'live',
            [2]
        );

        const rows = values.mock.calls[0][0] as Record<string, unknown>[];
        expect(rows).toEqual([
            expect.objectContaining({ xtreamId: 1, hidden: false }),
            expect.objectContaining({ xtreamId: 2, hidden: true }),
        ]);
        expect(rows.some((row) => 'locked' in row)).toBe(false);
    });
});
