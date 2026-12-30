import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';
import { and, eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { saveCategories } from '../category.operations';
import { toXtreamContentValue } from '../content.operations';
import { chunkValues } from '../operation-control';
import { importXtreamCatalogFirst } from '../xtream-catalog-first-import';
import { syncXtreamCatalog } from '../xtream-catalog-sync';
import {
    INSERT_ROWS_PER_STATEMENT,
    normalizeXtreamContentValues,
} from '../xtream-content-operation-steps';
import {
    category,
    film,
    importCatalog,
    rows,
    type Type,
} from './xtream-catalog-sync-fixtures';

/** drizzle keeps the better-sqlite3 connection as `$client` (`backup-base.ts`). */
const sqliteOf = (db: AppDatabase) =>
    (db as unknown as { $client: Database.Database }).$client;

/** The SQL of every statement prepared on the connection while `run` runs. */
async function preparedDuring<T>(
    db: AppDatabase,
    run: () => Promise<T>
): Promise<{ result: T; prepared: string[] }> {
    const client = sqliteOf(db);
    const prepare = client.prepare;
    const prepared: string[] = [];
    client.prepare = function (this: Database.Database, source: string) {
        prepared.push(source);
        return prepare.call(this, source);
    } as Database.Database['prepare'];
    try {
        return { result: await run(), prepared };
    } finally {
        client.prepare = prepare;
    }
}

const titlesFound = (db: AppDatabase, word: string) =>
    (
        sqliteOf(db)
            .prepare(
                'SELECT count(*) AS n FROM content_title_fts WHERE content_title_fts MATCH ?'
            )
            .get(word) as { n: number }
    ).n;

const FILMS = 1000;

/**
 * 3R-ACTUALISER-PREPARE-PAR-LIGNE-REGRESSION-F1 (the 2, 21 Dec 2026:
 * « Actualiser » 665 → 997 ms on 106 522 films since 9e2eafa5ca) — the
 * cause's lock, without a millisecond: SQLite compiles the title index's folded
 * triggers into every statement that renames a row (0.3 ms a `prepare`), so an
 * update of 1 000 changed films prepares one UPDATE of `content` per set of
 * changed columns — three here —, never one per film. The rows and the title
 * index still say what the provider sent: « Cœur » found as « coeur ».
 */
export async function prepares(db: AppDatabase) {
    const categories = [category(1, 'Action')];
    const ids = Array.from({ length: FILMS }, (_, at) => 1000 + at);
    await importCatalog(
        db,
        'movie',
        categories,
        ids.map((id) => film(id, 1, `Film ${id}`))
    );

    // Three sets of columns: the rating alone; a new title (its resolved
    // columns dropped with it); a new title and a new rating.
    const renamed = (at: number) => at % 4 !== 0;
    const rerated = (at: number) => !renamed(at) || at % 3 === 0;
    const sent = ids.map((id, at) =>
        film(
            id,
            1,
            renamed(at) ? `Cœur ${id}` : `Film ${id}`,
            rerated(at) ? { rating: '8' } : {}
        )
    );

    const { result, prepared } = await preparedDuring(db, () =>
        syncXtreamCatalog(db, 'p', 'movie', categories, sent)
    );

    assert.equal(result.applied, true, 'the update applies');
    assert.equal(result.updated, FILMS, 'every film changed');
    const updates = prepared.filter((source) =>
        /^update "content" /i.test(source)
    );
    assert.equal(
        updates.length,
        3,
        `one UPDATE of content per set of columns, not one per film (${updates.length} prepared)`
    );

    const after = await rows(db);
    ids.forEach((id, at) => {
        const row = after.get(id);
        assert.equal(
            row?.title,
            renamed(at) ? `Cœur ${id}` : `Film ${id}`,
            `${id} title`
        );
        assert.equal(row?.rating, rerated(at) ? '8' : '6', `${id} rating`);
    });
    const renamedCount = ids.filter((_, at) => renamed(at)).length;
    assert.equal(
        titlesFound(db, 'coeur'),
        renamedCount,
        'the folded title is indexed'
    );
    assert.equal(
        titlesFound(db, 'film'),
        FILMS - renamedCount,
        'the old titles left the index'
    );
}

const SERIES_SENT = 1050;
const CHANNELS_SENT = 150;

/**
 * 1,050 series: ten full chunks and a last one of 50. One in five titled
 * « Cœur … » (the folded index), one in three with its list's backdrop (the
 * others leave `backdropUrl` undefined), one in seven without a rating; two
 * sent twice — in their own chunk, and again in the last one —, kept once.
 */
function seriesSent(): Array<Record<string, unknown>> {
    const sent: Array<Record<string, unknown>> = Array.from(
        { length: SERIES_SENT - 2 },
        (_, at) => ({
            series_id: 5000 + at,
            category_id: String(1 + (at % 2)),
            name: at % 5 === 0 ? `Cœur ${at}` : `Série ${at}`,
            cover: `https://posters.example.invalid/s${at}.jpg`,
            rating: at % 7 === 0 ? '' : '7.5',
            last_modified: '1700000000',
            ...(at % 3 === 0
                ? {
                      backdrop_path: [
                          `https://backdrops.example.invalid/${at}.jpg`,
                      ],
                  }
                : {}),
        })
    );
    sent.splice(50, 0, { ...sent[3], name: 'Doublon dans son paquet' });
    sent.push({ ...sent[10], name: 'Doublon du dernier paquet' });
    return sent;
}

/** 150 channels: a full chunk and 50, with and without a guide or catch-up. */
function channelsSent(): Array<Record<string, unknown>> {
    return Array.from({ length: CHANNELS_SENT }, (_, at) => ({
        stream_id: 9000 + at,
        category_id: '1',
        name: `Chaîne ${at}`,
        stream_icon:
            at % 4 === 0 ? '' : `https://logos.example.invalid/${at}.png`,
        epg_channel_id: at % 2 === 0 ? `chaine${at}.fr` : '',
        tv_archive: at % 3 === 0 ? 1 : 0,
        tv_archive_duration: at % 3 === 0 ? 7 : 0,
        direct_source:
            at % 10 === 0 ? `https://direct.example.invalid/${at}.ts` : '',
        added: '1700000000',
    }));
}

const dbTypeOf = (type: Type) => (type === 'movie' ? 'movies' : type);

/** The rows as every import wrote them before: the builder, chunk by chunk. */
async function writeByBuilder(
    db: AppDatabase,
    playlistId: string,
    type: Type,
    categories: ReturnType<typeof category>[],
    streams: Array<Record<string, unknown>>
): Promise<void> {
    await saveCategories(db, playlistId, categories, dbTypeOf(type));
    const written = await db
        .select({
            id: schema.categories.id,
            xtreamId: schema.categories.xtreamId,
        })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbTypeOf(type))
            )
        );
    const values = normalizeXtreamContentValues(
        streams,
        type,
        written,
        toXtreamContentValue
    );
    db.transaction((tx) => {
        for (const chunk of chunkValues(values, INSERT_ROWS_PER_STATEMENT))
            tx.insert(schema.content)
                .values(chunk)
                .onConflictDoNothing({
                    target: [
                        schema.content.categoryId,
                        schema.content.type,
                        schema.content.xtreamId,
                    ],
                })
                .run();
    });
}

/** An account's rows of one type, in their order, each column but its ids. */
async function writtenRows(db: AppDatabase, playlistId: string, type: Type) {
    const all = await db
        .select({
            row: schema.content,
            categoryXtreamId: schema.categories.xtreamId,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, type)
            )
        )
        .orderBy(schema.content.id);
    return all.map(({ row, categoryXtreamId }) => {
        const columns: Record<string, unknown> = { ...row, categoryXtreamId };
        delete columns['id'];
        delete columns['categoryId'];
        return columns;
    });
}

/**
 * 3R-IMPORT-SERIES-LENTEUR-NUIT21-F2 (the 2, 21 Dec 2026: the series import
 * slower since 9e2eafa5ca) — the cause's lock, without a millisecond: each
 * INSERT of `content` prepared compiles the title index's folded trigger, and
 * the builder prepared one per 100 rows. An import and a first import now
 * prepare one INSERT for all their full chunks and one for the last, shorter
 * chunk — two, never one per chunk —, and write exactly the builder's rows
 * (a field left undefined: NULL), duplicates skipped, the index whole.
 */
export async function importPrepares(db: AppDatabase) {
    await db.insert(schema.playlists).values([
        { id: 'q', name: 'Builder', type: 'xtream' },
        { id: 'r', name: 'First import', type: 'xtream' },
    ]);
    const categories = [category(1, 'Drame'), category(2, 'Comédie')];
    const cases: Array<[Type, Array<Record<string, unknown>>, number]> = [
        ['series', seriesSent(), SERIES_SENT - 2],
        ['live', channelsSent(), CHANNELS_SENT],
    ];
    for (const [type, sent, kept] of cases) {
        const imported = await preparedDuring(db, () =>
            importCatalog(db, type, categories, sent, 'p')
        );
        const firstImport = await preparedDuring(db, () =>
            importXtreamCatalogFirst(db, 'r', type, categories, sent)
        );
        for (const [path, prepared] of [
            ['import', imported.prepared],
            ['first import', firstImport.prepared],
        ] as const) {
            const inserts = prepared.filter((source) =>
                /^insert into "content" /i.test(source)
            );
            assert.equal(
                inserts.length,
                2,
                `${type}, ${path}: one INSERT for the full chunks and one for the last, not one per chunk (${inserts.length} prepared)`
            );
        }

        await writeByBuilder(db, 'q', type, categories, sent);
        const reference = await writtenRows(db, 'q', type);
        assert.equal(reference.length, kept, `${type}: the builder's rows`);
        assert.deepEqual(
            await writtenRows(db, 'p', type),
            reference,
            `${type}: the import writes the builder's rows`
        );
        assert.deepEqual(
            await writtenRows(db, 'r', type),
            reference,
            `${type}: the first import writes the builder's rows`
        );
    }

    // Rank 1: SQLite compares an external-content index with its table only then.
    sqliteOf(db)
        .prepare(
            "INSERT INTO content_title_fts(content_title_fts, rank) VALUES ('integrity-check', 1)"
        )
        .run();
    // The two sent twice are renamed « Doublon … » and skipped: not counted.
    const folded = seriesSent().filter((series) =>
        String(series['name']).startsWith('Cœur')
    ).length;
    assert.equal(
        titlesFound(db, 'coeur'),
        3 * folded,
        "each account's « Cœur » found as « coeur »"
    );
}
