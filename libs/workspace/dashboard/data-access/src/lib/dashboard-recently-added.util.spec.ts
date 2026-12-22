import type { GlobalRecentlyAddedItem } from '@iptvnator/services';
import { splitDashboardRecentlyAdded } from './dashboard-recently-added.util';

// Hugo's choice C48 A (17 Nov 2026): « Nouveautés » the films and
// « Nouvelles séries » the series, in two rows.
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
            [row(3, 'series', '200')]
        );

        expect(lists.movies.map((item) => item.id)).toEqual([2, 1]);
        expect(lists.series.map((item) => item.id)).toEqual([3]);
        expect(lists.movies.every((item) => item.type === 'movie')).toBe(true);
        expect(lists.series.every((item) => item.type === 'series')).toBe(true);
    });

    it('keeps the backdrop the list sent, for the showcase to feature the title', () => {
        // The showcase only keeps titles with a wide image; a new series whose
        // list sent its backdrop (H26 4-8) lost it here, and « Reprendre »
        // took the showcase from every newest addition (27 Nov 2026).
        const series = row(3, 'series', '300');
        series.backdrop_url = 'http://provider.test/backdrop-3.jpg';
        const lists = splitDashboardRecentlyAdded(
            [row(1, 'movie', '100')],
            [series]
        );

        expect(lists.series[0].backdrop_url).toBe(
            'http://provider.test/backdrop-3.jpg'
        );
        expect(lists.movies[0].backdrop_url).toBeUndefined();
    });
});
