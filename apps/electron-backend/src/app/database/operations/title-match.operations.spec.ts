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

function createDbMock(rowsPerCall: unknown[][]) {
    let call = 0;
    const all = jest.fn().mockImplementation(() => {
        const rows = rowsPerCall[call] ?? [];
        call += 1;
        return Promise.resolve(rows);
    });
    return { db: { all } as unknown as AppDatabase, all };
}

const matrixRow = {
    title: 'The Matrix [4K]',
    xtream_id: 42,
    type: 'movie',
    category_row_id: 70,
    category_xtream_id: 7,
    playlist_id: 'playlist-1',
    playlist_name: 'My Portal',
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
                    category_row_id: 888,
                },
            ],
        ]);

        const matches = await matchTitles(db, ['Claws']);
        expect(matches).toHaveLength(1);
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
        const { db, all } = createDbMock([[matrixRow]]);

        await matchTitles(db, ['', '  ', 'The Matrix', 'The Matrix']);
        expect(all).toHaveBeenCalledTimes(1);
    });

    // 5-TITRES-TMDB-FILTRE-PESE-A-CHAQUE-TITRE-F6: the French rule asks the
    // base for the copies listed each time it is built.
    it('survives a failing FTS query for one title, the French rule built once for them all', async () => {
        jest.mocked(frenchContentSql).mockClear();
        let call = 0;
        const all = jest.fn().mockImplementation(() => {
            call += 1;
            return call === 1
                ? Promise.reject(new Error('fts syntax'))
                : Promise.resolve([matrixRow]);
        });
        const db = { all } as unknown as AppDatabase;

        const matches = await matchTitles(db, ['Weird "Title"', 'The Matrix']);
        expect(matches).toHaveLength(1);
        expect(matches[0].queryTitle).toBe('The Matrix');
        expect(all).toHaveBeenCalledTimes(2);
        expect(frenchContentSql).toHaveBeenCalledTimes(1);
    });
});
