import assert from 'node:assert/strict';
import type { AppDatabase } from '../../database.types';
import { getAppState, setAppState } from '../playlist.operations';
import {
    SERIES_BACKDROP_FILL_DONE,
    seriesBackdropFillKey,
} from '../xtream-series-backdrop-fill';
import { syncXtreamCatalogAnswers } from './xtream-catalog-sync-devices';
import {
    category,
    film,
    importCatalog,
    rows,
} from './xtream-catalog-sync-fixtures';

/** The provider's bytes, read in the worker: a page that is not a list changes nothing. */
export async function answers(db: AppDatabase) {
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
export async function accepted(db: AppDatabase) {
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
