import { and, eq, inArray, sql } from 'drizzle-orm';
import { closeDatabase, initDatabase } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { saveCategories } from '../category.operations';
import { saveContent } from '../content.operations';
import { getAppState, setAppState } from '../playlist.operations';
import { syncXtreamCatalogAnswers } from '../xtream-catalog-answers';
import { importXtreamCatalogFirst } from '../xtream-catalog-first-import';
import { syncXtreamCatalog } from '../xtream-catalog-sync';
import { category, film } from './xtream-catalog-sync-fixtures';

/**
 * 3B-COMPTE-NEUF-PREPARE: the first import of a catalog by the update in
 * place, against the initialized SQLite database. Each scenario prints what
 * it saw, as JSON; `xtream-catalog-first-import.sqlite.spec.ts` checks it.
 */
const STATUS = 'xtream-import-status:p1:movie';
const categories = [category(1, 'Action'), category(2, 'Drame')];
const films = [
    film(101, 1, 'Alpha'),
    film(102, 2, 'Beta'),
    film(103, 1, 'Gamma', { tmdb: '55', container_extension: 'mkv' }),
];
const bytes = (value: string) => new TextEncoder().encode(value);

async function categoryIds(db: AppDatabase, playlistId: string) {
    return (
        await db
            .select({ id: schema.categories.id })
            .from(schema.categories)
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.categories.type, 'movies')
                )
            )
    ).map((row) => row.id);
}

async function contentRows(db: AppDatabase, playlistId: string) {
    const ids = await categoryIds(db, playlistId);
    if (ids.length === 0) return [];
    return db
        .select()
        .from(schema.content)
        .where(inArray(schema.content.categoryId, ids))
        .orderBy(schema.content.xtreamId);
}

/** Each row's non-null columns, the auto id left out. */
async function nonNullColumns(db: AppDatabase, playlistId: string) {
    return (await contentRows(db, playlistId)).map((row) =>
        Object.keys(row)
            .filter(
                (column) =>
                    column !== 'id' &&
                    (row as Record<string, unknown>)[column] !== null
            )
            .sort()
    );
}

async function state(db: AppDatabase, playlistId = 'p1') {
    return {
        rows: (await contentRows(db, playlistId)).length,
        categories: (await categoryIds(db, playlistId)).length,
        status: await getAppState(
            db,
            `xtream-import-status:${playlistId}:movie`
        ),
    };
}

/** Essay 1: a type never imported, an empty base, written whole. */
async function first(db: AppDatabase) {
    const result = await syncXtreamCatalog(
        db,
        'p1',
        'movie',
        categories,
        films
    );
    // The same films through `DB_SAVE_CONTENT`'s path, for another account.
    await saveCategories(db, 'p2', categories, 'movies');
    await saveContent(db, 'p2', films, 'movie');
    const colonnesSync = await nonNullColumns(db, 'p1');
    const colonnesImport = await nonNullColumns(db, 'p2');
    const status = await getAppState(db, STATUS);
    const written = await state(db);
    // Now an update by difference, like any imported catalog.
    const again = await syncXtreamCatalog(db, 'p1', 'movie', categories, films);
    return { result, colonnesSync, colonnesImport, status, written, again };
}

/** Essay 2: an import failed, running or stopped stays refused. */
async function refused(db: AppDatabase) {
    const seen = [];
    for (const value of ['failed', 'importing', 'cancelled']) {
        await setAppState(db, STATUS, value);
        const result = await syncXtreamCatalog(
            db,
            'p1',
            'movie',
            categories,
            films
        );
        // The worker's own check, in its transaction: the status read there.
        const direct = await importXtreamCatalogFirst(
            db,
            'p1',
            'movie',
            categories,
            films
        );
        seen.push({
            value,
            skipped: result.skipped,
            direct,
            ...(await state(db)),
        });
    }
    return seen;
}

/** Essay 3: a list not read, then a failure inside the write. */
async function rolledBack(db: AppDatabase) {
    const unreadable = await syncXtreamCatalogAnswers(
        db,
        'p1',
        'movie',
        bytes(JSON.stringify(categories)),
        bytes('<html>Service indisponible</html>')
    );
    const afterUnreadable = await state(db);
    // The status is the last write: it fails once the rows are in.
    db.run(
        sql.raw(
            `CREATE TEMP TRIGGER first_import_fails BEFORE INSERT ON app_state
             WHEN NEW.key = '${STATUS}'
             BEGIN SELECT RAISE(ABORT, 'first import refused'); END`
        )
    );
    let error = '';
    try {
        await syncXtreamCatalog(db, 'p1', 'movie', categories, films);
    } catch (thrown) {
        error = thrown instanceof Error ? thrown.message : String(thrown);
    }
    const afterFailure = await state(db);
    db.run(sql.raw('DROP TRIGGER first_import_fails'));
    // Tried again at the next pass: written whole.
    const retried = await syncXtreamCatalog(
        db,
        'p1',
        'movie',
        categories,
        films
    );
    return {
        unreadable,
        afterUnreadable,
        error,
        afterFailure,
        retried,
        afterRetry: await state(db),
    };
}

/** The account's route imports it at the same time. */
async function race(db: AppDatabase) {
    // The route saved its categories, not yet its rows: the first import
    // fills them, and the route's rows then find theirs (no double).
    await saveCategories(db, 'p1', categories, 'movies');
    const afterCategories = await syncXtreamCatalog(
        db,
        'p1',
        'movie',
        categories,
        films
    );
    const routeRows = await saveContent(db, 'p1', films, 'movie');
    const both = await state(db);
    // Checked again inside the transaction: the route's `importing`, or its
    // first rows, and nothing is written.
    await setAppState(db, 'xtream-import-status:p2:movie', 'importing');
    const whileImporting = await importXtreamCatalogFirst(
        db,
        'p2',
        'movie',
        categories,
        films
    );
    await saveCategories(db, 'p3', categories, 'movies');
    await saveContent(db, 'p3', films.slice(0, 1), 'movie');
    // (`saveContent` wrote `importing`: only the rows say no here.)
    await setAppState(db, 'xtream-import-status:p3:movie', 'idle');
    const withRows = await importXtreamCatalogFirst(
        db,
        'p3',
        'movie',
        categories,
        films
    );
    // Emptied before a new import (`'idle'`): imported like a new one.
    await setAppState(db, 'xtream-import-status:p4:movie', 'idle');
    const idle = await syncXtreamCatalog(db, 'p4', 'movie', categories, films);
    return {
        afterCategories,
        routeRows,
        both,
        whileImporting,
        p2: await state(db, 'p2'),
        withRows,
        p3: await state(db, 'p3'),
        idle,
        p4: await state(db, 'p4'),
    };
}

/** The provider's list was empty at the import, which completed (Hugo #3070). */
async function completedEmpty(db: AppDatabase) {
    // Written apart, as the update of any catalog once imported.
    const sync = (cats: typeof categories, streams: typeof films) =>
        syncXtreamCatalog(db, 'p1', 'movie', cats, streams, undefined, {
            apart: true,
        });
    await setAppState(db, STATUS, 'completed');
    const stillEmpty = await sync(categories, []);
    // Titles with nowhere to go are not a list read.
    const nowhere = await sync([], films);
    const before = await state(db);
    const filled = await sync(categories, films);
    return { stillEmpty, nowhere, before, filled, after: await state(db) };
}

const scenarios: Record<string, (db: AppDatabase) => Promise<unknown>> = {
    first,
    refused,
    rolledBack,
    race,
    completedEmpty,
};

async function main() {
    if (!process.env['IPTVNATOR_E2E_DATA_DIR']) throw new Error('no data dir');
    console.log = () => undefined;
    const db = await initDatabase();
    await db.insert(schema.playlists).values(
        ['p1', 'p2', 'p3', 'p4'].map((id) => ({
            id,
            name: `Source ${id}`,
            type: 'xtream' as const,
        }))
    );
    const scenario = scenarios[process.argv[2] ?? ''];
    if (!scenario) throw new Error(`unknown scenario ${process.argv[2]}`);
    const seen = await scenario(db);
    closeDatabase();
    process.stdout.write(JSON.stringify(seen));
}
main().catch((error) => {
    console.error(error);
    closeDatabase();
    process.exitCode = 1;
});
