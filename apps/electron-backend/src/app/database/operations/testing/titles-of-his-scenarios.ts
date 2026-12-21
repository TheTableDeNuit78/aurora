import { and, eq, sql } from 'drizzle-orm';
import { closeDatabase, initDatabase } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { getCategories, saveCategories } from '../category.operations';
import {
    clearXtreamImportCache,
    hasContent,
    saveContent,
} from '../content.operations';
import { getAppState, setAppState } from '../playlist.operations';
import { syncXtreamCatalog } from '../xtream-catalog-sync';
import {
    beginHistoryRecovery,
    readHistoryRecovery,
    replayRecoveredHistory,
} from '../xtream-history-recovery';
import { category, film, importCatalog } from './xtream-catalog-sync-fixtures';

/**
 * 3R-REPRENDRE-DONNEES-CATALOGUE-F5: an account that holds the titles of his
 * favorites and his history, not its catalog, against the initialized SQLite
 * database. Each scenario prints what it saw, as JSON;
 * `titles-of-his.sqlite.spec.ts` checks it.
 */
const STATUS = 'xtream-import-status:p:movie';
/** The provider's order: neither the ids' nor the alphabet's. */
const provider = [
    category(2, 'FR - Drame'),
    category(1, 'FR - Action'),
    category(4, 'FR - Comédie'),
    category(3, 'FR - Thriller'),
];
const WATCHED = 301;
const FAVORITE = 103;
const films = [
    film(201, 2, 'FR - Alpha'),
    film(101, 1, 'FR - Beta'),
    film(FAVORITE, 1, 'FR - Gamma'),
    film(401, 4, 'FR - Delta'),
    film(WATCHED, 3, 'FR - Epsilon'),
    film(302, 3, 'FR - Zeta'),
];

async function contentId(db: AppDatabase, xtreamId: number) {
    return (
        await db
            .select({ id: schema.content.id })
            .from(schema.content)
            .where(eq(schema.content.xtreamId, xtreamId))
    ).map((row) => row.id);
}

/** One film watched, another a favorite. */
async function watchAndLike(db: AppDatabase) {
    const [watched] = await contentId(db, WATCHED);
    const [favorite] = await contentId(db, FAVORITE);
    db.insert(schema.recentlyViewed)
        .values({ contentId: watched, playlistId: 'p' })
        .run();
    db.insert(schema.favorites)
        .values({
            contentId: favorite,
            playlistId: 'p',
            xtreamId: FAVORITE,
            type: 'movie',
            title: 'FR - Gamma',
        })
        .run();
}

/**
 * What « Reprendre tes données » leaves: his two films and their categories,
 * in the order of their old ids, and no status.
 */
async function takenBack(db: AppDatabase) {
    await saveCategories(
        db,
        'p',
        [category(1, 'FR - Action'), category(3, 'FR - Thriller')],
        'movies'
    );
    await saveContent(
        db,
        'p',
        films.filter((item) => [WATCHED, FAVORITE].includes(item.stream_id)),
        'movie'
    );
    await watchAndLike(db);
    db.delete(schema.appState).where(eq(schema.appState.key, STATUS)).run();
}

async function state(db: AppDatabase) {
    const named = async (
        table: typeof schema.recentlyViewed | typeof schema.favorites
    ) =>
        (
            await db
                .select({ xtreamId: schema.content.xtreamId })
                .from(table)
                .innerJoin(
                    schema.content,
                    eq(table.contentId, schema.content.id)
                )
        ).map((row) => row.xtreamId);
    const filed = await db
        .select({
            film: schema.content.xtreamId,
            category: schema.categories.xtreamId,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, 'p'),
                eq(schema.categories.type, 'movies')
            )
        )
        .orderBy(schema.content.xtreamId);
    return {
        // As Films reads them: « ordre du serveur ».
        categories: (await getCategories(db, 'p', 'movies')).map(
            (row) => row.xtream_id
        ),
        films: filed.map((row) => `${row.film}:${row.category}`),
        history: await named(schema.recentlyViewed),
        favorites: await named(schema.favorites),
        status: await getAppState(db, STATUS),
        hasContent: await hasContent(db, 'p', 'movie'),
        orphans: db.all(sql.raw('PRAGMA foreign_key_check')),
    };
}

/** Films opened first: the account's route imports the catalog. */
async function route(db: AppDatabase) {
    await takenBack(db);
    const before = await state(db);
    const ids = [
        ...(await contentId(db, WATCHED)),
        ...(await contentId(db, FAVORITE)),
    ];
    await saveCategories(db, 'p', provider, 'movies');
    const categoriesSaved = await getCategories(db, 'p', 'movies');
    // Saved again (a retry): the ids the window just read stay.
    await saveCategories(db, 'p', provider, 'movies');
    const savedAgain = await getCategories(db, 'p', 'movies');
    await saveContent(db, 'p', films, 'movie');
    await setAppState(db, STATUS, 'completed');
    return {
        before,
        after: await state(db),
        sameCategories:
            JSON.stringify(categoriesSaved) === JSON.stringify(savedAgain),
        sameTitles:
            JSON.stringify(ids) ===
            JSON.stringify([
                ...(await contentId(db, WATCHED)),
                ...(await contentId(db, FAVORITE)),
            ]),
    };
}

/** The app's own preparation at startup, the account not opened. */
async function prepared(db: AppDatabase) {
    await takenBack(db);
    const result = await syncXtreamCatalog(db, 'p', 'movie', provider, films);
    const after = await state(db);
    const again = await syncXtreamCatalog(db, 'p', 'movie', provider, films);
    return { result, after, again };
}

/** An import that failed is emptied; the next one writes the catalog whole. */
async function failedImport(db: AppDatabase) {
    await importCatalog(db, 'movie', provider, films);
    await watchAndLike(db);
    await setAppState(db, STATUS, 'failed');
    await clearXtreamImportCache(db, 'p', 'movie');
    const emptied = await state(db);
    await saveCategories(db, 'p', provider, 'movies');
    await saveContent(db, 'p', films, 'movie');
    await setAppState(db, STATUS, 'completed');
    return { emptied, after: await state(db) };
}

/**
 * The same, his history parked in the journal first (an address changed, a
 * confirmed re-import): `journaled` by a journal of these films, or of
 * another type alone.
 */
async function journaledImport(
    db: AppDatabase,
    contentTypes: ('live' | 'movie' | 'series')[]
) {
    await importCatalog(db, 'movie', provider, films);
    await watchAndLike(db);
    beginHistoryRecovery(db, 'p', {
        version: 1,
        contentTypes,
        recentlyViewed: [],
    });
    await setAppState(db, STATUS, 'failed');
    await clearXtreamImportCache(db, 'p', 'movie');
    const emptied = await state(db);
    const parked = readHistoryRecovery(db, 'p')?.recentlyViewed.map(
        (row) => row.xtreamId
    );
    await saveCategories(db, 'p', provider, 'movies');
    await saveContent(db, 'p', films, 'movie');
    await setAppState(db, STATUS, 'completed');
    replayRecoveredHistory(db, 'p');
    return { emptied, parked, after: await state(db) };
}

/** A whole catalog, all its titles his: an import wrote it, nothing moves. */
async function allHis(db: AppDatabase) {
    const two = films.filter((item) =>
        [WATCHED, FAVORITE].includes(item.stream_id)
    );
    const theirs = [category(3, 'FR - Thriller'), category(1, 'FR - Action')];
    await importCatalog(db, 'movie', theirs, two);
    await watchAndLike(db);
    const before = await getCategories(db, 'p', 'movies');
    await saveCategories(db, 'p', theirs, 'movies');
    const saved = await saveContent(db, 'p', films, 'movie');
    return {
        saved: saved.count,
        same:
            JSON.stringify(before) ===
            JSON.stringify(await getCategories(db, 'p', 'movies')),
        after: await state(db),
    };
}

const scenarios: Record<string, (db: AppDatabase) => Promise<unknown>> = {
    route,
    prepared,
    failedImport,
    journaled: (db) => journaledImport(db, ['live', 'movie', 'series']),
    journaledElsewhere: (db) => journaledImport(db, ['series']),
    allHis,
};

async function main() {
    if (!process.env['IPTVNATOR_E2E_DATA_DIR']) throw new Error('no data dir');
    console.log = () => undefined;
    const db = await initDatabase();
    await db
        .insert(schema.playlists)
        .values({ id: 'p', name: 'Source', type: 'xtream' as const });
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
