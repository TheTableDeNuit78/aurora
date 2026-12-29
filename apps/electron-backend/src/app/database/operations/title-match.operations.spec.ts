import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { frenchContentSql } from '../content-language-filter';
import type { AppDatabase } from '../database.types';
import { matchTitles } from './title-match.operations';

jest.mock('../content-language-filter', () => {
    const actual = jest.requireActual<
        typeof import('../content-language-filter')
    >('../content-language-filter');
    return {
        ...actual,
        frenchContentSql: jest.fn(actual.frenchContentSql),
    };
});

/** Every lookup goes through the one statement `prepare` gives. */
function createDbMock(rowsPerCall: (unknown[] | Error)[]) {
    let call = 0;
    const all = jest.fn().mockImplementation(() => {
        const rows = rowsPerCall[call] ?? [];
        call += 1;
        if (rows instanceof Error) {
            throw rows;
        }
        return rows;
    });
    const prepare = jest.fn(() => ({ all }));
    const query: Record<string, jest.Mock> = { prepare };
    for (const step of ['select', 'from', 'where', 'orderBy', 'limit']) {
        query[step] = jest.fn(() => query);
    }
    return {
        db: query as unknown as AppDatabase,
        all,
        prepare,
        orderBy: query['orderBy'],
    };
}

const matrixRow = {
    title: 'The Matrix [4K]',
    xtreamId: 42,
    type: 'movie',
    categoryRowId: 70,
    categoryXtreamId: 7,
    categoryName: 'VOD - FRENCH 4K',
    playlistId: 'playlist-1',
    playlistName: 'My Portal',
};

describe('title-match.operations', () => {
    it('returns confident matches with playlist context', async () => {
        const { db } = createDbMock([[matrixRow]]);

        await expect(matchTitles(db, ['The Matrix'])).resolves.toEqual([
            {
                queryTitle: 'The Matrix',
                playlistId: 'playlist-1',
                playlistName: 'My Portal',
                categoryId: 7,
                xtreamId: 42,
                type: 'movie',
                trailingYear: null,
                catalogTitle: 'The Matrix [4K]',
                catalogCategoryId: 70,
                catalogCategoryName: 'VOD - FRENCH 4K',
            },
        ]);
    });

    it('returns the catalog title as the provider wrote it, label and year kept', async () => {
        // The home page's TMDB cards write it as every other card of that
        // title does (window 5, 22 Nov 2026): « Claws (2017) », « FR » framed.
        const { db } = createDbMock([
            [
                {
                    ...matrixRow,
                    title: 'FR - Claws (2017) (US)',
                    type: 'series',
                    categoryRowId: 888,
                },
            ],
            [{ ...matrixRow, title: 'FR - Ballerina (2025) HQ' }],
        ]);

        const matches = await matchTitles(db, ['Claws', 'Ballerina']);
        expect(matches).toHaveLength(2);
        expect(matches[1].catalogTitle).toBe('FR - Ballerina (2025) HQ');
        expect(matches[0].catalogTitle).toBe('FR - Claws (2017) (US)');
        expect(matches[0].catalogCategoryId).toBe(888);
        expect(matches[0].categoryId).toBe(7);
    });

    it('reports the stripped year tag for base-tier matches', async () => {
        const { db } = createDbMock([
            [{ ...matrixRow, title: 'The Matrix 1999' }],
        ]);

        const matches = await matchTitles(db, ['The Matrix']);
        expect(matches).toHaveLength(1);
        expect(matches[0].trailingYear).toBe(1999);
    });

    it('keeps title-years intact on the exact tier', async () => {
        const { db } = createDbMock([
            [{ ...matrixRow, title: 'Blade Runner 2049' }],
        ]);

        // Exact-tier: the query itself carries the year as part of the title
        const exact = await matchTitles(db, ['Blade Runner 2049']);
        expect(exact).toHaveLength(1);
        expect(exact[0].trailingYear).toBeNull();
    });

    it('flags "Blade Runner" matching "Blade Runner 2049" with the year tag', async () => {
        const { db } = createDbMock([
            [{ ...matrixRow, title: 'Blade Runner 2049' }],
        ]);

        // Base-tier hit: the renderer must reject it via the 2049/1982
        // year incompatibility (trailingYear is surfaced for exactly that)
        const matches = await matchTitles(db, ['Blade Runner']);
        expect(matches).toHaveLength(1);
        expect(matches[0].trailingYear).toBe(2049);
    });

    it('drops FTS candidates whose normalized title differs', async () => {
        const { db } = createDbMock([
            [{ ...matrixRow, title: 'The Matrix Reloaded' }],
        ]);

        await expect(matchTitles(db, ['The Matrix'])).resolves.toEqual([]);
    });

    it('skips titles that normalize to nothing usable and deduplicates', async () => {
        const { db, all, prepare } = createDbMock([[matrixRow]]);

        await matchTitles(db, ['', '  ', 'The Matrix', 'The Matrix']);
        expect(all).toHaveBeenCalledTimes(1);

        // Nothing to look up: the base is not asked at all.
        await expect(matchTitles(db, ['', '!!', 'M'])).resolves.toEqual([]);
        expect(prepare).toHaveBeenCalledTimes(1);
    });

    // 5-TITRES-TMDB-UN-PAR-UN-F1: a whole word reads every list of the index
    // its letters fall in, and `rank` works out a relevance for each title.
    it('asks the index for each word in pieces of three letters, once each, the shortest titles first', async () => {
        const { db, all, orderBy } = createDbMock([]);

        await matchTitles(db, [
            'The Matrix',
            'Chitty Chitty Bang Bang',
            'Le Cœur a ses raisons',
        ]);
        expect(all.mock.calls.map(([asked]) => asked.words)).toEqual([
            '"the" AND "mat" AND "rix"',
            '"chi" AND "tty" AND "ban" AND "ang"',
            '"coe" AND "eur" AND "ses" AND "rai" AND "son" AND "ons"',
        ]);
        expect(
            (orderBy.mock.calls[0] as SQL[]).map(
                (part) => new SQLiteSyncDialect().sqlToQuery(part).sql
            )
        ).toEqual(['LENGTH(c.title)', 'c.title']);
    });

    // 5-TITRES-TMDB-FILTRE-PESE-A-CHAQUE-TITRE-F6: the French rule asks the
    // base for the copies listed each time it is built.
    // 5-TITRES-TMDB-UN-PAR-UN-F1: preparing the lookup again for each title
    // took as long as a third of its search.
    it('survives a failing FTS query for one title, one statement and the French rule built once for them all', async () => {
        jest.mocked(frenchContentSql).mockClear();
        const { db, all, prepare } = createDbMock([
            new Error('fts syntax'),
            [matrixRow],
        ]);

        const matches = await matchTitles(db, ['Weird "Title"', 'The Matrix']);
        expect(matches).toHaveLength(1);
        expect(matches[0].queryTitle).toBe('The Matrix');
        expect(all).toHaveBeenCalledTimes(2);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(frenchContentSql).toHaveBeenCalledTimes(1);
    });
});
