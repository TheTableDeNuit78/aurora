import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { SQL } from 'drizzle-orm';
import {
    frenchContentCondition,
    frenchContentConditionOf,
    heardFrenchXtreamIds,
    noteHeardFrenchWrite,
    registerContentLanguageFunctions,
    reloadHeardFrenchOnNextRead,
    setFrenchContentOnlyFilter,
} from './content-language-filter';

// C142 a, its speed (25 Nov 2026): a read takes the ids of the titles heard of
// its own type only — of its own account too when it says which. With one
// list for all, 2,000 films heard cost a Séries read 4.5 ms
// (notes/fenetre-1-25nov/s1-6-diag-series.txt).
const dialect = new SQLiteSyncDialect();
const render = (condition: SQL | undefined) =>
    condition ? dialect.sqlToQuery(condition) : null;
const heard = (n: string) => ({ f: true, v: 'french', n, t: 1 });

beforeEach(() => {
    registerContentLanguageFunctions({
        function: () => undefined,
        prepare: () => ({ all: () => [] }),
    } as never);
    setFrenchContentOnlyFilter(true);
    noteHeardFrenchWrite(
        'aurora:heard-french:account-a',
        JSON.stringify({
            'movie:11': heard('NL - Synthetic One'),
            'movie:12': heard('NL - Synthetic Two'),
            'series:21': heard('DE - Synthetic Three'),
        })
    );
    noteHeardFrenchWrite(
        'aurora:heard-french:account-b',
        JSON.stringify({ 'movie:31': heard('NL - Synthetic Four') })
    );
});

afterEach(() => setFrenchContentOnlyFilter(false));

describe('the ids of the titles heard in French, in the SQL of a read', () => {
    it('gives a read of one account and one type its own ids only', () => {
        expect(
            render(frenchContentConditionOf('account-a', 'movie'))?.sql
        ).toContain('"content"."xtream_id" IN (11,12))');
        const series = render(frenchContentConditionOf('account-a', 'series'));
        expect(series?.sql).toContain('"content"."xtream_id" IN (21))');
        expect(series?.sql).not.toMatch(/\b(11|12|31)\b/);
    });

    it('leaves the rule alone where nothing of the read is heard', () => {
        for (const condition of [
            frenchContentConditionOf('account-a', 'live'),
            frenchContentConditionOf('account-c', 'movie'),
            frenchContentConditionOf('account-b', 'series'),
        ]) {
            expect(render(condition)?.sql).not.toContain('aurora_heard_french');
            expect(render(condition)?.sql).toContain('aurora_foreign_title');
        }
    });

    it('gates each list by its type in a read of several types', () => {
        const query = render(frenchContentCondition());
        expect(query?.sql).toContain(
            '("content"."type" = ? AND "content"."xtream_id" IN (11,12,31))'
        );
        expect(query?.sql).toContain(
            '("content"."type" = ? AND "content"."xtream_id" IN (21))'
        );
        expect(query?.params).toEqual(['movie', 'series']);
    });

    // S1-13 (seen by the 4th window on 25 Nov 2026 at 21:13): « AR - French
    // Kiss (1995) » was written shown for a word of its title, its sheet
    // naming no language; the kept verdict is weighed again at once.
    it('weighs each kept verdict again by its name: a word of the title shows nothing', () => {
        noteHeardFrenchWrite(
            'aurora:heard-french:account-c',
            JSON.stringify({
                'movie:41': {
                    f: true,
                    v: 'unknown',
                    n: 'AR - French Kiss (1995)',
                    t: 1,
                },
                'movie:42': {
                    f: true,
                    v: 'unknown',
                    n: 'EN - Heat (2024) (FRENCH ENG-SUB)',
                    t: 1,
                },
            })
        );
        expect(
            render(frenchContentConditionOf('account-c', 'movie'))?.sql
        ).toContain('"content"."xtream_id" IN (42))');
    });

    // 3R-ECOUTE-TOUT: a new PC's Firebase read-back wrote the rows on the
    // main process's connection; the worker's filter takes them at once.
    it('reads every row of titles heard again once told another connection wrote some', () => {
        let rows: { key: string; value: string }[] = [];
        registerContentLanguageFunctions({
            function: () => undefined,
            prepare: () => ({
                all: (like: string) =>
                    like.startsWith('aurora:heard-french:') ? rows : [],
            }),
        } as never);
        expect(heardFrenchXtreamIds('account-d', 'movie')).toEqual([]);
        rows = [
            {
                key: 'aurora:heard-french:account-d',
                value: JSON.stringify({
                    'movie:51': heard('NL - Synthetic Five'),
                }),
            },
        ];
        expect(heardFrenchXtreamIds('account-d', 'movie')).toEqual([]);

        reloadHeardFrenchOnNextRead();
        expect(heardFrenchXtreamIds('account-d', 'movie')).toEqual([51]);
        expect(
            render(frenchContentConditionOf('account-d', 'movie'))?.sql
        ).toContain('"content"."xtream_id" IN (51))');
    });

    it('adds nothing while the filter is off', () => {
        setFrenchContentOnlyFilter(false);
        expect(frenchContentConditionOf('account-a', 'movie')).toBeUndefined();
        expect(frenchContentCondition()).toBeUndefined();
    });
});
