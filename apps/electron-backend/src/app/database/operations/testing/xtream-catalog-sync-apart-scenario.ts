import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import {
    besideTheClicks,
    canSyncCatalogApart,
    syncXtreamCatalogAnswers,
} from '../xtream-catalog-answers';
import {
    category,
    film,
    importCatalog,
    rows,
} from './xtream-catalog-sync-fixtures';

const bytes = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value));
const CATEGORIES = [category(1, 'Action')];
const films = (count: number, extra: Record<string, unknown> = {}) =>
    Array.from({ length: count }, (_, at) =>
        film(1000 + at, 1, `Film ${at}`, extra)
    );

/**
 * 5-ACTUALISER-CATALOGUE-A-PART-F3: the update runs in a worker of its own
 * while the app's one saves a star or a position on another connection.
 */
export async function apart(db: AppDatabase) {
    await importCatalog(db, 'movie', CATEGORIES, films(2500));
    const clicks = new Database(getIptvnatorDatabasePath());
    // Refused at once instead of waiting: a base left closed is seen here.
    clicks.pragma('busy_timeout = 0');
    const star = clicks.prepare(
        "INSERT INTO app_state (key, value) VALUES ('star', '1') ON CONFLICT(key) DO UPDATE SET value = value + 1"
    );
    const written = clicks.prepare(
        "SELECT count(*) AS n FROM content WHERE rating = '9'"
    );
    const steps: number[] = [0];
    const control = besideTheClicks({
        checkpoint: () => {
            star.run();
            steps.push((written.get() as { n: number }).n);
        },
    });
    // Every film changed, 1 500 new: both ways of writing rows.
    const result = await syncXtreamCatalogAnswers(
        db,
        'p',
        'movie',
        bytes(CATEGORIES),
        bytes(films(4000, { rating: '9' })),
        control,
        { apart: true }
    );
    assert.deepEqual(
        [result.applied, result.updated, result.added],
        [true, 2500, 1500]
    );
    assert.equal((await rows(db)).size, 4000);
    const commits = steps.slice(1).map((n, at) => n - steps[at]);
    assert.ok(
        Math.max(...commits) <= 1000,
        `a click waits for 1 000 rows at most (${commits.join(', ')})`
    );
    assert.equal(steps.at(-1), 4000, 'the base is open after the last rows');

    // A real wait: SQLite tries the waiting click again after 1, 2, 5, 10 ms.
    const from = performance.now();
    await besideTheClicks({}).checkpoint?.();
    assert.ok(performance.now() - from >= 8, 'a pause the clicks can use');
    clicks.close();

    // What may run apart: an account imported, whatever its status says.
    const can = (playlistId: string) =>
        canSyncCatalogApart(db, playlistId, 'movie');
    const status = 'xtream-import-status:p:movie';
    assert.equal(await can('p'), true, 'completed');
    await db.delete(schema.appState).where(eq(schema.appState.key, status));
    assert.equal(await can('p'), true, 'imported before the status was kept');

    // A first import writes in one transaction: never beside the clicks.
    await db
        .insert(schema.playlists)
        .values([{ id: 'new', name: 'New', type: 'xtream' }]);
    assert.equal(await can('new'), false, 'never imported');
    const send = (options: { apart?: boolean }) =>
        syncXtreamCatalogAnswers(
            db,
            'new',
            'movie',
            bytes(CATEGORIES),
            bytes(films(3)),
            undefined,
            options
        );
    assert.equal((await send({ apart: true })).skipped, 'not-imported');
    assert.equal(await can('new'), false, 'and nothing of it is written');
    assert.equal((await send({})).added, 3, 'the app’s worker imports it');
    assert.equal(await can('new'), true);
}
