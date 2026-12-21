import {
    parseXtreamCategoryLanguageExceptions,
    serializeXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
} from './xtream-category-language-exceptions';

// Choice C40 B (Hugo, 17 Nov 2026 at 11:12): the other-language categories
// shown by hand, one app-state row per Xtream source.
describe('xtream category language exceptions', () => {
    it('keys one row per source', () => {
        expect(xtreamCategoryLanguageExceptionsKey('synthetic-x')).toBe(
            'xtream-category-language-exceptions:synthetic-x'
        );
    });

    it('reads a missing or cleared row as nothing shown by hand', () => {
        expect(parseXtreamCategoryLanguageExceptions(null)).toEqual([]);
        expect(parseXtreamCategoryLanguageExceptions(undefined)).toEqual([]);
        expect(parseXtreamCategoryLanguageExceptions('')).toEqual([]);
    });

    it('writes each category once and clears the row when none is left', () => {
        const raw = serializeXtreamCategoryLanguageExceptions([
            { categoryType: 'movies', xtreamId: 102 },
            { categoryType: 'live', xtreamId: 102 },
            { categoryType: 'movies', xtreamId: 102 },
        ]);
        expect(JSON.parse(raw)).toEqual({
            version: 1,
            categories: [
                { categoryType: 'movies', xtreamId: 102 },
                { categoryType: 'live', xtreamId: 102 },
            ],
        });
        expect(parseXtreamCategoryLanguageExceptions(raw)).toEqual([
            { categoryType: 'movies', xtreamId: 102 },
            { categoryType: 'live', xtreamId: 102 },
        ]);
        expect(serializeXtreamCategoryLanguageExceptions([])).toBe('');
    });

    it.each([
        ['broken JSON', '{broken'],
        ['another version', '{"version":2,"categories":[]}'],
        ['no list', '{"version":1}'],
        [
            'an unknown type',
            '{"version":1,"categories":[{"categoryType":"radio","xtreamId":1}]}',
        ],
        [
            'an id that is not a number',
            '{"version":1,"categories":[{"categoryType":"live","xtreamId":"1"}]}',
        ],
        ['a null row', '{"version":1,"categories":[null]}'],
    ])('refuses %s', (_case, raw) => {
        expect(() => parseXtreamCategoryLanguageExceptions(raw)).toThrow(
            'Category language exceptions are unreadable.'
        );
    });
});
