import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import { closeDatabase, initDatabase } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { updateCategoryVisibility } from '../category.operations';
import { addFavorite, getFavorites } from '../favorites.operations';
import { getAppState, setAppState } from '../playlist.operations';
import {
    syncXtreamCatalog,
    syncXtreamCatalogAnswers,
} from './xtream-catalog-sync-devices';
import {
    category,
    film,
    importCatalog,
    rows,
} from './xtream-catalog-sync-fixtures';
import { apart } from './xtream-catalog-sync-apart-scenario';
import { deleted } from './xtream-catalog-sync-deletion-scenario';
import { history } from './xtream-catalog-sync-history-scenario';
import { replaced } from './xtream-catalog-sync-replaced-scenario';
import {
    importPrepares,
    prepares,
} from './xtream-catalog-sync-prepare-scenario';
import { same } from './xtream-catalog-sync-same-scenario';
import {
    SERIES_BACKDROP_FILL_DONE,
    seriesBackdropFillKey,
} from '../xtream-series-backdrop-fill';
import {
    getXtreamDetailAnswers,
    keepXtreamDetailAnswer,
} from '../xtream-detail-answers.operations';

async function categoryRows(db: AppDatabase) {
    const all = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.playlistId, 'p'));
    return new Map(all.map((row) => [row.xtreamId, row]));
}

/** Kept rows keep their ids, their favorite, history and resolved columns. */
async function difference(db: AppDatabase) {
    const categories = [category(1, 'Action'), category(2, 'Drame')];
    await importCatalog(db, 'movie', categories, [
        film(101, 1, 'Alpha'),
        film(102, 1, 'Beta'),
        film(103, 1, 'Gamma'),
        film(104, 2, 'Delta'),
        film(105, 2, 'Epsilon'),
    ]);
    const before = await rows(db);
    const id = (xtreamId: number) => before.get(xtreamId)?.id as number;
    for (const xtreamId of [101, 102])
        await db
            .update(schema.content)
            .set({ tmdbId: 11, releaseYear: 2001, originalTitle: 'Original' })
            .where(eq(schema.content.id, id(xtreamId)));
    await addFavorite(db, id(101), 'p');
    await db.insert(schema.recentlyViewed).values([
        { contentId: id(104), playlistId: 'p' },
        { contentId: id(105), playlistId: 'p' },
        { contentId: id(103), playlistId: 'p' },
    ]);
    for (const itemId of ['101', '102', '103'])
        await keepXtreamDetailAnswer(db, {
            playlistId: 'p',
            kind: 'vod',
            itemId,
            answer: '{}',
        });

    const result = await syncXtreamCatalog(db, 'p', 'movie', categories, [
        film(101, 1, 'Alpha'),
        film(102, 1, 'Beta (2024)'),
        film(104, 1, 'Delta', { rating: '7.5' }),
        film(105, 2, 'Epsilon'),
        film(106, 2, 'Zeta'),
    ]);
    assert.deepEqual(result, {
        success: true,
        applied: true,
        added: 1,
        updated: 2,
        removed: 1,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
        addedIds: [106],
        historyKept: 1,
    });
    const after = await rows(db);
    for (const xtreamId of [101, 102, 104, 105])
        assert.equal(after.get(xtreamId)?.id, id(xtreamId), `${xtreamId} id`);
    assert.equal(after.has(103), false, 'the gone film is removed');
    assert.equal(after.get(106)?.title, 'Zeta', 'the new film is added');
    assert.equal(after.get(101)?.tmdbId, 11, 'resolved columns stay');
    assert.equal(after.get(101)?.originalTitle, 'Original');
    assert.equal(after.get(102)?.title, 'Beta (2024)');
    assert.equal(after.get(102)?.tmdbId, null, 'a new title drops its TMDB id');
    assert.equal(after.get(102)?.releaseYear, null);
    const cats = await categoryRows(db);
    assert.equal(after.get(104)?.categoryId, cats.get(1)?.id, 'moved');
    assert.equal(after.get(104)?.rating, '7.5');
    assert.equal((await getFavorites(db, 'p'))[0]?.id, id(101));
    const history = await db.select().from(schema.recentlyViewed);
    assert.deepEqual(
        history.map((row) => row.contentId).sort(),
        [id(104), id(105)].sort(),
        'history stays on kept rows; the gone film takes its own'
    );
    assert.deepEqual(
        (await getXtreamDetailAnswers(db, 'p')).map((row) => row.itemId),
        ['101'],
        'only the renamed and gone sheets are forgotten'
    );
    const again = await syncXtreamCatalog(db, 'p', 'movie', categories, [
        film(101, 1, 'Alpha'),
        film(102, 1, 'Beta (2024)'),
        film(104, 1, 'Delta', { rating: '7.5' }),
        film(105, 2, 'Epsilon'),
        film(106, 2, 'Zeta'),
    ]);
    assert.equal(again.updated + again.added + again.removed, 0, 'idempotent');
    assert.equal(again.addedIds, undefined, 'nothing new, no list');
}

/** Nothing written for an empty, unknown or shrunken list. */
async function guards(db: AppDatabase) {
    const categories = [category(1, 'Action')];
    const films = Array.from({ length: 60 }, (_, at) =>
        film(500 + at, 1, `Film ${at}`)
    );
    await importCatalog(db, 'movie', categories, films);
    const count = async () => (await rows(db)).size;
    const sync = (cats: typeof categories, streams: typeof films) =>
        syncXtreamCatalog(db, 'p', 'movie', cats, streams);
    assert.equal((await sync(categories, [])).skipped, 'empty');
    assert.equal((await sync([], films)).skipped, 'empty');
    assert.equal(
        (await sync(categories, [film(9, 77, 'Unknown category')])).skipped,
        'empty',
        'rows of no listed category count as none'
    );
    const shrunk = await sync(categories, films.slice(0, 47));
    assert.equal(shrunk.applied, false);
    assert.equal(shrunk.skipped, 'shrunk');
    assert.equal(await count(), 60, 'a shrunken list changes nothing');
    const kept = await sync(categories, films.slice(0, 48));
    assert.equal(kept.applied, true, '80 % kept is applied');
    assert.equal(kept.removed, 12);
    assert.equal(await count(), 48);
    await setAppState(db, 'xtream-import-status:p:movie', 'importing');
    assert.equal((await sync(categories, films)).skipped, 'not-imported');
    await setAppState(db, 'xtream-import-status:p:movie', 'completed');
    // A never imported one is imported whole: see
    // xtream-catalog-first-import.sqlite.spec.ts. One completed empty is up to
    // date while the provider lists nothing, then filled (Hugo #3070).
    await setAppState(db, 'xtream-import-status:p:live', 'completed');
    const channels = (cats: typeof categories, streams: typeof films) =>
        syncXtreamCatalog(db, 'p', 'live', cats, streams);
    const empty = await channels(categories, []);
    assert.equal(empty.applied, true, 'empty on both sides: up to date');
    assert.equal(
        (await channels([], films)).skipped,
        'empty',
        'titles with nowhere to go are not a list read'
    );
    assert.equal((await channels(categories, films)).added, 60, 'filled');
}

/** New, renamed and gone categories; a hidden choice stays. */
async function categories(db: AppDatabase) {
    await importCatalog(
        db,
        'movie',
        [category(1, 'Action'), category(2, 'Drame'), category(3, 'Vieux')],
        [
            film(201, 1, 'A'),
            film(202, 2, 'B'),
            film(203, 3, 'C'),
            film(204, 3, 'D'),
        ]
    );
    const before = await categoryRows(db);
    const filmsBefore = await rows(db);
    await updateCategoryVisibility(
        db,
        [before.get(2)?.id as number],
        true,
        true
    );
    const result = await syncXtreamCatalog(
        db,
        'p',
        'movie',
        [category(1, 'Action !'), category(2, 'Drame'), category(4, 'Nouveau')],
        [
            film(201, 1, 'A'),
            film(202, 2, 'B'),
            film(203, 4, 'C'),
            film(205, 4, 'E'),
        ]
    );
    assert.equal(result.categoriesAdded, 1);
    assert.equal(result.categoriesRenamed, 1);
    assert.equal(result.categoriesRemoved, 1);
    const cats = await categoryRows(db);
    assert.equal(cats.get(1)?.name, 'Action !');
    assert.equal(cats.get(2)?.hidden, true, 'the hidden choice stays');
    assert.equal(cats.has(3), false);
    assert.equal(cats.get(4)?.hidden, false);
    const after = await rows(db);
    assert.equal(after.get(203)?.id, filmsBefore.get(203)?.id, 'moved, kept');
    assert.equal(after.get(203)?.categoryId, cats.get(4)?.id);
    assert.equal(after.has(204), false);
    assert.equal(after.get(205)?.categoryId, cats.get(4)?.id);
}

/** A favorite whose film left comes back with it; a channel's columns change. */
async function returns(db: AppDatabase) {
    const categories = [category(1, 'Action')];
    await importCatalog(db, 'movie', categories, [
        film(301, 1, 'One'),
        film(302, 1, 'Two'),
    ]);
    await addFavorite(db, (await rows(db)).get(302)?.id as number, 'p');
    await syncXtreamCatalog(db, 'p', 'movie', categories, [
        film(301, 1, 'One'),
    ]);
    assert.equal((await getFavorites(db, 'p'))[0]?.id, null, 'left');
    await syncXtreamCatalog(db, 'p', 'movie', categories, [
        film(301, 1, 'One'),
        film(302, 1, 'Two'),
    ]);
    assert.equal(
        (await getFavorites(db, 'p'))[0]?.id,
        (await rows(db)).get(302)?.id,
        'the favorite follows its film back'
    );

    const channel = (epg: string, archive: number) => ({
        stream_id: 401,
        category_id: '1',
        name: 'Channel',
        epg_channel_id: epg,
        tv_archive: archive,
        tv_archive_duration: archive * 3,
    });
    await importCatalog(db, 'live', categories, [channel('a', 0)]);
    const live = (await rows(db, 'live')).get(401);
    const result = await syncXtreamCatalog(db, 'p', 'live', categories, [
        channel('b', 1),
    ]);
    assert.equal(result.updated, 1);
    const changed = (await rows(db, 'live')).get(401);
    assert.equal(changed?.id, live?.id);
    assert.equal(changed?.epgChannelId, 'b');
    assert.equal(changed?.tvArchive, 1);
    assert.equal(changed?.tvArchiveDuration, 3);
    assert.equal(
        (
            await db
                .select()
                .from(schema.categories)
                .where(
                    and(
                        eq(schema.categories.playlistId, 'p'),
                        eq(schema.categories.type, 'live')
                    )
                )
        ).length,
        1
    );
}

/** The provider's bytes, read in the worker: a page that is not a list changes nothing. */
async function answers(db: AppDatabase) {
    const categories = [category(1, 'Action')];
    await importCatalog(db, 'movie', categories, [film(501, 1, 'Kept')]);
    const bytes = (value: unknown) =>
        new TextEncoder().encode(JSON.stringify(value));
    const before = (await rows(db)).get(501);

    for (const page of [
        new TextEncoder().encode('<html>502 Bad Gateway</html>'),
        bytes({ user_info: { auth: 0 } }),
    ]) {
        const refused = await syncXtreamCatalogAnswers(
            db,
            'p',
            'movie',
            bytes(categories),
            page
        );
        assert.equal(refused.applied, false);
        assert.equal(refused.skipped, 'invalid');
    }
    assert.equal((await rows(db)).size, 1, 'nothing written');

    const applied = await syncXtreamCatalogAnswers(
        db,
        'p',
        'movie',
        bytes(categories),
        bytes([film(501, 1, 'Kept'), film(502, 1, 'New')])
    );
    assert.equal(applied.applied, true);
    assert.equal(applied.added, 1);
    assert.equal((await rows(db)).get(501)?.id, before?.id, 'kept id');

    await importCatalog(db, 'series', categories, [
        { series_id: 601, category_id: '1', name: 'Show' },
    ]);
    // An account imported before its list's backdrops were kept (C158 a).
    await setAppState(db, seriesBackdropFillKey('p'), 'waiting');
    const series = await syncXtreamCatalogAnswers(
        db,
        'p',
        'series',
        bytes(categories),
        bytes([
            {
                series_id: 601,
                category_id: '1',
                name: 'Show',
                backdrop_path: ['https://images.example.invalid/601.jpg'],
            },
        ])
    );
    assert.equal(series.applied, true);
    assert.equal(
        (await rows(db, 'series')).get(601)?.backdropUrl,
        'https://images.example.invalid/601.jpg'
    );
    assert.equal(
        await getAppState(db, seriesBackdropFillKey('p')),
        SERIES_BACKDROP_FILL_DONE,
        'the series list backdrops came with the update'
    );
}

/**
 * C221 c (Hugo, 30 Nov 2026: « Fais-le c. »): his « Appliquer quand même »
 * applies a short list, through the worker's path; only that guard is lifted.
 */
async function accepted(db: AppDatabase) {
    const categories = [category(1, 'Action')];
    const films = Array.from({ length: 60 }, (_, at) =>
        film(700 + at, 1, `Film ${at}`)
    );
    await importCatalog(db, 'movie', categories, films);
    const before = await rows(db);
    const bytes = (value: unknown) =>
        new TextEncoder().encode(JSON.stringify(value));
    const send = (streams: unknown[], acceptShrunk: boolean) =>
        syncXtreamCatalogAnswers(
            db,
            'p',
            'movie',
            bytes(categories),
            bytes(streams),
            undefined,
            { acceptShrunk }
        );

    assert.equal((await send(films.slice(0, 47), false)).skipped, 'shrunk');
    assert.equal((await rows(db)).size, 60, 'refused without his click');

    const applied = await send(films.slice(0, 47), true);
    assert.equal(applied.applied, true, 'his click applies the short list');
    assert.equal(applied.removed, 13);
    const after = await rows(db);
    assert.equal(after.size, 47);
    for (const [xtreamId, row] of after)
        assert.equal(
            row.id,
            before.get(xtreamId)?.id,
            `${xtreamId} keeps its id`
        );

    assert.equal(
        (await send([], true)).skipped,
        'empty',
        'an empty list is still refused'
    );
    assert.equal((await rows(db)).size, 47);
    await setAppState(db, 'xtream-import-status:p:movie', 'importing');
    assert.equal(
        (await send(films.slice(0, 10), true)).skipped,
        'not-imported',
        'an import in progress is still left alone'
    );
    assert.equal((await rows(db)).size, 47);
}

const scenarios: Record<string, (db: AppDatabase) => Promise<void>> = {
    difference,
    guards,
    accepted,
    categories,
    returns,
    answers,
    history,
    replaced,
    deleted,
    apart,
    prepares,
    importPrepares,
    same,
};

async function main() {
    assert(process.env['IPTVNATOR_E2E_DATA_DIR']);
    console.log = () => undefined;
    const db = await initDatabase();
    await db
        .insert(schema.playlists)
        .values([{ id: 'p', name: 'Source', type: 'xtream' }]);
    const scenario = scenarios[process.argv[2] ?? ''];
    assert(scenario, `unknown scenario ${process.argv[2]}`);
    await scenario(db);
    closeDatabase();
    process.stdout.write('catalog sync verified');
}
main().catch((error) => {
    console.error(error);
    closeDatabase();
    process.exitCode = 1;
});
