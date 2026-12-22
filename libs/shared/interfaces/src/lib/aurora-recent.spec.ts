import {
    AURORA_RECENT_LIMIT,
    AURORA_RECENT_PATH,
    parseAuroraRecent,
} from './aurora-recent';

const film = (id: number, extra: Record<string, unknown> = {}) => ({
    playlist_id: 'remote-1',
    xtream_id: id,
    title: `FR - Film ${id}`,
    type: 'movie',
    added_at: String(1_765_000_000 - id),
    ...extra,
});
const serie = (id: number) => ({ ...film(id), type: 'series' });
const lists = (
    movies: unknown[] = [film(1)],
    series: unknown[] = [serie(2)]
) => ({
    movies,
    series,
});

describe('parseAuroraRecent (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it('reads the version and both pairs of lists, rows as they came', () => {
        const recent = parseAuroraRecent({
            version: 'v1',
            french: lists(),
            all: lists([film(1), film(3, { backdrop_url: 'http://b/3.jpg' })]),
        });
        expect(recent).toEqual({
            version: 'v1',
            french: { movies: [film(1)], series: [serie(2)] },
            all: {
                movies: [film(1), film(3, { backdrop_url: 'http://b/3.jpg' })],
                series: [serie(2)],
            },
        });
    });

    it('is read and put at one path, the same for a PC and a phone of other versions', () => {
        expect(AURORA_RECENT_PATH).toBe('/v1/aurora/recent');
    });

    it.each([
        ['nothing', undefined],
        ['null', null],
        [
            'French lists that are null',
            { version: 'v', french: null, all: lists() },
        ],
        ['an array', []],
        ['no version', { french: lists(), all: lists() }],
        ['an empty version', { version: '', french: lists(), all: lists() }],
        [
            'a version that is not text',
            { version: 1, french: lists(), all: lists() },
        ],
        ['no French lists', { version: 'v', all: lists() }],
        ['no lists without the box', { version: 'v', french: lists() }],
        [
            'films that are not a list',
            { version: 'v', french: { movies: {}, series: [] }, all: lists() },
        ],
        [
            'series that are not a list',
            { version: 'v', french: lists(), all: { movies: [], series: 'x' } },
        ],
    ])('answers null for %s, never a throw', (_label, value) => {
        expect(parseAuroraRecent(value)).toBeNull();
    });

    it('drops a row that is not a title of its list, never the rest', () => {
        const recent = parseAuroraRecent({
            version: 'v',
            french: lists(
                [
                    film(1),
                    serie(9),
                    film(2, { playlist_id: '' }),
                    film(3, { playlist_id: 7 }),
                    film(12, { playlist_id: ['remote-1'] }),
                    film(4, { xtream_id: '4' }),
                    film(5, { xtream_id: 5.5 }),
                    film(6, { title: null }),
                    null,
                    [film(7)],
                    'film',
                    film(8),
                ],
                [serie(10), film(11)]
            ),
            all: lists([], []),
        });
        expect(recent?.french.movies.map((row) => row.xtream_id)).toEqual([
            1, 8,
        ]);
        expect(recent?.french.series.map((row) => row.xtream_id)).toEqual([10]);
        expect(recent?.all).toEqual({ movies: [], series: [] });
    });

    it(`keeps ${AURORA_RECENT_LIMIT} rows a list at most, the first ones`, () => {
        const many = Array.from({ length: AURORA_RECENT_LIMIT + 3 }, (_, i) =>
            film(i + 1)
        );
        const recent = parseAuroraRecent({
            version: 'v',
            french: lists(many),
            all: lists(many),
        });
        expect(recent?.french.movies).toHaveLength(AURORA_RECENT_LIMIT);
        expect(recent?.french.movies.at(-1)?.xtream_id).toBe(
            AURORA_RECENT_LIMIT
        );
    });
});
