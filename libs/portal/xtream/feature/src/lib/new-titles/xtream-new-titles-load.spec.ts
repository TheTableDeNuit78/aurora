import {
    loadPhoneNewTitles,
    loadXtreamNewTitles,
    type XtreamNewTitlesSource,
} from './xtream-new-titles-load';

type Row = Awaited<
    ReturnType<XtreamNewTitlesSource['getContentByXtreamIds']>
>[number];

function row(xtreamId: number, categoryId: number): NonNullable<Row> {
    return {
        id: xtreamId * 10,
        category_id: categoryId,
        title: `Titre ${xtreamId}`,
        rating: '7.1',
        poster_url: `http://img.example/${xtreamId}.jpg`,
        xtream_id: xtreamId,
    };
}

/** The database as the page reads it: these rows, by account and id. */
function source(rows: Record<string, Record<number, Row>>) {
    return {
        getContentByXtreamIds: jest.fn(
            async (
                xtreamIds: readonly number[],
                playlistId: string,
                _type: 'live' | 'movie' | 'series'
            ): Promise<Row[]> =>
                xtreamIds.map((id) => rows[playlistId]?.[id] ?? null)
        ),
        getXtreamCategories: jest.fn(
            async (
                playlistId: string,
                type: 'live' | 'movies' | 'series'
            ): Promise<readonly { id: number; name: string }[]> => [
                {
                    id: type === 'movies' ? 40 : 50,
                    name: `${playlistId} ${type}`,
                },
            ]
        ),
    };
}

describe('loadXtreamNewTitles (3R-NOUVEAUTES-ECRAN)', () => {
    it('reads the titles in the list order, each account after the other, with their account and kind', async () => {
        const db = source({
            a: { 3: row(3, 40), 1: row(1, 40), 21: row(21, 50) },
            b: { 7: row(7, 40) },
        });
        const shown = await loadXtreamNewTitles(db, {
            at: 1,
            accounts: [
                { playlistId: 'a', movies: [3, 1], series: [21] },
                { playlistId: 'b', movies: [7], series: [] },
            ],
        });

        expect(
            shown.movies.map((card) => [card.playlist_id, card.xtream_id])
        ).toEqual([
            ['a', 3],
            ['a', 1],
            ['b', 7],
        ]);
        expect(shown.series).toEqual([
            {
                id: 210,
                playlist_id: 'a',
                xtream_id: 21,
                category_id: 50,
                title: 'Titre 21',
                poster_url: 'http://img.example/21.jpg',
                rating: '7.1',
                type: 'series',
            },
        ]);
        expect(shown.movies[0].type).toBe('movie');
        // One request per kind, never one per title: 215 of them on 18 Dec
        // 2026 (5-NOUVEAUTES-LUES-UNE-PAR-UNE-F5).
        expect(db.getContentByXtreamIds.mock.calls).toEqual([
            [[3, 1], 'a', 'movie'],
            [[21], 'a', 'series'],
            [[7], 'b', 'movie'],
            [[], 'b', 'series'],
        ]);
        // Categories read only for a kind that has titles: b has no series.
        expect(db.getXtreamCategories.mock.calls).toEqual([
            ['a', 'movies'],
            ['a', 'series'],
            ['b', 'movies'],
        ]);
        expect(shown.categoryNames?.get('40')).toBe('b movies');
        expect(shown.categoryNames?.get('50')).toBe('a series');
    });

    it('leaves out a title the provider took away since, and a kind whose read fails — only that kind', async () => {
        const db = source({
            a: { 1: row(1, 40), 4: row(4, 40), 21: row(21, 50) },
        });
        const list = {
            at: 1,
            accounts: [{ playlistId: 'a', movies: [1, 2, 3, 4], series: [21] }],
        };
        const shown = await loadXtreamNewTitles(db, list);
        expect(shown.movies.map((card) => card.xtream_id)).toEqual([1, 4]);
        expect(shown.series.map((card) => card.xtream_id)).toEqual([21]);

        db.getContentByXtreamIds.mockRejectedValueOnce(new Error('busy'));
        const halved = await loadXtreamNewTitles(db, list);
        expect(halved.movies).toEqual([]);
        expect(halved.series.map((card) => card.xtream_id)).toEqual([21]);
    });

    it('asks for the titles without waiting for the language rule', async () => {
        const db = source({ a: { 1: row(1, 40) } });
        let answer: (rule: null) => void = () => undefined;
        const language = () =>
            new Promise<null>((resolve) => {
                answer = resolve;
            });
        const loading = loadXtreamNewTitles(
            db,
            { at: 1, accounts: [{ playlistId: 'a', movies: [1], series: [] }] },
            language
        );
        expect(db.getContentByXtreamIds).toHaveBeenCalledTimes(2);
        answer(null);
        expect((await loading).movies).toHaveLength(1);
    });

    it('shows nothing, and reads nothing, without a list or with titles all gone', async () => {
        const db = source({});
        expect(await loadXtreamNewTitles(db, null)).toEqual({
            movies: [],
            series: [],
            categoryNames: null,
        });
        expect(
            await loadXtreamNewTitles(db, {
                at: 1,
                accounts: [{ playlistId: 'a', movies: [5], series: [6] }],
            })
        ).toEqual({ movies: [], series: [], categoryNames: null });
        expect(db.getXtreamCategories).not.toHaveBeenCalled();
    });

    it('« Français seul » on: only the titles its rule keeps, per account; off (null), every title (C372)', async () => {
        const db = source({
            a: { 1: row(1, 40), 2: row(2, 40), 21: row(21, 50) },
            b: { 7: row(7, 40) },
        });
        const list = {
            at: 1,
            accounts: [
                { playlistId: 'a', movies: [1, 2], series: [21] },
                { playlistId: 'b', movies: [7], series: [] },
            ],
        };
        // a: film 2 and its series foreign; b: French off.
        const language = jest.fn(async (playlistId: string) =>
            playlistId === 'a'
                ? (type: 'movie' | 'series', item: { xtream_id: number }) =>
                      type === 'movie' && item.xtream_id !== 2
                : null
        );
        const shown = await loadXtreamNewTitles(db, list, language);

        expect(
            shown.movies.map((card) => [card.playlist_id, card.xtream_id])
        ).toEqual([
            ['a', 1],
            ['b', 7],
        ]);
        expect(shown.series).toEqual([]);
        // Each account's rule is told the titles it will be asked about.
        expect(language.mock.calls).toEqual([
            ['a', list.accounts[0]],
            ['b', list.accounts[1]],
        ]);
        // The rule unread: every title, never a blank page for a read.
        language.mockRejectedValueOnce(new Error('locked'));
        expect(
            (await loadXtreamNewTitles(db, list, language)).movies.map(
                (card) => card.xtream_id
            )
        ).toEqual([1, 2, 7]);
    });

    it('a categories read that fails keeps the titles, without their category names', async () => {
        const db = source({ a: { 1: row(1, 40) } });
        db.getXtreamCategories.mockRejectedValue(new Error('locked'));
        const shown = await loadXtreamNewTitles(db, {
            at: 1,
            accounts: [{ playlistId: 'a', movies: [1], series: [] }],
        });

        expect(shown.movies).toHaveLength(1);
        expect(shown.categoryNames).toBeNull();
    });

    it('the phone app: as its data source gives them, each account after the other; a kind the list leaves out is an older update’s (4.68)', async () => {
        const getNewTitles = jest.fn(
            async (playlistId: string, type: 'movie' | 'series') => ({
                rows: (type === 'movie' ? [3, 1] : [21]).map((id) => ({
                    ...row(id, 40),
                    added: '1',
                    type,
                })),
                categories: [
                    {
                        category_id: '40',
                        category_name: `${playlistId} ${type}`,
                        parent_id: 0,
                    },
                ],
            })
        );
        const list = {
            at: 1,
            accounts: [
                { playlistId: 'a', movies: [1, 3], series: [] },
                { playlistId: 'b', movies: [3], series: [21] },
            ],
        };
        const shown = await loadPhoneNewTitles({ getNewTitles }, list);
        const cards = [...shown.movies, ...shown.series];
        expect(
            cards.map((card) => [card.playlist_id, card.type, card.xtream_id])
        ).toEqual([
            ['a', 'movie', 3],
            ['a', 'movie', 1],
            ['b', 'movie', 3],
            ['b', 'movie', 1],
            ['b', 'series', 21],
        ]);
        expect(getNewTitles).not.toHaveBeenCalledWith('a', 'series');
        // One number names a category of each kind: neither takes the other's.
        expect(shown.categoryNames?.get('40')).toBe('b movie');
        expect(shown.seriesCategoryNames?.get('40')).toBe('b series');

        expect((await loadPhoneNewTitles(null, list)).movies).toEqual([]);
    });
});
