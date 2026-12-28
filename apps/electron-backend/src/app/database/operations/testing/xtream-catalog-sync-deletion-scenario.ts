import assert from 'node:assert/strict';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { xtreamHistoryRecoveryKey } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../../database.types';
import { addFavorite } from '../favorites.operations';
import type { OperationControl } from '../operation-control';
import { deletePlaylist, getAppState } from '../playlist.operations';
import { syncXtreamCatalog } from './xtream-catalog-sync-devices';
import { category, film, importCatalog } from './xtream-catalog-sync-fixtures';

/** As the worker's pause between two commits: other requests pass first. */
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

async function contentOf(db: AppDatabase, playlistId: string) {
    return db
        .select({ id: schema.content.id, xtreamId: schema.content.xtreamId })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(eq(schema.categories.playlistId, playlistId));
}

/** An account with a favorite, a watched film that will leave, and its keys. */
async function seed(db: AppDatabase, playlistId: string, base: number) {
    await db
        .insert(schema.playlists)
        .values([{ id: playlistId, name: playlistId, type: 'xtream' }]);
    await importCatalog(
        db,
        'movie',
        [category(1, 'Action'), category(2, 'Drame')],
        [
            film(base + 1, 1, 'Alpha'),
            film(base + 2, 1, 'Beta'),
            film(base + 3, 2, 'Gamma'),
            film(base + 4, 2, 'Delta'),
        ],
        playlistId
    );
    const ids = new Map(
        (await contentOf(db, playlistId)).map((row) => [row.xtreamId, row.id])
    );
    await addFavorite(db, ids.get(base + 1) as number, playlistId);
    await db.insert(schema.recentlyViewed).values([
        { contentId: ids.get(base + 1) as number, playlistId },
        { contentId: ids.get(base + 3) as number, playlistId },
    ]);
}

async function keysOf(db: AppDatabase, playlistId: string) {
    return (await db.select({ key: schema.appState.key }).from(schema.appState))
        .map((row) => row.key)
        .filter((key) => key.split(':').includes(playlistId))
        .sort();
}

/** What is left of a deleted account: nothing, whatever ran in between. */
async function assertGone(
    db: AppDatabase,
    playlistId: string,
    keysBefore: string[],
    round: string
) {
    const left = {
        playlists: (
            await db
                .select()
                .from(schema.playlists)
                .where(eq(schema.playlists.id, playlistId))
        ).length,
        categories: (
            await db
                .select()
                .from(schema.categories)
                .where(eq(schema.categories.playlistId, playlistId))
        ).length,
        content: (await contentOf(db, playlistId)).length,
        orphanContent: (
            await db
                .select({ id: schema.content.id })
                .from(schema.content)
                .where(
                    inArray(
                        schema.content.xtreamId,
                        [1, 2, 3, 4, 5, 6].map((n) => 100 + n)
                    )
                )
        ).length,
        favorites: (
            await db
                .select()
                .from(schema.favorites)
                .where(eq(schema.favorites.playlistId, playlistId))
        ).length,
        history: (
            await db
                .select()
                .from(schema.recentlyViewed)
                .where(eq(schema.recentlyViewed.playlistId, playlistId))
        ).length,
    };
    assert.deepEqual(
        left,
        {
            playlists: 0,
            categories: 0,
            content: 0,
            orphanContent: 0,
            favorites: 0,
            history: 0,
        },
        `${round}: nothing of the account is left`
    );
    assert.equal(
        await getAppState(db, xtreamHistoryRecoveryKey(playlistId)),
        null,
        `${round}: no history journal outlives the account`
    );
    const keysAfter = await keysOf(db, playlistId);
    assert.ok(
        keysAfter.every((key) => keysBefore.includes(key)),
        `${round}: the update wrote no key of its own (${keysAfter.join(', ')})`
    );
}

function foreignKeyFailure(error: unknown): boolean {
    for (let at = error; at; at = (at as { cause?: unknown }).cause)
        if ((at as { code?: string }).code === 'SQLITE_CONSTRAINT_FOREIGNKEY')
            return true;
    return false;
}

/**
 * R5-suppression: an account deleted while its update of the day runs. The
 * worker serves other requests between two commits of each, so the deletion
 * can land between any two steps of the update, or the update between any two
 * of the deletion. Each round starts the other one after `at` pauses of the
 * first. Whatever the order, the deletion ends, nothing of the account is
 * left, and the update either finishes or stops on the foreign key (its
 * writes into a gone account refused) — never another error. One that finds
 * the titles already gone writes them back, as after a deletion stopped there
 * (Hugo #3070): the deletion then takes them too. Another account is never
 * touched.
 */
export async function deleted(db: AppDatabase) {
    await seed(db, 'other', 200);
    const otherBefore = (await contentOf(db, 'other')).length;
    const seen = { finished: 0, foreignKey: 0, refilled: 0 };
    const updateOf = (id: string, control?: OperationControl) =>
        syncXtreamCatalog(
            db,
            id,
            'movie',
            [category(1, 'Action !'), category(3, 'Nouveau')],
            [
                film(101, 1, 'Alpha, renamed'),
                film(102, 3, 'Beta'),
                film(105, 3, 'New'),
                film(106, 1, 'New too'),
            ],
            control
        );

    for (const lead of ['update', 'deletion'] as const)
        for (let at = 0; at <= 12; at++) {
            const id = `gone-${lead}-${at}`;
            const round = `${lead} first, the other after ${at} pauses`;
            await seed(db, id, 100);
            const keysBefore = await keysOf(db, id);
            let pauses = 0;
            let release!: () => void;
            const second = new Promise<void>((resolve) => (release = resolve));
            const leading: OperationControl = {
                checkpoint: async () => {
                    if (pauses++ === at) release();
                    await pause();
                },
            };
            const runUpdate = (control: OperationControl) =>
                updateOf(id, control).then(
                    (result) => ({ result, error: undefined }),
                    (error: unknown) => ({ result: undefined, error })
                );
            const runDeletion = (control: OperationControl) =>
                deletePlaylist(db, id, control);
            const quiet: OperationControl = { checkpoint: pause };

            let update: Awaited<ReturnType<typeof runUpdate>>;
            let removal: { success: boolean };
            if (lead === 'update') {
                const first = runUpdate(leading);
                await Promise.race([second, first]);
                [update, removal] = await Promise.all([
                    first,
                    runDeletion(quiet),
                ]);
            } else {
                const first = runDeletion(leading);
                await Promise.race([second, first]);
                [removal, update] = await Promise.all([
                    first,
                    runUpdate(quiet),
                ]);
            }

            assert.deepEqual(removal, { success: true }, `${round}: deleted`);
            if (update.error !== undefined) {
                assert.ok(
                    foreignKeyFailure(update.error),
                    `${round}: only the foreign key stops the update (${String(update.error)})`
                );
                seen.foreignKey++;
            } else {
                assert.equal(update.result?.applied, true, round);
                // All four are new only to an account with no title left.
                if (update.result?.added === 4) seen.refilled++;
                else seen.finished++;
            }
            await assertGone(db, id, keysBefore, round);
        }

    assert.equal(
        (await contentOf(db, 'other')).length,
        otherBefore,
        'the other account keeps its catalog'
    );
    assert.equal(
        (
            await db
                .select()
                .from(schema.recentlyViewed)
                .where(
                    and(
                        eq(schema.recentlyViewed.playlistId, 'other'),
                        inArray(
                            schema.recentlyViewed.contentId,
                            (await contentOf(db, 'other')).map((row) => row.id)
                        )
                    )
                )
        ).length,
        2,
        'and its history'
    );
    // Each way out was reached: the rounds cover the update's steps.
    process.stderr.write(`R5-suppression ${JSON.stringify(seen)}\n`);
    assert.ok(seen.finished > 0, 'an update that finished before');
    assert.ok(seen.foreignKey > 0, 'an update stopped on the foreign key');
    assert.ok(seen.refilled > 0, 'an update that found no title left');

    // Stopped once its titles are gone, before its categories: the account
    // stays, and « Rafraîchir » brings its catalog back.
    await seed(db, 'stopped', 100);
    let steps = 0;
    await assert.rejects(
        deletePlaylist(db, 'stopped', {
            checkpoint: () => {
                if (steps++ === 3) throw new Error('stopped by him');
            },
        }),
        /stopped by him/
    );
    assert.equal((await contentOf(db, 'stopped')).length, 0, 'titles gone');
    const back = await updateOf('stopped');
    assert.equal(back.skipped, undefined, 'never left empty and « à jour »');
    assert.equal(back.added, 4);
    assert.equal((await contentOf(db, 'stopped')).length, 4);
}
