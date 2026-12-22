import type { PortalActivityItem } from '@iptvnator/shared/interfaces';
import {
    dashboardXtreamFavoriteTarget,
    xtreamFavoriteKey,
} from './dashboard-xtream-favorite';

// 4-7 (Hugo's choice C121 2 c): which home poster gets the old star, and the
// key its state is read by — the one `isXtreamFavorite` compares.
describe('dashboardXtreamFavoriteTarget (4-7)', () => {
    const film: PortalActivityItem = {
        id: 1,
        title: 'FR - Dune (2021)',
        type: 'movie',
        playlist_id: 'xt-1',
        category_id: '3',
        xtream_id: 501,
        source: 'xtream',
    };

    it('stars an Xtream film or series, keyed by its account, its kind and its provider id', () => {
        expect(dashboardXtreamFavoriteTarget(film)).toEqual({
            key: 'xt-1|movie|501',
            item: film,
        });
        expect(
            dashboardXtreamFavoriteTarget({
                ...film,
                type: 'series',
                xtream_id: '77',
            })?.key
        ).toBe('xt-1|series|77');
    });

    it('tells the same id apart on two accounts and as a film or a series, a written id as the number', () => {
        const keys = new Set([
            xtreamFavoriteKey(film),
            xtreamFavoriteKey({ ...film, playlist_id: 'xt-2' }),
            xtreamFavoriteKey({ ...film, type: 'series' }),
            xtreamFavoriteKey({ ...film, xtream_id: '501' }),
        ]);
        expect(keys.size).toBe(3);
    });

    it.each<[string, Partial<PortalActivityItem>]>([
        ['a channel', { type: 'live' }],
        ['a Stalker title', { source: 'stalker' }],
        ['an M3U title', { source: 'm3u' }],
        ['a title of no known provider', { source: undefined }],
        ['a title without its account', { playlist_id: '' }],
        ['a title without a provider id', { xtream_id: '' }],
        ['a provider id of 0', { xtream_id: 0 }],
        ['a provider id that is no number', { xtream_id: 'abc' }],
    ])('gives no star to %s', (_, change) => {
        expect(
            dashboardXtreamFavoriteTarget({ ...film, ...change })
        ).toBeNull();
    });
});
