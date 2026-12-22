import type { GlobalRecentlyAddedItem } from '@iptvnator/services';
import { splitDashboardRecentlyAdded } from './dashboard-recently-added.util';

// Hugo's choice C48 A (17 Nov 2026): « Nouveautés » the films and
// « Nouvelles séries » the series, in two rows; the showcase keeps the mixed
// list a single 'all' query gave it.
describe('splitDashboardRecentlyAdded', () => {
    const row = (
        id: number,
        type: 'movie' | 'series',
        addedAt: string
    ): GlobalRecentlyAddedItem =>
        ({
            id,
            title: `${type} ${id}`,
            type,
            category_id: 1,
            xtream_id: id,
            playlist_id: 'p1',
            playlist_name: 'Mock',
            poster_url: '',
            rating: '',
            added: addedAt,
            added_at: addedAt,
        }) as GlobalRecentlyAddedItem;

    it('keeps the films and the series apart, each newest first', () => {
        const lists = splitDashboardRecentlyAdded(
            [row(1, 'movie', '100'), row(2, 'movie', '300')],
            [row(3, 'series', '200')],
            20
        );

        expect(lists.movies.map((item) => item.id)).toEqual([2, 1]);
        expect(lists.series.map((item) => item.id)).toEqual([3]);
        expect(lists.movies.every((item) => item.type === 'movie')).toBe(true);
        expect(lists.series.every((item) => item.type === 'series')).toBe(true);
    });

    it("merges the showcase's list as the database merged an 'all' query", () => {
        // A tie keeps the film first (the database lists films, then series,
        // and sorts stably); the cut keeps the newest `limit`.
        const lists = splitDashboardRecentlyAdded(
            [
                row(1, 'movie', '500'),
                row(2, 'movie', '300'),
                row(5, 'movie', '100'),
            ],
            [row(3, 'series', '300'), row(4, 'series', '400')],
            4
        );

        expect(lists.mixed.map((item) => item.id)).toEqual([1, 4, 2, 3]);
    });

    it('falls back on `added` when `added_at` is empty, as the database does', () => {
        const late = row(1, 'movie', '');
        late.added = '900';
        const lists = splitDashboardRecentlyAdded(
            [late, row(2, 'movie', '800')],
            [],
            1
        );

        expect(lists.mixed.map((item) => item.id)).toEqual([1]);
    });

    it('keeps the backdrop the list sent, for the showcase to feature the title', () => {
        // The showcase only keeps titles with a wide image; a new series whose
        // list sent its backdrop (H26 4-8) lost it here, and « Reprendre »
        // took the showcase from every newest addition (27 Nov 2026).
        const series = row(3, 'series', '300');
        series.backdrop_url = 'http://provider.test/backdrop-3.jpg';
        const lists = splitDashboardRecentlyAdded(
            [row(1, 'movie', '100')],
            [series],
            20
        );

        expect(lists.series[0].backdrop_url).toBe(
            'http://provider.test/backdrop-3.jpg'
        );
        expect(lists.mixed.find((item) => item.id === 3)?.backdrop_url).toBe(
            'http://provider.test/backdrop-3.jpg'
        );
        expect(lists.movies[0].backdrop_url).toBeUndefined();
    });
});
