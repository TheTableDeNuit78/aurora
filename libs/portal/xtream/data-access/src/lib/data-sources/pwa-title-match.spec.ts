import {
    buildPwaTitleIndex,
    matchPwaTitles,
    PWA_TITLE_MATCH_PER_TITLE,
    PWA_TITLE_MATCH_TITLE_LIMIT,
} from './pwa-title-match';

// 3R-TEL-ACCUEIL-TMDB-F5 — the phone answers a TMDB title from the catalogs it
// keeps, by the PC's rule (title-match.operations.ts).
const films = (
    rows: readonly [title: string, xtreamId: number, categoryId?: number][]
) =>
    buildPwaTitleIndex(
        'compte-a',
        'Compte A',
        'movie',
        rows.map(([title, xtream_id, category_id = 7]) => ({
            title,
            xtream_id,
            category_id,
        }))
    );

describe('matchPwaTitles', () => {
    it('answers the exact title, without a year to check', () => {
        expect(matchPwaTitles(['Dune'], [films([['Dune', 1, 3]])])).toEqual([
            {
                queryTitle: 'Dune',
                playlistId: 'compte-a',
                playlistName: 'Compte A',
                categoryId: 3,
                xtreamId: 1,
                type: 'movie',
                trailingYear: null,
                catalogTitle: 'Dune',
            },
        ]);
    });

    it('answers a title that only adds its year, and gives that year', () => {
        const [match] = matchPwaTitles(
            ['Blade Runner'],
            [films([['Blade Runner 1982', 2]])]
        );
        expect(match).toMatchObject({ xtreamId: 2, trailingYear: 1982 });
    });

    it('never answers a longer title', () => {
        expect(
            matchPwaTitles(['Dune'], [films([['Dune Part Two', 3]])])
        ).toEqual([]);
    });

    it('puts the exact rows before the year-stripped ones, the « HQ » copies last', () => {
        const matches = matchPwaTitles(
            ['Dune'],
            [
                films([
                    ['FR - Dune (2021) HQ', 3],
                    ['Dune 2021', 1],
                    ['Dune', 2],
                ]),
            ]
        );
        expect(matches.map((m) => m.xtreamId)).toEqual([2, 1, 3]);
    });

    it('answers a short title the PC would skip (« Up »)', () => {
        expect(matchPwaTitles(['Up'], [films([['Up', 9]])])).toHaveLength(1);
    });

    it('reads every account and both types', () => {
        const series = buildPwaTitleIndex('compte-b', 'Compte B', 'series', [
            { title: 'Dune', xtream_id: 4, category_id: 1 },
        ]);
        const matches = matchPwaTitles(
            ['Dune'],
            [films([['Dune', 1]]), series]
        );
        expect(
            matches.map((m) => `${m.playlistId}:${m.type}:${m.xtreamId}`)
        ).toEqual(['compte-a:movie:1', 'compte-b:series:4']);
    });

    it('skips rows without a title or ids, and empty queries', () => {
        const index = buildPwaTitleIndex('compte-a', 'Compte A', 'movie', [
            { title: 'Dune', xtream_id: 'x', category_id: 1 },
            { title: 42, xtream_id: 1, category_id: 1 },
            { title: 'Dune', xtream_id: 1 },
        ]);
        expect(matchPwaTitles(['Dune', '', '  '], [index])).toEqual([]);
    });

    it(`keeps ${PWA_TITLE_MATCH_PER_TITLE} rows per title at most`, () => {
        const many = films(
            Array.from(
                { length: PWA_TITLE_MATCH_PER_TITLE + 5 },
                (_, i) => ['Dune', i + 1] as [string, number]
            )
        );
        expect(matchPwaTitles(['Dune'], [many])).toHaveLength(
            PWA_TITLE_MATCH_PER_TITLE
        );
    });

    it(`answers ${PWA_TITLE_MATCH_TITLE_LIMIT} distinct titles at most, each once`, () => {
        const titles = Array.from(
            { length: PWA_TITLE_MATCH_TITLE_LIMIT + 1 },
            (_, i) => `Titre ${i}`
        );
        const index = films(titles.map((t, i) => [t, i + 1]));
        const matches = matchPwaTitles([titles[0], ...titles], [index]);
        expect(matches).toHaveLength(PWA_TITLE_MATCH_TITLE_LIMIT);
        expect(matches.at(-1)?.queryTitle).toBe(
            titles[PWA_TITLE_MATCH_TITLE_LIMIT - 1]
        );
    });

    it('never counts an empty, blank or wrong title against the cap', () => {
        const titles = Array.from(
            { length: PWA_TITLE_MATCH_TITLE_LIMIT },
            (_, i) => `Titre ${i}`
        );
        const index = films(titles.map((t, i) => [t, i + 1]));
        const asked = ['', '   ', 42 as unknown as string, ...titles];
        expect(() => matchPwaTitles(asked, [index])).not.toThrow();
        expect(matchPwaTitles(asked, [index])).toHaveLength(
            PWA_TITLE_MATCH_TITLE_LIMIT
        );
    });

    it('answers nothing for a title that normalizes to nothing', () => {
        expect(
            matchPwaTitles(
                ['!!!'],
                [
                    films([
                        ['???', 1],
                        ['Dune', 2],
                    ]),
                ]
            )
        ).toEqual([]);
    });

    it('gives no year for a row found as it is, its own year kept in its title', () => {
        const [match] = matchPwaTitles(
            ['Blade Runner 2049'],
            [films([['Blade Runner 2049', 5]])]
        );
        expect(match).toMatchObject({ xtreamId: 5, trailingYear: null });
    });
});
