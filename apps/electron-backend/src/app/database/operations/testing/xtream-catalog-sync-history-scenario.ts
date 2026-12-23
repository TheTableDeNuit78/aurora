import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { xtreamHistoryRecoveryKey } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../../database.types';
import { setAppState } from '../playlist.operations';
import { clearRecentlyViewed } from '../recently-viewed.operations';
import {
    readHistoryRecovery,
    replayRecoveredHistory,
} from '../xtream-history-recovery';
import { syncXtreamCatalog } from './xtream-catalog-sync-devices';
import {
    category,
    film,
    importCatalog,
    rows,
} from './xtream-catalog-sync-fixtures';

/**
 * R5-historique: a watched film the provider stops listing loses its live
 * history row with it (a cascade), so the update keeps that history first, in
 * the native journal, in the same transaction; the film back, the replay
 * gives it its row again. A film nobody watched opens no journal, and a
 * cleared history never comes back.
 */
export async function history(db: AppDatabase) {
    const categories = [category(1, 'Action')];
    const kept = film(701, 1, 'Kept');
    const watched = film(702, 1, 'Watched, then gone');
    await importCatalog(db, 'movie', categories, [
        kept,
        watched,
        film(703, 1, 'Never watched, then gone'),
    ]);
    const before = await rows(db);
    const id = (xtreamId: number) => before.get(xtreamId)?.id as number;
    await db.insert(schema.recentlyViewed).values([
        {
            contentId: id(701),
            playlistId: 'p',
            viewedAt: '2026-11-01T10:00:00.000Z',
        },
        {
            contentId: id(702),
            playlistId: 'p',
            viewedAt: '2026-11-02T10:00:00.000Z',
        },
    ]);
    const live = async () =>
        new Map(
            (
                await db
                    .select({
                        xtreamId: schema.content.xtreamId,
                        viewedAt: schema.recentlyViewed.viewedAt,
                    })
                    .from(schema.recentlyViewed)
                    .innerJoin(
                        schema.content,
                        eq(schema.recentlyViewed.contentId, schema.content.id)
                    )
            ).map((row) => [row.xtreamId, row.viewedAt])
        );

    const quiet = await syncXtreamCatalog(db, 'p', 'movie', categories, [
        kept,
        watched,
    ]);
    assert.equal(quiet.removed, 1);
    assert.equal(quiet.historyKept, undefined, 'nothing watched left');
    assert.equal(readHistoryRecovery(db, 'p'), null, 'no journal opened');

    const gone = await syncXtreamCatalog(db, 'p', 'movie', categories, [kept]);
    assert.equal(gone.removed, 1);
    assert.equal(gone.historyKept, 1, 'the watched film left');
    assert.deepEqual(
        [...(await live()).keys()],
        [701],
        'the live row went with its film'
    );
    const journal = readHistoryRecovery(db, 'p');
    assert.deepEqual(journal?.contentTypes, ['movie']);
    assert.deepEqual(
        new Map(journal?.recentlyViewed.map((row) => [row.xtreamId, row])),
        new Map([
            [
                701,
                {
                    contentType: 'movie',
                    xtreamId: 701,
                    viewedAt: '2026-11-01T10:00:00.000Z',
                },
            ],
            [
                702,
                {
                    contentType: 'movie',
                    xtreamId: 702,
                    viewedAt: '2026-11-02T10:00:00.000Z',
                },
            ],
        ]),
        'the journal kept the whole history, with its dates'
    );

    const back = await syncXtreamCatalog(db, 'p', 'movie', categories, [
        kept,
        watched,
    ]);
    assert.equal(back.added, 1);
    assert.equal(replayRecoveredHistory(db, 'p'), 2);
    assert.deepEqual(
        await live(),
        new Map([
            [701, '2026-11-01T10:00:00.000Z'],
            [702, '2026-11-02T10:00:00.000Z'],
        ]),
        'the film back has its history back, at its date'
    );

    // The renderer ends the journal once it has parked what is still missing.
    await setAppState(db, xtreamHistoryRecoveryKey('p'), '');
    const again = await syncXtreamCatalog(db, 'p', 'movie', categories, [kept]);
    assert.equal(again.historyKept, 1);
    await clearRecentlyViewed(db);
    await syncXtreamCatalog(db, 'p', 'movie', categories, [kept, watched]);
    assert.equal(replayRecoveredHistory(db, 'p'), 0);
    assert.equal((await live()).size, 0, 'a cleared history stays cleared');
}
