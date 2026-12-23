import { Settings } from '@iptvnator/shared/interfaces';
import {
    DEFAULT_SETTINGS,
    normalizeSettingsPatch,
    snapshotSettings,
} from './settings-store.defaults';

/**
 * 4-20 (idea 4; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »): the
 * top bar's order is a stored setting like the others — in the defaults,
 * normalized on every write, saved whole.
 */
describe('settings store — the top bar order (4-20)', () => {
    const origin = [
        'home',
        'movies',
        'series',
        'live',
        'favorites',
        'downloads',
        'history',
    ];

    it('starts in the order of origin', () => {
        expect(DEFAULT_SETTINGS.barOrder).toEqual(origin);
    });

    it('normalizes a written order, and leaves it alone when not written', () => {
        // Repeats and unknown names dropped; « Historique », missing, back
        // after « Téléchargements », the screen it follows at origin.
        expect(
            normalizeSettingsPatch({
                barOrder: ['downloads', 'home', 'home', 'accounts'] as never,
            }).barOrder
        ).toEqual([
            'downloads',
            'history',
            'home',
            'movies',
            'series',
            'live',
            'favorites',
        ]);
        expect(
            'barOrder' in normalizeSettingsPatch({ showCaptions: true })
        ).toBe(false);
    });

    it('saves the whole order, an older profile without one as the origin', () => {
        const chosen = ['live', ...origin.filter((key) => key !== 'live')];
        expect(
            snapshotSettings({
                ...DEFAULT_SETTINGS,
                barOrder: chosen,
            } as Settings).barOrder
        ).toEqual(chosen);
        const older = { ...DEFAULT_SETTINGS } as Partial<Settings>;
        delete older.barOrder;
        expect(snapshotSettings(older as Settings).barOrder).toEqual(origin);
    });
});

/** Idea 195: the order of Home's rails, stored the same way. */
describe('settings store — the order of the rails (idea 195)', () => {
    const origin = [
        'continueWatching',
        'recentlyWatchedLive',
        'upcomingEpisodes',
        'liveFavorites',
        'favoriteMoviesAndSeries',
        'xtreamRecentlyAdded',
        'tmdbRecommendations',
        'tmdbTrending',
    ];
    const chosen = [
        'liveFavorites',
        ...origin.filter((key) => key !== 'liveFavorites'),
    ];

    it('starts in the order of origin', () => {
        expect(DEFAULT_SETTINGS.dashboardRailOrder).toEqual(origin);
    });

    it('normalizes a written order, and leaves it alone when not written', () => {
        expect(
            normalizeSettingsPatch({
                dashboardRailOrder: ['hero', 'liveFavorites', ...chosen],
            } as never).dashboardRailOrder
        ).toEqual(chosen);
        expect(
            'dashboardRailOrder' in normalizeSettingsPatch({ barOrder: [] })
        ).toBe(false);
    });

    it('saves the whole order, an older profile without one as the origin', () => {
        expect(
            snapshotSettings({
                ...DEFAULT_SETTINGS,
                dashboardRailOrder: chosen,
            } as Settings).dashboardRailOrder
        ).toEqual(chosen);
        const older = { ...DEFAULT_SETTINGS } as Partial<Settings>;
        delete older.dashboardRailOrder;
        expect(snapshotSettings(older as Settings).dashboardRailOrder).toEqual(
            origin
        );
    });
});
