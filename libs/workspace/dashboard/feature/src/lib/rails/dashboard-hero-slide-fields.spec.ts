import type {
    PortalActivityItem,
    PortalFavoriteItem,
    PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import { dashboardHeroFavorite } from './dashboard-hero-slide-fields';

const xtreamFilm: PortalRecentItem = {
    id: 1,
    title: 'Synthetic Film Delta',
    type: 'movie',
    watch_kind: 'movie',
    source: 'xtream',
    playlist_id: 'p1',
    category_id: '1',
    xtream_id: 11,
    viewed_at: '2026-09-02',
};
const starred: PortalFavoriteItem = {
    id: 2,
    title: 'Synthetic Film Epsilon',
    type: 'movie',
    source: 'xtream',
    playlist_id: 'p1',
    category_id: '1',
    xtream_id: 12,
    added_at: '2026-09-01',
};

describe('dashboardHeroFavorite', () => {
    const data = (favorite: boolean) => ({
        isXtreamFavorite: jest.fn<boolean, [PortalActivityItem]>(
            () => favorite
        ),
    });

    it('never offers the star on an Xtream title to resume, even a favorite one (C51 A)', () => {
        expect(
            dashboardHeroFavorite(data(true), {
                kind: 'continue',
                item: xtreamFilm,
            })
        ).toBeNull();
    });

    it('offers it on another Xtream title, lit when it is a favorite', () => {
        expect(
            dashboardHeroFavorite(data(false), {
                kind: 'recent',
                item: xtreamFilm,
            })
        ).toEqual({ active: false });
        expect(
            dashboardHeroFavorite(data(true), {
                kind: 'recent',
                item: xtreamFilm,
            })
        ).toEqual({ active: true });
        expect(
            dashboardHeroFavorite(data(false), {
                kind: 'favorite',
                item: starred,
            })
        ).toEqual({ active: true });
    });

    it('never offers it outside Xtream', () => {
        expect(
            dashboardHeroFavorite(data(true), {
                kind: 'recent',
                item: { ...xtreamFilm, source: 'stalker' },
            })
        ).toBeNull();
    });
});
