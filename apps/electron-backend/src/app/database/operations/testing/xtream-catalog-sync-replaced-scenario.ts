import assert from 'node:assert/strict';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { xtreamHistoryRecoveryKey } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../../database.types';
import { addFavorite } from '../favorites.operations';
import {
    deletePlaylist,
    getAppState,
    setAppState,
} from '../playlist.operations';
import { clearRecentlyViewed } from '../recently-viewed.operations';
import { keepXtreamDetailAnswer } from '../xtream-detail-answers.operations';
import { goneTitlesKey } from '../xtream-gone-titles';
import { replayRecoveredHistory } from '../xtream-history-recovery';
import { syncXtreamCatalog } from './xtream-catalog-sync-devices';
import {
    category,
    film,
    importCatalog,
    rows,
    type Type,
} from './xtream-catalog-sync-fixtures';

const CATEGORIES = [category(1, 'Action')];
const OLD = '2026-12-01 10:00:00';
const NEWER = '2026-12-02 10:00:00';
const WATCHED = '2026-11-02T10:00:00.000Z';

async function watch(
    db: AppDatabase,
    xtreamId: number,
    type: Type = 'movie',
    viewedAt = WATCHED
) {
    const contentId = (await rows(db, type)).get(xtreamId)?.id as number;
    await db
        .insert(schema.recentlyViewed)
        .values({ contentId, playlistId: 'p', viewedAt });
}

async function favor(db: AppDatabase, xtreamId: number, type: Type = 'movie') {
    const contentId = (await rows(db, type)).get(xtreamId)?.id as number;
    await addFavorite(db, contentId, 'p');
}

const stop = (xtreamId: number, positionSeconds: number, updatedAt = OLD) => ({
    playlistId: 'p',
    contentXtreamId: xtreamId,
    contentType: 'vod' as const,
    positionSeconds,
    durationSeconds: 7200,
    updatedAt,
});

/** Everything of his, by the provider's number; null, a favourite not found. */
async function his(db: AppDatabase) {
    const favorites = await db.select().from(schema.favorites);
    const history = await db
        .select({
            xtreamId: schema.content.xtreamId,
            viewedAt: schema.recentlyViewed.viewedAt,
        })
        .from(schema.recentlyViewed)
        .innerJoin(
            schema.content,
            eq(schema.recentlyViewed.contentId, schema.content.id)
        );
    const positions = await db.select().from(schema.playbackPositions);
    return {
        favorites: Object.fromEntries(
            favorites.map((row) => [
                row.xtreamId,
                row.contentId === null ? null : row.title,
            ])
        ),
        history: Object.fromEntries(
            history.map((row) => [row.xtreamId, row.viewedAt])
        ),
        positions: Object.fromEntries(
            positions.map((row) => [
                row.contentXtreamId,
                [row.positionSeconds, row.updatedAt],
            ])
        ),
    };
}

/** What the backup is told, one mark per item. */
function marks(db: AppDatabase): Record<string, string> {
    return Object.fromEntries(
        db
            .all<{ kind: string; item_key: string; op: string }>(
                sql`SELECT kind, item_key, op FROM backup_outbox WHERE kind IN ('favorite', 'recent', 'position')`
            )
            .map((row) => [
                `${row.kind} ${row.item_key.split('\u001f').pop()}`,
                row.op,
            ])
    );
}

const sync = (
    db: AppDatabase,
    type: Type,
    streams: Array<Record<string, unknown>>,
    checkpoint?: () => void
) =>
    syncXtreamCatalog(db, 'p', type, CATEGORIES, streams, {
        ...(checkpoint ? { checkpoint } : {}),
    });

/**
 * Idea 126 (Hugo, 22 Dec 2026): a title taken out and put back under another
 * number takes his favourite, where he stopped and his history with it — the
 * same day, another day, or after an update cut in the middle — and never a
 * guess: a name borne by two, or a film's without its year, stays as it was.
 * One of two copies that only gets another label keeps what is his.
 */
export async function replaced(db: AppDatabase) {
    const stays = film(18, 1, 'FR - Stays (2011)');
    await importCatalog(db, 'movie', CATEGORIES, [
        film(10, 1, 'FR - Heat (1995)'),
        film(11, 1, 'FR - Alien (1979) [4K]'),
        film(12, 1, 'Dune'),
        film(13, 1, 'FR - Twin (2000)'),
        film(14, 1, 'FR - Swap One (2001)'),
        film(15, 1, 'FR - Swap Two (2002)'),
        film(16, 1, 'FR - Twice (2010)'),
        film(17, 1, 'FR - Reused (2005)'),
        stays,
        film(19, 1, 'FR - Taken (2008)'),
        film(26, 1, 'FR - Twice (2010)'),
        film(32, 1, 'FR - Label (2003)'),
        film(33, 1, 'FR - Label (2003)'),
        film(34, 1, 'FR - Given (2004)'),
        film(35, 1, 'FR - Given (2004)'),
        film(36, 1, 'FR - Both (2006)'),
        film(37, 1, 'FR - Both (2006) 4K'),
        film(38, 1, 'FR - Second name (2009)'),
    ]);
    for (const id of [10, 12, 13, 16, 17, 18, 26, 32, 34, 36, 38])
        await favor(db, id);
    for (const id of [10, 11, 14, 18]) await watch(db, id);
    // Its number named another film already: it is not Taken's favourite.
    await db.insert(schema.favorites).values({
        playlistId: 'p',
        xtreamId: 19,
        type: 'movie',
        title: 'FR - Other (1990)',
        releaseYear: 1990,
        identityConflict: true,
    });
    await db
        .insert(schema.playbackPositions)
        .values([
            stop(10, 100),
            stop(14, 140),
            stop(15, 150),
            stop(16, 160, OLD),
            stop(18, 180),
            stop(19, 190),
            stop(26, 260, NEWER),
            stop(32, 320),
        ]);
    db.run(sql`DELETE FROM backup_outbox`);

    const today = [
        film(20, 1, 'FR -  HEAT (1995)'),
        film(22, 1, 'Dune'),
        film(23, 1, 'FR - Twin (2000)'),
        film(24, 1, 'FR - Twin (2000)'),
        film(14, 1, 'FR - Swap Two (2002)'),
        film(15, 1, 'FR - Swap One (2001)'),
        film(17, 1, 'FR - Another film (2020)'),
        film(27, 1, 'FR - Reused (2005)'),
        stays,
        film(29, 1, 'FR - Taken (2008)'),
        film(26, 1, 'FR - Twice (2010)'),
        // Only another label; another film; the two labels exchanged.
        film(32, 1, 'FR - Label (2003) 4K'),
        film(33, 1, 'FR - Label (2003)'),
        film(34, 1, 'FR - Another one (2015)'),
        film(35, 1, 'FR - Given (2004)'),
        film(36, 1, 'FR - Both (2006) 4K'),
        film(37, 1, 'FR - Both (2006)'),
        // One number, two names: only the first is written.
        film(39, 1, 'FR - First name (2012)'),
        film(39, 1, 'FR - Second name (2009)'),
    ];
    assert.equal((await sync(db, 'movie', today)).applied, true);
    assert.deepEqual(
        await his(db),
        {
            favorites: {
                12: null,
                13: null,
                18: 'FR - Stays (2011)',
                19: null,
                20: 'FR -  HEAT (1995)',
                26: 'FR - Twice (2010)',
                27: 'FR - Reused (2005)',
                32: 'FR - Label (2003) 4K',
                35: 'FR - Given (2004)',
                37: 'FR - Both (2006)',
                38: null,
            },
            history: { 15: WATCHED, 18: WATCHED, 20: WATCHED },
            positions: {
                14: [150, OLD],
                15: [140, OLD],
                18: [180, OLD],
                20: [100, OLD],
                26: [260, NEWER],
                29: [190, OLD],
                32: [320, OLD],
            },
        },
        'each title of his under its new number, the unsure ones as they were'
    );
    const told = marks(db);
    // Drawn again with every update, as before: nothing moved for these.
    for (const same of [18, 19, 26, 32]) delete told[`favorite ${same}`];
    assert.deepEqual(
        told,
        {
            'favorite 10': 'delete',
            'favorite 16': 'delete',
            'favorite 17': 'delete',
            'favorite 20': 'put',
            'favorite 27': 'put',
            'favorite 34': 'delete',
            'favorite 35': 'put',
            'favorite 36': 'delete',
            'favorite 37': 'put',
            'position 10': 'delete',
            'position 14': 'put',
            'position 15': 'put',
            'position 16': 'delete',
            'position 19': 'delete',
            'position 20': 'put',
            'position 29': 'put',
            'recent 10': 'delete',
            'recent 14': 'delete',
            'recent 15': 'put',
            'recent 20': 'put',
        },
        'the backup takes the old numbers out and the new ones in'
    );
    assert.equal(replayRecoveredHistory(db, 'p'), 3, 'nothing comes back');

    // The page has put away what the journal still misses (Alien).
    await setAppState(db, xtreamHistoryRecoveryKey('p'), '');
    const tomorrow = [
        ...today.filter((row) => row.stream_id !== 24),
        film(21, 1, 'FR - Alien (1979) [4K]'),
    ];
    await sync(db, 'movie', tomorrow);
    const later = await his(db);
    assert.equal(later.history[21], WATCHED, 'back another day, at its date');
    assert.equal(later.favorites[23], 'FR - Twin (2000)', 'one only now');
    assert.equal(later.favorites[13], undefined);

    // Cut before the old rows go, once they are gone, once the new ones are
    // there; then run to its end.
    const cut = [
        ...tomorrow.filter((row) => row.stream_id !== 20),
        film(30, 1, 'FR - Heat (1995)'),
    ];
    for (const at of [1, 2, 2]) {
        let passed = 0;
        await assert.rejects(
            sync(db, 'movie', cut, () => {
                if (++passed === at) throw new Error('cut');
            }),
            /cut/
        );
    }
    await sync(db, 'movie', cut);
    const again = await his(db);
    assert.equal(again.favorites[30], 'FR - Heat (1995)');
    assert.equal(again.history[30], WATCHED);
    assert.deepEqual(again.positions[30], [100, OLD]);
    assert.equal(again.favorites[20], undefined);

    // Its history cleared while it was away: only the favourite comes back.
    const without = cut.filter((row) => row.stream_id !== 30);
    await sync(db, 'movie', without);
    await setAppState(db, xtreamHistoryRecoveryKey('p'), '');
    await clearRecentlyViewed(db);
    await sync(db, 'movie', [...without, film(31, 1, 'FR - Heat (1995)')]);
    const cleared = await his(db);
    assert.equal(cleared.favorites[31], 'FR - Heat (1995)');
    assert.deepEqual(cleared.positions[31], [100, OLD]);
    assert.deepEqual(cleared.history, {}, 'a cleared history stays cleared');

    await series(db);
    await channel(db);
    // The names kept go with the account.
    const away = JSON.parse(
        (await getAppState(db, goneTitlesKey('p'))) ?? '[]'
    ).map((row: { title: string }) => row.title);
    assert.ok(away.includes('Dune'), 'a film, whatever the channels do');
    assert.ok(away.includes('FR| CH 100'), 'the only channel not found again');
    await deletePlaylist(db, 'p');
    assert.ok(!(await getAppState(db, goneTitlesKey('p'))));
}

/** A series' episodes have other numbers too: its fresh sheet says them. */
async function series(db: AppDatabase) {
    const show = (id: number) => [
        { series_id: id, category_id: '1', name: 'FR - Show' },
    ];
    await importCatalog(db, 'series', CATEGORIES, show(40));
    await favor(db, 40, 'series');
    const episode = (id: number, number: number, positionSeconds: number) => ({
        ...stop(id, positionSeconds),
        contentType: 'episode' as const,
        seriesXtreamId: 40,
        seasonNumber: 1,
        episodeNumber: number,
    });
    await db.delete(schema.playbackPositions);
    await db.insert(schema.playbackPositions).values([
        episode(1001, 1, 11),
        episode(1002, 2, 12),
        episode(1003, 3, 13),
        episode(1004, 4, 14),
        // Begun again under its new number since: both stay.
        episode(1005, 5, 15),
        episode(2005, 5, 25),
    ]);
    await sync(db, 'series', show(41));
    assert.equal((await his(db)).favorites[41], 'FR - Show');
    const positions = async () =>
        (await db.select().from(schema.playbackPositions)).map((row) => [
            row.seriesXtreamId,
            row.contentXtreamId,
            row.positionSeconds,
            row.updatedAt,
        ]);
    const before = [
        [41, 1001, 11, OLD],
        [41, 1002, 12, OLD],
        [41, 1003, 13, OLD],
        [41, 1004, 14, OLD],
        [41, 1005, 15, OLD],
        [41, 2005, 25, OLD],
    ];
    assert.deepEqual(await positions(), before);

    const sheet = (answer: string) =>
        keepXtreamDetailAnswer(db, {
            playlistId: 'p',
            kind: 'series',
            itemId: '41',
            answer,
        });
    await sheet('not a sheet');
    assert.deepEqual(await positions(), before, 'an unreadable sheet');
    const listed = (id: number, number: number) => ({
        id: String(id),
        season: 1,
        episode_num: number,
    });
    await sheet(
        JSON.stringify({
            episodes: {
                1: [
                    listed(2001, 1),
                    listed(1002, 2),
                    // Two of the same number: never a guess.
                    listed(2003, 3),
                    listed(2013, 3),
                    listed(2005, 5),
                ],
            },
        })
    );
    assert.deepEqual(
        await positions(),
        [
            [41, 2001, 11, OLD],
            [41, 1002, 12, OLD],
            [41, 1003, 13, OLD],
            [41, 1004, 14, OLD],
            [41, 1005, 15, OLD],
            [41, 2005, 25, OLD],
        ],
        'each on its episode, at its date; one unsure or missing waits'
    );
}

/** A channel goes by its name alone; hundreds of his may move at once. */
async function channel(db: AppDatabase) {
    const many = Array.from({ length: 501 }, (_, index) => 100 + index);
    const live = (id: number, moved = 0) => [
        { stream_id: id, category_id: '1', name: 'FR| ONE HD' },
        ...many
            .filter((number) => !moved || number !== 100)
            .map((number) => ({
                stream_id: number + moved,
                category_id: '1',
                name: `FR| CH ${number}`,
            })),
    ];
    await importCatalog(db, 'live', CATEGORIES, live(50));
    await db.insert(schema.favorites).values(
        many.map((number) => ({
            playlistId: 'p',
            xtreamId: number,
            type: 'live' as const,
            title: `FR| CH ${number}`,
        }))
    );
    await favor(db, 50, 'live');
    await watch(db, 50, 'live');
    await sync(db, 'live', live(51, 1000));
    const now = await his(db);
    assert.equal(now.favorites[51], 'FR| ONE HD');
    assert.equal(now.favorites[50], undefined);
    assert.equal(now.favorites[1600], 'FR| CH 600');
    assert.equal(now.history[51], WATCHED);
}
