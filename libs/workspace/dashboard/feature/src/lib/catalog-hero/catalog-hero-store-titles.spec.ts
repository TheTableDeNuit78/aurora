import type {
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    type CatalogStoreList,
    storeRowsToAddedItems,
} from './catalog-hero-store-titles';

function vod(
    id: number,
    added: string,
    icon = `https://img.example.test/${id}.jpg`
): XtreamVodStream {
    return {
        num: id,
        name: `Film ${id}`,
        stream_type: 'movie',
        stream_id: id,
        stream_icon: icon,
        added,
        category_id: '7',
        custom_sid: '',
        direct_source: '',
        rating: 0,
        rating_5based: 0,
        container_extension: 'mkv',
    };
}

function serie(
    id: number,
    lastModified: string,
    backdrop: string[] = []
): XtreamSerieItem {
    return {
        num: id,
        name: `Serie ${id}`,
        series_id: id,
        cover: `https://img.example.test/s${id}.jpg`,
        plot: '',
        cast: '',
        director: '',
        genre: '',
        releaseDate: '',
        last_modified: lastModified,
        rating: '',
        rating_5based: 0,
        backdrop_path: backdrop,
        youtube_trailer: '',
        episode_run_time: '',
        category_id: 9,
    };
}

// T-CATALOGUE-A (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres ecrans
// de telephone »): on the phone, Films' showcase takes the account's newest
// titles from its store, the catalogue database being the desktop app's only.
// The store keeps one list per type with the account it was read for
// (`vodStreamsPlaylistId`): the account is the list's, not the row's.
describe('storeRowsToAddedItems', () => {
    // rows: p1 added '100', '300', '200' (stream_id 1, 3, 2), p2 added '400'
    // (stream_id 4).
    const rows: CatalogStoreList[] = [
        {
            playlistId: 'p1',
            rows: [vod(1, '100'), vod(3, '300'), vod(2, '200')],
        },
        { playlistId: 'p2', rows: [vod(4, '400')] },
    ];

    it("takes this account's titles, the newest first, as many as asked", () => {
        const items = storeRowsToAddedItems(rows, 'p1', 'movie', 100);
        expect(items.map((item) => item.xtream_id)).toEqual([3, 2, 1]);
        expect(items.every((item) => item.playlist_id === 'p1')).toBe(true);
        expect(items[0].added_at).toBe(new Date(300 * 1000).toISOString());
        expect(storeRowsToAddedItems(rows, 'p1', 'movie', 2)).toHaveLength(2);
    });

    it('makes each film a title of the newest additions, as the database does', () => {
        const [first] = storeRowsToAddedItems(rows, 'p1', 'movie', 100);

        expect(first).toEqual({
            id: 3,
            title: 'Film 3',
            type: 'movie',
            source: 'xtream',
            playlist_id: 'p1',
            category_id: '7',
            xtream_id: 3,
            poster_url: 'https://img.example.test/3.jpg',
            backdrop_url: undefined,
            added_at: new Date(300 * 1000).toISOString(),
        });
    });

    it('never takes the titles of a list read for another account', () => {
        expect(storeRowsToAddedItems(rows, 'p3', 'movie', 100)).toEqual([]);
        expect(
            storeRowsToAddedItems(
                [{ playlistId: null, rows: [vod(5, '500')] }],
                'p1',
                'movie',
                100
            )
        ).toEqual([]);
    });

    it("makes a series a series, with its cover and its list's wide image", () => {
        const items = storeRowsToAddedItems(
            [
                {
                    playlistId: 'p1',
                    rows: [
                        serie(1, '100'),
                        serie(2, '200', [
                            ' ',
                            'https://img.example.test/s2w.jpg',
                        ]),
                    ],
                },
            ],
            'p1',
            'series',
            100
        );

        expect(items.map((item) => item.xtream_id)).toEqual([2, 1]);
        expect(items[0]).toMatchObject({
            type: 'series',
            title: 'Serie 2',
            poster_url: 'https://img.example.test/s2.jpg',
            // The first address that is one, as the database keeps it.
            backdrop_url: 'https://img.example.test/s2w.jpg',
            category_id: 9,
            added_at: new Date(200 * 1000).toISOString(),
        });
        expect(items[1].backdrop_url).toBeUndefined();
    });

    // A series list states its date in `last_modified` (Xtream's
    // `get_series`); the database reads it first for a series.
    it("dates a series by its list's last change", () => {
        const dated = { ...serie(1, '300'), added: '100' } as XtreamSerieItem;

        const [item] = storeRowsToAddedItems(
            [{ playlistId: 'p1', rows: [dated] }],
            'p1',
            'series',
            100
        );

        expect(item.added_at).toBe(new Date(300 * 1000).toISOString());
    });

    it('keeps the order of the store for the titles with no date, after the dated ones', () => {
        const items = storeRowsToAddedItems(
            [
                {
                    playlistId: 'p1',
                    rows: [
                        vod(1, ''),
                        vod(2, 'soon'),
                        vod(3, '100'),
                        vod(4, ''),
                    ],
                },
            ],
            'p1',
            'movie',
            100
        );

        expect(items.map((item) => item.xtream_id)).toEqual([3, 1, 2, 4]);
        expect(items[1].added_at).toBe('');
    });

    it('leaves out a title it could not open, and asks for none when none is wanted', () => {
        const nameless = { ...vod(1, '100'), name: ' ' };
        const lost = { ...vod(2, '200'), stream_id: Number.NaN };

        expect(
            storeRowsToAddedItems(
                [{ playlistId: 'p1', rows: [nameless, lost, vod(3, '50')] }],
                'p1',
                'movie',
                100
            ).map((item) => item.xtream_id)
        ).toEqual([3]);
        expect(storeRowsToAddedItems(rows, 'p1', 'movie', 0)).toEqual([]);
    });
});
