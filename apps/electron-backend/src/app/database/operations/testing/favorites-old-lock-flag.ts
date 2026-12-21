import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { createFavoriteTestCatalog } from './favorites-test-catalog';
import {
    addFavorite,
    getFavorites,
    getFavoritesForBackup,
} from '../favorites.operations';

/**
 * The parental lock is gone (17 Nov 2026), but a database written before
 * keeps its `categories.locked` flags. A copy in a flagged category resolves
 * exactly like any other: no read filters on the flag any more.
 */
export async function verifyOldLockFlagDuplicate(db: AppDatabase) {
    const catalog = createFavoriteTestCatalog(db);
    for (const [index, type] of (
        ['live', 'movie', 'series'] as const
    ).entries()) {
        const first = 10 + index * 10;
        const second = first + 1;
        const xtreamId = 100 + index;
        await catalog(first, xtreamId, 'Flagged copy', type);
        await catalog(second, xtreamId, 'Plain copy', type);
        await db
            .update(schema.categories)
            .set({ locked: true })
            .where(eq(schema.categories.id, first));
        await addFavorite(db, second, 'p');
        assert.equal(
            (await getFavorites(db, 'p')).find(
                (row) => row.xtream_id === xtreamId
            )?.id,
            first,
            'a copy in a flagged category resolves as before'
        );
        await db
            .update(schema.categories)
            .set({ locked: true })
            .where(eq(schema.categories.id, second));
        assert.equal(
            (await getFavorites(db, 'p')).find(
                (row) => row.xtream_id === xtreamId
            )?.id,
            first,
            'every copy flagged still hides nothing'
        );
        assert.equal(
            (await getFavoritesForBackup(db, 'p')).find(
                (row) => row.xtream_id === xtreamId
            )?.id,
            first,
            'the backup reads the same row'
        );
    }
}
